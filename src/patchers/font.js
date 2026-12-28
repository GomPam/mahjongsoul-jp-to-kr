import { TAG, textDecoder, textEncoder } from '../shared/binary.js';
import { parseSerializedFileV22, rebuildSerializedFileV22 } from '../unity/serialized-file.js';

export function findEmbeddedFontData(ob) {
    const odv = new DataView(ob.buffer, ob.byteOffset, ob.byteLength);
    const limit = Math.min(ob.length - 12, 2048);
    for (let off = 4; off < limit; off++) {
        const b0 = ob[off], b1 = ob[off + 1], b2 = ob[off + 2], b3 = ob[off + 3];
        const isTtf = (b0 === 0 && b1 === 1 && b2 === 0 && b3 === 0);
        const isOtf = (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f);
        if (isTtf || isOtf) {
            const len = odv.getUint32(off - 4, true);
            if (len > 1000 && off + len <= ob.length) return { off, len };
        }
    }
    return null;
}

export function extractFontBundleData(fontBundleBuf) {
    const ctx = parseSerializedFileV22(fontBundleBuf, true);
    if (!ctx) throw new Error('Empty UnityFS font bundle');
    const { sfNode, sf, dataOff, objs, externals } = ctx;

    let best = null;
    for (const o of objs) {
        if (o.classId === 128 && (!best || o.byteSize > best.byteSize)) best = o;
    }
    if (!best) throw new Error('No Font (128) object found in font bundle');

    const ob = sf.subarray(dataOff + best.byteStart, dataOff + best.byteStart + best.byteSize);
    const odv = new DataView(ob.buffer, ob.byteOffset, ob.byteLength);
    const found = findEmbeddedFontData(ob);
    if (!found) throw new Error('Could not locate embedded TTF/OTF in font bundle');

    const ttfBytes = ob.slice(found.off, found.off + found.len);
    const nlen = odv.getUint32(0, true);
    const lsOff = 4 + ((nlen + 3) & ~3);
    const lineSpacing = lsOff + 4 <= ob.length ? odv.getFloat32(lsOff, true) : null;
    const tail = ob.subarray(found.off + ((found.len + 3) & ~3));
    const tdv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    const metrics = (lineSpacing !== null && tail.length >= 8)
        ? { lineSpacing, ascent: tdv.getFloat32(0, true), descent: tdv.getFloat32(4, true) }
        : null;

    let firstFallbackRef = null;
    if (tail.length >= 22 && externals && externals.length) {
        let tp = 12;
        const nameCnt = tdv.getUint32(tp, true); tp += 4;
        if (nameCnt <= 64) {
            let ok = true;
            for (let i = 0; i < nameCnt; i++) {
                if (tp + 4 > tail.length) { ok = false; break; }
                const slen = tdv.getUint32(tp, true); tp += 4;
                if (slen > 256 || tp + slen > tail.length) { ok = false; break; }
                tp += (slen + 3) & ~3;
            }
            if (ok && tp + 4 <= tail.length) {
                const fbCnt = tdv.getUint32(tp, true); tp += 4;
                if (fbCnt > 0 && fbCnt <= 64 && tp + 12 <= tail.length) {
                    const fid = tdv.getInt32(tp, true);
                    const pLo = tdv.getUint32(tp + 4, true);
                    const pHi = tdv.getUint32(tp + 8, true);
                    if (fid >= 1 && fid <= externals.length) {
                        const m = externals[fid - 1].match(/CAB-[0-9a-f]+/);
                        if (m) firstFallbackRef = { cabName: m[0], pathIdLo: pLo, pathIdHi: pHi };
                    }
                }
            }
        }
    }

    return {
        ttfBytes,
        metrics,
        ref: { cabName: sfNode.name, pathIdLo: best.pathIdLo, pathIdHi: best.pathIdHi, byteSize: best.byteSize },
        firstFallbackRef
    };
}

export function sfntTableChecksum(u8, offset, length) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const padded = (length + 3) & ~3;
    let sum = 0;
    for (let i = 0; i < padded; i += 4) {
        sum = (sum + dv.getUint32(offset + i, false)) >>> 0;
    }
    return sum;
}

export function stripEmptyGlyphsFromTtfCmap(ttfBytes) {
    const out = new Uint8Array(ttfBytes);
    if (out.length < 12 || out[0] !== 0 || out[1] !== 1 || out[2] !== 0 || out[3] !== 0) {
        return out;
    }
    const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    const numTables = dv.getUint16(4, false);
    const tables = {};
    for (let i = 0; i < numTables; i++) {
        const dirOff = 12 + i * 16;
        const tag = String.fromCharCode(out[dirOff], out[dirOff + 1], out[dirOff + 2], out[dirOff + 3]);
        tables[tag] = {
            dirOff,
            offset: dv.getUint32(dirOff + 8, false),
            length: dv.getUint32(dirOff + 12, false)
        };
    }
    if (!tables.head || !tables.loca || !tables.cmap) return out;

    const idxFmt = dv.getInt16(tables.head.offset + 50, false);
    const locaOff = tables.loca.offset;
    const getGlyphLen = (gid) => idxFmt === 0
        ? (dv.getUint16(locaOff + (gid + 1) * 2, false) - dv.getUint16(locaOff + gid * 2, false)) * 2
        : (dv.getUint32(locaOff + (gid + 1) * 4, false) - dv.getUint32(locaOff + gid * 4, false));

    const cmapOff = tables.cmap.offset;
    const numSub = dv.getUint16(cmapOff + 2, false);
    let fmt4Rel = -1;
    for (let i = 0; i < numSub; i++) {
        const pid = dv.getUint16(cmapOff + 4 + i * 8, false);
        const rel = dv.getUint32(cmapOff + 8 + i * 8, false);
        if ((pid === 3 || pid === 0) && dv.getUint16(cmapOff + rel, false) === 4) {
            fmt4Rel = rel;
            break;
        }
    }
    if (fmt4Rel === -1) return out;

    const subOff = cmapOff + fmt4Rel;
    const origFmt4Len = dv.getUint16(subOff + 2, false);
    const lang = dv.getUint16(subOff + 4, false);
    const segCount = dv.getUint16(subOff + 6, false) >>> 1;
    const endOff = subOff + 14;
    const startOff = endOff + segCount * 2 + 2;
    const deltaOff = startOff + segCount * 2;
    const rangeOff = deltaOff + segCount * 2;

    const WHITESPACE = new Set([
        0x0020, 0x00A0, 0x2000, 0x2001, 0x2002, 0x2003,
        0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A, 0x3000
    ]);

    const kept = [];
    let removed = 0;
    for (let s = 0; s < segCount; s++) {
        const endCode = dv.getUint16(endOff + s * 2, false);
        const startCode = dv.getUint16(startOff + s * 2, false);
        const idDelta = dv.getInt16(deltaOff + s * 2, false);
        const idRangeOffset = dv.getUint16(rangeOff + s * 2, false);
        if (startCode === 0xFFFF) break;
        for (let cp = startCode; cp <= endCode; cp++) {
            let gid = idRangeOffset === 0
                ? ((cp + idDelta) & 0xFFFF)
                : dv.getUint16(rangeOff + s * 2 + idRangeOffset + (cp - startCode) * 2, false);
            if (idRangeOffset !== 0 && gid !== 0) gid = (gid + idDelta) & 0xFFFF;
            if (gid === 0) continue;
            if (getGlyphLen(gid) === 0 && !WHITESPACE.has(cp)) {
                removed++;
                continue;
            }
            kept.push([cp, gid]);
        }
    }
    if (removed === 0) return out;

    const segs = [];
    for (let i = 0; i < kept.length; i++) {
        const [cp, gid] = kept[i];
        const last = segs[segs.length - 1];
        if (last && cp === last.end + 1 && gid === last.endGid + 1) {
            last.end = cp;
            last.endGid = gid;
        } else {
            segs.push({ start: cp, end: cp, startGid: gid, endGid: gid });
        }
    }
    segs.push({ start: 0xFFFF, end: 0xFFFF, startGid: 0, endGid: 0 });

    const newFmt4Len = 16 + segs.length * 8;
    if (newFmt4Len > origFmt4Len) return out;

    out.fill(0, subOff, subOff + origFmt4Len);
    const newSegCount = segs.length;
    const segCountX2 = newSegCount * 2;
    let maxPow2 = 1, entrySel = 0;
    while (maxPow2 * 2 <= newSegCount) { maxPow2 *= 2; entrySel++; }
    const searchRange = maxPow2 * 2;
    const rangeShift = segCountX2 - searchRange;

    dv.setUint16(subOff, 4, false);
    dv.setUint16(subOff + 2, newFmt4Len, false);
    dv.setUint16(subOff + 4, lang, false);
    dv.setUint16(subOff + 6, segCountX2, false);
    dv.setUint16(subOff + 8, searchRange, false);
    dv.setUint16(subOff + 10, entrySel, false);
    dv.setUint16(subOff + 12, rangeShift, false);

    const nEndOff = subOff + 14;
    const nStartOff = nEndOff + segCountX2 + 2;
    const nDeltaOff = nStartOff + segCountX2;
    const nRangeOff = nDeltaOff + segCountX2;
    for (let s = 0; s < newSegCount; s++) {
        const seg = segs[s];
        dv.setUint16(nEndOff + s * 2, seg.end, false);
        dv.setUint16(nStartOff + s * 2, seg.start, false);
        const delta = seg.start === 0xFFFF ? 1 : ((seg.startGid - seg.start) & 0xFFFF);
        dv.setUint16(nDeltaOff + s * 2, delta, false);
        dv.setUint16(nRangeOff + s * 2, 0, false);
    }

    dv.setUint32(tables.cmap.dirOff + 4, sfntTableChecksum(out, tables.cmap.offset, tables.cmap.length), false);
    dv.setUint32(tables.head.offset + 8, 0, false);
    dv.setUint32(tables.head.dirOff + 4, sfntTableChecksum(out, tables.head.offset, tables.head.length), false);
    let totalSum = 0;
    const alignedTotal = out.length & ~3;
    for (let i = 0; i < alignedTotal; i += 4) {
        totalSum = (totalSum + dv.getUint32(i, false)) >>> 0;
    }
    if (alignedTotal < out.length) {
        let lastWord = 0;
        for (let i = alignedTotal; i < out.length; i++) {
            lastWord |= out[i] << (24 - (i - alignedTotal) * 8);
        }
        totalSum = (totalSum + lastWord) >>> 0;
    }
    dv.setUint32(tables.head.offset + 8, (0xB1B0AFBA - totalSum) >>> 0, false);
    console.log(TAG, `Stripped ${removed} empty glyphs from kr.ttf cmap (${kept.length} glyphs kept)`);
    return out;
}

export function appendFallbackFontToFontTail(tail, fallbackFileId, pathIdLo, pathIdHi, fallbackFontName) {
    if (tail.length < 22) return tail;
    const tdv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    let tp = 12;
    const fontNamesStart = tp;
    const nameCnt = tdv.getUint32(tp, true); tp += 4;
    if (nameCnt > 64) return tail;
    const names = [];
    for (let i = 0; i < nameCnt; i++) {
        if (tp + 4 > tail.length) return tail;
        const slen = tdv.getUint32(tp, true); tp += 4;
        if (slen > 256 || tp + slen > tail.length) return tail;
        names.push(textDecoder.decode(tail.subarray(tp, tp + slen)));
        tp += (slen + 3) & ~3;
    }
    if (tp + 4 > tail.length) return tail;
    const fbCnt = tdv.getUint32(tp, true); tp += 4;
    if (fbCnt > 64 || tp + fbCnt * 12 > tail.length) return tail;
    const fallbacks = [];
    for (let i = 0; i < fbCnt; i++) {
        const fid = tdv.getInt32(tp, true);
        const pLo = tdv.getUint32(tp + 4, true);
        const pHi = tdv.getUint32(tp + 8, true);
        fallbacks.push({ fid, pLo, pHi });
        tp += 12;
    }
    const rest = tail.subarray(tp);

    if (fallbacks.some(f => f.fid === fallbackFileId && f.pLo === pathIdLo && f.pHi === pathIdHi)) {
        return tail;
    }
    if (fallbackFontName && !names.includes(fallbackFontName)) {
        names.push(fallbackFontName);
    }
    fallbacks.push({ fid: fallbackFileId, pLo: pathIdLo, pHi: pathIdHi });

    const encNames = names.map(n => textEncoder.encode(n));
    let newLen = fontNamesStart + 4 + 4 + fallbacks.length * 12 + rest.length;
    for (const en of encNames) newLen += 4 + ((en.length + 3) & ~3);

    const out = new Uint8Array(newLen);
    const odv = new DataView(out.buffer);
    out.set(tail.subarray(0, fontNamesStart), 0);
    let wp = fontNamesStart;
    odv.setUint32(wp, encNames.length, true); wp += 4;
    for (const en of encNames) {
        odv.setUint32(wp, en.length, true); wp += 4;
        out.set(en, wp);
        wp += (en.length + 3) & ~3;
    }
    odv.setUint32(wp, fallbacks.length, true); wp += 4;
    for (const fb of fallbacks) {
        odv.setInt32(wp, fb.fid, true);
        odv.setUint32(wp + 4, fb.pLo, true);
        odv.setUint32(wp + 8, fb.pHi, true);
        wp += 12;
    }
    out.set(rest, wp);
    return out;
}

export function replaceFontDataInBundle(origBundleBuf, replacementTtf, fallbackRef, fontMetrics) {
    const ctx = parseSerializedFileV22(origBundleBuf, true);
    if (!ctx) return origBundleBuf;
    const { sf, origMetadataSize, dataOff, objs, extStart, extCnt, extEnd, externals } = ctx;

    let primaryFontObj = null;
    for (const o of objs) {
        if (o.classId === 128 && (!primaryFontObj || o.byteSize > primaryFontObj.byteSize)) {
            primaryFontObj = o;
        }
    }

    let fallbackFileId = 0;
    if (fallbackRef && fallbackRef.cabName) {
        const idx = externals.findIndex(pn => pn.includes(fallbackRef.cabName));
        if (idx !== -1) fallbackFileId = idx + 1;
    }

    let headerBytes = sf.subarray(0, dataOff);
    let newDataOff = dataOff;
    if (fallbackRef && fallbackRef.cabName && fallbackFileId === 0) {
        const extPathBytes = textEncoder.encode(`archive:/${fallbackRef.cabName}/${fallbackRef.cabName}\0`);
        const newExtEntry = new Uint8Array(1 + 20 + extPathBytes.length);
        newExtEntry.set(extPathBytes, 21);

        const metaEnd = 48 + origMetadataSize;
        const metaAfterExt = sf.subarray(extEnd, metaEnd);
        const newMetaSize = origMetadataSize + newExtEntry.length;
        newDataOff = ((48 + newMetaSize) + 15) & ~15;

        const newHdr = new Uint8Array(newDataOff);
        newHdr.set(sf.subarray(0, extEnd), 0);
        newHdr.set(newExtEntry, extEnd);
        newHdr.set(metaAfterExt, extEnd + newExtEntry.length);

        const nhdv = new DataView(newHdr.buffer);
        nhdv.setUint32(20, newMetaSize, false);
        nhdv.setUint32(32, Math.floor(newDataOff / 4294967296), false);
        nhdv.setUint32(36, newDataOff >>> 0, false);
        nhdv.setUint32(extStart, extCnt + 1, true);

        headerBytes = newHdr;
        fallbackFileId = extCnt + 1;
    }

    const paddedNewTtfLen = (replacementTtf.length + 3) & ~3;
    let replacedFonts = 0;

    const rebuiltBuf = rebuildSerializedFileV22(ctx, (o, objBytes) => {
        if (o !== primaryFontObj) return objBytes;
        const found = findEmbeddedFontData(objBytes);
        if (!found) return objBytes;

        const oldPaddedLen = (found.len + 3) & ~3;
        const head = new Uint8Array(objBytes.subarray(0, found.off - 4));
        let tail = new Uint8Array(objBytes.subarray(found.off + oldPaddedLen));
        if (fontMetrics) {
            const hdv = new DataView(head.buffer, head.byteOffset, head.byteLength);
            const nlen = hdv.getUint32(0, true);
            const lsOff = 4 + ((nlen + 3) & ~3);
            if (typeof fontMetrics.lineSpacing === 'number' && lsOff + 4 <= head.length) {
                hdv.setFloat32(lsOff, fontMetrics.lineSpacing, true);
            }
            if (tail.length >= 8) {
                const tdv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
                if (typeof fontMetrics.ascent === 'number') tdv.setFloat32(0, fontMetrics.ascent, true);
                if (typeof fontMetrics.descent === 'number') tdv.setFloat32(4, fontMetrics.descent, true);
            }
        }
        if (fallbackRef && fallbackFileId > 0) {
            tail = appendFallbackFontToFontTail(
                tail,
                fallbackFileId,
                fallbackRef.pathIdLo,
                fallbackRef.pathIdHi,
                'Noto Sans KR'
            );
        }
        const rebuilt = new Uint8Array(head.length + 4 + paddedNewTtfLen + tail.length);
        const rdv = new DataView(rebuilt.buffer);
        rebuilt.set(head, 0);
        rdv.setUint32(head.length, replacementTtf.length, true);
        rebuilt.set(replacementTtf, head.length + 4);
        rebuilt.set(tail, head.length + 4 + paddedNewTtfLen);
        replacedFonts++;
        return rebuilt;
    }, { headerBytes, newDataOff });

    if (replacedFonts === 0) {
        return origBundleBuf instanceof Uint8Array ? origBundleBuf : new Uint8Array(origBundleBuf);
    }
    return rebuiltBuf;
}

export function patchFontBundle(origFontBuf, fontBytes, label, role, fallbackRef, fontMetrics) {
    const patched = replaceFontDataInBundle(origFontBuf, fontBytes, fallbackRef, fontMetrics);
    console.log(TAG, `Patched font [${role}] -> ${label}`);
    return patched;
}

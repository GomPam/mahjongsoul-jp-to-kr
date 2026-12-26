// ==UserScript==
// @name         MahjongSoul_JP_to_KR
// @namespace    mahjongsoul-jp-to-kr-v4
// @version      4.0.18.1
// @description  작혼 일본 서버 한글 패치
// @author       GomPam
// @license      MIT
// @icon         https://game.mahjongsoul.com/icon.png
// @homepageURL  https://github.com/gompam/mahjongsoul-jp-to-kr
// @supportURL   https://github.com/gompam/mahjongsoul-jp-to-kr/issues
// @downloadURL  https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/dist/mahjongsoul-jp-to-kr-v4.user.js
// @updateURL    https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/dist/mahjongsoul-jp-to-kr-v4.user.js
// @match        https://game.mahjongsoul.com/*
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    const TAG = '[MajSoul_KR]';
    const rootWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const isExtension = typeof GM_info === 'undefined';
    const source = isExtension ? 'extension' : 'userscript';
    const version = '4.0.18.1';

    function compareVersions(a, b) {
        const partsA = String(a || '0').split('.').map(Number);
        const partsB = String(b || '0').split('.').map(Number);
        const length = Math.max(partsA.length, partsB.length);
        for (let i = 0; i < length; i++) {
            const diff = (partsA[i] || 0) - (partsB[i] || 0);
            if (diff !== 0) return diff;
        }
        return 0;
    }

    const previousRuntime = rootWin.__krPatchRuntime;
    if (previousRuntime) {
        const versionDiff = compareVersions(version, previousRuntime.version);
        const shouldTakeOver = versionDiff > 0 ||
            (versionDiff === 0 && isExtension && previousRuntime.source !== 'extension');
        if (!shouldTakeOver) {
            console.log(TAG, `Skipped (${source} v${version}) — already active (${previousRuntime.source} v${previousRuntime.version})`);
            return;
        }
        if (typeof previousRuntime.detach === 'function') {
            previousRuntime.detach();
        }
        console.log(TAG, `Taking over from ${previousRuntime.source} v${previousRuntime.version} → ${source} v${version}`);
    }

    const stats = {
        version,
        source,
        fontsPatched: 0,
        langDocsPatched: 0,
        visualsPatched: 0,
        voicePatched: 0,
        noticesPatched: 0,
        extraTextReplaced: 0,
        fallbacks: 0
    };
    rootWin.__krPatchStats = stats;

    // -------------------------------------------------------------------------
    // 1. Pure JS LZ4 Block Decompressor
    // -------------------------------------------------------------------------
    function lz4Decompress(src, uncompressedSize) {
        const out = new Uint8Array(uncompressedSize);
        let i = 0;
        let o = 0;
        const n = src.length;
        while (i < n && o < uncompressedSize) {
            const token = src[i++];
            let litLen = token >>> 4;
            if (litLen === 15) {
                let b;
                do {
                    b = src[i++];
                    litLen += b;
                } while (b === 255);
            }
            out.set(src.subarray(i, i + litLen), o);
            i += litLen;
            o += litLen;
            if (i >= n || o >= uncompressedSize) break;

            const offset = src[i] | (src[i + 1] << 8);
            i += 2;
            let matchLen = (token & 0x0f) + 4;
            if (matchLen === 19) {
                let b;
                do {
                    b = src[i++];
                    matchLen += b;
                } while (b === 255);
            }
            let start = o - offset;
            for (let j = 0; j < matchLen; j++) {
                out[o++] = out[start + j];
            }
        }
        return out;
    }

    // -------------------------------------------------------------------------
    // 2. UnityFS Unpacker & Uncompressed Repacker
    // -------------------------------------------------------------------------
    const textDecoder = new TextDecoder('utf-8');
    const textEncoder = new TextEncoder();

    function readCStr(u8, pos) {
        let end = pos;
        while (end < u8.length && u8[end] !== 0) end++;
        return [textDecoder.decode(u8.subarray(pos, end)), end + 1];
    }

    function unpackUnityFS(buf) {
        const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        let p = 0;
        let sig, uVer, uRev;
        [sig, p] = readCStr(u8, p);
        if (sig !== 'UnityFS') throw new Error('Not a UnityFS bundle: ' + sig);
        const ver = dv.getUint32(p, false); p += 4;
        [uVer, p] = readCStr(u8, p);
        [uRev, p] = readCStr(u8, p);
        const sizeHi = dv.getUint32(p, false);
        const sizeLo = dv.getUint32(p + 4, false);
        const fileSize = sizeHi * 4294967296 + sizeLo;
        p += 8;
        const compInfoSz = dv.getUint32(p, false); p += 4;
        const uncompInfoSz = dv.getUint32(p, false); p += 4;
        const flags = dv.getUint32(p, false); p += 4;

        if (ver >= 7) {
            p = (p + 15) & ~15;
        }

        const infoCompType = flags & 0x3f;
        const infoAtEnd = (flags & 0x80) !== 0;
        let infoRaw;
        if (infoAtEnd) {
            infoRaw = u8.subarray(u8.length - compInfoSz);
        } else {
            infoRaw = u8.subarray(p, p + compInfoSz);
            p += compInfoSz;
        }

        let info;
        if (infoCompType === 0) {
            info = infoRaw;
        } else if (infoCompType === 2 || infoCompType === 3) {
            info = lz4Decompress(infoRaw, uncompInfoSz);
        } else {
            throw new Error('Unsupported UnityFS info compression: ' + infoCompType);
        }

        const idv = new DataView(info.buffer, info.byteOffset, info.byteLength);
        let ip = 16; // skip 16-byte hash
        const numBlocks = idv.getUint32(ip, false); ip += 4;
        const blocks = [];
        let totalUncomp = 0;
        for (let k = 0; k < numBlocks; k++) {
            const usz = idv.getUint32(ip, false);
            const csz = idv.getUint32(ip + 4, false);
            const bflags = idv.getUint16(ip + 8, false);
            ip += 10;
            blocks.push({ usz, csz, bflags });
            totalUncomp += usz;
        }

        const numNodes = idv.getUint32(ip, false); ip += 4;
        const nodes = [];
        for (let k = 0; k < numNodes; k++) {
            const offHi = idv.getUint32(ip, false);
            const offLo = idv.getUint32(ip + 4, false);
            const szHi = idv.getUint32(ip + 8, false);
            const szLo = idv.getUint32(ip + 12, false);
            const nflags = idv.getUint32(ip + 16, false);
            ip += 20;
            let name;
            [name, ip] = readCStr(info, ip);
            nodes.push({
                offset: offHi * 4294967296 + offLo,
                size: szHi * 4294967296 + szLo,
                flags: nflags,
                name
            });
        }

        if ((flags & 0x200) !== 0) {
            p = (p + 15) & ~15;
        }

        const payload = new Uint8Array(totalUncomp);
        let outOff = 0;
        for (const blk of blocks) {
            const chunk = u8.subarray(p, p + blk.csz);
            p += blk.csz;
            const bt = blk.bflags & 0x3f;
            if (bt === 0) {
                payload.set(chunk, outOff);
            } else if (bt === 2 || bt === 3) {
                payload.set(lz4Decompress(chunk, blk.usz), outOff);
            } else {
                throw new Error('Unsupported UnityFS block compression: ' + bt);
            }
            outOff += blk.usz;
        }

        return { sig, ver, uVer, uRev, fileSize, flags, nodes, payload };
    }

    function packUnityFSUncompressed(parsed, newPayload, newNodes) {
        const nodes = newNodes || parsed.nodes;
        const payload = newPayload || parsed.payload;

        const encodedNodeNames = nodes.map(nd => textEncoder.encode(nd.name + '\0'));
        let infoSize = 16 + 4 + 10 + 4;
        for (let i = 0; i < nodes.length; i++) {
            infoSize += 20 + encodedNodeNames[i].length;
        }
        const info = new Uint8Array(infoSize);
        const idv = new DataView(info.buffer);
        let ip = 16;
        idv.setUint32(ip, 1, false); ip += 4;
        idv.setUint32(ip, payload.length, false);
        idv.setUint32(ip + 4, payload.length, false);
        idv.setUint16(ip + 8, 0, false);
        ip += 10;

        idv.setUint32(ip, nodes.length, false); ip += 4;
        for (let i = 0; i < nodes.length; i++) {
            const nd = nodes[i];
            idv.setUint32(ip, Math.floor(nd.offset / 4294967296), false);
            idv.setUint32(ip + 4, nd.offset >>> 0, false);
            idv.setUint32(ip + 8, Math.floor(nd.size / 4294967296), false);
            idv.setUint32(ip + 12, nd.size >>> 0, false);
            idv.setUint32(ip + 16, nd.flags, false);
            ip += 20;
            info.set(encodedNodeNames[i], ip);
            ip += encodedNodeNames[i].length;
        }

        const sigBytes = textEncoder.encode(parsed.sig + '\0');
        const uVerBytes = textEncoder.encode(parsed.uVer + '\0');
        const uRevBytes = textEncoder.encode(parsed.uRev + '\0');
        let hdrLen = sigBytes.length + 4 + uVerBytes.length + uRevBytes.length + 20;
        const ver = parsed.ver;
        if (ver >= 7) {
            hdrLen = (hdrLen + 15) & ~15;
        }
        const dataOffset = ((hdrLen + info.length) + 15) & ~15;
        const totalSize = dataOffset + payload.length;

        const out = new Uint8Array(totalSize);
        const dv = new DataView(out.buffer);
        let p = 0;
        out.set(sigBytes, p); p += sigBytes.length;
        dv.setUint32(p, ver, false); p += 4;
        out.set(uVerBytes, p); p += uVerBytes.length;
        out.set(uRevBytes, p); p += uRevBytes.length;
        dv.setUint32(p, Math.floor(totalSize / 4294967296), false);
        dv.setUint32(p + 4, totalSize >>> 0, false);
        p += 8;
        dv.setUint32(p, info.length, false); p += 4;
        dv.setUint32(p, info.length, false); p += 4;
        dv.setUint32(p, 0x240, false); p += 4;

        out.set(info, hdrLen);
        out.set(payload, dataOffset);
        return out;
    }

    // -------------------------------------------------------------------------
    // 2b. Shared SerializedFile v22 Parser (used by container, font, and Lua patchers)
    // -------------------------------------------------------------------------
    function parseSerializedFileV22(buf, parseExternals = false) {
        const parsed = unpackUnityFS(buf);
        const nodes = parsed.nodes;
        if (!nodes.length) return null;

        // Node 0 is always the SerializedFile (CAB-xxxx); remaining nodes (if any) are .resS
        const sfNode = nodes[0];
        const sf = parsed.payload.subarray(sfNode.offset, sfNode.offset + sfNode.size);
        const restPayload = parsed.payload.subarray(sfNode.offset + sfNode.size);
        const dv = new DataView(sf.buffer, sf.byteOffset, sf.byteLength);

        const sfVer = dv.getUint32(8, false);
        if (sfVer < 22) throw new Error('Unsupported SerializedFile version: ' + sfVer);
        const origMetadataSize = dv.getUint32(20, false);
        const dataOff = dv.getUint32(32, false) * 4294967296 + dv.getUint32(36, false);

        let p = 48;
        let _uVer;
        [_uVer, p] = readCStr(sf, p);
        const enableTT = sf[p + 4];
        p += 5;

        const typeCnt = dv.getUint32(p, true); p += 4;
        const types = new Array(typeCnt);
        for (let i = 0; i < typeCnt; i++) {
            const cid = dv.getInt32(p, true); p += 4;
            p += 3; // isStripped (1) + scriptTypeIndex (2)
            if (cid === 114) p += 16; // scriptID
            p += 16; // oldTypeHash
            if (enableTT) {
                const nNodes = dv.getUint32(p, true);
                const strBufSz = dv.getUint32(p + 4, true);
                p += 8 + nNodes * 32 + strBufSz;
                const nDeps = dv.getUint32(p, true);
                p += 4 + nDeps * 4;
            }
            types[i] = cid;
        }

        const objCnt = dv.getUint32(p, true); p += 4;
        p = (p + 3) & ~3;

        const objs = new Array(objCnt);
        for (let i = 0; i < objCnt; i++) {
            const entryOff = p;
            const pathIdLo = dv.getUint32(p, true);
            const pathIdHi = dv.getUint32(p + 4, true);
            const byteStart = dv.getUint32(p + 12, true) * 4294967296 + dv.getUint32(p + 8, true);
            const byteSize = dv.getUint32(p + 16, true);
            const typeIdx = dv.getUint32(p + 20, true);
            objs[i] = { entryOff, pathIdLo, pathIdHi, byteStart, byteSize, classId: types[typeIdx] };
            p += 24;
        }

        let extStart = 0, extCnt = 0, extEnd = 0, externals = null;
        if (parseExternals) {
            const scriptCnt = dv.getUint32(p, true); p += 4;
            p += scriptCnt * 12;
            extStart = p;
            extCnt = dv.getUint32(p, true); p += 4;
            externals = new Array(extCnt);
            for (let i = 0; i < extCnt; i++) {
                let _tmp;
                [_tmp, p] = readCStr(sf, p);
                p += 20; // 16-byte GUID + int32 type
                let pathName;
                [pathName, p] = readCStr(sf, p);
                externals[i] = pathName;
            }
            extEnd = p;
        }

        return { parsed, nodes, sfNode, sf, restPayload, dv, origMetadataSize, dataOff, objs, extStart, extCnt, extEnd, externals };
    }

    // -------------------------------------------------------------------------
    // 3. Universal SerializedFile v22 AssetBundle (ClassID 142) Container Retargeter
    //    Supports arbitrary path length changes (e.g. kr -> jp) and multi-node (.resS) bundles!
    // -------------------------------------------------------------------------
    function retargetAssetBundleContainers(buf, mapFn, cabMutateSuffix) {
        const ctx = parseSerializedFileV22(buf, false);
        if (!ctx) return buf;
        const { parsed, nodes, sf, restPayload, dv, dataOff, objs } = ctx;
        const abObj = objs.find(o => o.classId === 142);

        if (!abObj) {
            throw new Error('AssetBundle (142) object not found in SerializedFile');
        }

        // Parse AssetBundle (142) object: m_Name, m_PreloadTable, m_Container, rest
        const abAbsStart = dataOff + abObj.byteStart;
        const abBytes = sf.subarray(abAbsStart, abAbsStart + abObj.byteSize);
        const abdv = new DataView(abBytes.buffer, abBytes.byteOffset, abBytes.byteLength);

        let ap = 0;
        const nameLen = abdv.getUint32(ap, true); ap += 4;
        ap += (nameLen + 3) & ~3;
        const preloadCnt = abdv.getUint32(ap, true); ap += 4;
        ap += preloadCnt * 12; // each PPtr = int32 fileID + int64 pathID

        const containerStart = ap;
        const containerCnt = abdv.getUint32(ap, true); ap += 4;
        const rawEntries = [];
        for (let i = 0; i < containerCnt; i++) {
            const klen = abdv.getUint32(ap, true); ap += 4;
            const key = textDecoder.decode(abBytes.subarray(ap, ap + klen));
            ap += (klen + 3) & ~3;
            const assetInfo = abBytes.subarray(ap, ap + 20); // preloadIndex, preloadSize, fileID, pathID
            ap += 20;
            rawEntries.push({ key, assetInfo });
        }
        const abTail = abBytes.subarray(ap);

        const allKeys = new Set(rawEntries.map(e => e.key));

        // Build lookup for ClassID 21 (Material) objects so we can swap (byteStart, byteSize) directly in the object table
        // instead of m_Container — this fixes BOTH direct PathID prefab refs (chang.mat, ju.mat) AND LoadAsset() calls!
        const byPathId = new Map();
        for (const o of objs) {
            const pLo = dv.getUint32(o.entryOff, true);
            const pHi = dv.getUint32(o.entryOff + 4, true);
            byPathId.set(pHi + ':' + pLo, o);
        }
        const keyToObj = new Map();
        for (const e of rawEntries) {
            const edv = new DataView(e.assetInfo.buffer, e.assetInfo.byteOffset, e.assetInfo.byteLength);
            if (edv.getInt32(8, true) === 0) {
                const pidKey = edv.getUint32(16, true) + ':' + edv.getUint32(12, true);
                const o = byPathId.get(pidKey);
                if (o) keyToObj.set(e.key, o);
            }
        }

        const matObjectSwaps = []; // pairs of [o1, o2] to swap in object table (ClassID 21 Material or ClassID 28 Texture2D)
        const matSwappedPairs = new Set();
        const entries = [];
        let changed = 0;
        for (const e of rawEntries) {
            let newKey = mapFn(e.key, allKeys);
            const isMat = e.key.endsWith('.mat');
            // Also object-swap Texture2D (ClassID 28) automatically whenever its folder has no sibling _kr.mat!
            const texFolder = e.key.includes('/texture/') ? e.key.slice(0, e.key.indexOf('/texture/')) : '';
            const hasSiblingKrMat = texFolder && state.text.foldersWithKrMat.has(texFolder);
            const isDirectTex = (e.key.endsWith('.png') || e.key.endsWith('.jpg')) && !hasSiblingKrMat;
            if (newKey !== e.key && (isMat || isDirectTex)) {
                const o1 = keyToObj.get(e.key);
                const o2 = keyToObj.get(newKey);
                const targetCid = isMat ? 21 : 28;
                if (o1 && o2 && o1 !== o2 && o1.classId === targetCid && o2.classId === targetCid) {
                    const pairId = e.key < newKey ? e.key + '|' + newKey : newKey + '|' + e.key;
                    if (!matSwappedPairs.has(pairId)) {
                        matSwappedPairs.add(pairId);
                        matObjectSwaps.push([o1, o2]);
                    }
                    newKey = e.key; // keep m_Container key as-is so both LoadAsset + direct PathID refs resolve to KR!
                    changed++;
                }
            }
            if (newKey !== e.key) changed++;
            entries.push({ keyBytes: textEncoder.encode(newKey), assetInfo: e.assetInfo });
        }

        if (changed === 0 && !cabMutateSuffix) {
            return buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        }

        // Rebuild AssetBundle (142) object bytes
        let newAbLen = containerStart + 4 + abTail.length;
        for (const e of entries) {
            newAbLen += 4 + ((e.keyBytes.length + 3) & ~3) + 20;
        }
        const newAb = new Uint8Array(newAbLen);
        const newAbDv = new DataView(newAb.buffer);
        newAb.set(abBytes.subarray(0, containerStart), 0);
        let wp = containerStart;
        newAbDv.setUint32(wp, entries.length, true); wp += 4;
        for (const e of entries) {
            newAbDv.setUint32(wp, e.keyBytes.length, true); wp += 4;
            newAb.set(e.keyBytes, wp);
            wp += (e.keyBytes.length + 3) & ~3;
            newAb.set(e.assetInfo, wp); wp += 20;
        }
        newAb.set(abTail, wp);

        // Compute old span (up to next object's byteStart, or end of SF) and 8-byte aligned new span
        let nextStart = sf.length - dataOff;
        for (const o of objs) {
            if (o.byteStart > abObj.byteStart && o.byteStart < nextStart) {
                nextStart = o.byteStart;
            }
        }
        const oldSpan = nextStart - abObj.byteStart;
        const isLastObj = (nextStart === sf.length - dataOff);
        const newSpan = isLastObj ? newAb.length : ((newAb.length + 7) & ~7);
        const delta = newSpan - oldSpan;

        // Also swap (byteStart, byteSize) for ClassID 21 (Material) pairs in-place so direct PathID prefab references
        // (e.g. mjtable.prefab -> chang.mat / ju.mat) ALSO render the KR material without double-swapping textures!
        const newSf = new Uint8Array(sf.length + delta);
        // Copy before abObj
        newSf.set(sf.subarray(0, abAbsStart), 0);
        // Copy newAb (zero-padded to newSpan)
        newSf.set(newAb, abAbsStart);
        // Copy after oldSpan
        newSf.set(sf.subarray(abAbsStart + oldSpan), abAbsStart + newSpan);

        // Patch SerializedFile v22 header fileSize + object table entries
        const nsdv = new DataView(newSf.buffer);
        nsdv.setUint32(24, Math.floor(newSf.length / 4294967296), false);
        nsdv.setUint32(28, newSf.length >>> 0, false);

        for (const o of objs) {
            if (o === abObj) {
                nsdv.setUint32(o.entryOff + 16, newAb.length, true);
            } else if (o.byteStart > abObj.byteStart) {
                const nbs = o.byteStart + delta;
                nsdv.setUint32(o.entryOff + 8, nbs >>> 0, true);
                nsdv.setUint32(o.entryOff + 12, Math.floor(nbs / 4294967296), true);
            }
        }

        // Apply Material (ClassID 21) object-table (byteStart, byteSize) swaps
        for (const [o1, o2] of matObjectSwaps) {
            const tmp = newSf.slice(o1.entryOff + 8, o1.entryOff + 20);
            newSf.set(newSf.subarray(o2.entryOff + 8, o2.entryOff + 20), o1.entryOff + 8);
            newSf.set(tmp, o2.entryOff + 8);
        }

        // Reassemble full UnityFS payload (SF + any .resS nodes)
        const newPayload = new Uint8Array(newSf.length + restPayload.length);
        newPayload.set(newSf, 0);
        newPayload.set(restPayload, newSf.length);

        const newNodes = nodes.map((nd, idx) => {
            let name = nd.name;
            if (cabMutateSuffix && name.startsWith('CAB-') && name.length >= 36) {
                const last = name[35];
                const nextChar = last === cabMutateSuffix ? '0' : cabMutateSuffix;
                name = name.slice(0, 35) + nextChar + name.slice(36);
            }
            if (idx === 0) {
                return { ...nd, name, offset: 0, size: newSf.length };
            }
            return { ...nd, name, offset: nd.offset + delta };
        });

        return packUnityFSUncompressed(parsed, newPayload, newNodes);
    }

    // -------------------------------------------------------------------------
    // 3b. Universal SerializedFile v22 Font (ClassID 128) m_FontData Replacer
    //     Preserves original CAB- name, PathID, m_Container, and Prefab references!
    // -------------------------------------------------------------------------
    function findEmbeddedFontData(ob) {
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

    function extractFontBundleData(fontBundleBuf) {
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

        // Also extract first external fallback font ref (e.g. NotoSansKR ref inside common/SimHei.ttf!)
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

    function extractTtfFromFontBundle(krFontBuf) {
        return extractFontBundleData(krFontBuf).ttfBytes;
    }

    function sfntTableChecksum(u8, offset, length) {
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        const padded = (length + 3) & ~3;
        let sum = 0;
        for (let i = 0; i < padded; i += 4) {
            sum = (sum + dv.getUint32(offset + i, false)) >>> 0;
        }
        return sum;
    }

    function stripEmptyGlyphsFromTtfCmap(ttfBytes) {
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

        // Zero old format 4 region and write compacted format 4 subtable in-place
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

        // Update cmap checksum and head.checkSumAdjustment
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

    function appendFallbackFontToFontTail(tail, fallbackFileId, pathIdLo, pathIdHi, fallbackFontName) {
        if (tail.length < 22) return tail;
        const tdv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
        let tp = 12; // float m_FontSize + float m_Ascent + uint32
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

        // Already has this fallback?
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

    function replaceFontDataInBundle(origBundleBuf, replacementTtf, fallbackRef, fontMetrics) {
        const ctx = parseSerializedFileV22(origBundleBuf, true);
        if (!ctx) return origBundleBuf;
        const { parsed, nodes, sf, restPayload, origMetadataSize, dataOff, objs, extStart, extCnt, extEnd, externals } = ctx;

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
            const newExtEntry = new Uint8Array(1 + 20 + extPathBytes.length); // empty tempEmpty '\0' + 16 GUID + 4 type(0) + pathName'\0'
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

        // Sort objects by byteStart and rebuild data section, replacing m_FontData in primary ClassID 128
        const sorted = objs.slice().sort((a, b) => a.byteStart - b.byteStart);
        const newChunks = [];
        let cursor = 0;
        let replacedFonts = 0;
        const paddedNewTtfLen = (replacementTtf.length + 3) & ~3;

        for (let i = 0; i < sorted.length; i++) {
            const o = sorted[i];
            const objBytes = sf.subarray(dataOff + o.byteStart, dataOff + o.byteStart + o.byteSize);
            let outBytes = objBytes;

            if (o === primaryFontObj) {
                const found = findEmbeddedFontData(objBytes);
                if (found) {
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
                    outBytes = rebuilt;
                    replacedFonts++;
                }
            }

            // 8-byte align each object start
            const alignedCursor = (cursor + 7) & ~7;
            if (alignedCursor > cursor) {
                newChunks.push(new Uint8Array(alignedCursor - cursor));
                cursor = alignedCursor;
            }
            o.newByteStart = cursor;
            o.newByteSize = outBytes.length;
            newChunks.push(outBytes);
            cursor += outBytes.length;
        }

        if (replacedFonts === 0) {
            return origBundleBuf instanceof Uint8Array ? origBundleBuf : new Uint8Array(origBundleBuf);
        }

        const newSfLen = newDataOff + cursor;
        const newSf = new Uint8Array(newSfLen);
        newSf.set(headerBytes, 0);
        let wp = newDataOff;
        for (const ch of newChunks) {
            newSf.set(ch, wp);
            wp += ch.length;
        }

        const nsdv = new DataView(newSf.buffer);
        nsdv.setUint32(24, Math.floor(newSfLen / 4294967296), false);
        nsdv.setUint32(28, newSfLen >>> 0, false);
        for (const o of objs) {
            nsdv.setUint32(o.entryOff + 8, o.newByteStart >>> 0, true);
            nsdv.setUint32(o.entryOff + 12, Math.floor(o.newByteStart / 4294967296), true);
            nsdv.setUint32(o.entryOff + 16, o.newByteSize, true);
        }

        const delta = newSfLen - sf.length;
        const newPayload = new Uint8Array(newSfLen + restPayload.length);
        newPayload.set(newSf, 0);
        newPayload.set(restPayload, newSfLen);

        const newNodes = nodes.map((nd, idx) =>
            idx === 0 ? { ...nd, offset: 0, size: newSfLen } : { ...nd, offset: nd.offset + delta }
        );

        return packUnityFSUncompressed(parsed, newPayload, newNodes);
    }

    // -------------------------------------------------------------------------
    // 3c. Extra KR Translations Patcher for Excels/Langs TextAssets (ClassID 49)
    // -------------------------------------------------------------------------
    const LUA_XOR_KEY = textEncoder.encode('wrelupqezdfrqdsd');

    function xorLuaBytes(u8) {
        const out = new Uint8Array(u8.length);
        for (let i = 0; i < u8.length; i++) {
            out[i] = u8[i] ^ LUA_XOR_KEY[i & 15];
        }
        return out;
    }

    function escapeLuaStr(s, escapeSingleQuote) {
        let out = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/\n/g, '\\n');
        if (escapeSingleQuote) out = out.replace(/'/g, "\\'");
        return out;
    }

    function transformLuaTextAssetsInBundle(buf, transformFn) {
        let ctx;
        try {
            ctx = parseSerializedFileV22(buf, false);
        } catch (e) {
            return { buf, changedCount: 0 };
        }
        if (!ctx) return { buf, changedCount: 0 };
        const { parsed, nodes, sf, restPayload, dataOff, objs } = ctx;

        const sorted = objs.slice().sort((a, b) => a.byteStart - b.byteStart);
        const newChunks = [];
        let cursor = 0;
        let totalChanged = 0;

        for (let i = 0; i < sorted.length; i++) {
            const o = sorted[i];
            const objBytes = sf.subarray(dataOff + o.byteStart, dataOff + o.byteStart + o.byteSize);
            let outBytes = objBytes;

            if (o.classId === 49 && objBytes.length >= 8) {
                const odv = new DataView(objBytes.buffer, objBytes.byteOffset, objBytes.byteLength);
                const nlen = odv.getUint32(0, true);
                if (nlen > 0 && nlen < 200 && 4 + nlen <= objBytes.length) {
                    const tName = textDecoder.decode(objBytes.subarray(4, 4 + nlen));
                    const scriptOff = 4 + ((nlen + 3) & ~3);
                    const slen = odv.getUint32(scriptOff, true);
                    const encScript = objBytes.subarray(scriptOff + 4, scriptOff + 4 + slen);
                    const res = transformFn(tName, () => textDecoder.decode(xorLuaBytes(encScript)));
                    if (res && res.changed > 0 && typeof res.luaText === 'string') {
                        const newEnc = xorLuaBytes(textEncoder.encode(res.luaText));
                        const newPadded = (newEnc.length + 3) & ~3;
                        const oldPadded = (slen + 3) & ~3;
                        const tail = objBytes.subarray(scriptOff + 4 + oldPadded);
                        const rebuilt = new Uint8Array(scriptOff + 4 + newPadded + tail.length);
                        const rdv = new DataView(rebuilt.buffer);
                        rebuilt.set(objBytes.subarray(0, scriptOff), 0);
                        rdv.setUint32(scriptOff, newEnc.length, true);
                        rebuilt.set(newEnc, scriptOff + 4);
                        rebuilt.set(tail, scriptOff + 4 + newPadded);
                        outBytes = rebuilt;
                        totalChanged += res.changed;
                    }
                }
            }

            const alignedCursor = (cursor + 7) & ~7;
            if (alignedCursor > cursor) {
                newChunks.push(new Uint8Array(alignedCursor - cursor));
                cursor = alignedCursor;
            }
            o.newByteStart = cursor;
            o.newByteSize = outBytes.length;
            newChunks.push(outBytes);
            cursor += outBytes.length;
        }

        if (totalChanged === 0) return { buf, changedCount: 0 };

        const newSfLen = dataOff + cursor;
        const newSf = new Uint8Array(newSfLen);
        newSf.set(sf.subarray(0, dataOff), 0);
        let wp = dataOff;
        for (const ch of newChunks) {
            newSf.set(ch, wp);
            wp += ch.length;
        }

        const nsdv = new DataView(newSf.buffer);
        nsdv.setUint32(24, Math.floor(newSfLen / 4294967296), false);
        nsdv.setUint32(28, newSfLen >>> 0, false);
        for (const o of objs) {
            nsdv.setUint32(o.entryOff + 8, o.newByteStart >>> 0, true);
            nsdv.setUint32(o.entryOff + 12, Math.floor(o.newByteStart / 4294967296), true);
            nsdv.setUint32(o.entryOff + 16, o.newByteSize, true);
        }

        const delta = newSfLen - sf.length;
        const newPayload = new Uint8Array(newSfLen + restPayload.length);
        newPayload.set(newSf, 0);
        newPayload.set(restPayload, newSfLen);

        const newNodes = nodes.map((nd, idx) =>
            idx === 0 ? { ...nd, offset: 0, size: newSfLen } : { ...nd, offset: nd.offset + delta }
        );

        return { buf: packUnityFSUncompressed(parsed, newPayload, newNodes), changedCount: totalChanged };
    }

    function applyExtraTranslationsToLangBundle(buf, translations) {
        if (!translations || typeof translations !== 'object') return buf;
        const { buf: outBuf, changedCount } = transformLuaTextAssetsInBundle(buf, (tName, decodeLua) => {
            const dict = translations[tName];
            if (!dict) return null;
            let luaText = decodeLua();
            let changed = 0;
            for (const [srcStr, dstStr] of Object.entries(dict)) {
                const cand1 = '"' + escapeLuaStr(srcStr, true) + '"';
                const cand2 = '"' + escapeLuaStr(srcStr, false) + '"';
                const rep1 = '"' + escapeLuaStr(dstStr, true) + '"';
                if (luaText.includes(cand1)) {
                    luaText = luaText.replaceAll(cand1, rep1);
                    changed++;
                } else if (cand2 !== cand1 && luaText.includes(cand2)) {
                    luaText = luaText.replaceAll(cand2, '"' + escapeLuaStr(dstStr, false) + '"');
                    changed++;
                }
            }
            return changed > 0 ? { luaText, changed } : null;
        });
        if (changedCount > 0) {
            stats.extraTextReplaced += changedCount;
            console.log(TAG, `Applied extra translations: replaced ${changedCount} entries`);
        }
        return outBuf;
    }

    const NOTICE_BRIDGE_PREFIX = 'https://__majsoul_notice__.local/';
    const missingNoticesMap = new Map();
    rootWin.__krMissingNotices = [];

    async function getRemoteConfig() {
        if (!state.cache.configPromise) {
            state.cache.configPromise = (async () => {
                try {
                    const r = await originalFetch(DATA_BASE + 'config.json', { cache: 'no-store' });
                    if (r.ok) return await r.json();
                } catch (e) {}
                return {};
            })();
        }
        return state.cache.configPromise;
    }

    async function resolveNoticeReportUrl() {
        const cfg = rootWin.__MAJSOUL_KR_CONFIG__;
        if (cfg && typeof cfg.noticeReportUrl === 'string') return cfg.noticeReportUrl.trim();
        const remote = await getRemoteConfig();
        return remote && typeof remote.noticeReportUrl === 'string' ? remote.noticeReportUrl.trim() : '';
    }

    function captureMissingNoticeUrl(url) {
        try {
            const raw = new URL(url).searchParams.get('d');
            if (!raw) return;
            const item = JSON.parse(raw);
            if (!item || !item.hash || !item.title || missingNoticesMap.has(item.hash)) return;
            missingNoticesMap.set(item.hash, item);
            rootWin.__krMissingNotices.push(item);
            console.log(TAG, `Captured untranslated notice [${item.hash}]:`, item.title);

            resolveNoticeReportUrl().then((reportUrl) => {
                if (reportUrl && /^https:\/\//i.test(reportUrl)) {
                    originalFetch(reportUrl, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ title: item.title, content: item.content || '' })
                    }).catch(() => {});
                }
            }).catch(() => {});
        } catch (e) {}
    }

    function patchNoticeBundle(buf, notices) {
        const entries = [];
        if (notices && typeof notices === 'object') {
            for (const item of Object.values(notices)) {
                if (!item || !item.hash || !item.title || !item.content) continue;
                entries.push(
                    `["${escapeLuaStr(String(item.hash), false)}"]={t="${escapeLuaStr(String(item.title), false)}",c="${escapeLuaStr(String(item.content), false)}"}`
                );
            }
        }

        const hookLua =
            `\ndo local _krNotices={${entries.join(',')}}\n` +
            `local _krBase="${escapeLuaStr(NOTICES_DATA_BASE, false)}"\n` +
            `local _krCache={} local _krSent={} local _krMissing={} local _krRefreshing=false\n` +
            `local _krHex='0123456789abcdef'\n` +
            `local function _krHash(s) local h=0 for i=1,#s do h=(h*131+string.byte(s,i))%4294967296 end local o='' for _=1,8 do local d=h%16 o=string.sub(_krHex,d+1,d+1)..o h=math.floor(h/16) end return o end\n` +
            `local function _krEnc(s) return (string.gsub(s,'[^%w%-_%.~]',function(c) return string.format('%%%02X',string.byte(c)) end)) end\n` +
            `local function _krReport(h,B) if _krSent[h] or not LuaTools or not LuaTools.AsyncHttpsGetSprite then return end _krSent[h]=true pcall(function() local j=require('cjson').encode({hash=h,title=B.title or '',content=B.content or ''}) LuaTools.AsyncHttpsGetSprite('https://__majsoul_notice__.local/?d='.._krEnc(j),function() end) end) end\n` +
            `local function _krRerender() pcall(function() if UI_Notice.Inst and UI_Notice.noticeList then for _,it in ipairs(UI_Notice.noticeList) do if it and it.transform and it.transform.gameObject.activeSelf then UI_Notice.Inst:RenderLeft(it) end end if UI_Notice.Inst.curNoticeIndex and UI_Notice.Inst.curNoticeIndex>0 then UI_Notice.Inst:RenderRight(UI_Notice.Inst.curNoticeIndex) end end end) end\n` +
            `local function _krRefresh() if _krRefreshing or next(_krMissing)==nil or not LuaTools or not LuaTools.AsyncHttpsGet then return end _krRefreshing=true pcall(function() LuaTools.AsyncHttpsGet(_krBase..'index.json',function(body,err) if err~=nil or not body then _krRefreshing=false return end local ok,files=pcall(function() return require('cjson').decode(body) end) if not ok or type(files)~='table' then _krRefreshing=false return end local todo={} for _,fn in ipairs(files) do local h=string.match(tostring(fn),'^([0-9a-f]+)%.json$') if h and _krMissing[h] then table.insert(todo,{h=h,f=fn}) end end if #todo==0 then _krRefreshing=false return end local rem=#todo for _,t in ipairs(todo) do LuaTools.AsyncHttpsGet(_krBase..t.f,function(nb,ne) if ne==nil and nb then local ok2,item=pcall(function() return require('cjson').decode(nb) end) if ok2 and item and item.hash and item.title and item.content then _krNotices[item.hash]={t=item.title,c=item.content} _krMissing[item.hash]=nil _krCache={} end end rem=rem-1 if rem==0 then _krRefreshing=false _krRerender() end end) end end) end) end\n` +
            `local function _krLookup(B) if not B then return nil end local cached=_krCache[B] if cached~=nil then return cached or nil end local h=_krHash((B.title or '')..'\\n'..(B.content or '')) local tr=_krNotices[h] or false _krCache[B]=tr if not tr then _krMissing[h]=true _krReport(h,B) else _krMissing[h]=nil end return tr or nil end\n` +
            `local _origShow=UI_Notice.OnShow UI_Notice.OnShow=function(self,g) _krRefresh() return _origShow(self,g) end\n` +
            `local _origRL=UI_Notice.RenderLeft UI_Notice.RenderLeft=function(self,r) local res=_origRL(self,r) pcall(function() if r and UI_Notice.announcements then local tr=_krLookup(UI_Notice.announcements[r.index]) if tr and r.title then r.title.text=tr.t end end end) return res end\n` +
            `local _origRR=UI_Notice.RenderRight UI_Notice.RenderRight=function(self,A) local list=UI_Notice.announcements local orig=list and list[A] local tr=orig and _krLookup(orig) if tr then list[A]=setmetatable({title=tr.t,content=tr.c},{__index=orig}) local ok,res=pcall(_origRR,self,A) list[A]=orig if ok then return res end end return _origRR(self,A) end\nend\n`;

        const { buf: outBuf, changedCount } = transformLuaTextAssetsInBundle(buf, (tName, decodeLua) => {
            if (tName !== 'UI_Notice.lua') return null;
            const luaText = decodeLua();
            const retIdx = luaText.lastIndexOf('return UI_Notice');
            if (retIdx === -1) return null;
            const patched = luaText.slice(0, retIdx) + hookLua + luaText.slice(retIdx);
            return { luaText: patched, changed: Math.max(1, entries.length) };
        });
        if (changedCount > 0) {
            console.log(TAG, `Patched UI_Notice.lua with ${entries.length} translated notices`);
        }
        return outBuf;
    }

    function patchToolsBundle(buf) {
        // On JP server, only jp/* fonts (jp_gothic, jp_jiye, jp_haolong) are preloaded in LuaTools.LoadFont:
        //   - HYWenHei-75W -> jp/jp_jiye.ttf (Solmoe KimDaeGeon: KR server UI font)
        //   - SimHei / Arial (already jp/jp_gothic.ttf) & FitFont_NotoSansKR -> jp/jp_gothic.ttf (SimHei + NotoSansKR fallback)
        const toolsHookLua =
            `\ndo if Tools and Tools.originFontLocalizationMap and Tools.originFontLocalizationMap["HYWenHei-75W"] then ` +
            `Tools.originFontLocalizationMap["HYWenHei-75W"].jp="jp/jp_jiye.ttf" end ` +
            `local _origFontOfLoc=Tools and Tools.FontOfLocalization ` +
            `if _origFontOfLoc then Tools.FontOfLocalization=function(et,eu) ` +
            `if eu and (LangMgr.prefer_language==ELangStr.Kr or LangMgr.prefer_language==ELangStr.Jp) then return "jp/jp_gothic.ttf" end ` +
            `return _origFontOfLoc(et,eu) end end ` +
            `if Tools and Tools.FitFont_NotoSansKR then Tools.FitFont_NotoSansKR=function(gm) ` +
            `if gm and (LangMgr.prefer_language=='kr' or LangMgr.prefer_language=='jp') then local f=LuaTools.LoadFont('jp/jp_gothic.ttf') if f then gm.font=f end end end end end\n`;

        const { buf: outBuf, changedCount } = transformLuaTextAssetsInBundle(buf, (tName, decodeLua) => {
            if (tName === 'Tools.lua') {
                const luaText = decodeLua();
                const retIdx = luaText.lastIndexOf('return Tools');
                if (retIdx === -1) return null;
                return { luaText: luaText.slice(0, retIdx) + toolsHookLua + luaText.slice(retIdx), changed: 1 };
            }
            if (tName === 'UITool.lua') {
                const luaText = decodeLua();
                const needle = 'LangMgr.prefer_language==ELangStr.Kr';
                if (!luaText.includes(needle)) return null;
                return {
                    luaText: luaText.replaceAll(needle, '(LangMgr.prefer_language==ELangStr.Kr or LangMgr.prefer_language==ELangStr.Jp)'),
                    changed: 1
                };
            }
            return null;
        });
        if (changedCount > 0) {
            console.log(TAG, `Patched Tools.lua / UITool.lua for KR font routing (${changedCount} scripts)`);
        }
        return outBuf;
    }

    // -------------------------------------------------------------------------
    // 4. Parse JP & KR BundleInfoSO to Auto-Discover All Patch Targets
    // -------------------------------------------------------------------------
    const DEFAULT_DATA_BASE = 'https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/data/';

    function resolveDataBase() {
        try {
            const cfg = rootWin.__MAJSOUL_KR_CONFIG__;
            if (cfg && typeof cfg.dataBase === 'string' && cfg.dataBase) {
                return cfg.dataBase.endsWith('/') ? cfg.dataBase : cfg.dataBase + '/';
            }
            const gmInfo = typeof GM_info !== 'undefined'
                ? GM_info
                : (typeof GM !== 'undefined' && GM.info ? GM.info : null);
            const srcUrl = gmInfo && gmInfo.script && (gmInfo.script.downloadURL || gmInfo.script.updateURL);
            if (srcUrl && /^https?:\/\//i.test(srcUrl)) {
                return new URL('../data/', srcUrl).href;
            }
        } catch (e) {}
        return DEFAULT_DATA_BASE;
    }

    const DATA_BASE = resolveDataBase();
    const CHARACTERS_DATA_BASE = DATA_BASE + 'characters/';
    const UI_DATA_BASE = DATA_BASE + 'ui/';
    const NOTICES_DATA_BASE = DATA_BASE + 'notices/';

    const state = {
        ready: false,
        cdn:    { jp: null, kr: null },
        font:   { jpBundles: new Map(), krBundle: null, krNotoBundle: null, simHeiBundle: null },
        voice:  { jpBundle: null, krBundle: null },
        notice: { jpBundle: null },
        tools:  { jpBundle: null },
        visual: { jpToKrBundles: new Map() },
        text:   { jpBundles: new Set(), foldersWithKrMat: new Set() },
        cache:  { krManifestPromise: null, translationsPromise: null, noticesPromise: null, configPromise: null, fontBytes: new Map() }
    };

    const JP_FONT_TARGETS = {
        'MyAssets/fonts/jp/jp_gothic.ttf':     { label: 'jp_gothic.ttf',        role: 'simhei' },
        'MyAssets/fonts/jp/jp_jiye.ttf':       { label: 'jp_jiye.ttf',          role: 'kr'     },
        'MyAssets/fonts/jp/jp_haolong.otf':    { label: 'jp_haolong.otf',       role: 'kr'     },
        'MyAssets/fonts/common/haolong_0.otf': { label: 'common/haolong_0.otf', role: 'kr'     }
    };

    function findBytes(haystack, needle, startPos = 0) {
        outer: for (let i = startPos; i <= haystack.length - needle.length; i++) {
            for (let j = 0; j < needle.length; j++) {
                if (haystack[i + j] !== needle[j]) continue outer;
            }
            return i;
        }
        return -1;
    }

    function decodeBundleInfoSO(buf) {
        const parsed = unpackUnityFS(buf);
        const raw = parsed.payload;
        const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

        const marker = textEncoder.encode('shaders_');
        const idx = findBytes(raw, marker, 0);
        if (idx < 8) throw new Error('Could not locate bundle list in BundleInfoSO');

        let p = idx - 8;
        const bundleCount = dv.getUint32(p, true); p += 4;
        const bundles = new Array(bundleCount);
        for (let i = 0; i < bundleCount; i++) {
            const len = dv.getUint32(p, true); p += 4;
            const name = textDecoder.decode(raw.subarray(p, p + len));
            p += (len + 3) & ~3;
            p += 4;
            bundles[i] = name;
        }

        const assetCount = dv.getUint32(p, true); p += 4;
        const assets = new Array(assetCount);
        for (let i = 0; i < assetCount; i++) {
            const len = dv.getUint32(p, true); p += 4;
            const assetPath = textDecoder.decode(raw.subarray(p, p + len));
            p += (len + 3) & ~3;
            const bidx = dv.getUint32(p, true); p += 4;
            assets[i] = [assetPath, bidx];
        }
        return { bundles, assets };
    }

    function buildKrVisualMapping(jpInfo, krInfo) {
        const krPathToBundle = new Map();
        for (const [apath, bidx] of krInfo.assets) {
            krPathToBundle.set(apath.toLowerCase(), krInfo.bundles[bidx]);
        }

        const jpByBundle = new Map();
        for (const [apath, bidx] of jpInfo.assets) {
            const bn = jpInfo.bundles[bidx];
            let arr = jpByBundle.get(bn);
            if (!arr) { arr = []; jpByBundle.set(bn, arr); }
            arr.push(apath);
        }

        state.visual.jpToKrBundles.clear();
        for (const [jb, paths] of jpByBundle.entries()) {
            if (!paths.some(p => p.includes('/jp/') || p.includes('_jp_') || p.includes('_jp.'))) continue;
            if (paths.some(p => p.startsWith('LuaByte/') || p.startsWith('MyAssets/fonts/') || p.startsWith('MyAssets/docs/'))) continue;
            // Skip .prefab / .mat bundles whose external CAB- material/texture dependencies are not in JP's BundleInfoSO (prevents pink textures on yakuman/cut-in effects!)
            if (paths.some(p => p.endsWith('.prefab') || p.endsWith('.mat'))) continue;

            const krTargets = new Set();
            const pathMap = new Map();
            let allOk = true;

            for (const p of paths) {
                const pl = p.toLowerCase();
                // Prefer pure Korean server (/kr/) paths first!
                const candKr = pl.replaceAll('/jp/', '/kr/').replaceAll('_jp_', '_kr_').replaceAll('_jp.', '_kr.');
                if (candKr !== pl && krPathToBundle.has(candKr)) {
                    krTargets.add(krPathToBundle.get(candKr));
                    pathMap.set(candKr, pl);
                } else {
                    allOk = false;
                    break;
                }
            }

            if (allOk && krTargets.size === 1) {
                const krBundleName = krTargets.values().next().value;
                state.visual.jpToKrBundles.set(jb, { krBundleName, pathMap });
            }
        }
        console.log(TAG, `Visual bundle mapping ready: ${state.visual.jpToKrBundles.size} bundles`);
    }

    function parseBundleInfoSO(buf, url, fetchFn) {
        try {
            const jpInfo = decodeBundleInfoSO(buf);
            const { bundles, assets } = jpInfo;

            const bundleAssetSets = new Map(); // bidx -> Set(lowercase assetPath)

            for (const [assetPath, bidx] of assets) {
                if (assetPath === 'LuaByte/Lua/Excels/Langs/voice_sound_words_jp.lua.bytes') {
                    state.voice.jpBundle = bundles[bidx];
                } else if (assetPath === 'LuaByte/Lua/Excels/Langs/voice_sound_words_kr.lua.bytes') {
                    state.voice.krBundle = bundles[bidx];
                } else if (assetPath === 'LuaByte/Lua/UI/UI_Notice.lua.bytes') {
                    state.notice.jpBundle = bundles[bidx];
                } else if (assetPath === 'LuaByte/Lua/Tools.lua.bytes') {
                    state.tools.jpBundle = bundles[bidx];
                } else if (assetPath === 'MyAssets/fonts/kr/kr.ttf') {
                    state.font.krBundle = bundles[bidx];
                } else if (assetPath === 'MyAssets/fonts/kr/NotoSansKR.ttf') {
                    state.font.krNotoBundle = bundles[bidx];
                } else if (assetPath === 'MyAssets/fonts/common/SimHei.ttf') {
                    state.font.simHeiBundle = bundles[bidx];
                } else if (JP_FONT_TARGETS[assetPath]) {
                    state.font.jpBundles.set(bundles[bidx], JP_FONT_TARGETS[assetPath]);
                }

                let set = bundleAssetSets.get(bidx);
                if (!set) { set = new Set(); bundleAssetSets.set(bidx, set); }
                set.add(assetPath.toLowerCase());
            }

            // Detect ANY bundle containing (*_jp.<ext> + *_kr.<ext>) OR (<base>.<ext> + <base>_kr.<ext>)
            // and dynamically record folders that contain _kr.mat (so their /texture/ avoids double-swapping!)
            state.text.jpBundles.clear();
            state.text.foldersWithKrMat.clear();
            for (const [bidx, lows] of bundleAssetSets.entries()) {
                let matched = false;
                for (const p of lows) {
                    if (!p.includes('_kr.')) continue;
                    const jpPeer = p.replace('_kr.', '_jp.');
                    const basePeer = p.replace('_kr.', '.');
                    if (lows.has(jpPeer) || lows.has(basePeer)) {
                        matched = true;
                        if (p.endsWith('.mat') && p.includes('/material/')) {
                            state.text.foldersWithKrMat.add(p.slice(0, p.indexOf('/material/')));
                        }
                    }
                }
                if (matched) state.text.jpBundles.add(bundles[bidx]);
            }

            const slash = url.lastIndexOf('/');
            if (slash !== -1) {
                state.cdn.jp = url.slice(0, slash + 1);
                state.cdn.kr = state.cdn.jp.replace('/v4/jp/', '/v4/kr/');
            }
            state.ready = true;

            // Fetch official KR server (v4/kr) bundle_info_so.majset to map all ~297 pure Korean UI/Deco/Scene bundles!
            if (fetchFn && state.cdn.kr && state.cdn.kr !== state.cdn.jp) {
                state.cache.krManifestPromise = fetchFn(state.cdn.kr + 'bundle_info_so.majset', { cache: 'no-store' })
                    .then(r => {
                        if (!r.ok) throw new Error('KR BundleInfoSO HTTP ' + r.status);
                        return r.arrayBuffer();
                    })
                    .then(krBuf => {
                        const krInfo = decodeBundleInfoSO(krBuf);
                        buildKrVisualMapping(jpInfo, krInfo);
                    })
                    .catch(err => {
                        console.warn(TAG, 'Failed to load KR BundleInfoSO (UI images will stay JP):', err);
                    })
                    .finally(() => {
                        state.cache.krManifestPromise = null;
                    });
            }

            console.log(TAG, 'JP BundleInfoSO parsed!', {
                textBundles: state.text.jpBundles.size,
                fontJpBundles: state.font.jpBundles.size,
                fontKrBundle: state.font.krBundle,
                fontKrNotoBundle: state.font.krNotoBundle,
                toolsBundle: state.tools.jpBundle,
                voice: state.voice
            });
            return jpInfo;
        } catch (err) {
            console.error(TAG, 'Failed to parse BundleInfoSO:', err);
            return null;
        }
    }

    // -------------------------------------------------------------------------
    // 5. Patchers
    // -------------------------------------------------------------------------
    // (A) Swap JP <-> KR container paths inside a JP bundle (Excels/Langs, MyAssets/docs, 3D mjtable/scenes)
    //     Handles both "<base>_jp.<ext> <-> <base>_kr.<ext>" AND "<base>.<ext> <-> <base>_kr.<ext>" (e.g. chang.png, feng.png)!
    function patchInPlaceSwapBundle(buf) {
        let swapped = 0;
        const patched = retargetAssetBundleContainers(buf, (key, allKeys) => {
            // Case 1: *_jp.<ext> <-> *_kr.<ext>
            const jpMatch = key.match(/^(.*)_jp(\.[^/]+(?:\.bytes)?)$/);
            if (jpMatch) {
                const krKey = jpMatch[1] + '_kr' + jpMatch[2];
                if (allKeys.has(krKey)) { swapped++; return krKey; }
                return key;
            }
            const krMatch = key.match(/^(.*)_kr(\.[^/]+(?:\.bytes)?)$/);
            if (krMatch) {
                const jpKey = krMatch[1] + '_jp' + krMatch[2];
                if (allKeys.has(jpKey)) return jpKey;
                // Case 2: <base>.<ext> <-> <base>_kr.<ext> (when no _jp variant exists, e.g. chang.png, feng.png)
                const baseKey = krMatch[1] + krMatch[2];
                if (allKeys.has(baseKey)) { swapped++; return baseKey; }
                return key;
            }
            // Reverse of Case 2: <base>.<ext> -> <base>_kr.<ext>
            const dot = key.lastIndexOf('.');
            if (dot > key.lastIndexOf('/')) {
                const base = key.slice(0, dot);
                const ext = key.slice(dot);
                if (!allKeys.has(base + '_jp' + ext) && allKeys.has(base + '_kr' + ext)) {
                    return base + '_kr' + ext;
                }
            }
            return key;
        }, null);

        console.log(TAG, `Patched JP<->KR bundle: swapped ${swapped} assets!`);
        return patched;
    }

    // (B) Font bundle in-place m_FontData + metrics replacement (+ optional NotoSansKR fallback injection)
    function patchFontBundle(origFontBuf, fontBytes, label, role, fallbackRef, fontMetrics) {
        const patched = replaceFontDataInBundle(origFontBuf, fontBytes, fallbackRef, fontMetrics);
        console.log(TAG, `Patched font [${role}] -> ${label}`);
        return patched;
    }

    // (C) Voice subtitle bundle (voice_sound_words_jp -> voice_sound_words_kr from Bundle 7095)
    function patchVoiceSubtitleBundle(krSourceBuf) {
        const patched = retargetAssetBundleContainers(
            krSourceBuf,
            key => key === 'luabyte/lua/excels/langs/voice_sound_words_kr.lua.bytes'
                ? 'luabyte/lua/excels/langs/voice_sound_words_jp.lua.bytes'
                : key,
            'd'
        );
        console.log(TAG, 'Patched voice_sound_words_jp -> voice_sound_words_kr!');
        return patched;
    }

    // (D) Official KR (v4/kr) UI/Deco/Scene bundle retargeting
    function patchKrAssetBundle(krBuf, pathMap) {
        const patched = retargetAssetBundleContainers(
            krBuf,
            key => pathMap.get(key) || key,
            null
        );
        return patched;
    }

    // -------------------------------------------------------------------------
    // 6. Network Interception (window.fetch + XMLHttpRequest)
    // -------------------------------------------------------------------------
    let isAttached = false;
    let rawOriginalFetch = rootWin.fetch;
    let originalFetch = rawOriginalFetch.bind(rootWin);
    let originalXHR = null;
    let originalOpen = null;
    let originalSend = null;

    function getBundleNameFromUrl(urlStr) {
        if (!urlStr || typeof urlStr !== 'string') return null;
        if (!urlStr.includes('/resources/ab/')) return null;
        const clean = urlStr.split('?')[0];
        const slash = clean.lastIndexOf('/');
        return slash !== -1 ? clean.slice(slash + 1) : null;
    }

    function fetchCachedFontBundle(cacheKey, bundleName, transformTtf) {
        if (!state.cache.fontBytes.has(cacheKey)) {
            const p = (async () => {
                if (!bundleName) throw new Error('Missing font bundle for ' + cacheKey);
                const r = await originalFetch(state.cdn.jp + bundleName, { cache: 'no-store' });
                if (!r.ok) throw new Error(`HTTP ${r.status} for ${cacheKey}`);
                const data = extractFontBundleData(await r.arrayBuffer());
                if (transformTtf) data.ttfBytes = transformTtf(data.ttfBytes);
                return data;
            })();
            state.cache.fontBytes.set(cacheKey, p);
        }
        return state.cache.fontBytes.get(cacheKey);
    }

    async function getKrFontPayload(role) {
        // SimHei bundle is always fetched once: provides SimHei TTF + metrics AND NotoSansKR fallbackRef (no extra 3.22MB NotoSansKR download!)
        const simHeiPromise = fetchCachedFontBundle('simhei', state.font.simHeiBundle, null);
        if (role === 'simhei') {
            try {
                const sh = await simHeiPromise;
                return { fontBytes: sh.ttfBytes, fallbackRef: sh.firstFallbackRef, fontMetrics: sh.metrics };
            } catch (e) {
                console.warn(TAG, 'Official SimHei.ttf load failed, falling back to NotoSansKR:', e);
                const noto = await fetchCachedFontBundle('noto', state.font.krNotoBundle, null);
                return { fontBytes: noto.ttfBytes, fallbackRef: null, fontMetrics: null };
            }
        }
        const krPromise = fetchCachedFontBundle('kr', state.font.krBundle, stripEmptyGlyphsFromTtfCmap);
        try {
            const [kr, sh] = await Promise.all([krPromise, simHeiPromise.catch(() => null)]);
            return {
                fontBytes: kr.ttfBytes,
                fallbackRef: sh ? sh.firstFallbackRef : null,
                fontMetrics: kr.metrics
            };
        } catch (e) {
            console.warn(TAG, 'Official kr.ttf load failed, falling back to NotoSansKR:', e);
            const noto = await fetchCachedFontBundle('noto', state.font.krNotoBundle, null);
            return { fontBytes: noto.ttfBytes, fallbackRef: null, fontMetrics: null };
        }
    }

    function makeBinaryResponse(u8, templateResp) {
        const headers = new Headers(templateResp ? templateResp.headers : undefined);
        headers.set('content-type', 'application/octet-stream');
        headers.set('content-length', String(u8.byteLength));
        headers.delete('content-encoding');
        return new Response(u8, { status: 200, statusText: 'OK', headers });
    }

    async function getExtraTranslations() {
        if (!state.cache.translationsPromise) {
            state.cache.translationsPromise = (async () => {
                const combined = {};
                const sources = [
                    { name: 'characters', base: CHARACTERS_DATA_BASE },
                    { name: 'ui', base: UI_DATA_BASE }
                ];
                await Promise.all(sources.map(async ({ name, base }) => {
                    try {
                        const idxResp = await originalFetch(base + 'index.json', { cache: 'no-store' });
                        if (!idxResp.ok) throw new Error('index.json HTTP ' + idxResp.status);
                        const indexMap = await idxResp.json();
                        await Promise.all(Object.entries(indexMap).map(async ([luaName, jsonFile]) => {
                            try {
                                const r = await originalFetch(base + jsonFile, { cache: 'no-store' });
                                if (r.ok) {
                                    const dict = await r.json();
                                    combined[luaName] = Object.assign(combined[luaName] || {}, dict);
                                }
                            } catch (e) {
                                console.warn(TAG, `Failed to load ${name}/${jsonFile}:`, e);
                            }
                        }));
                    } catch (err) {
                        console.warn(TAG, `Optional data/${name}/ not loaded (skipping extra patch):`, err);
                    }
                }));
                return Object.keys(combined).length ? combined : null;
            })();
        }
        return state.cache.translationsPromise;
    }

    async function getNotices() {
        if (!state.cache.noticesPromise) {
            state.cache.noticesPromise = (async () => {
                try {
                    const idxResp = await originalFetch(NOTICES_DATA_BASE + 'index.json', { cache: 'no-store' });
                    if (!idxResp.ok) throw new Error('index.json HTTP ' + idxResp.status);
                    const files = await idxResp.json();
                    if (!Array.isArray(files) || !files.length) return null;
                    const combined = {};
                    await Promise.all(files.map(async (jsonFile) => {
                        try {
                            const r = await originalFetch(NOTICES_DATA_BASE + jsonFile, { cache: 'no-store' });
                            if (r.ok) {
                                const item = await r.json();
                                if (item && item.hash) combined[String(item.hash)] = item;
                            }
                        } catch (e) {
                            console.warn(TAG, `Failed to load notice ${jsonFile}:`, e);
                        }
                    }));
                    return Object.keys(combined).length ? combined : null;
                } catch (err) {
                    console.warn(TAG, 'Optional data/notices/ not loaded (skipping notice patch):', err);
                    return null;
                }
            })();
        }
        return state.cache.noticesPromise;
    }

    async function maybePatchBundle(url, bundleName) {
        // 1) JP & Common Fonts -> Official KR kr.ttf (Solmoe KimDaeGeon, empty cmap stripped + metrics + NotoSansKR fallback) / SimHei.ttf
        if (state.font.jpBundles.has(bundleName)) {
            const target = state.font.jpBundles.get(bundleName);
            const [origResp, { fontBytes, fallbackRef, fontMetrics }] = await Promise.all([
                originalFetch(url, { cache: 'no-store' }),
                getKrFontPayload(target.role)
            ]);
            const out = patchFontBundle(await origResp.arrayBuffer(), fontBytes, target.label, target.role, fallbackRef, fontMetrics);
            stats.fontsPatched++;
            return out;
        }

        // 1b) Tools.lua / UITool.lua -> Route HYWenHei-75W to jp_jiye (kr.ttf) & FitFont_NotoSansKR to jp_gothic (SimHei + NotoSansKR fallback)
        if (bundleName === state.tools.jpBundle) {
            const resp = await originalFetch(url, { cache: 'no-store' });
            return patchToolsBundle(await resp.arrayBuffer());
        }

        // 2) Voice subtitles (voice_sound_words_jp -> voice_sound_words_kr + optional data/translations/ for collab voices!)
        if (bundleName === state.voice.jpBundle && state.voice.krBundle) {
            const [resp, extraTranslations] = await Promise.all([
                originalFetch(state.cdn.jp + state.voice.krBundle, { cache: 'no-store' }),
                getExtraTranslations()
            ]);
            if (!resp.ok) throw new Error('Failed to fetch voice KR source: ' + resp.status);
            let out = patchVoiceSubtitleBundle(await resp.arrayBuffer());
            if (extraTranslations) {
                try {
                    out = applyExtraTranslationsToLangBundle(out, extraTranslations);
                } catch (e) {
                    console.warn(TAG, 'Extra voice translations apply skipped:', e);
                }
            }
            stats.voicePatched++;
            return out;
        }

        // 3) Official KR server (v4/kr) UI / Deco / Scene / ExtendRes bundles
        if (state.visual.jpToKrBundles.has(bundleName)) {
            const { krBundleName, pathMap } = state.visual.jpToKrBundles.get(bundleName);
            const resp = await originalFetch(state.cdn.kr + krBundleName, { cache: 'no-store' });
            if (!resp.ok) throw new Error('Failed to fetch KR visual bundle: ' + resp.status);
            const patched = patchKrAssetBundle(await resp.arrayBuffer(), pathMap);
            stats.visualsPatched++;
            console.log(TAG, `Patched KR visual bundle (${pathMap.size} assets):`, Array.from(pathMap.values())[0]);
            return patched;
        }

        // 4) In-place JP<->KR swap (Excels/Langs + MyAssets/docs + 3D mjtable/scenes) + optional data/translations/
        if (state.text.jpBundles.has(bundleName)) {
            const [resp, extraTranslations] = await Promise.all([
                originalFetch(url, { cache: 'no-store' }),
                getExtraTranslations()
            ]);
            let out = patchInPlaceSwapBundle(await resp.arrayBuffer());
            if (extraTranslations) {
                try {
                    out = applyExtraTranslationsToLangBundle(out, extraTranslations);
                } catch (e) {
                    console.warn(TAG, 'Extra translations apply skipped:', e);
                }
            }
            stats.langDocsPatched++;
            return out;
        }

        // 5) In-game Notice UI (UI_Notice.lua) -> optional data/notices/ with hash-verified fallback
        if (bundleName === state.notice.jpBundle) {
            const [resp, notices] = await Promise.all([
                originalFetch(url, { cache: 'no-store' }),
                getNotices()
            ]);
            const rawBuf = await resp.arrayBuffer();
            const out = patchNoticeBundle(rawBuf, notices || {});
            stats.noticesPatched++;
            return out;
        }

        return null;
    }

    function isKnownPatchTarget(bundleName) {
        return state.font.jpBundles.has(bundleName) ||
            bundleName === state.tools.jpBundle ||
            bundleName === state.voice.jpBundle ||
            bundleName === state.notice.jpBundle ||
            state.visual.jpToKrBundles.has(bundleName) ||
            state.text.jpBundles.has(bundleName);
    }

    async function patchedFetch(input, init) {
        const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        if (url.startsWith(NOTICE_BRIDGE_PREFIX)) {
            captureMissingNoticeUrl(url);
            return new Response(new Uint8Array(0), { status: 200, statusText: 'OK' });
        }
        if (url.startsWith(NOTICES_DATA_BASE)) {
            return originalFetch(url, { cache: 'no-store' });
        }
        const bundleName = getBundleNameFromUrl(url);

        if (bundleName === 'bundle_info_so.majset' && url.includes('/v4/jp/')) {
            const resp = await originalFetch(input, init);
            try {
                const cloneBuf = await resp.clone().arrayBuffer();
                parseBundleInfoSO(cloneBuf, url, originalFetch);
                if (state.cache.krManifestPromise) await state.cache.krManifestPromise;
            } catch (e) {
                console.error(TAG, 'BundleInfoSO intercept error:', e);
            }
            return resp;
        }

        if (state.ready && bundleName && url.includes('/v4/jp/')) {
            if (state.cache.krManifestPromise) await state.cache.krManifestPromise;
            if (isKnownPatchTarget(bundleName)) {
                try {
                    const patched = await maybePatchBundle(url, bundleName);
                    if (patched) return makeBinaryResponse(patched, null);
                } catch (e) {
                    stats.fallbacks++;
                    console.error(TAG, `Patch failed for ${bundleName}, falling back:`, e);
                }
            }
        }

        return originalFetch(input, init);
    }

    function patchedXhrOpen(method, url, ...rest) {
        this.__krPatchUrl = typeof url === 'string' ? url : String(url || '');
        return originalOpen.call(this, method, url, ...rest);
    }

    function patchedXhrSend(body) {
        const url = this.__krPatchUrl || '';
        if (url.startsWith(NOTICE_BRIDGE_PREFIX)) {
            captureMissingNoticeUrl(url);
            const xhr = this;
            setTimeout(() => {
                Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
                Object.defineProperty(xhr, 'status', { value: 200, configurable: true });
                Object.defineProperty(xhr, 'response', { value: new ArrayBuffer(0), configurable: true });
                if (typeof xhr.onreadystatechange === 'function') xhr.onreadystatechange();
                if (typeof xhr.onload === 'function') xhr.onload();
                if (typeof xhr.onloadend === 'function') xhr.onloadend();
            }, 0);
            return;
        }
        if (url.startsWith(NOTICES_DATA_BASE)) {
            const xhr = this;
            (async () => {
                try {
                    const resp = await originalFetch(url, { cache: 'no-store' });
                    const isBuf = xhr.responseType === 'arraybuffer';
                    const data = isBuf ? await resp.arrayBuffer() : await resp.text();
                    Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
                    Object.defineProperty(xhr, 'status', { value: resp.status, configurable: true });
                    Object.defineProperty(xhr, 'statusText', { value: resp.statusText, configurable: true });
                    Object.defineProperty(xhr, 'response', { value: data, configurable: true });
                    if (!isBuf) Object.defineProperty(xhr, 'responseText', { value: data, configurable: true });
                    Object.defineProperty(xhr, 'responseURL', { value: url, configurable: true });
                    if (typeof xhr.onreadystatechange === 'function') xhr.onreadystatechange();
                    xhr.dispatchEvent(new Event('readystatechange'));
                    if (typeof xhr.onload === 'function') xhr.onload();
                    xhr.dispatchEvent(new ProgressEvent('load'));
                    if (typeof xhr.onloadend === 'function') xhr.onloadend();
                    xhr.dispatchEvent(new ProgressEvent('loadend'));
                } catch (e) {
                    Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
                    Object.defineProperty(xhr, 'status', { value: 0, configurable: true });
                    if (typeof xhr.onerror === 'function') xhr.onerror(e);
                    xhr.dispatchEvent(new ProgressEvent('error'));
                    if (typeof xhr.onloadend === 'function') xhr.onloadend();
                    xhr.dispatchEvent(new ProgressEvent('loadend'));
                }
            })();
            return;
        }
        const bundleName = getBundleNameFromUrl(url);

        if (bundleName === 'bundle_info_so.majset' && url.includes('/v4/jp/')) {
            this.addEventListener('load', () => {
                if (this.status === 200 && this.response instanceof ArrayBuffer) {
                    parseBundleInfoSO(this.response.slice(0), url, originalFetch);
                }
            });
            return originalSend.call(this, body);
        }

        if (state.ready && bundleName && url.includes('/v4/jp/')) {
            // Fast-path: if KR manifest is already done and this bundle doesn't need patching, pass straight through
            if (!state.cache.krManifestPromise && !isKnownPatchTarget(bundleName)) {
                return originalSend.call(this, body);
            }
            const xhr = this;
            (async () => {
                try {
                    if (state.cache.krManifestPromise) await state.cache.krManifestPromise;
                    if (!isKnownPatchTarget(bundleName)) {
                        originalSend.call(xhr, body);
                        return;
                    }
                    const patched = await maybePatchBundle(url, bundleName);
                    if (!patched) { originalSend.call(xhr, body); return; }
                    const ab = patched.buffer.slice(patched.byteOffset, patched.byteOffset + patched.byteLength);
                    Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
                    Object.defineProperty(xhr, 'status', { value: 200, configurable: true });
                    Object.defineProperty(xhr, 'statusText', { value: 'OK', configurable: true });
                    Object.defineProperty(xhr, 'response', { value: ab, configurable: true });
                    Object.defineProperty(xhr, 'responseURL', { value: url, configurable: true });
                    if (typeof xhr.onreadystatechange === 'function') xhr.onreadystatechange();
                    xhr.dispatchEvent(new Event('readystatechange'));
                    if (typeof xhr.onload === 'function') xhr.onload();
                    xhr.dispatchEvent(new ProgressEvent('load', { loaded: ab.byteLength, total: ab.byteLength, lengthComputable: true }));
                    if (typeof xhr.onloadend === 'function') xhr.onloadend();
                    xhr.dispatchEvent(new ProgressEvent('loadend', { loaded: ab.byteLength, total: ab.byteLength, lengthComputable: true }));
                } catch (e) {
                    stats.fallbacks++;
                    console.error(TAG, 'XHR patch failed, falling back:', e);
                    originalSend.call(xhr, body);
                }
            })();
            return;
        }

        return originalSend.call(this, body);
    }

    function attach() {
        if (isAttached) return;
        rawOriginalFetch = rootWin.fetch;
        originalFetch = rawOriginalFetch.bind(rootWin);
        rootWin.fetch = patchedFetch;

        if (rootWin.XMLHttpRequest && rootWin.XMLHttpRequest.prototype) {
            originalXHR = rootWin.XMLHttpRequest;
            originalOpen = originalXHR.prototype.open;
            originalSend = originalXHR.prototype.send;
            originalXHR.prototype.open = patchedXhrOpen;
            originalXHR.prototype.send = patchedXhrSend;
        }

        rootWin.__krPatchStats = stats;
        rootWin.__krPatchRuntime = runtime;
        isAttached = true;
    }

    function detach() {
        if (!isAttached) return;
        rootWin.fetch = rawOriginalFetch;
        if (originalXHR && originalXHR.prototype) {
            if (originalOpen) originalXHR.prototype.open = originalOpen;
            if (originalSend) originalXHR.prototype.send = originalSend;
        }
        if (rootWin.__krPatchRuntime === runtime) {
            delete rootWin.__krPatchRuntime;
        }
        isAttached = false;
    }

    const runtime = {
        source,
        version,
        attach,
        detach
    };

    runtime.attach();

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            lz4Decompress,
            unpackUnityFS,
            packUnityFSUncompressed,
            parseSerializedFileV22,
            retargetAssetBundleContainers,
            extractTtfFromFontBundle,
            extractFontBundleData,
            stripEmptyGlyphsFromTtfCmap,
            replaceFontDataInBundle,
            applyExtraTranslationsToLangBundle,
            patchToolsBundle,
            decodeBundleInfoSO,
            buildKrVisualMapping,
            parseBundleInfoSO,
            patchInPlaceSwapBundle,
            patchFontBundle,
            patchVoiceSubtitleBundle,
            patchKrAssetBundle,
            state,
            runtime
        };
    }

    console.log(TAG, `Initialized v${stats.version} (${source})`);
})();

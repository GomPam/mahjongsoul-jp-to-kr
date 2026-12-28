import { readCStr } from '../shared/binary.js';
import { unpackUnityFS, packUnityFSUncompressed } from './unityfs.js';

export function parseSerializedFileV22(buf, parseExternals = false) {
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

/**
 * Shared SerializedFile v22 object-data rebuilder & UnityFS repacker.
 * Eliminates duplicated 8-byte alignment, 64-bit size header patching,
 * object-table offset updates, and multi-node (.resS) shifting.
 */
export function rebuildSerializedFileV22(ctx, transformObject, options = {}) {
    const { parsed, nodes, sf, restPayload, dataOff, objs } = ctx;
    const headerBytes = options.headerBytes || sf.subarray(0, dataOff);
    const newDataOff = options.newDataOff !== undefined ? options.newDataOff : dataOff;
    const objectSwaps = options.objectSwaps || null;
    const cabMutateSuffix = options.cabMutateSuffix || null;

    const sorted = objs.slice().sort((a, b) => a.byteStart - b.byteStart);
    const newChunks = [];
    const layout = new Map();
    let cursor = 0;

    for (let i = 0; i < sorted.length; i++) {
        const o = sorted[i];
        const origBytes = sf.subarray(dataOff + o.byteStart, dataOff + o.byteStart + o.byteSize);
        const outBytes = transformObject ? (transformObject(o, origBytes) || origBytes) : origBytes;

        const alignedCursor = (cursor + 7) & ~7;
        if (alignedCursor > cursor) {
            newChunks.push(new Uint8Array(alignedCursor - cursor));
            cursor = alignedCursor;
        }
        layout.set(o, { byteStart: cursor, byteSize: outBytes.length });
        newChunks.push(outBytes);
        cursor += outBytes.length;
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
        const pos = layout.get(o);
        nsdv.setUint32(o.entryOff + 8, pos.byteStart >>> 0, true);
        nsdv.setUint32(o.entryOff + 12, Math.floor(pos.byteStart / 4294967296), true);
        nsdv.setUint32(o.entryOff + 16, pos.byteSize, true);
    }

    if (objectSwaps && objectSwaps.length) {
        for (const [o1, o2] of objectSwaps) {
            const tmp = newSf.slice(o1.entryOff + 8, o1.entryOff + 20);
            newSf.set(newSf.subarray(o2.entryOff + 8, o2.entryOff + 20), o1.entryOff + 8);
            newSf.set(tmp, o2.entryOff + 8);
        }
    }

    const delta = newSfLen - sf.length;
    const newPayload = new Uint8Array(newSfLen + restPayload.length);
    newPayload.set(newSf, 0);
    newPayload.set(restPayload, newSfLen);

    const newNodes = nodes.map((nd, idx) => {
        let name = nd.name;
        if (cabMutateSuffix && name.startsWith('CAB-') && name.length >= 36) {
            const last = name[35];
            const nextChar = last === cabMutateSuffix ? '0' : cabMutateSuffix;
            name = name.slice(0, 35) + nextChar + name.slice(36);
        }
        if (idx === 0) {
            return { ...nd, name, offset: 0, size: newSfLen };
        }
        return { ...nd, name, offset: nd.offset + delta };
    });

    return packUnityFSUncompressed(parsed, newPayload, newNodes);
}

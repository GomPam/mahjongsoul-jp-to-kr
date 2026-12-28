import { readCStr, textEncoder } from '../shared/binary.js';
import { lz4Decompress } from './lz4.js';

export function unpackUnityFS(buf) {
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

export function packUnityFSUncompressed(parsed, newPayload, newNodes) {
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

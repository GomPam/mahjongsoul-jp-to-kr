import { packUnityFSUncompressed } from '../src/unity/unityfs.js';

export function buildSyntheticSfV22Bundle(objects, cabName = 'CAB-0123456789abcdef0123456789abcdef', extraNodePayload = null) {
    const enc = new TextEncoder();
    const uVer = enc.encode('2021.3.0f1\0');
    const uniqueTypes = [...new Set(objects.map(o => o.classId))];
    let metaLen = uVer.length + 4 + 1 + 4;
    for (const cid of uniqueTypes) {
        metaLen += 4 + 3 + (cid === 114 ? 16 : 0) + 16;
    }
    metaLen += 4;
    const objTableStartInMeta = (metaLen + 3) & ~3;
    metaLen = objTableStartInMeta + objects.length * 24 + 4 + 4;

    const dataOff = (48 + metaLen + 15) & ~15;

    let dataCursor = 0;
    const objLayouts = objects.map((o) => {
        const aligned = (dataCursor + 7) & ~7;
        dataCursor = aligned + o.bytes.length;
        return { byteStart: aligned, byteSize: o.bytes.length };
    });

    const sfLen = dataOff + dataCursor;
    const sf = new Uint8Array(sfLen);
    const dv = new DataView(sf.buffer);

    dv.setUint32(8, 22, false);
    dv.setUint32(20, metaLen, false);
    dv.setUint32(24, Math.floor(sfLen / 4294967296), false);
    dv.setUint32(28, sfLen >>> 0, false);
    dv.setUint32(32, Math.floor(dataOff / 4294967296), false);
    dv.setUint32(36, dataOff >>> 0, false);

    let p = 48;
    sf.set(uVer, p); p += uVer.length;
    p += 4;
    sf[p] = 0; p += 1;

    dv.setUint32(p, uniqueTypes.length, true); p += 4;
    for (const cid of uniqueTypes) {
        dv.setInt32(p, cid, true); p += 4;
        p += 3;
        if (cid === 114) p += 16;
        p += 16;
    }

    dv.setUint32(p, objects.length, true); p += 4;
    p = (p + 3) & ~3;

    for (let i = 0; i < objects.length; i++) {
        const o = objects[i];
        const lay = objLayouts[i];
        const typeIdx = uniqueTypes.indexOf(o.classId);
        dv.setUint32(p, i + 1, true);
        dv.setUint32(p + 4, 0, true);
        dv.setUint32(p + 8, lay.byteStart >>> 0, true);
        dv.setUint32(p + 12, Math.floor(lay.byteStart / 4294967296), true);
        dv.setUint32(p + 16, lay.byteSize, true);
        dv.setUint32(p + 20, typeIdx, true);
        p += 24;
    }

    dv.setUint32(p, 0, true); p += 4;
    dv.setUint32(p, 0, true); p += 4;

    for (let i = 0; i < objects.length; i++) {
        sf.set(objects[i].bytes, dataOff + objLayouts[i].byteStart);
    }

    const nodes = [{ offset: 0, size: sf.length, flags: 4, name: cabName }];
    let payload = sf;
    if (extraNodePayload) {
        payload = new Uint8Array(sf.length + extraNodePayload.length);
        payload.set(sf, 0);
        payload.set(extraNodePayload, sf.length);
        nodes.push({ offset: sf.length, size: extraNodePayload.length, flags: 0, name: cabName + '.resS' });
    }

    const parsedStub = { sig: 'UnityFS', ver: 7, uVer: '5.x.x', uRev: '2021.3.0f1' };
    return packUnityFSUncompressed(parsedStub, payload, nodes);
}

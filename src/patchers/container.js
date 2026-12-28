import { TAG, textDecoder, textEncoder } from '../shared/binary.js';
import { parseSerializedFileV22, rebuildSerializedFileV22 } from '../unity/serialized-file.js';

export function retargetAssetBundleContainers(buf, mapFn, cabMutateSuffix, foldersWithKrMat) {
    const ctx = parseSerializedFileV22(buf, false);
    if (!ctx) return buf;
    const { sf, dv, dataOff, objs } = ctx;
    const abObj = objs.find(o => o.classId === 142);

    if (!abObj) {
        throw new Error('AssetBundle (142) object not found in SerializedFile');
    }

    const abAbsStart = dataOff + abObj.byteStart;
    const abBytes = sf.subarray(abAbsStart, abAbsStart + abObj.byteSize);
    const abdv = new DataView(abBytes.buffer, abBytes.byteOffset, abBytes.byteLength);

    let ap = 0;
    const nameLen = abdv.getUint32(ap, true); ap += 4;
    ap += (nameLen + 3) & ~3;
    const preloadCnt = abdv.getUint32(ap, true); ap += 4;
    ap += preloadCnt * 12;

    const containerStart = ap;
    const containerCnt = abdv.getUint32(ap, true); ap += 4;
    const rawEntries = [];
    for (let i = 0; i < containerCnt; i++) {
        const klen = abdv.getUint32(ap, true); ap += 4;
        const key = textDecoder.decode(abBytes.subarray(ap, ap + klen));
        ap += (klen + 3) & ~3;
        const assetInfo = abBytes.subarray(ap, ap + 20);
        ap += 20;
        rawEntries.push({ key, assetInfo });
    }
    const abTail = abBytes.subarray(ap);
    const allKeys = new Set(rawEntries.map(e => e.key));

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

    const matObjectSwaps = [];
    const matSwappedPairs = new Set();
    const entries = [];
    let changed = 0;
    for (const e of rawEntries) {
        let newKey = mapFn(e.key, allKeys);
        const isMat = e.key.endsWith('.mat');
        const texFolder = e.key.includes('/texture/') ? e.key.slice(0, e.key.indexOf('/texture/')) : '';
        const hasSiblingKrMat = texFolder && foldersWithKrMat && foldersWithKrMat.has(texFolder);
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
                newKey = e.key;
                changed++;
            }
        }
        if (newKey !== e.key) changed++;
        entries.push({ keyBytes: textEncoder.encode(newKey), assetInfo: e.assetInfo });
    }

    if (changed === 0 && !cabMutateSuffix) {
        return buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    }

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

    return rebuildSerializedFileV22(
        ctx,
        (o, origBytes) => (o === abObj ? newAb : origBytes),
        { objectSwaps: matObjectSwaps, cabMutateSuffix }
    );
}

export function patchInPlaceSwapBundle(buf, foldersWithKrMat) {
    let swapped = 0;
    const patched = retargetAssetBundleContainers(buf, (key, allKeys) => {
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
            const baseKey = krMatch[1] + krMatch[2];
            if (allKeys.has(baseKey)) { swapped++; return baseKey; }
            return key;
        }
        const dot = key.lastIndexOf('.');
        if (dot > key.lastIndexOf('/')) {
            const base = key.slice(0, dot);
            const ext = key.slice(dot);
            if (!allKeys.has(base + '_jp' + ext) && allKeys.has(base + '_kr' + ext)) {
                return base + '_kr' + ext;
            }
        }
        return key;
    }, null, foldersWithKrMat);

    console.log(TAG, `Patched JP<->KR bundle: swapped ${swapped} assets!`);
    return patched;
}

export function patchVoiceSubtitleBundle(krSourceBuf) {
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

export function patchKrAssetBundle(krBuf, pathMap) {
    return retargetAssetBundleContainers(
        krBuf,
        key => pathMap.get(key) || key,
        null
    );
}

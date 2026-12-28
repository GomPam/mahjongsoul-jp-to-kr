import { TAG, findBytes, textDecoder, textEncoder } from '../shared/binary.js';
import { unpackUnityFS } from './unityfs.js';

export function decodeBundleInfoSO(buf) {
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

export function buildKrVisualMapping(jpInfo, krInfo, visualMap) {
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

    visualMap.clear();
    for (const [jb, paths] of jpByBundle.entries()) {
        if (!paths.some(p => p.includes('/jp/') || p.includes('_jp_') || p.includes('_jp.'))) continue;
        if (paths.some(p => p.startsWith('LuaByte/') || p.startsWith('MyAssets/fonts/') || p.startsWith('MyAssets/docs/'))) continue;
        // Skip .prefab / .mat bundles whose external CAB- dependencies are not in JP's BundleInfoSO
        if (paths.some(p => p.endsWith('.prefab') || p.endsWith('.mat'))) continue;

        const krTargets = new Set();
        const pathMap = new Map();
        let allOk = true;

        for (const p of paths) {
            const pl = p.toLowerCase();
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
            visualMap.set(jb, { krBundleName, pathMap });
        }
    }
    console.log(TAG, `Visual bundle mapping ready: ${visualMap.size} bundles`);
}

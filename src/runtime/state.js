import { TAG } from '../shared/binary.js';

export const DEFAULT_DATA_BASE = 'https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/data/';

export const JP_FONT_TARGETS = {
    'MyAssets/fonts/jp/jp_gothic.ttf':     { label: 'jp_gothic.ttf',        role: 'simhei' },
    'MyAssets/fonts/jp/jp_jiye.ttf':       { label: 'jp_jiye.ttf',          role: 'kr'     },
    'MyAssets/fonts/jp/jp_haolong.otf':    { label: 'jp_haolong.otf',       role: 'kr'     },
    'MyAssets/fonts/common/haolong_0.otf': { label: 'common/haolong_0.otf', role: 'kr'     }
};

export function getGmInfo() {
    if (typeof GM_info !== 'undefined') return GM_info;
    if (typeof GM !== 'undefined' && GM && GM.info) return GM.info;
    return null;
}

export function resolveDataBase(rootWin) {
    try {
        const cfg = rootWin && rootWin.__MAJSOUL_KR_CONFIG__;
        if (cfg && typeof cfg.dataBase === 'string' && cfg.dataBase) {
            return cfg.dataBase.endsWith('/') ? cfg.dataBase : cfg.dataBase + '/';
        }
        const gmInfo = getGmInfo();
        const srcUrl = gmInfo && gmInfo.script && (gmInfo.script.downloadURL || gmInfo.script.updateURL);
        if (srcUrl && /^https?:\/\//i.test(srcUrl)) {
            return new URL('../data/', srcUrl).href;
        }
    } catch (e) {
        console.debug(TAG, 'Failed to resolve dataBase, using default:', e);
    }
    return DEFAULT_DATA_BASE;
}

export function createStats(version, source = 'userscript') {
    return {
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
}

export function createState() {
    return {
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
}

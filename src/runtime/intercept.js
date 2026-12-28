import { TAG } from '../shared/binary.js';
import { decodeBundleInfoSO, buildKrVisualMapping } from '../unity/bundle-info.js';
import { patchInPlaceSwapBundle, patchVoiceSubtitleBundle, patchKrAssetBundle } from '../patchers/container.js';
import { extractFontBundleData, stripEmptyGlyphsFromTtfCmap, patchFontBundle } from '../patchers/font.js';
import { applyExtraTranslationsToLangBundle, patchNoticeBundle, patchToolsBundle } from '../patchers/lua.js';
import { JP_FONT_TARGETS } from './state.js';
import { NOTICE_BRIDGE_PREFIX, createNoticeBridge } from './notice-bridge.js';

/**
 * Completes a synthetic XMLHttpRequest response cleanly.
 * Uses dispatchEvent() only (browsers automatically invoke matching on* handlers),
 * avoiding duplicate callback invocations.
 */
export function completeSyntheticXhr(xhr, { status = 200, statusText = 'OK', data, url, isBuf = false, progressSize }) {
    Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
    Object.defineProperty(xhr, 'status', { value: status, configurable: true });
    Object.defineProperty(xhr, 'statusText', { value: statusText, configurable: true });
    Object.defineProperty(xhr, 'response', { value: data, configurable: true });
    if (!isBuf && typeof data === 'string') {
        Object.defineProperty(xhr, 'responseText', { value: data, configurable: true });
    }
    if (url !== undefined) {
        Object.defineProperty(xhr, 'responseURL', { value: url, configurable: true });
    }
    xhr.dispatchEvent(new Event('readystatechange'));
    const ProgEvent = typeof ProgressEvent !== 'undefined' ? ProgressEvent : Event;
    const progInit = typeof progressSize === 'number'
        ? { loaded: progressSize, total: progressSize, lengthComputable: true }
        : undefined;
    xhr.dispatchEvent(new ProgEvent('load', progInit));
    xhr.dispatchEvent(new ProgEvent('loadend', progInit));
}

export function failSyntheticXhr(xhr) {
    Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
    Object.defineProperty(xhr, 'status', { value: 0, configurable: true });
    const ProgEvent = typeof ProgressEvent !== 'undefined' ? ProgressEvent : Event;
    xhr.dispatchEvent(new ProgEvent('error'));
    xhr.dispatchEvent(new ProgEvent('loadend'));
}

export function getBundleNameFromUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return null;
    if (!urlStr.includes('/resources/ab/')) return null;
    const clean = urlStr.split('?')[0];
    const slash = clean.lastIndexOf('/');
    return slash !== -1 ? clean.slice(slash + 1) : null;
}

export function createInterceptor({ rootWin, state, stats, dataBase, consent }) {
    const charactersDataBase = dataBase + 'characters/';
    const uiDataBase = dataBase + 'ui/';
    const noticesDataBase = dataBase + 'notices/';

    let isAttached = false;
    let rawOriginalFetch = rootWin.fetch;
    let originalFetch = rawOriginalFetch.bind(rootWin);
    let originalXHR = null;
    let originalOpen = null;
    let originalSend = null;

    function parseBundleInfoSO(buf, url, fetchFn) {
        try {
            const jpInfo = decodeBundleInfoSO(buf);
            const { bundles, assets } = jpInfo;
            const bundleAssetSets = new Map();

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

            if (fetchFn && state.cdn.kr && state.cdn.kr !== state.cdn.jp) {
                state.cache.krManifestPromise = fetchFn(state.cdn.kr + 'bundle_info_so.majset')
                    .then(r => {
                        if (!r.ok) throw new Error('KR BundleInfoSO HTTP ' + r.status);
                        return r.arrayBuffer();
                    })
                    .then(krBuf => {
                        const krInfo = decodeBundleInfoSO(krBuf);
                        buildKrVisualMapping(jpInfo, krInfo, state.visual.jpToKrBundles);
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

    function fetchCachedFontBundle(cacheKey, bundleName, transformTtf) {
        if (!state.cache.fontBytes.has(cacheKey)) {
            const p = (async () => {
                if (!bundleName) throw new Error('Missing font bundle for ' + cacheKey);
                const r = await originalFetch(state.cdn.jp + bundleName);
                if (!r.ok) throw new Error(`HTTP ${r.status} for ${cacheKey}`);
                const data = extractFontBundleData(await r.arrayBuffer());
                if (transformTtf) data.ttfBytes = transformTtf(data.ttfBytes);
                return data;
            })().catch((err) => {
                state.cache.fontBytes.delete(cacheKey);
                throw err;
            });
            state.cache.fontBytes.set(cacheKey, p);
        }
        return state.cache.fontBytes.get(cacheKey);
    }

    async function getKrFontPayload(role) {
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
                    { name: 'characters', base: charactersDataBase },
                    { name: 'ui', base: uiDataBase }
                ];
                let anyOk = false;
                await Promise.all(sources.map(async ({ name, base }) => {
                    try {
                        const idxResp = await originalFetch(base + 'index.json');
                        if (!idxResp.ok) throw new Error('index.json HTTP ' + idxResp.status);
                        const indexMap = await idxResp.json();
                        anyOk = true;
                        await Promise.all(Object.entries(indexMap).map(async ([luaName, jsonFile]) => {
                            try {
                                const r = await originalFetch(base + jsonFile);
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
                if (!anyOk) state.cache.translationsPromise = null;
                return Object.keys(combined).length ? combined : null;
            })();
        }
        return state.cache.translationsPromise;
    }

    async function getNotices(forceRefresh = false) {
        if (forceRefresh) state.cache.noticesPromise = null;
        if (!state.cache.noticesPromise) {
            state.cache.noticesPromise = (async () => {
                try {
                    const idxResp = await originalFetch(noticesDataBase + 'index.json');
                    if (!idxResp.ok) throw new Error('index.json HTTP ' + idxResp.status);
                    const files = await idxResp.json();
                    if (!Array.isArray(files) || !files.length) return null;
                    const combined = {};
                    await Promise.all(files.map(async (jsonFile) => {
                        try {
                            const r = await originalFetch(noticesDataBase + jsonFile);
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
                    state.cache.noticesPromise = null;
                    console.warn(TAG, 'Optional data/notices/ not loaded (skipping notice patch):', err);
                    return null;
                }
            })();
        }
        return state.cache.noticesPromise;
    }

    const noticeBridge = createNoticeBridge({
        rootWin,
        state,
        dataBase,
        getOriginalFetch: () => originalFetch,
        getNotices,
        consent
    });

    async function maybePatchBundle(url, bundleName) {
        if (state.font.jpBundles.has(bundleName)) {
            const target = state.font.jpBundles.get(bundleName);
            const [origResp, { fontBytes, fallbackRef, fontMetrics }] = await Promise.all([
                originalFetch(url),
                getKrFontPayload(target.role)
            ]);
            const out = patchFontBundle(await origResp.arrayBuffer(), fontBytes, target.label, target.role, fallbackRef, fontMetrics);
            stats.fontsPatched++;
            return out;
        }

        if (bundleName === state.tools.jpBundle) {
            const resp = await originalFetch(url);
            return patchToolsBundle(await resp.arrayBuffer());
        }

        if (bundleName === state.voice.jpBundle && state.voice.krBundle) {
            const [resp, extraTranslations] = await Promise.all([
                originalFetch(state.cdn.jp + state.voice.krBundle),
                getExtraTranslations()
            ]);
            if (!resp.ok) throw new Error('Failed to fetch voice KR source: ' + resp.status);
            let out = patchVoiceSubtitleBundle(await resp.arrayBuffer());
            if (extraTranslations) {
                try {
                    out = applyExtraTranslationsToLangBundle(out, extraTranslations, stats);
                } catch (e) {
                    console.warn(TAG, 'Extra voice translations apply skipped:', e);
                }
            }
            stats.voicePatched++;
            return out;
        }

        if (state.visual.jpToKrBundles.has(bundleName)) {
            const { krBundleName, pathMap } = state.visual.jpToKrBundles.get(bundleName);
            const resp = await originalFetch(state.cdn.kr + krBundleName);
            if (!resp.ok) throw new Error('Failed to fetch KR visual bundle: ' + resp.status);
            const patched = patchKrAssetBundle(await resp.arrayBuffer(), pathMap);
            stats.visualsPatched++;
            console.log(TAG, `Patched KR visual bundle (${pathMap.size} assets):`, Array.from(pathMap.values())[0]);
            return patched;
        }

        if (state.text.jpBundles.has(bundleName)) {
            const [resp, extraTranslations] = await Promise.all([
                originalFetch(url),
                getExtraTranslations()
            ]);
            let out = patchInPlaceSwapBundle(await resp.arrayBuffer(), state.text.foldersWithKrMat);
            if (extraTranslations) {
                try {
                    out = applyExtraTranslationsToLangBundle(out, extraTranslations, stats);
                } catch (e) {
                    console.warn(TAG, 'Extra translations apply skipped:', e);
                }
            }
            stats.langDocsPatched++;
            return out;
        }

        if (bundleName === state.notice.jpBundle) {
            getNotices().catch(() => {});
            const resp = await originalFetch(url);
            const out = patchNoticeBundle(await resp.arrayBuffer());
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
            return noticeBridge.handleNoticeBridgeResponse(url);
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
            const xhr = this;
            (async () => {
                try {
                    const resp = await noticeBridge.handleNoticeBridgeResponse(url);
                    const isBuf = xhr.responseType === 'arraybuffer';
                    const data = isBuf ? await resp.arrayBuffer() : await resp.text();
                    completeSyntheticXhr(xhr, { status: resp.status, statusText: resp.statusText, data, url, isBuf });
                } catch (e) {
                    console.debug(TAG, 'Notice bridge XHR error:', e);
                    failSyntheticXhr(xhr);
                }
            })();
            return;
        }

        const bundleName = getBundleNameFromUrl(url);

        if (bundleName === 'bundle_info_so.majset' && url.includes('/v4/jp/')) {
            const xhr = this;
            (async () => {
                try {
                    const resp = await originalFetch(url);
                    const ab = await resp.arrayBuffer();
                    parseBundleInfoSO(ab.slice(0), url, originalFetch);
                    if (state.cache.krManifestPromise) await state.cache.krManifestPromise;
                    completeSyntheticXhr(xhr, {
                        status: resp.status,
                        statusText: resp.statusText,
                        data: ab,
                        url,
                        isBuf: true,
                        progressSize: ab.byteLength
                    });
                } catch (e) {
                    console.error(TAG, 'XHR BundleInfoSO intercept failed, falling back:', e);
                    originalSend.call(xhr, body);
                }
            })();
            return;
        }

        if (state.ready && bundleName && url.includes('/v4/jp/')) {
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
                    completeSyntheticXhr(xhr, {
                        status: 200,
                        statusText: 'OK',
                        data: ab,
                        url,
                        isBuf: true,
                        progressSize: ab.byteLength
                    });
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

    function attach(runtime) {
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

    function detach(runtime) {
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

    return { attach, detach, parseBundleInfoSO, fetchCachedFontBundle, noticeBridge };
}

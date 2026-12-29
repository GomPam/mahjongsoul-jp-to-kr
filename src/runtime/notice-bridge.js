import { TAG } from '../shared/binary.js';

export const LOCAL_BRIDGE_PREFIX = 'https://__majsoul_kr__.local/';
export const NOTICE_REPORTED_KEY = 'majsoul_kr_reported_notices';

export function createNoticeBridge({ rootWin, state, dataBase, getOriginalFetch, getNotices, consent }) {
    function getStorage() {
        if (rootWin && rootWin.localStorage) return rootWin.localStorage;
        return typeof localStorage !== 'undefined' ? localStorage : null;
    }

    const reportedNoticeHashes = (() => {
        try {
            const storage = getStorage();
            const saved = JSON.parse((storage && storage.getItem(NOTICE_REPORTED_KEY)) || '[]');
            return new Set(Array.isArray(saved) ? saved : []);
        } catch (e) {
            return new Set();
        }
    })();

    const queuedNoticeHashes = new Set();
    const pendingNoticeReports = [];

    function markNoticeReported(hash) {
        reportedNoticeHashes.add(hash);
        try {
            const storage = getStorage();
            if (storage) {
                storage.setItem(NOTICE_REPORTED_KEY, JSON.stringify([...reportedNoticeHashes].slice(-200)));
            }
        } catch (e) {
            console.debug(TAG, 'Could not persist reported notice hash:', e);
        }
    }

    async function getRemoteConfig() {
        if (!state.cache.configPromise) {
            state.cache.configPromise = (async () => {
                const r = await getOriginalFetch()(dataBase + 'config.json');
                if (!r.ok) throw new Error('config.json HTTP ' + r.status);
                return await r.json();
            })().catch((e) => {
                state.cache.configPromise = null;
                console.debug(TAG, 'Remote config load failed:', e);
                return {};
            });
        }
        return state.cache.configPromise;
    }

    async function resolveNoticeReportUrl() {
        const cfg = rootWin && rootWin.__MAJSOUL_KR_CONFIG__;
        if (cfg && typeof cfg.noticeReportUrl === 'string') return cfg.noticeReportUrl.trim();
        const remote = await getRemoteConfig();
        return remote && typeof remote.noticeReportUrl === 'string' ? remote.noticeReportUrl.trim() : '';
    }

    function sendNoticeReport(item) {
        if (!item || !item.hash || reportedNoticeHashes.has(item.hash)) return;
        markNoticeReported(item.hash);
        resolveNoticeReportUrl().then((reportUrl) => {
            if (reportUrl && /^https:\/\//i.test(reportUrl)) {
                getOriginalFetch()(reportUrl, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ title: item.title, content: item.content || '' })
                }).catch((e) => console.debug(TAG, 'Notice report POST failed:', e));
            }
        }).catch((e) => console.debug(TAG, 'Failed to resolve noticeReportUrl:', e));
    }

    function onConsentChange(nextConsent) {
        if (nextConsent === true) {
            while (pendingNoticeReports.length > 0) {
                const item = pendingNoticeReports.shift();
                queuedNoticeHashes.delete(item.hash);
                sendNoticeReport(item);
            }
        } else if (nextConsent === false) {
            pendingNoticeReports.length = 0;
            queuedNoticeHashes.clear();
        }
    }

    function captureMissingNoticeUrl(url) {
        try {
            const raw = new URL(url).searchParams.get('d');
            if (!raw) return;
            const item = JSON.parse(raw);
            if (!item || !item.hash || !item.title || reportedNoticeHashes.has(item.hash)) return;

            const currentConsent = consent && typeof consent.getConsent === 'function' ? consent.getConsent() : null;
            if (currentConsent === true) {
                console.log(TAG, `Captured untranslated notice [${item.hash}]:`, item.title);
                sendNoticeReport(item);
            } else if (currentConsent === null) {
                if (!queuedNoticeHashes.has(item.hash)) {
                    queuedNoticeHashes.add(item.hash);
                    pendingNoticeReports.push(item);
                    console.log(TAG, `Queued untranslated notice pending consent [${item.hash}]:`, item.title);
                }
                if (consent && typeof consent.showBanner === 'function') {
                    consent.showBanner();
                }
            }
        } catch (e) {
            console.debug(TAG, 'Failed to parse notice bridge payload:', e);
        }
    }

    async function handleBridgeResponse(url) {
        try {
            const parsed = new URL(url);
            if (parsed.pathname === '/notices') {
                const forceRefresh = parsed.searchParams.get('refresh') === '1';
                const notices = await getNotices(forceRefresh);
                const payload = {};
                if (notices && typeof notices === 'object') {
                    for (const item of Object.values(notices)) {
                        if (item && item.hash && item.title && item.content) {
                            payload[String(item.hash)] = { t: item.title, c: item.content };
                        }
                    }
                }
                return new Response(JSON.stringify(payload), {
                    status: 200,
                    statusText: 'OK',
                    headers: { 'content-type': 'application/json; charset=utf-8' }
                });
            }
            if (parsed.pathname === '/notices/report' || parsed.pathname === '/report' || parsed.searchParams.has('d')) {
                captureMissingNoticeUrl(url);
                return new Response(new Uint8Array(0), { status: 200, statusText: 'OK' });
            }
        } catch (e) {
            console.debug(TAG, 'Local bridge request failed:', e);
        }
        return new Response(new Uint8Array(0), { status: 404, statusText: 'Not Found' });
    }

    return { handleBridgeResponse, captureMissingNoticeUrl, onConsentChange };
}

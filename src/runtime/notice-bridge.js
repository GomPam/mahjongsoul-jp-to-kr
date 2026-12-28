import { TAG } from '../shared/binary.js';

export const NOTICE_BRIDGE_PREFIX = 'https://__majsoul_notice__.local/';
export const NOTICE_REPORTED_KEY = 'majsoul_kr_reported_notices';

export function createNoticeBridge({ rootWin, state, dataBase, getOriginalFetch, getNotices }) {
    const reportedNoticeHashes = (() => {
        try {
            const saved = JSON.parse(localStorage.getItem(NOTICE_REPORTED_KEY) || '[]');
            return new Set(Array.isArray(saved) ? saved : []);
        } catch (e) {
            return new Set();
        }
    })();

    function markNoticeReported(hash) {
        reportedNoticeHashes.add(hash);
        try {
            localStorage.setItem(NOTICE_REPORTED_KEY, JSON.stringify([...reportedNoticeHashes].slice(-200)));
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

    function captureMissingNoticeUrl(url) {
        try {
            const raw = new URL(url).searchParams.get('d');
            if (!raw) return;
            const item = JSON.parse(raw);
            if (!item || !item.hash || !item.title || reportedNoticeHashes.has(item.hash)) return;
            markNoticeReported(item.hash);
            console.log(TAG, `Captured untranslated notice [${item.hash}]:`, item.title);

            resolveNoticeReportUrl().then((reportUrl) => {
                if (reportUrl && /^https:\/\//i.test(reportUrl)) {
                    getOriginalFetch()(reportUrl, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ title: item.title, content: item.content || '' })
                    }).catch((e) => console.debug(TAG, 'Notice report POST failed:', e));
                }
            }).catch((e) => console.debug(TAG, 'Failed to resolve noticeReportUrl:', e));
        } catch (e) {
            console.debug(TAG, 'Failed to parse notice bridge payload:', e);
        }
    }

    async function handleNoticeBridgeResponse(url) {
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
        } catch (e) {
            console.debug(TAG, 'Notice bridge /notices failed:', e);
        }
        captureMissingNoticeUrl(url);
        return new Response(new Uint8Array(0), { status: 200, statusText: 'OK' });
    }

    return { handleNoticeBridgeResponse, captureMissingNoticeUrl };
}

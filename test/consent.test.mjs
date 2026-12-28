import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CONSENT_STORAGE_KEY,
    CONSENT_MSG_GET,
    CONSENT_MSG_SET,
    CONSENT_MSG_STATE,
    createConsentController
} from '../src/runtime/consent.js';
import {
    NOTICE_BRIDGE_PREFIX,
    NOTICE_REPORTED_KEY,
    createNoticeBridge
} from '../src/runtime/notice-bridge.js';
import { createState } from '../src/runtime/state.js';
import { initConsentBridge } from '../src/extension/bridge.js';
import { initConsentPopup } from '../src/extension/popup.js';

function createMockStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(k, String(v)); },
        removeItem(k) { map.delete(k); },
        dump() { return Object.fromEntries(map.entries()); }
    };
}

function makeMissingNoticeUrl(hash, title, content = '本文テスト') {
    const payload = JSON.stringify({ hash, title, content });
    return `${NOTICE_BRIDGE_PREFIX}?d=${encodeURIComponent(payload)}`;
}

function createNoticeTestHarness({ isExtension = false, initialLocalStorage = {} } = {}) {
    const posts = [];
    const postedMessages = [];
    const listeners = new Map();
    const localStorage = createMockStorage(initialLocalStorage);

    const rootWin = {
        location: { origin: 'https://game.mahjongsoul.com' },
        localStorage,
        __MAJSOUL_KR_CONFIG__: { noticeReportUrl: 'https://report.example/request_translate' },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            listeners.get(type)?.delete(fn);
        },
        postMessage(data, origin) {
            postedMessages.push({ data, origin });
        },
        dispatchMessage(data) {
            for (const fn of listeners.get('message') || []) {
                fn({ source: rootWin, data });
            }
        }
    };

    const originalFetch = async (url, init) => {
        posts.push({ url, init, body: init && init.body ? JSON.parse(init.body) : null });
        return new Response('', { status: 202 });
    };

    let noticeBridge = null;
    const consent = createConsentController({
        rootWin,
        isExtension,
        onStateChange: (val) => {
            if (noticeBridge) noticeBridge.onConsentChange(val);
        }
    });
    const state = createState();
    noticeBridge = createNoticeBridge({
        rootWin,
        state,
        dataBase: 'https://data.example/',
        getOriginalFetch: () => originalFetch,
        getNotices: async () => null,
        consent
    });

    return { rootWin, localStorage, posts, postedMessages, consent, noticeBridge };
}

test('notice reporting never sends while consent is unset, queues, and flushes only on opt-in', async () => {
    const { posts, localStorage, consent, noticeBridge } = createNoticeTestHarness();
    consent.attach();
    assert.equal(consent.getConsent(), null);

    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('aaaa1111', 'お知らせA'));
    await new Promise(r => setImmediate(r));

    assert.equal(posts.length, 0);
    assert.equal(localStorage.getItem(NOTICE_REPORTED_KEY), null);

    consent.persistConsent(true);
    await new Promise(r => setImmediate(r));

    assert.equal(posts.length, 1);
    assert.equal(posts[0].body.title, 'お知らせA');
    assert.equal(localStorage.getItem(CONSENT_STORAGE_KEY), 'true');
    assert.deepEqual(JSON.parse(localStorage.getItem(NOTICE_REPORTED_KEY)), ['aaaa1111']);
    consent.detach();
});

test('denying consent discards pending notices and does not pollute reported_notices', async () => {
    const { posts, localStorage, consent, noticeBridge } = createNoticeTestHarness();
    consent.attach();

    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('bbbb2222', 'お知らせB'));
    consent.persistConsent(false);
    await new Promise(r => setImmediate(r));

    assert.equal(posts.length, 0);
    assert.equal(localStorage.getItem(NOTICE_REPORTED_KEY), null);

    // Subsequent notice while opted out must not send or record
    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('cccc3333', 'お知らせC'));
    await new Promise(r => setImmediate(r));
    assert.equal(posts.length, 0);
    assert.equal(localStorage.getItem(NOTICE_REPORTED_KEY), null);

    // Later opting in still allows reporting a notice that was previously seen while denied
    consent.persistConsent(true);
    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('cccc3333', 'お知らせC'));
    await new Promise(r => setImmediate(r));
    assert.equal(posts.length, 1);
    assert.equal(posts[0].body.title, 'お知らせC');
    consent.detach();
});

test('revoking consent (true -> false) stops subsequent notice reports immediately', async () => {
    const { posts, consent, noticeBridge } = createNoticeTestHarness({
        initialLocalStorage: { [CONSENT_STORAGE_KEY]: 'true' }
    });
    consent.attach();
    assert.equal(consent.getConsent(), true);

    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('dddd4444', 'お知らせD'));
    await new Promise(r => setImmediate(r));
    assert.equal(posts.length, 1);

    consent.persistConsent(false);
    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('eeee5555', 'お知らせE'));
    await new Promise(r => setImmediate(r));
    assert.equal(posts.length, 1);
    consent.detach();
});

test('extension consent controller syncs via postMessage and cleans up on detach', async () => {
    const { rootWin, posts, postedMessages, consent, noticeBridge } = createNoticeTestHarness({ isExtension: true });
    consent.attach();

    assert.deepEqual(postedMessages[0], {
        data: { type: CONSENT_MSG_GET },
        origin: 'https://game.mahjongsoul.com'
    });

    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('ffff6666', 'お知らせF'));
    assert.equal(posts.length, 0);

    rootWin.dispatchMessage({ type: CONSENT_MSG_STATE, value: true });
    await new Promise(r => setImmediate(r));
    assert.equal(consent.getConsent(), true);
    assert.equal(posts.length, 1);

    consent.persistConsent(false);
    assert.deepEqual(postedMessages[1], {
        data: { type: CONSENT_MSG_SET, value: false },
        origin: 'https://game.mahjongsoul.com'
    });

    consent.detach();
    rootWin.dispatchMessage({ type: CONSENT_MSG_STATE, value: true });
    assert.equal(consent.getConsent(), false);
});

test('extension bridge and popup stay in sync via storage.sync', () => {
    const store = {};
    const changeListeners = new Set();
    const fakeExt = {
        runtime: {},
        storage: {
            sync: {
                get(key, cb) {
                    const res = { [key]: store[key] };
                    cb(res);
                    return Promise.resolve(res);
                },
                set(items) {
                    const changes = {};
                    for (const [k, v] of Object.entries(items)) {
                        changes[k] = { oldValue: store[k], newValue: v };
                        store[k] = v;
                    }
                    for (const fn of changeListeners) fn(changes, 'sync');
                }
            },
            onChanged: {
                addListener(fn) { changeListeners.add(fn); },
                removeListener(fn) { changeListeners.delete(fn); }
            }
        }
    };

    const posted = [];
    const winListeners = new Set();
    const mockWin = {
        location: { origin: 'https://game.mahjongsoul.com' },
        postMessage(data, origin) { posted.push({ data, origin }); },
        addEventListener(type, fn) { if (type === 'message') winListeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'message') winListeners.delete(fn); }
    };

    const toggleListeners = new Set();
    const toggle = {
        checked: false,
        addEventListener(type, fn) { if (type === 'change') toggleListeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'change') toggleListeners.delete(fn); }
    };
    const statusText = { textContent: '' };
    const mockDoc = {
        getElementById(id) {
            if (id === 'optInToggle') return toggle;
            if (id === 'statusText') return statusText;
            return null;
        }
    };

    const cleanupBridge = initConsentBridge(mockWin, { chrome: fakeExt });
    const cleanupPopup = initConsentPopup(mockDoc, { chrome: fakeExt });

    // Initial state: unset (and readConsentFromStorage fires only once even when both callback and promise resolve)
    assert.equal(posted.length, 1);
    assert.deepEqual(posted[0].data, { type: CONSENT_MSG_STATE, value: null });
    assert.equal(toggle.checked, false);
    assert.match(statusText.textContent, /미설정/);

    // User toggles popup ON -> storage updates -> bridge broadcasts true
    toggle.checked = true;
    for (const fn of toggleListeners) fn();
    assert.equal(store.noticeReportOptIn, true);
    assert.match(statusText.textContent, /허용됨/);
    assert.deepEqual(posted[posted.length - 1].data, { type: CONSENT_MSG_STATE, value: true });

    // Page sends CONSENT_MSG_SET false -> storage updates -> popup renders false
    for (const fn of winListeners) {
        fn({ source: mockWin, data: { type: CONSENT_MSG_SET, value: false } });
    }
    assert.equal(store.noticeReportOptIn, false);
    assert.equal(toggle.checked, false);
    assert.match(statusText.textContent, /거부됨/);

    cleanupBridge();
    cleanupPopup();
});

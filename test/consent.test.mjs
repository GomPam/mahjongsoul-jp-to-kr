import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CONSENT_STORAGE_KEY,
    SETTINGS_MSG_GET,
    SETTINGS_MSG_SET,
    SETTINGS_MSG_STATE,
    createConsentController
} from '../src/runtime/consent.js';
import {
    LOCAL_BRIDGE_PREFIX,
    NOTICE_REPORTED_KEY,
    createNoticeBridge
} from '../src/runtime/notice-bridge.js';
import { createState } from '../src/runtime/state.js';
import { PATCH_ENABLED_LOCAL_KEY } from '../src/extension/storage.js';
import { initSettingsBridge } from '../src/extension/bridge.js';
import { initSettingsPopup } from '../src/extension/popup.js';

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
    return `${LOCAL_BRIDGE_PREFIX}notices/report?d=${encodeURIComponent(payload)}`;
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

    await noticeBridge.handleBridgeResponse(makeMissingNoticeUrl('aaaa1111', 'お知らせA'));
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

    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('cccc3333', 'お知らせC'));
    await new Promise(r => setImmediate(r));
    assert.equal(posts.length, 0);
    assert.equal(localStorage.getItem(NOTICE_REPORTED_KEY), null);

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

test('extension consent controller syncs via SETTINGS_MSG and cleans up on detach', async () => {
    const { rootWin, posts, postedMessages, consent, noticeBridge } = createNoticeTestHarness({ isExtension: true });
    consent.attach();

    assert.deepEqual(postedMessages[0], {
        data: { type: SETTINGS_MSG_GET },
        origin: 'https://game.mahjongsoul.com'
    });

    noticeBridge.captureMissingNoticeUrl(makeMissingNoticeUrl('ffff6666', 'お知らせF'));
    assert.equal(posts.length, 0);

    rootWin.dispatchMessage({ type: SETTINGS_MSG_STATE, patchEnabled: true, noticeReportOptIn: true });
    await new Promise(r => setImmediate(r));
    assert.equal(consent.getConsent(), true);
    assert.equal(posts.length, 1);

    consent.persistConsent(false);
    assert.deepEqual(postedMessages[1], {
        data: { type: SETTINGS_MSG_SET, noticeReportOptIn: false },
        origin: 'https://game.mahjongsoul.com'
    });

    consent.detach();
    rootWin.dispatchMessage({ type: SETTINGS_MSG_STATE, patchEnabled: true, noticeReportOptIn: true });
    assert.equal(consent.getConsent(), false);
});

test('extension settings bridge and popup sync patchEnabled and noticeReportOptIn via storage.sync', () => {
    const store = {};
    const changeListeners = new Set();
    const fakeExt = {
        runtime: {},
        storage: {
            sync: {
                get(keys, cb) {
                    const res = {};
                    for (const k of Array.isArray(keys) ? keys : [keys]) res[k] = store[k];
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
    const localStorage = createMockStorage();
    const mockWin = {
        location: { origin: 'https://game.mahjongsoul.com' },
        localStorage,
        postMessage(data, origin) { posted.push({ data, origin }); },
        addEventListener(type, fn) { if (type === 'message') winListeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'message') winListeners.delete(fn); }
    };

    const makeToggle = (initial = false) => {
        const listeners = new Set();
        return {
            checked: initial,
            addEventListener(type, fn) { if (type === 'change') listeners.add(fn); },
            removeEventListener(type, fn) { if (type === 'change') listeners.delete(fn); },
            triggerChange() { for (const fn of listeners) fn(); }
        };
    };
    const makeEl = () => ({
        textContent: '',
        classes: new Set(),
        classList: {
            toggle(cls, force) {
                if (force) this._owner.classes.add(cls);
                else this._owner.classes.delete(cls);
            },
            _owner: null
        }
    });

    const patchToggle = makeToggle(true);
    const optInToggle = makeToggle(false);
    const patchStatusText = makeEl();
    patchStatusText.classList._owner = patchStatusText;
    const optInCard = makeEl();
    optInCard.classList._owner = optInCard;
    const statusText = makeEl();
    statusText.classList._owner = statusText;

    const mockDoc = {
        getElementById(id) {
            if (id === 'patchEnabledToggle') return patchToggle;
            if (id === 'patchStatusText') return patchStatusText;
            if (id === 'optInCard') return optInCard;
            if (id === 'optInToggle') return optInToggle;
            if (id === 'statusText') return statusText;
            return null;
        }
    };

    const cleanupBridge = initSettingsBridge(mockWin, { chrome: fakeExt });
    const cleanupPopup = initSettingsPopup(mockDoc, { chrome: fakeExt });

    // Initial state: patchEnabled=true, noticeReportOptIn=null
    assert.equal(posted.length, 1);
    assert.deepEqual(posted[0].data, {
        type: SETTINGS_MSG_STATE,
        patchEnabled: true,
        noticeReportOptIn: null
    });
    assert.equal(localStorage.getItem(PATCH_ENABLED_LOCAL_KEY), 'true');
    assert.equal(patchToggle.checked, true);
    assert.match(patchStatusText.textContent, /활성화됨/);
    assert.equal(optInToggle.checked, false);
    assert.match(statusText.textContent, /미설정/);

    // User toggles patch OFF in popup -> storage & localStorage mirror update, reload hint shown
    patchToggle.checked = false;
    patchToggle.triggerChange();
    assert.equal(store.patchEnabled, false);
    assert.equal(localStorage.getItem(PATCH_ENABLED_LOCAL_KEY), 'false');
    assert.match(patchStatusText.textContent, /비활성화됨 \(새로고침 후 적용\)/);
    assert.equal(optInCard.classes.has('muted'), true);
    assert.deepEqual(posted[posted.length - 1].data, {
        type: SETTINGS_MSG_STATE,
        patchEnabled: false,
        noticeReportOptIn: null
    });

    // User toggles opt-in ON in popup
    optInToggle.checked = true;
    optInToggle.triggerChange();
    assert.equal(store.noticeReportOptIn, true);
    assert.match(statusText.textContent, /허용됨/);

    // Page sends SETTINGS_MSG_SET noticeReportOptIn=false -> popup updates
    for (const fn of winListeners) {
        fn({ source: mockWin, data: { type: SETTINGS_MSG_SET, noticeReportOptIn: false } });
    }
    assert.equal(store.noticeReportOptIn, false);
    assert.equal(optInToggle.checked, false);
    assert.match(statusText.textContent, /거부됨/);

    cleanupBridge();
    cleanupPopup();
});

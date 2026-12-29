import test from 'node:test';
import assert from 'node:assert/strict';
import { completeSyntheticXhr, createInterceptor } from '../src/runtime/intercept.js';
import { createState, createStats } from '../src/runtime/state.js';
import { compareVersions, shouldTakeOver, bootstrap, PATCH_ENABLED_LOCAL_KEY } from '../src/index.js';
import { SETTINGS_MSG_STATE } from '../src/runtime/consent.js';

class MockXhr extends EventTarget {
    constructor() {
        super();
        this.readyState = 1;
        this.status = 0;
        this.statusText = '';
        this.response = null;
        this.responseText = '';
        this.responseURL = '';
        this._handlers = {};
        for (const name of ['readystatechange', 'load', 'loadend', 'error']) {
            Object.defineProperty(this, 'on' + name, {
                get: () => this._handlers[name] || null,
                set: (fn) => {
                    if (this._handlers[name]) this.removeEventListener(name, this._handlers[name]);
                    this._handlers[name] = fn;
                    if (typeof fn === 'function') this.addEventListener(name, fn);
                }
            });
        }
    }
}

test('completeSyntheticXhr fires readystatechange, load, and loadend exactly once each', () => {
    const xhr = new MockXhr();
    const counts = { readystatechange: 0, load: 0, loadend: 0 };
    xhr.onreadystatechange = () => counts.readystatechange++;
    xhr.onload = () => counts.load++;
    xhr.onloadend = () => counts.loadend++;

    completeSyntheticXhr(xhr, { status: 200, statusText: 'OK', data: '{"ok":true}', url: 'https://example.test/a', isBuf: false });

    assert.equal(xhr.readyState, 4);
    assert.equal(xhr.status, 200);
    assert.equal(xhr.responseText, '{"ok":true}');
    assert.deepEqual(counts, { readystatechange: 1, load: 1, loadend: 1 });
});

test('fetchCachedFontBundle clears rejected cache entry so subsequent retry succeeds', async () => {
    let calls = 0;
    const mockWin = {
        fetch: async () => {
            calls++;
            return new Response(new Uint8Array(0), { status: 503 });
        }
    };
    const state = createState();
    state.cdn.jp = 'https://cdn.example/v4/jp/';
    const stats = createStats('4.0.18.1');
    const interceptor = createInterceptor({ rootWin: mockWin, state, stats, dataBase: 'https://data.example/' });

    await assert.rejects(() => interceptor.fetchCachedFontBundle('kr', 'font_kr', null), /HTTP 503/);
    assert.equal(state.cache.fontBytes.has('kr'), false);
    await assert.rejects(() => interceptor.fetchCachedFontBundle('kr', 'font_kr', null), /HTTP 503/);
    assert.equal(calls, 2);
});

test('compareVersions compares dotted semver-like strings accurately', () => {
    assert.equal(compareVersions('4.0.18.1', '4.0.18.1'), 0);
    assert.ok(compareVersions('4.0.19', '4.0.18.1') > 0);
    assert.ok(compareVersions('4.0.18', '4.0.18.1') < 0);
});

test('shouldTakeOver prefers newer version and prefers extension on equal version', () => {
    assert.equal(shouldTakeOver('4.0.18.4', 'userscript', null), true);
    assert.equal(shouldTakeOver('4.0.18.4', 'userscript', { version: '4.0.18.3', source: 'extension' }), true);
    assert.equal(shouldTakeOver('4.0.18.3', 'extension', { version: '4.0.18.4', source: 'userscript' }), false);
    assert.equal(shouldTakeOver('4.0.18.4', 'extension', { version: '4.0.18.4', source: 'userscript' }), true);
    assert.equal(shouldTakeOver('4.0.18.4', 'userscript', { version: '4.0.18.4', source: 'extension' }), false);
    assert.equal(shouldTakeOver('4.0.18.4', 'extension', { version: '4.0.18.4', source: 'extension' }), false);
});

test('bootstrap hands off cleanly from userscript to extension at equal version', () => {
    const mockWin = {
        fetch: async () => new Response(''),
        location: { origin: 'https://game.mahjongsoul.com' },
        addEventListener() {},
        removeEventListener() {},
        postMessage() {}
    };

    const us = bootstrap('4.0.18.5', 'userscript', mockWin);
    assert.ok(us);
    assert.equal(mockWin.__krPatchStats.source, 'userscript');

    const ext = bootstrap('4.0.18.5', 'extension', mockWin);
    assert.ok(ext);
    assert.equal(mockWin.__krPatchStats.source, 'extension');

    const skipped = bootstrap('4.0.18.5', 'userscript', mockWin);
    assert.equal(skipped, null);
    assert.equal(mockWin.__krPatchStats.source, 'extension');

    ext.runtime.detach();
});

test('bootstrap skips extension attach when disabled in localStorage and detaches on runtime disable', () => {
    const disabledWin = {
        fetch: async () => new Response(''),
        location: { origin: 'https://game.mahjongsoul.com' },
        localStorage: { getItem: (k) => (k === PATCH_ENABLED_LOCAL_KEY ? 'false' : null) },
        addEventListener() {},
        removeEventListener() {},
        postMessage() {}
    };
    assert.equal(bootstrap('4.0.18.5', 'extension', disabledWin), null);
    assert.equal(disabledWin.__krPatchRuntime, undefined);

    const listeners = new Set();
    const activeWin = {
        fetch: async () => new Response(''),
        location: { origin: 'https://game.mahjongsoul.com' },
        addEventListener(type, fn) { if (type === 'message') listeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'message') listeners.delete(fn); },
        postMessage() {}
    };
    const ext = bootstrap('4.0.18.5', 'extension', activeWin);
    assert.ok(ext);
    assert.ok(activeWin.__krPatchRuntime);

    for (const fn of listeners) {
        fn({ source: activeWin, data: { type: SETTINGS_MSG_STATE, patchEnabled: false, noticeReportOptIn: null } });
    }
    assert.equal(activeWin.__krPatchRuntime, undefined);
});

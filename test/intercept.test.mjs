import test from 'node:test';
import assert from 'node:assert/strict';
import { completeSyntheticXhr, createInterceptor } from '../src/runtime/intercept.js';
import { createState, createStats } from '../src/runtime/state.js';
import { compareVersions } from '../src/index.js';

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

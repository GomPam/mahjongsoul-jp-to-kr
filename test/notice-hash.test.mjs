import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Mirrors the Lua _h() implementation in src/lua/notice.lua (byte-wise polynomial *131 mod 2^32)
function luaNoticeHash(title, content) {
    const bytes = new TextEncoder().encode(`${title}\n${content}`);
    let v = 0;
    for (let i = 0; i < bytes.length; i++) {
        v = (v * 131 + bytes[i]) % 4294967296;
    }
    const hex = '0123456789abcdef';
    let o = '';
    for (let k = 0; k < 8; k++) {
        const d = v % 16;
        o = hex[d] + o;
        v = Math.floor(v / 16);
    }
    return o;
}

// Mirrors computePayloadHash() in worker/index.js
function workerNoticeHash(title, content) {
    const bytes = new TextEncoder().encode(`${title}\n${content}`);
    let h = 0;
    for (let i = 0; i < bytes.length; i++) {
        h = (h * 131 + bytes[i]) % 4294967296;
    }
    return h.toString(16).padStart(8, '0');
}

test('src/lua/notice.lua and worker/index.js implement the exact same notice hash formula', () => {
    const luaSrc = fs.readFileSync(new URL('../src/lua/notice.lua', import.meta.url), 'utf8');
    const workerSrc = fs.readFileSync(new URL('../worker/index.js', import.meta.url), 'utf8');

    assert.ok(luaSrc.includes('(v * 131 + string.byte(s, i)) % 4294967296'));
    assert.ok(workerSrc.includes('(h * 131 + bytes[i]) % 4294967296'));

    const samples = [
        ['お知らせ', 'メンテナンスのお知らせです。\n2026年12月28日'],
        ['Event Notice', 'Hello 🀄 Mahjong Soul!'],
        ['【重要】アップデート', '新雀士が登場します！\r\n詳細はこちら。']
    ];
    for (const [t, c] of samples) {
        assert.equal(luaNoticeHash(t, c), workerNoticeHash(t, c));
        assert.match(luaNoticeHash(t, c), /^[0-9a-f]{8}$/);
    }
});

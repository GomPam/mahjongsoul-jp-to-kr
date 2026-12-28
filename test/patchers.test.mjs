import test from 'node:test';
import assert from 'node:assert/strict';
import {
    xorLuaBytes,
    replaceLuaStringsSinglePass,
    patchNoticeBundle,
    patchToolsBundle,
    applyExtraTranslationsToLangBundle
} from '../src/patchers/lua.js';
import { sfntTableChecksum } from '../src/patchers/font.js';
import { parseSerializedFileV22 } from '../src/unity/serialized-file.js';
import { buildSyntheticSfV22Bundle } from './helpers.mjs';

function makeLuaTextAssetBytes(name, luaText) {
    const enc = new TextEncoder();
    const nameBytes = enc.encode(name);
    const namePadded = (nameBytes.length + 3) & ~3;
    const encScript = xorLuaBytes(enc.encode(luaText));
    const scriptPadded = (encScript.length + 3) & ~3;
    const out = new Uint8Array(4 + namePadded + 4 + scriptPadded);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, nameBytes.length, true);
    out.set(nameBytes, 4);
    dv.setUint32(4 + namePadded, encScript.length, true);
    out.set(encScript, 4 + namePadded + 4);
    return out;
}

function readLuaTextAsset(bundleBuf, targetName) {
    const ctx = parseSerializedFileV22(bundleBuf, false);
    const dec = new TextDecoder();
    for (const o of ctx.objs) {
        if (o.classId !== 49) continue;
        const ob = ctx.sf.subarray(ctx.dataOff + o.byteStart, ctx.dataOff + o.byteStart + o.byteSize);
        const dv = new DataView(ob.buffer, ob.byteOffset, ob.byteLength);
        const nlen = dv.getUint32(0, true);
        const name = dec.decode(ob.subarray(4, 4 + nlen));
        if (name !== targetName) continue;
        const scriptOff = 4 + ((nlen + 3) & ~3);
        const slen = dv.getUint32(scriptOff, true);
        return dec.decode(xorLuaBytes(ob.subarray(scriptOff + 4, scriptOff + 4 + slen)));
    }
    return null;
}

test('xorLuaBytes is symmetric', () => {
    const raw = new TextEncoder().encode('local a={"Hello","리치"}');
    assert.deepEqual(Array.from(xorLuaBytes(xorLuaBytes(raw))), Array.from(raw));
});

test('replaceLuaStringsSinglePass handles escaped quotes, newlines, and leaves unmatched intact', () => {
    const lua = 'local a={"Riichi","It\'s fine\\nReally","Keep me"}';
    const { luaText, changed } = replaceLuaStringsSinglePass(lua, {
        'Riichi': '리치',
        "It's fine\nReally": '괜찮아\n정말'
    });
    assert.equal(changed, 2);
    assert.equal(luaText, 'local a={"리치","괜찮아\\n정말","Keep me"}');
});

test('applyExtraTranslationsToLangBundle patches target TextAsset inside UnityFS bundle', () => {
    const bundle = buildSyntheticSfV22Bundle([
        { classId: 49, bytes: makeLuaTextAssetBytes('str_str_kr.lua', 'local a={"特定商取引法","その他"}') }
    ]);
    const stats = { extraTextReplaced: 0 };
    const patched = applyExtraTranslationsToLangBundle(bundle, {
        'str_str_kr.lua': { '特定商取引法': '특정상거래법' }
    }, stats);

    assert.equal(stats.extraTextReplaced, 1);
    assert.equal(readLuaTextAsset(patched, 'str_str_kr.lua'), 'local a={"특정상거래법","その他"}');
});

test('patchNoticeBundle injects bridge hook right before return UI_Notice', () => {
    const bundle = buildSyntheticSfV22Bundle([
        { classId: 49, bytes: makeLuaTextAssetBytes('UI_Notice.lua', 'UI_Notice={}\nreturn UI_Notice') }
    ]);
    const patched = patchNoticeBundle(bundle);
    const outLua = readLuaTextAsset(patched, 'UI_Notice.lua');
    assert.ok(outLua.includes('https://__majsoul_notice__.local/'));
    assert.ok(outLua.trimEnd().endsWith('return UI_Notice'));
});

test('patchToolsBundle injects Tools hook and updates UITool language branch', () => {
    const bundle = buildSyntheticSfV22Bundle([
        { classId: 49, bytes: makeLuaTextAssetBytes('Tools.lua', 'Tools={}\nreturn Tools') },
        { classId: 49, bytes: makeLuaTextAssetBytes('UITool.lua', 'if LangMgr.prefer_language==ELangStr.Kr then end') }
    ]);
    const patched = patchToolsBundle(bundle);
    const toolsLua = readLuaTextAsset(patched, 'Tools.lua');
    const uiToolLua = readLuaTextAsset(patched, 'UITool.lua');
    assert.ok(toolsLua.includes('HYWenHei-75W'));
    assert.ok(toolsLua.trimEnd().endsWith('return Tools'));
    assert.ok(uiToolLua.includes('(LangMgr.prefer_language==ELangStr.Kr or LangMgr.prefer_language==ELangStr.Jp)'));
});

test('sfntTableChecksum sums big-endian uint32 words with 4-byte padding', () => {
    const buf = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x00, 0x00, 0x00, 0x01]);
    assert.equal(sfntTableChecksum(buf, 0, 8), 0x00010204);
});

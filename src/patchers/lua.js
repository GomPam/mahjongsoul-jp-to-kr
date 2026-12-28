import { TAG, textDecoder, textEncoder } from '../shared/binary.js';
import { parseSerializedFileV22, rebuildSerializedFileV22 } from '../unity/serialized-file.js';
import { NOTICE_HOOK_LUA, TOOLS_HOOK_LUA } from '../lua/hooks.js';

export const LUA_XOR_KEY = textEncoder.encode('wrelupqezdfrqdsd');

export function xorLuaBytes(u8) {
    const out = new Uint8Array(u8.length);
    for (let i = 0; i < u8.length; i++) {
        out[i] = u8[i] ^ LUA_XOR_KEY[i & 15];
    }
    return out;
}

export function escapeLuaStr(s, escapeSingleQuote) {
    let out = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n');
    if (escapeSingleQuote) out = out.replace(/'/g, "\\'");
    return out;
}

export function transformLuaTextAssetsInBundle(buf, transformFn) {
    let ctx;
    try {
        ctx = parseSerializedFileV22(buf, false);
    } catch (e) {
        return { buf, changedCount: 0 };
    }
    if (!ctx) return { buf, changedCount: 0 };

    let totalChanged = 0;
    const outBuf = rebuildSerializedFileV22(ctx, (o, objBytes) => {
        if (o.classId !== 49 || objBytes.length < 8) return objBytes;
        const odv = new DataView(objBytes.buffer, objBytes.byteOffset, objBytes.byteLength);
        const nlen = odv.getUint32(0, true);
        if (nlen <= 0 || nlen >= 200 || 4 + nlen > objBytes.length) return objBytes;

        const tName = textDecoder.decode(objBytes.subarray(4, 4 + nlen));
        const scriptOff = 4 + ((nlen + 3) & ~3);
        const slen = odv.getUint32(scriptOff, true);
        const encScript = objBytes.subarray(scriptOff + 4, scriptOff + 4 + slen);
        const res = transformFn(tName, () => textDecoder.decode(xorLuaBytes(encScript)));
        if (!res || res.changed <= 0 || typeof res.luaText !== 'string') return objBytes;

        const newEnc = xorLuaBytes(textEncoder.encode(res.luaText));
        const newPadded = (newEnc.length + 3) & ~3;
        const oldPadded = (slen + 3) & ~3;
        const tail = objBytes.subarray(scriptOff + 4 + oldPadded);
        const rebuilt = new Uint8Array(scriptOff + 4 + newPadded + tail.length);
        const rdv = new DataView(rebuilt.buffer);
        rebuilt.set(objBytes.subarray(0, scriptOff), 0);
        rdv.setUint32(scriptOff, newEnc.length, true);
        rebuilt.set(newEnc, scriptOff + 4);
        rebuilt.set(tail, scriptOff + 4 + newPadded);
        totalChanged += res.changed;
        return rebuilt;
    });

    if (totalChanged === 0) return { buf, changedCount: 0 };
    return { buf: outBuf, changedCount: totalChanged };
}

export function replaceLuaStringsSinglePass(luaText, dict) {
    const lookup = new Map();
    for (const [srcStr, dstStr] of Object.entries(dict)) {
        const c1 = escapeLuaStr(srcStr, true);
        const c2 = escapeLuaStr(srcStr, false);
        lookup.set(c1, '"' + escapeLuaStr(dstStr, true) + '"');
        if (c2 !== c1) {
            lookup.set(c2, '"' + escapeLuaStr(dstStr, false) + '"');
        }
    }
    if (!lookup.size) return { luaText, changed: 0 };

    let changed = 0;
    const replaced = luaText.replace(/"((?:\\.|[^"\\])*)"/g, (full, inner) => {
        const hit = lookup.get(inner);
        if (hit !== undefined) {
            changed++;
            return hit;
        }
        return full;
    });
    return { luaText: replaced, changed };
}

export function applyExtraTranslationsToLangBundle(buf, translations, stats) {
    if (!translations || typeof translations !== 'object') return buf;
    const { buf: outBuf, changedCount } = transformLuaTextAssetsInBundle(buf, (tName, decodeLua) => {
        const dict = translations[tName];
        if (!dict) return null;
        const res = replaceLuaStringsSinglePass(decodeLua(), dict);
        return res.changed > 0 ? res : null;
    });
    if (changedCount > 0) {
        if (stats) stats.extraTextReplaced += changedCount;
        console.log(TAG, `Applied extra translations: replaced ${changedCount} entries`);
    }
    return outBuf;
}

export function patchNoticeBundle(buf) {
    const { buf: outBuf, changedCount } = transformLuaTextAssetsInBundle(buf, (tName, decodeLua) => {
        if (tName !== 'UI_Notice.lua') return null;
        const luaText = decodeLua();
        const retIdx = luaText.lastIndexOf('return UI_Notice');
        if (retIdx === -1) return null;
        const patched = luaText.slice(0, retIdx) + NOTICE_HOOK_LUA + luaText.slice(retIdx);
        return { luaText: patched, changed: 1 };
    });
    if (changedCount > 0) {
        console.log(TAG, 'Patched UI_Notice.lua (bridge mode)');
    }
    return outBuf;
}

export function patchToolsBundle(buf) {
    const { buf: outBuf, changedCount } = transformLuaTextAssetsInBundle(buf, (tName, decodeLua) => {
        if (tName === 'Tools.lua') {
            const luaText = decodeLua();
            const retIdx = luaText.lastIndexOf('return Tools');
            if (retIdx === -1) return null;
            return { luaText: luaText.slice(0, retIdx) + TOOLS_HOOK_LUA + luaText.slice(retIdx), changed: 1 };
        }
        if (tName === 'UITool.lua') {
            const luaText = decodeLua();
            const needle = 'LangMgr.prefer_language==ELangStr.Kr';
            if (!luaText.includes(needle)) return null;
            return {
                luaText: luaText.replaceAll(needle, '(LangMgr.prefer_language==ELangStr.Kr or LangMgr.prefer_language==ELangStr.Jp)'),
                changed: 1
            };
        }
        return null;
    });
    if (changedCount > 0) {
        console.log(TAG, `Patched Tools.lua / UITool.lua for KR font routing (${changedCount} scripts)`);
    }
    return outBuf;
}

#!/usr/bin/env node
// =============================================================================
// Mahjong Soul JP -> KR Glossary Auto-Updater
// Fetches the latest official v4/jp language bundle from appstatic.mahjongsoul.com,
// extracts official JP->KR terminology (characters, CVs, skins, items, titles,
// rooms, ranks, yaku, shop goods) + local collab overrides in data/characters/,
// and merges them into data/glossary.json while preserving existing manual entries.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CORE_PATH = path.join(ROOT, 'src', 'userscript.core.js');
const GLOSSARY_PATH = path.join(ROOT, 'data', 'glossary.json');
const CHARS_DIR = path.join(ROOT, 'data', 'characters');

const CDN_BASE = 'https://appstatic.mahjongsoul.com/v4/jp/resources/ab/WebGL/DXT/';
const LUA_XOR_KEY = new TextEncoder().encode('wrelupqezdfrqdsd');

const ITEM_WHITELIST_RE = /立直演出|和了演出|立直棒|雀卓|フレーム|背景|スタンプ|の巻物|の福袋|の彼方/;

const TARGET_TABLES = [
    { name: 'item_definition_character_name', minLen: 2 },
    { name: 'item_definition_character_desc_cv', minLen: 2 },
    { name: 'item_definition_skin_name', minLen: 3 },
    { name: 'item_definition_item_name', minLen: 5, includePattern: ITEM_WHITELIST_RE },
    { name: 'item_definition_title_name', minLen: 3 },
    { name: 'item_definition_currency_name', minLen: 2 },
    { name: 'mall_month_ticket_name', minLen: 3 },
    { name: 'desktop_matchmode_room_name', minLen: 3 },
    { name: 'level_definition_level_definition_name', minLen: 2 },
    { name: 'fan_fan_name', minLen: 2 }
];

// Minimal set of ambiguous words in otherwise clean proper-noun tables
const EXCLUDED_KEYS = new Set([
    '未来', '平和', '過熱', '特別対局', 'デフォルトスキン', '称号なし'
]);

const EXTRA_OVERRIDE_FILES = {
    item_definition_character_name: 'item_definition_character_name_kr.json',
    item_definition_character_desc_cv: 'item_definition_character_desc_cv_kr.json',
    item_definition_skin_name: 'item_definition_skin_name_kr.json'
};

function loadCoreHelpers() {
    const code = fs.readFileSync(CORE_PATH, 'utf8');
    const mod = { exports: {} };
    vm.runInNewContext(code, {
        window: { fetch: () => {} },
        module: mod,
        exports: mod.exports,
        console: { log() {}, warn() {}, error() {} },
        TextEncoder,
        TextDecoder,
        URL,
        Response,
        Headers,
        Uint8Array,
        DataView,
        ArrayBuffer,
        Map,
        Set,
        Proxy,
        Promise,
        setTimeout
    });
    return mod.exports;
}

function decodeBundleInfoSO(core, buf) {
    const parsed = core.unpackUnityFS(new Uint8Array(buf));
    const raw = parsed.payload;
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const dec = new TextDecoder();
    const marker = Buffer.from('shaders_', 'utf8');
    const idx = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).indexOf(marker);
    if (idx < 8) throw new Error('Could not locate bundle list in BundleInfoSO');

    let p = idx - 8;
    const bundleCount = dv.getUint32(p, true); p += 4;
    const bundles = new Array(bundleCount);
    for (let i = 0; i < bundleCount; i++) {
        const len = dv.getUint32(p, true); p += 4;
        bundles[i] = dec.decode(raw.subarray(p, p + len));
        p += ((len + 3) & ~3) + 4;
    }

    const assetCount = dv.getUint32(p, true); p += 4;
    const assets = new Array(assetCount);
    for (let i = 0; i < assetCount; i++) {
        const len = dv.getUint32(p, true); p += 4;
        const assetPath = dec.decode(raw.subarray(p, p + len));
        p += (len + 3) & ~3;
        const bidx = dv.getUint32(p, true); p += 4;
        assets[i] = [assetPath, bidx];
    }
    return { bundles, assets };
}

function readLuaStringArray(sfBuf, assetName) {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(assetName.length, 0);
    const needle = Buffer.concat([lenBuf, Buffer.from(assetName, 'utf8')]);
    const idx = sfBuf.indexOf(needle);
    if (idx === -1) return [];

    const scriptOff = idx + 4 + ((assetName.length + 3) & ~3);
    const slen = sfBuf.readUInt32LE(scriptOff);
    const enc = sfBuf.subarray(scriptOff + 4, scriptOff + 4 + slen);
    const out = new Uint8Array(slen);
    for (let i = 0; i < slen; i++) out[i] = enc[i] ^ LUA_XOR_KEY[i & 15];

    const txt = new TextDecoder().decode(out);
    const m = txt.match(/local a=\{([\s\S]*?)\}/);
    if (!m) return [];
    return [...m[1].matchAll(/"((?:\\.|[^"\\])*)"/g)].map(x =>
        x[1].replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\')
    );
}

function loadExtraOverrides(tableBase) {
    const file = EXTRA_OVERRIDE_FILES[tableBase];
    if (!file) return {};
    const full = path.join(CHARS_DIR, file);
    if (!fs.existsSync(full)) return {};
    try {
        return JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch {
        return {};
    }
}

async function fetchBuffer(url) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
    return new Uint8Array(await resp.arrayBuffer());
}

async function main() {
    const core = loadCoreHelpers();

    console.log('1) Fetching latest BundleInfoSO...');
    const infoBuf = await fetchBuffer(CDN_BASE + 'bundle_info_so.majset');
    const { bundles, assets } = decodeBundleInfoSO(core, infoBuf);

    const targetAsset = 'LuaByte/Lua/Excels/Langs/item_definition_character_name_jp.lua.bytes';
    const found = assets.find(([p]) => p === targetAsset);
    if (!found) throw new Error(`Asset not found in BundleInfoSO: ${targetAsset}`);
    const langBundleName = bundles[found[1]];

    console.log(`2) Fetching language bundle (${langBundleName})...`);
    const langBuf = await fetchBuffer(CDN_BASE + langBundleName);
    const parsed = core.unpackUnityFS(langBuf);
    const sf = parsed.payload.subarray(parsed.nodes[0].offset, parsed.nodes[0].offset + parsed.nodes[0].size);
    const sfBuf = Buffer.from(sf.buffer, sf.byteOffset, sf.byteLength);

    const existing = fs.existsSync(GLOSSARY_PATH)
        ? JSON.parse(fs.readFileSync(GLOSSARY_PATH, 'utf8'))
        : {};

    const updated = { ...existing };
    let added = 0;

    console.log('3) Extracting official JP -> KR tables...');
    for (const { name: base, minLen, includePattern } of TARGET_TABLES) {
        const jpArr = readLuaStringArray(sfBuf, `${base}_jp.lua`);
        const krArr = readLuaStringArray(sfBuf, `${base}_kr.lua`);
        const overrides = loadExtraOverrides(base);
        let tableAdded = 0;

        for (let i = 0; i < Math.min(jpArr.length, krArr.length); i++) {
            const jp = jpArr[i].trim();
            const rawKr = krArr[i].trim();
            const kr = (overrides[rawKr] || rawKr).trim();

            if (jp.length < minLen || !kr || jp === kr) continue;
            if (includePattern && !includePattern.test(jp)) continue;
            if (EXCLUDED_KEYS.has(jp)) continue;
            if (jp.includes('\n') || kr.includes('\n')) continue;
            if (/^[\x00-\x7F]+$/.test(jp)) continue;
            if (!/[\uac00-\ud7a3]/.test(kr)) continue;

            if (!(jp in updated)) {
                updated[jp] = kr;
                added++;
                tableAdded++;
            }
        }
        console.log(`   - ${base}: +${tableAdded} new`);
    }

    for (const bad of EXCLUDED_KEYS) delete updated[bad];

    fs.writeFileSync(GLOSSARY_PATH, JSON.stringify(updated, null, 2) + '\n', 'utf8');
    console.log(`\nDone! data/glossary.json now has ${Object.keys(updated).length} entries (+${added} added).`);
}

main().catch((err) => {
    console.error('update-glossary failed:', err);
    process.exit(1);
});

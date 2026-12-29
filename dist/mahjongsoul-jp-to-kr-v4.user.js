// ==UserScript==
// @name         MahjongSoul_JP_to_KR
// @namespace    mahjongsoul-jp-to-kr-v4
// @version      4.0.18.5
// @description  작혼 일본 서버 한글 패치
// @author       GomPam
// @license      MIT
// @icon         https://game.mahjongsoul.com/icon.png
// @homepageURL  https://github.com/gompam/mahjongsoul-jp-to-kr
// @supportURL   https://github.com/gompam/mahjongsoul-jp-to-kr/issues
// @downloadURL  https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/dist/mahjongsoul-jp-to-kr-v4.user.js
// @updateURL    https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/dist/mahjongsoul-jp-to-kr-v4.user.js
// @match        https://game.mahjongsoul.com/*
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    // --- src/shared/binary.js ---
    const TAG = '[MajSoul_KR]';
    const textDecoder = new TextDecoder('utf-8');
    const textEncoder = new TextEncoder();

    function readCStr(u8, pos) {
        let end = pos;
        while (end < u8.length && u8[end] !== 0) end++;
        return [textDecoder.decode(u8.subarray(pos, end)), end + 1];
    }

    function findBytes(haystack, needle, startPos = 0) {
        outer: for (let i = startPos; i <= haystack.length - needle.length; i++) {
            for (let j = 0; j < needle.length; j++) {
                if (haystack[i + j] !== needle[j]) continue outer;
            }
            return i;
        }
        return -1;
    }

    // --- src/unity/lz4.js ---
    function lz4Decompress(src, uncompressedSize) {
        const out = new Uint8Array(uncompressedSize);
        let i = 0;
        let o = 0;
        const n = src.length;
        while (i < n && o < uncompressedSize) {
            const token = src[i++];
            let litLen = token >>> 4;
            if (litLen === 15) {
                let b;
                do {
                    b = src[i++];
                    litLen += b;
                } while (b === 255);
            }
            out.set(src.subarray(i, i + litLen), o);
            i += litLen;
            o += litLen;
            if (i >= n || o >= uncompressedSize) break;

            const offset = src[i] | (src[i + 1] << 8);
            i += 2;
            let matchLen = (token & 0x0f) + 4;
            if (matchLen === 19) {
                let b;
                do {
                    b = src[i++];
                    matchLen += b;
                } while (b === 255);
            }
            const start = o - offset;
            for (let j = 0; j < matchLen; j++) {
                out[o++] = out[start + j];
            }
        }
        return out;
    }

    // --- src/unity/unityfs.js ---
    function unpackUnityFS(buf) {
        const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        let p = 0;
        let sig, uVer, uRev;
        [sig, p] = readCStr(u8, p);
        if (sig !== 'UnityFS') throw new Error('Not a UnityFS bundle: ' + sig);
        const ver = dv.getUint32(p, false); p += 4;
        [uVer, p] = readCStr(u8, p);
        [uRev, p] = readCStr(u8, p);
        const sizeHi = dv.getUint32(p, false);
        const sizeLo = dv.getUint32(p + 4, false);
        const fileSize = sizeHi * 4294967296 + sizeLo;
        p += 8;
        const compInfoSz = dv.getUint32(p, false); p += 4;
        const uncompInfoSz = dv.getUint32(p, false); p += 4;
        const flags = dv.getUint32(p, false); p += 4;

        if (ver >= 7) {
            p = (p + 15) & ~15;
        }

        const infoCompType = flags & 0x3f;
        const infoAtEnd = (flags & 0x80) !== 0;
        let infoRaw;
        if (infoAtEnd) {
            infoRaw = u8.subarray(u8.length - compInfoSz);
        } else {
            infoRaw = u8.subarray(p, p + compInfoSz);
            p += compInfoSz;
        }

        let info;
        if (infoCompType === 0) {
            info = infoRaw;
        } else if (infoCompType === 2 || infoCompType === 3) {
            info = lz4Decompress(infoRaw, uncompInfoSz);
        } else {
            throw new Error('Unsupported UnityFS info compression: ' + infoCompType);
        }

        const idv = new DataView(info.buffer, info.byteOffset, info.byteLength);
        let ip = 16; // skip 16-byte hash
        const numBlocks = idv.getUint32(ip, false); ip += 4;
        const blocks = [];
        let totalUncomp = 0;
        for (let k = 0; k < numBlocks; k++) {
            const usz = idv.getUint32(ip, false);
            const csz = idv.getUint32(ip + 4, false);
            const bflags = idv.getUint16(ip + 8, false);
            ip += 10;
            blocks.push({ usz, csz, bflags });
            totalUncomp += usz;
        }

        const numNodes = idv.getUint32(ip, false); ip += 4;
        const nodes = [];
        for (let k = 0; k < numNodes; k++) {
            const offHi = idv.getUint32(ip, false);
            const offLo = idv.getUint32(ip + 4, false);
            const szHi = idv.getUint32(ip + 8, false);
            const szLo = idv.getUint32(ip + 12, false);
            const nflags = idv.getUint32(ip + 16, false);
            ip += 20;
            let name;
            [name, ip] = readCStr(info, ip);
            nodes.push({
                offset: offHi * 4294967296 + offLo,
                size: szHi * 4294967296 + szLo,
                flags: nflags,
                name
            });
        }

        if ((flags & 0x200) !== 0) {
            p = (p + 15) & ~15;
        }

        const payload = new Uint8Array(totalUncomp);
        let outOff = 0;
        for (const blk of blocks) {
            const chunk = u8.subarray(p, p + blk.csz);
            p += blk.csz;
            const bt = blk.bflags & 0x3f;
            if (bt === 0) {
                payload.set(chunk, outOff);
            } else if (bt === 2 || bt === 3) {
                payload.set(lz4Decompress(chunk, blk.usz), outOff);
            } else {
                throw new Error('Unsupported UnityFS block compression: ' + bt);
            }
            outOff += blk.usz;
        }

        return { sig, ver, uVer, uRev, fileSize, flags, nodes, payload };
    }

    function packUnityFSUncompressed(parsed, newPayload, newNodes) {
        const nodes = newNodes || parsed.nodes;
        const payload = newPayload || parsed.payload;

        const encodedNodeNames = nodes.map(nd => textEncoder.encode(nd.name + '\0'));
        let infoSize = 16 + 4 + 10 + 4;
        for (let i = 0; i < nodes.length; i++) {
            infoSize += 20 + encodedNodeNames[i].length;
        }
        const info = new Uint8Array(infoSize);
        const idv = new DataView(info.buffer);
        let ip = 16;
        idv.setUint32(ip, 1, false); ip += 4;
        idv.setUint32(ip, payload.length, false);
        idv.setUint32(ip + 4, payload.length, false);
        idv.setUint16(ip + 8, 0, false);
        ip += 10;

        idv.setUint32(ip, nodes.length, false); ip += 4;
        for (let i = 0; i < nodes.length; i++) {
            const nd = nodes[i];
            idv.setUint32(ip, Math.floor(nd.offset / 4294967296), false);
            idv.setUint32(ip + 4, nd.offset >>> 0, false);
            idv.setUint32(ip + 8, Math.floor(nd.size / 4294967296), false);
            idv.setUint32(ip + 12, nd.size >>> 0, false);
            idv.setUint32(ip + 16, nd.flags, false);
            ip += 20;
            info.set(encodedNodeNames[i], ip);
            ip += encodedNodeNames[i].length;
        }

        const sigBytes = textEncoder.encode(parsed.sig + '\0');
        const uVerBytes = textEncoder.encode(parsed.uVer + '\0');
        const uRevBytes = textEncoder.encode(parsed.uRev + '\0');
        let hdrLen = sigBytes.length + 4 + uVerBytes.length + uRevBytes.length + 20;
        const ver = parsed.ver;
        if (ver >= 7) {
            hdrLen = (hdrLen + 15) & ~15;
        }
        const dataOffset = ((hdrLen + info.length) + 15) & ~15;
        const totalSize = dataOffset + payload.length;

        const out = new Uint8Array(totalSize);
        const dv = new DataView(out.buffer);
        let p = 0;
        out.set(sigBytes, p); p += sigBytes.length;
        dv.setUint32(p, ver, false); p += 4;
        out.set(uVerBytes, p); p += uVerBytes.length;
        out.set(uRevBytes, p); p += uRevBytes.length;
        dv.setUint32(p, Math.floor(totalSize / 4294967296), false);
        dv.setUint32(p + 4, totalSize >>> 0, false);
        p += 8;
        dv.setUint32(p, info.length, false); p += 4;
        dv.setUint32(p, info.length, false); p += 4;
        dv.setUint32(p, 0x240, false); p += 4;

        out.set(info, hdrLen);
        out.set(payload, dataOffset);
        return out;
    }

    // --- src/unity/serialized-file.js ---
    function parseSerializedFileV22(buf, parseExternals = false) {
        const parsed = unpackUnityFS(buf);
        const nodes = parsed.nodes;
        if (!nodes.length) return null;

        // Node 0 is always the SerializedFile (CAB-xxxx); remaining nodes (if any) are .resS
        const sfNode = nodes[0];
        const sf = parsed.payload.subarray(sfNode.offset, sfNode.offset + sfNode.size);
        const restPayload = parsed.payload.subarray(sfNode.offset + sfNode.size);
        const dv = new DataView(sf.buffer, sf.byteOffset, sf.byteLength);

        const sfVer = dv.getUint32(8, false);
        if (sfVer < 22) throw new Error('Unsupported SerializedFile version: ' + sfVer);
        const origMetadataSize = dv.getUint32(20, false);
        const dataOff = dv.getUint32(32, false) * 4294967296 + dv.getUint32(36, false);

        let p = 48;
        let _uVer;
        [_uVer, p] = readCStr(sf, p);
        const enableTT = sf[p + 4];
        p += 5;

        const typeCnt = dv.getUint32(p, true); p += 4;
        const types = new Array(typeCnt);
        for (let i = 0; i < typeCnt; i++) {
            const cid = dv.getInt32(p, true); p += 4;
            p += 3; // isStripped (1) + scriptTypeIndex (2)
            if (cid === 114) p += 16; // scriptID
            p += 16; // oldTypeHash
            if (enableTT) {
                const nNodes = dv.getUint32(p, true);
                const strBufSz = dv.getUint32(p + 4, true);
                p += 8 + nNodes * 32 + strBufSz;
                const nDeps = dv.getUint32(p, true);
                p += 4 + nDeps * 4;
            }
            types[i] = cid;
        }

        const objCnt = dv.getUint32(p, true); p += 4;
        p = (p + 3) & ~3;

        const objs = new Array(objCnt);
        for (let i = 0; i < objCnt; i++) {
            const entryOff = p;
            const pathIdLo = dv.getUint32(p, true);
            const pathIdHi = dv.getUint32(p + 4, true);
            const byteStart = dv.getUint32(p + 12, true) * 4294967296 + dv.getUint32(p + 8, true);
            const byteSize = dv.getUint32(p + 16, true);
            const typeIdx = dv.getUint32(p + 20, true);
            objs[i] = { entryOff, pathIdLo, pathIdHi, byteStart, byteSize, classId: types[typeIdx] };
            p += 24;
        }

        let extStart = 0, extCnt = 0, extEnd = 0, externals = null;
        if (parseExternals) {
            const scriptCnt = dv.getUint32(p, true); p += 4;
            p += scriptCnt * 12;
            extStart = p;
            extCnt = dv.getUint32(p, true); p += 4;
            externals = new Array(extCnt);
            for (let i = 0; i < extCnt; i++) {
                let _tmp;
                [_tmp, p] = readCStr(sf, p);
                p += 20; // 16-byte GUID + int32 type
                let pathName;
                [pathName, p] = readCStr(sf, p);
                externals[i] = pathName;
            }
            extEnd = p;
        }

        return { parsed, nodes, sfNode, sf, restPayload, dv, origMetadataSize, dataOff, objs, extStart, extCnt, extEnd, externals };
    }

    /**
     * Shared SerializedFile v22 object-data rebuilder & UnityFS repacker.
     * Eliminates duplicated 8-byte alignment, 64-bit size header patching,
     * object-table offset updates, and multi-node (.resS) shifting.
     */
    function rebuildSerializedFileV22(ctx, transformObject, options = {}) {
        const { parsed, nodes, sf, restPayload, dataOff, objs } = ctx;
        const headerBytes = options.headerBytes || sf.subarray(0, dataOff);
        const newDataOff = options.newDataOff !== undefined ? options.newDataOff : dataOff;
        const objectSwaps = options.objectSwaps || null;
        const cabMutateSuffix = options.cabMutateSuffix || null;

        const sorted = objs.slice().sort((a, b) => a.byteStart - b.byteStart);
        const newChunks = [];
        const layout = new Map();
        let cursor = 0;

        for (let i = 0; i < sorted.length; i++) {
            const o = sorted[i];
            const origBytes = sf.subarray(dataOff + o.byteStart, dataOff + o.byteStart + o.byteSize);
            const outBytes = transformObject ? (transformObject(o, origBytes) || origBytes) : origBytes;

            const alignedCursor = (cursor + 7) & ~7;
            if (alignedCursor > cursor) {
                newChunks.push(new Uint8Array(alignedCursor - cursor));
                cursor = alignedCursor;
            }
            layout.set(o, { byteStart: cursor, byteSize: outBytes.length });
            newChunks.push(outBytes);
            cursor += outBytes.length;
        }

        const newSfLen = newDataOff + cursor;
        const newSf = new Uint8Array(newSfLen);
        newSf.set(headerBytes, 0);
        let wp = newDataOff;
        for (const ch of newChunks) {
            newSf.set(ch, wp);
            wp += ch.length;
        }

        const nsdv = new DataView(newSf.buffer);
        nsdv.setUint32(24, Math.floor(newSfLen / 4294967296), false);
        nsdv.setUint32(28, newSfLen >>> 0, false);

        for (const o of objs) {
            const pos = layout.get(o);
            nsdv.setUint32(o.entryOff + 8, pos.byteStart >>> 0, true);
            nsdv.setUint32(o.entryOff + 12, Math.floor(pos.byteStart / 4294967296), true);
            nsdv.setUint32(o.entryOff + 16, pos.byteSize, true);
        }

        if (objectSwaps && objectSwaps.length) {
            for (const [o1, o2] of objectSwaps) {
                const tmp = newSf.slice(o1.entryOff + 8, o1.entryOff + 20);
                newSf.set(newSf.subarray(o2.entryOff + 8, o2.entryOff + 20), o1.entryOff + 8);
                newSf.set(tmp, o2.entryOff + 8);
            }
        }

        const delta = newSfLen - sf.length;
        const newPayload = new Uint8Array(newSfLen + restPayload.length);
        newPayload.set(newSf, 0);
        newPayload.set(restPayload, newSfLen);

        const newNodes = nodes.map((nd, idx) => {
            let name = nd.name;
            if (cabMutateSuffix && name.startsWith('CAB-') && name.length >= 36) {
                const last = name[35];
                const nextChar = last === cabMutateSuffix ? '0' : cabMutateSuffix;
                name = name.slice(0, 35) + nextChar + name.slice(36);
            }
            if (idx === 0) {
                return { ...nd, name, offset: 0, size: newSfLen };
            }
            return { ...nd, name, offset: nd.offset + delta };
        });

        return packUnityFSUncompressed(parsed, newPayload, newNodes);
    }

    // --- src/unity/bundle-info.js ---
    function decodeBundleInfoSO(buf) {
        const parsed = unpackUnityFS(buf);
        const raw = parsed.payload;
        const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

        const marker = textEncoder.encode('shaders_');
        const idx = findBytes(raw, marker, 0);
        if (idx < 8) throw new Error('Could not locate bundle list in BundleInfoSO');

        let p = idx - 8;
        const bundleCount = dv.getUint32(p, true); p += 4;
        const bundles = new Array(bundleCount);
        for (let i = 0; i < bundleCount; i++) {
            const len = dv.getUint32(p, true); p += 4;
            const name = textDecoder.decode(raw.subarray(p, p + len));
            p += (len + 3) & ~3;
            p += 4;
            bundles[i] = name;
        }

        const assetCount = dv.getUint32(p, true); p += 4;
        const assets = new Array(assetCount);
        for (let i = 0; i < assetCount; i++) {
            const len = dv.getUint32(p, true); p += 4;
            const assetPath = textDecoder.decode(raw.subarray(p, p + len));
            p += (len + 3) & ~3;
            const bidx = dv.getUint32(p, true); p += 4;
            assets[i] = [assetPath, bidx];
        }
        return { bundles, assets };
    }

    function buildKrVisualMapping(jpInfo, krInfo, visualMap) {
        const krPathToBundle = new Map();
        for (const [apath, bidx] of krInfo.assets) {
            krPathToBundle.set(apath.toLowerCase(), krInfo.bundles[bidx]);
        }

        const jpByBundle = new Map();
        for (const [apath, bidx] of jpInfo.assets) {
            const bn = jpInfo.bundles[bidx];
            let arr = jpByBundle.get(bn);
            if (!arr) { arr = []; jpByBundle.set(bn, arr); }
            arr.push(apath);
        }

        visualMap.clear();
        for (const [jb, paths] of jpByBundle.entries()) {
            if (!paths.some(p => p.includes('/jp/') || p.includes('_jp_') || p.includes('_jp.'))) continue;
            if (paths.some(p => p.startsWith('LuaByte/') || p.startsWith('MyAssets/fonts/') || p.startsWith('MyAssets/docs/'))) continue;
            // Skip .prefab / .mat bundles whose external CAB- dependencies are not in JP's BundleInfoSO
            if (paths.some(p => p.endsWith('.prefab') || p.endsWith('.mat'))) continue;

            const krTargets = new Set();
            const pathMap = new Map();
            let allOk = true;

            for (const p of paths) {
                const pl = p.toLowerCase();
                const candKr = pl.replaceAll('/jp/', '/kr/').replaceAll('_jp_', '_kr_').replaceAll('_jp.', '_kr.');
                if (candKr !== pl && krPathToBundle.has(candKr)) {
                    krTargets.add(krPathToBundle.get(candKr));
                    pathMap.set(candKr, pl);
                } else {
                    allOk = false;
                    break;
                }
            }

            if (allOk && krTargets.size === 1) {
                const krBundleName = krTargets.values().next().value;
                visualMap.set(jb, { krBundleName, pathMap });
            }
        }
        console.log(TAG, `Visual bundle mapping ready: ${visualMap.size} bundles`);
    }

    // --- src/lua/hooks (inlined from src/lua/*.lua) ---
    const NOTICE_HOOK_LUA = "\ndo\n    local _krN, _krC, _krM, _krL, _krF = {}, {}, false, false, false\n    local _krB = \"https://__majsoul_kr__.local/\"\n    local _krH = '0123456789abcdef'\n\n    local function _h(s)\n        local v = 0\n        for i = 1, #s do\n            v = (v * 131 + string.byte(s, i)) % 4294967296\n        end\n        local o = ''\n        for _ = 1, 8 do\n            local d = v % 16\n            o = string.sub(_krH, d + 1, d + 1) .. o\n            v = math.floor(v / 16)\n        end\n        return o\n    end\n\n    local function _enc(s)\n        return (string.gsub(s, '[^%w%-_%.~]', function(c)\n            return string.format('%%%02X', string.byte(c))\n        end))\n    end\n\n    local function _rr()\n        pcall(function()\n            if UI_Notice.Inst and UI_Notice.noticeList then\n                for _, it in ipairs(UI_Notice.noticeList) do\n                    if it and it.transform and it.transform.gameObject.activeSelf then\n                        UI_Notice.Inst:RenderLeft(it)\n                    end\n                end\n                if UI_Notice.Inst.curNoticeIndex and UI_Notice.Inst.curNoticeIndex > 0 then\n                    UI_Notice.Inst:RenderRight(UI_Notice.Inst.curNoticeIndex)\n                end\n            end\n        end)\n    end\n\n    local function _sync()\n        if _krF or (_krL and not _krM) or not LuaTools or not LuaTools.AsyncHttpsGet then return end\n        _krF = true\n        local u = _krB .. (_krL and 'notices?refresh=1' or 'notices')\n        local ok = pcall(function()\n            LuaTools.AsyncHttpsGet(u, function(body, err)\n                _krF = false\n                if err == nil and body then\n                    local ok2, m = pcall(function() return require('cjson').decode(body) end)\n                    if ok2 and type(m) == 'table' then\n                        _krN, _krC, _krL, _krM = m, {}, true, false\n                        _rr()\n                    end\n                end\n            end)\n        end)\n        if not ok then _krF = false end\n    end\n\n    local function _get(B)\n        if not B then return nil end\n        local c = _krC[B]\n        if c ~= nil then return c or nil end\n        local k = _h((B.title or '') .. '\\n' .. (B.content or ''))\n        local tr = _krN[k] or false\n        if _krL then\n            _krC[B] = tr\n            if not tr then\n                _krM = true\n                if LuaTools and LuaTools.AsyncHttpsGetSprite then\n                    pcall(function()\n                        local j = require('cjson').encode({ hash = k, title = B.title or '', content = B.content or '' })\n                        LuaTools.AsyncHttpsGetSprite(_krB .. 'notices/report?d=' .. _enc(j), function() end)\n                    end)\n                end\n            end\n        end\n        return tr or nil\n    end\n\n    local _os = UI_Notice.OnShow\n    UI_Notice.OnShow = function(self, g)\n        _sync()\n        return _os(self, g)\n    end\n\n    local _ol = UI_Notice.RenderLeft\n    UI_Notice.RenderLeft = function(self, r)\n        local res = _ol(self, r)\n        pcall(function()\n            if r and UI_Notice.announcements then\n                local tr = _get(UI_Notice.announcements[r.index])\n                if tr and r.title then r.title.text = tr.t end\n            end\n        end)\n        return res\n    end\n\n    local _or = UI_Notice.RenderRight\n    UI_Notice.RenderRight = function(self, A)\n        local l = UI_Notice.announcements\n        local o = l and l[A]\n        local tr = o and _get(o)\n        if tr then\n            l[A] = setmetatable({ title = tr.t, content = tr.c }, { __index = o })\n            local ok, res = pcall(_or, self, A)\n            l[A] = o\n            if ok then return res end\n        end\n        return _or(self, A)\n    end\nend\n";
    const TOOLS_HOOK_LUA = "\ndo\n    if Tools and Tools.originFontLocalizationMap and Tools.originFontLocalizationMap[\"HYWenHei-75W\"] then\n        Tools.originFontLocalizationMap[\"HYWenHei-75W\"].jp = \"jp/jp_jiye.ttf\"\n    end\n\n    local _origFontOfLoc = Tools and Tools.FontOfLocalization\n    if _origFontOfLoc then\n        Tools.FontOfLocalization = function(et, eu)\n            if eu and (LangMgr.prefer_language == ELangStr.Kr or LangMgr.prefer_language == ELangStr.Jp) then\n                return \"jp/jp_gothic.ttf\"\n            end\n            return _origFontOfLoc(et, eu)\n        end\n    end\n\n    if Tools and Tools.FitFont_NotoSansKR then\n        Tools.FitFont_NotoSansKR = function(gm)\n            if gm and (LangMgr.prefer_language == 'kr' or LangMgr.prefer_language == 'jp') then\n                local f = LuaTools.LoadFont('jp/jp_gothic.ttf')\n                if f then gm.font = f end\n            end\n        end\n    end\nend\n";

    // --- src/patchers/container.js ---
    function retargetAssetBundleContainers(buf, mapFn, cabMutateSuffix, foldersWithKrMat) {
        const ctx = parseSerializedFileV22(buf, false);
        if (!ctx) return buf;
        const { sf, dv, dataOff, objs } = ctx;
        const abObj = objs.find(o => o.classId === 142);

        if (!abObj) {
            throw new Error('AssetBundle (142) object not found in SerializedFile');
        }

        const abAbsStart = dataOff + abObj.byteStart;
        const abBytes = sf.subarray(abAbsStart, abAbsStart + abObj.byteSize);
        const abdv = new DataView(abBytes.buffer, abBytes.byteOffset, abBytes.byteLength);

        let ap = 0;
        const nameLen = abdv.getUint32(ap, true); ap += 4;
        ap += (nameLen + 3) & ~3;
        const preloadCnt = abdv.getUint32(ap, true); ap += 4;
        ap += preloadCnt * 12;

        const containerStart = ap;
        const containerCnt = abdv.getUint32(ap, true); ap += 4;
        const rawEntries = [];
        for (let i = 0; i < containerCnt; i++) {
            const klen = abdv.getUint32(ap, true); ap += 4;
            const key = textDecoder.decode(abBytes.subarray(ap, ap + klen));
            ap += (klen + 3) & ~3;
            const assetInfo = abBytes.subarray(ap, ap + 20);
            ap += 20;
            rawEntries.push({ key, assetInfo });
        }
        const abTail = abBytes.subarray(ap);
        const allKeys = new Set(rawEntries.map(e => e.key));

        const byPathId = new Map();
        for (const o of objs) {
            const pLo = dv.getUint32(o.entryOff, true);
            const pHi = dv.getUint32(o.entryOff + 4, true);
            byPathId.set(pHi + ':' + pLo, o);
        }
        const keyToObj = new Map();
        for (const e of rawEntries) {
            const edv = new DataView(e.assetInfo.buffer, e.assetInfo.byteOffset, e.assetInfo.byteLength);
            if (edv.getInt32(8, true) === 0) {
                const pidKey = edv.getUint32(16, true) + ':' + edv.getUint32(12, true);
                const o = byPathId.get(pidKey);
                if (o) keyToObj.set(e.key, o);
            }
        }

        const matObjectSwaps = [];
        const matSwappedPairs = new Set();
        const entries = [];
        let changed = 0;
        for (const e of rawEntries) {
            let newKey = mapFn(e.key, allKeys);
            const isMat = e.key.endsWith('.mat');
            const texFolder = e.key.includes('/texture/') ? e.key.slice(0, e.key.indexOf('/texture/')) : '';
            const hasSiblingKrMat = texFolder && foldersWithKrMat && foldersWithKrMat.has(texFolder);
            const isDirectTex = (e.key.endsWith('.png') || e.key.endsWith('.jpg')) && !hasSiblingKrMat;
            if (newKey !== e.key && (isMat || isDirectTex)) {
                const o1 = keyToObj.get(e.key);
                const o2 = keyToObj.get(newKey);
                const targetCid = isMat ? 21 : 28;
                if (o1 && o2 && o1 !== o2 && o1.classId === targetCid && o2.classId === targetCid) {
                    const pairId = e.key < newKey ? e.key + '|' + newKey : newKey + '|' + e.key;
                    if (!matSwappedPairs.has(pairId)) {
                        matSwappedPairs.add(pairId);
                        matObjectSwaps.push([o1, o2]);
                    }
                    newKey = e.key;
                    changed++;
                }
            }
            if (newKey !== e.key) changed++;
            entries.push({ keyBytes: textEncoder.encode(newKey), assetInfo: e.assetInfo });
        }

        if (changed === 0 && !cabMutateSuffix) {
            return buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        }

        let newAbLen = containerStart + 4 + abTail.length;
        for (const e of entries) {
            newAbLen += 4 + ((e.keyBytes.length + 3) & ~3) + 20;
        }
        const newAb = new Uint8Array(newAbLen);
        const newAbDv = new DataView(newAb.buffer);
        newAb.set(abBytes.subarray(0, containerStart), 0);
        let wp = containerStart;
        newAbDv.setUint32(wp, entries.length, true); wp += 4;
        for (const e of entries) {
            newAbDv.setUint32(wp, e.keyBytes.length, true); wp += 4;
            newAb.set(e.keyBytes, wp);
            wp += (e.keyBytes.length + 3) & ~3;
            newAb.set(e.assetInfo, wp); wp += 20;
        }
        newAb.set(abTail, wp);

        return rebuildSerializedFileV22(
            ctx,
            (o, origBytes) => (o === abObj ? newAb : origBytes),
            { objectSwaps: matObjectSwaps, cabMutateSuffix }
        );
    }

    function patchInPlaceSwapBundle(buf, foldersWithKrMat) {
        let swapped = 0;
        const patched = retargetAssetBundleContainers(buf, (key, allKeys) => {
            const jpMatch = key.match(/^(.*)_jp(\.[^/]+(?:\.bytes)?)$/);
            if (jpMatch) {
                const krKey = jpMatch[1] + '_kr' + jpMatch[2];
                if (allKeys.has(krKey)) { swapped++; return krKey; }
                return key;
            }
            const krMatch = key.match(/^(.*)_kr(\.[^/]+(?:\.bytes)?)$/);
            if (krMatch) {
                const jpKey = krMatch[1] + '_jp' + krMatch[2];
                if (allKeys.has(jpKey)) return jpKey;
                const baseKey = krMatch[1] + krMatch[2];
                if (allKeys.has(baseKey)) { swapped++; return baseKey; }
                return key;
            }
            const dot = key.lastIndexOf('.');
            if (dot > key.lastIndexOf('/')) {
                const base = key.slice(0, dot);
                const ext = key.slice(dot);
                if (!allKeys.has(base + '_jp' + ext) && allKeys.has(base + '_kr' + ext)) {
                    return base + '_kr' + ext;
                }
            }
            return key;
        }, null, foldersWithKrMat);

        console.log(TAG, `Patched JP<->KR bundle: swapped ${swapped} assets!`);
        return patched;
    }

    function patchVoiceSubtitleBundle(krSourceBuf) {
        const patched = retargetAssetBundleContainers(
            krSourceBuf,
            key => key === 'luabyte/lua/excels/langs/voice_sound_words_kr.lua.bytes'
                ? 'luabyte/lua/excels/langs/voice_sound_words_jp.lua.bytes'
                : key,
            'd'
        );
        console.log(TAG, 'Patched voice_sound_words_jp -> voice_sound_words_kr!');
        return patched;
    }

    function patchKrAssetBundle(krBuf, pathMap) {
        return retargetAssetBundleContainers(
            krBuf,
            key => pathMap.get(key) || key,
            null
        );
    }

    // --- src/patchers/font.js ---
    function findEmbeddedFontData(ob) {
        const odv = new DataView(ob.buffer, ob.byteOffset, ob.byteLength);
        const limit = Math.min(ob.length - 12, 2048);
        for (let off = 4; off < limit; off++) {
            const b0 = ob[off], b1 = ob[off + 1], b2 = ob[off + 2], b3 = ob[off + 3];
            const isTtf = (b0 === 0 && b1 === 1 && b2 === 0 && b3 === 0);
            const isOtf = (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f);
            if (isTtf || isOtf) {
                const len = odv.getUint32(off - 4, true);
                if (len > 1000 && off + len <= ob.length) return { off, len };
            }
        }
        return null;
    }

    function extractFontBundleData(fontBundleBuf) {
        const ctx = parseSerializedFileV22(fontBundleBuf, true);
        if (!ctx) throw new Error('Empty UnityFS font bundle');
        const { sfNode, sf, dataOff, objs, externals } = ctx;

        let best = null;
        for (const o of objs) {
            if (o.classId === 128 && (!best || o.byteSize > best.byteSize)) best = o;
        }
        if (!best) throw new Error('No Font (128) object found in font bundle');

        const ob = sf.subarray(dataOff + best.byteStart, dataOff + best.byteStart + best.byteSize);
        const odv = new DataView(ob.buffer, ob.byteOffset, ob.byteLength);
        const found = findEmbeddedFontData(ob);
        if (!found) throw new Error('Could not locate embedded TTF/OTF in font bundle');

        const ttfBytes = ob.slice(found.off, found.off + found.len);
        const nlen = odv.getUint32(0, true);
        const lsOff = 4 + ((nlen + 3) & ~3);
        const lineSpacing = lsOff + 4 <= ob.length ? odv.getFloat32(lsOff, true) : null;
        const tail = ob.subarray(found.off + ((found.len + 3) & ~3));
        const tdv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
        const metrics = (lineSpacing !== null && tail.length >= 8)
            ? { lineSpacing, ascent: tdv.getFloat32(0, true), descent: tdv.getFloat32(4, true) }
            : null;

        let firstFallbackRef = null;
        if (tail.length >= 22 && externals && externals.length) {
            let tp = 12;
            const nameCnt = tdv.getUint32(tp, true); tp += 4;
            if (nameCnt <= 64) {
                let ok = true;
                for (let i = 0; i < nameCnt; i++) {
                    if (tp + 4 > tail.length) { ok = false; break; }
                    const slen = tdv.getUint32(tp, true); tp += 4;
                    if (slen > 256 || tp + slen > tail.length) { ok = false; break; }
                    tp += (slen + 3) & ~3;
                }
                if (ok && tp + 4 <= tail.length) {
                    const fbCnt = tdv.getUint32(tp, true); tp += 4;
                    if (fbCnt > 0 && fbCnt <= 64 && tp + 12 <= tail.length) {
                        const fid = tdv.getInt32(tp, true);
                        const pLo = tdv.getUint32(tp + 4, true);
                        const pHi = tdv.getUint32(tp + 8, true);
                        if (fid >= 1 && fid <= externals.length) {
                            const m = externals[fid - 1].match(/CAB-[0-9a-f]+/);
                            if (m) firstFallbackRef = { cabName: m[0], pathIdLo: pLo, pathIdHi: pHi };
                        }
                    }
                }
            }
        }

        return {
            ttfBytes,
            metrics,
            ref: { cabName: sfNode.name, pathIdLo: best.pathIdLo, pathIdHi: best.pathIdHi, byteSize: best.byteSize },
            firstFallbackRef
        };
    }

    function sfntTableChecksum(u8, offset, length) {
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        const padded = (length + 3) & ~3;
        let sum = 0;
        for (let i = 0; i < padded; i += 4) {
            sum = (sum + dv.getUint32(offset + i, false)) >>> 0;
        }
        return sum;
    }

    function stripEmptyGlyphsFromTtfCmap(ttfBytes) {
        const out = new Uint8Array(ttfBytes);
        if (out.length < 12 || out[0] !== 0 || out[1] !== 1 || out[2] !== 0 || out[3] !== 0) {
            return out;
        }
        const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
        const numTables = dv.getUint16(4, false);
        const tables = {};
        for (let i = 0; i < numTables; i++) {
            const dirOff = 12 + i * 16;
            const tag = String.fromCharCode(out[dirOff], out[dirOff + 1], out[dirOff + 2], out[dirOff + 3]);
            tables[tag] = {
                dirOff,
                offset: dv.getUint32(dirOff + 8, false),
                length: dv.getUint32(dirOff + 12, false)
            };
        }
        if (!tables.head || !tables.loca || !tables.cmap) return out;

        const idxFmt = dv.getInt16(tables.head.offset + 50, false);
        const locaOff = tables.loca.offset;
        const getGlyphLen = (gid) => idxFmt === 0
            ? (dv.getUint16(locaOff + (gid + 1) * 2, false) - dv.getUint16(locaOff + gid * 2, false)) * 2
            : (dv.getUint32(locaOff + (gid + 1) * 4, false) - dv.getUint32(locaOff + gid * 4, false));

        const cmapOff = tables.cmap.offset;
        const numSub = dv.getUint16(cmapOff + 2, false);
        let fmt4Rel = -1;
        for (let i = 0; i < numSub; i++) {
            const pid = dv.getUint16(cmapOff + 4 + i * 8, false);
            const rel = dv.getUint32(cmapOff + 8 + i * 8, false);
            if ((pid === 3 || pid === 0) && dv.getUint16(cmapOff + rel, false) === 4) {
                fmt4Rel = rel;
                break;
            }
        }
        if (fmt4Rel === -1) return out;

        const subOff = cmapOff + fmt4Rel;
        const origFmt4Len = dv.getUint16(subOff + 2, false);
        const lang = dv.getUint16(subOff + 4, false);
        const segCount = dv.getUint16(subOff + 6, false) >>> 1;
        const endOff = subOff + 14;
        const startOff = endOff + segCount * 2 + 2;
        const deltaOff = startOff + segCount * 2;
        const rangeOff = deltaOff + segCount * 2;

        const WHITESPACE = new Set([
            0x0020, 0x00A0, 0x2000, 0x2001, 0x2002, 0x2003,
            0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A, 0x3000
        ]);

        const kept = [];
        let removed = 0;
        for (let s = 0; s < segCount; s++) {
            const endCode = dv.getUint16(endOff + s * 2, false);
            const startCode = dv.getUint16(startOff + s * 2, false);
            const idDelta = dv.getInt16(deltaOff + s * 2, false);
            const idRangeOffset = dv.getUint16(rangeOff + s * 2, false);
            if (startCode === 0xFFFF) break;
            for (let cp = startCode; cp <= endCode; cp++) {
                let gid = idRangeOffset === 0
                    ? ((cp + idDelta) & 0xFFFF)
                    : dv.getUint16(rangeOff + s * 2 + idRangeOffset + (cp - startCode) * 2, false);
                if (idRangeOffset !== 0 && gid !== 0) gid = (gid + idDelta) & 0xFFFF;
                if (gid === 0) continue;
                if (getGlyphLen(gid) === 0 && !WHITESPACE.has(cp)) {
                    removed++;
                    continue;
                }
                kept.push([cp, gid]);
            }
        }
        if (removed === 0) return out;

        const segs = [];
        for (let i = 0; i < kept.length; i++) {
            const [cp, gid] = kept[i];
            const last = segs[segs.length - 1];
            if (last && cp === last.end + 1 && gid === last.endGid + 1) {
                last.end = cp;
                last.endGid = gid;
            } else {
                segs.push({ start: cp, end: cp, startGid: gid, endGid: gid });
            }
        }
        segs.push({ start: 0xFFFF, end: 0xFFFF, startGid: 0, endGid: 0 });

        const newFmt4Len = 16 + segs.length * 8;
        if (newFmt4Len > origFmt4Len) return out;

        out.fill(0, subOff, subOff + origFmt4Len);
        const newSegCount = segs.length;
        const segCountX2 = newSegCount * 2;
        let maxPow2 = 1, entrySel = 0;
        while (maxPow2 * 2 <= newSegCount) { maxPow2 *= 2; entrySel++; }
        const searchRange = maxPow2 * 2;
        const rangeShift = segCountX2 - searchRange;

        dv.setUint16(subOff, 4, false);
        dv.setUint16(subOff + 2, newFmt4Len, false);
        dv.setUint16(subOff + 4, lang, false);
        dv.setUint16(subOff + 6, segCountX2, false);
        dv.setUint16(subOff + 8, searchRange, false);
        dv.setUint16(subOff + 10, entrySel, false);
        dv.setUint16(subOff + 12, rangeShift, false);

        const nEndOff = subOff + 14;
        const nStartOff = nEndOff + segCountX2 + 2;
        const nDeltaOff = nStartOff + segCountX2;
        const nRangeOff = nDeltaOff + segCountX2;
        for (let s = 0; s < newSegCount; s++) {
            const seg = segs[s];
            dv.setUint16(nEndOff + s * 2, seg.end, false);
            dv.setUint16(nStartOff + s * 2, seg.start, false);
            const delta = seg.start === 0xFFFF ? 1 : ((seg.startGid - seg.start) & 0xFFFF);
            dv.setUint16(nDeltaOff + s * 2, delta, false);
            dv.setUint16(nRangeOff + s * 2, 0, false);
        }

        dv.setUint32(tables.cmap.dirOff + 4, sfntTableChecksum(out, tables.cmap.offset, tables.cmap.length), false);
        dv.setUint32(tables.head.offset + 8, 0, false);
        dv.setUint32(tables.head.dirOff + 4, sfntTableChecksum(out, tables.head.offset, tables.head.length), false);
        let totalSum = 0;
        const alignedTotal = out.length & ~3;
        for (let i = 0; i < alignedTotal; i += 4) {
            totalSum = (totalSum + dv.getUint32(i, false)) >>> 0;
        }
        if (alignedTotal < out.length) {
            let lastWord = 0;
            for (let i = alignedTotal; i < out.length; i++) {
                lastWord |= out[i] << (24 - (i - alignedTotal) * 8);
            }
            totalSum = (totalSum + lastWord) >>> 0;
        }
        dv.setUint32(tables.head.offset + 8, (0xB1B0AFBA - totalSum) >>> 0, false);
        console.log(TAG, `Stripped ${removed} empty glyphs from kr.ttf cmap (${kept.length} glyphs kept)`);
        return out;
    }

    function appendFallbackFontToFontTail(tail, fallbackFileId, pathIdLo, pathIdHi, fallbackFontName) {
        if (tail.length < 22) return tail;
        const tdv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
        let tp = 12;
        const fontNamesStart = tp;
        const nameCnt = tdv.getUint32(tp, true); tp += 4;
        if (nameCnt > 64) return tail;
        const names = [];
        for (let i = 0; i < nameCnt; i++) {
            if (tp + 4 > tail.length) return tail;
            const slen = tdv.getUint32(tp, true); tp += 4;
            if (slen > 256 || tp + slen > tail.length) return tail;
            names.push(textDecoder.decode(tail.subarray(tp, tp + slen)));
            tp += (slen + 3) & ~3;
        }
        if (tp + 4 > tail.length) return tail;
        const fbCnt = tdv.getUint32(tp, true); tp += 4;
        if (fbCnt > 64 || tp + fbCnt * 12 > tail.length) return tail;
        const fallbacks = [];
        for (let i = 0; i < fbCnt; i++) {
            const fid = tdv.getInt32(tp, true);
            const pLo = tdv.getUint32(tp + 4, true);
            const pHi = tdv.getUint32(tp + 8, true);
            fallbacks.push({ fid, pLo, pHi });
            tp += 12;
        }
        const rest = tail.subarray(tp);

        if (fallbacks.some(f => f.fid === fallbackFileId && f.pLo === pathIdLo && f.pHi === pathIdHi)) {
            return tail;
        }
        if (fallbackFontName && !names.includes(fallbackFontName)) {
            names.push(fallbackFontName);
        }
        fallbacks.push({ fid: fallbackFileId, pLo: pathIdLo, pHi: pathIdHi });

        const encNames = names.map(n => textEncoder.encode(n));
        let newLen = fontNamesStart + 4 + 4 + fallbacks.length * 12 + rest.length;
        for (const en of encNames) newLen += 4 + ((en.length + 3) & ~3);

        const out = new Uint8Array(newLen);
        const odv = new DataView(out.buffer);
        out.set(tail.subarray(0, fontNamesStart), 0);
        let wp = fontNamesStart;
        odv.setUint32(wp, encNames.length, true); wp += 4;
        for (const en of encNames) {
            odv.setUint32(wp, en.length, true); wp += 4;
            out.set(en, wp);
            wp += (en.length + 3) & ~3;
        }
        odv.setUint32(wp, fallbacks.length, true); wp += 4;
        for (const fb of fallbacks) {
            odv.setInt32(wp, fb.fid, true);
            odv.setUint32(wp + 4, fb.pLo, true);
            odv.setUint32(wp + 8, fb.pHi, true);
            wp += 12;
        }
        out.set(rest, wp);
        return out;
    }

    function replaceFontDataInBundle(origBundleBuf, replacementTtf, fallbackRef, fontMetrics) {
        const ctx = parseSerializedFileV22(origBundleBuf, true);
        if (!ctx) return origBundleBuf;
        const { sf, origMetadataSize, dataOff, objs, extStart, extCnt, extEnd, externals } = ctx;

        let primaryFontObj = null;
        for (const o of objs) {
            if (o.classId === 128 && (!primaryFontObj || o.byteSize > primaryFontObj.byteSize)) {
                primaryFontObj = o;
            }
        }

        let fallbackFileId = 0;
        if (fallbackRef && fallbackRef.cabName) {
            const idx = externals.findIndex(pn => pn.includes(fallbackRef.cabName));
            if (idx !== -1) fallbackFileId = idx + 1;
        }

        let headerBytes = sf.subarray(0, dataOff);
        let newDataOff = dataOff;
        if (fallbackRef && fallbackRef.cabName && fallbackFileId === 0) {
            const extPathBytes = textEncoder.encode(`archive:/${fallbackRef.cabName}/${fallbackRef.cabName}\0`);
            const newExtEntry = new Uint8Array(1 + 20 + extPathBytes.length);
            newExtEntry.set(extPathBytes, 21);

            const metaEnd = 48 + origMetadataSize;
            const metaAfterExt = sf.subarray(extEnd, metaEnd);
            const newMetaSize = origMetadataSize + newExtEntry.length;
            newDataOff = ((48 + newMetaSize) + 15) & ~15;

            const newHdr = new Uint8Array(newDataOff);
            newHdr.set(sf.subarray(0, extEnd), 0);
            newHdr.set(newExtEntry, extEnd);
            newHdr.set(metaAfterExt, extEnd + newExtEntry.length);

            const nhdv = new DataView(newHdr.buffer);
            nhdv.setUint32(20, newMetaSize, false);
            nhdv.setUint32(32, Math.floor(newDataOff / 4294967296), false);
            nhdv.setUint32(36, newDataOff >>> 0, false);
            nhdv.setUint32(extStart, extCnt + 1, true);

            headerBytes = newHdr;
            fallbackFileId = extCnt + 1;
        }

        const paddedNewTtfLen = (replacementTtf.length + 3) & ~3;
        let replacedFonts = 0;

        const rebuiltBuf = rebuildSerializedFileV22(ctx, (o, objBytes) => {
            if (o !== primaryFontObj) return objBytes;
            const found = findEmbeddedFontData(objBytes);
            if (!found) return objBytes;

            const oldPaddedLen = (found.len + 3) & ~3;
            const head = new Uint8Array(objBytes.subarray(0, found.off - 4));
            let tail = new Uint8Array(objBytes.subarray(found.off + oldPaddedLen));
            if (fontMetrics) {
                const hdv = new DataView(head.buffer, head.byteOffset, head.byteLength);
                const nlen = hdv.getUint32(0, true);
                const lsOff = 4 + ((nlen + 3) & ~3);
                if (typeof fontMetrics.lineSpacing === 'number' && lsOff + 4 <= head.length) {
                    hdv.setFloat32(lsOff, fontMetrics.lineSpacing, true);
                }
                if (tail.length >= 8) {
                    const tdv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
                    if (typeof fontMetrics.ascent === 'number') tdv.setFloat32(0, fontMetrics.ascent, true);
                    if (typeof fontMetrics.descent === 'number') tdv.setFloat32(4, fontMetrics.descent, true);
                }
            }
            if (fallbackRef && fallbackFileId > 0) {
                tail = appendFallbackFontToFontTail(
                    tail,
                    fallbackFileId,
                    fallbackRef.pathIdLo,
                    fallbackRef.pathIdHi,
                    'Noto Sans KR'
                );
            }
            const rebuilt = new Uint8Array(head.length + 4 + paddedNewTtfLen + tail.length);
            const rdv = new DataView(rebuilt.buffer);
            rebuilt.set(head, 0);
            rdv.setUint32(head.length, replacementTtf.length, true);
            rebuilt.set(replacementTtf, head.length + 4);
            rebuilt.set(tail, head.length + 4 + paddedNewTtfLen);
            replacedFonts++;
            return rebuilt;
        }, { headerBytes, newDataOff });

        if (replacedFonts === 0) {
            return origBundleBuf instanceof Uint8Array ? origBundleBuf : new Uint8Array(origBundleBuf);
        }
        return rebuiltBuf;
    }

    function patchFontBundle(origFontBuf, fontBytes, label, role, fallbackRef, fontMetrics) {
        const patched = replaceFontDataInBundle(origFontBuf, fontBytes, fallbackRef, fontMetrics);
        console.log(TAG, `Patched font [${role}] -> ${label}`);
        return patched;
    }

    // --- src/patchers/lua.js ---
    const LUA_XOR_KEY = textEncoder.encode('wrelupqezdfrqdsd');

    function xorLuaBytes(u8) {
        const out = new Uint8Array(u8.length);
        for (let i = 0; i < u8.length; i++) {
            out[i] = u8[i] ^ LUA_XOR_KEY[i & 15];
        }
        return out;
    }

    function escapeLuaStr(s, escapeSingleQuote) {
        let out = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/\n/g, '\\n');
        if (escapeSingleQuote) out = out.replace(/'/g, "\\'");
        return out;
    }

    function transformLuaTextAssetsInBundle(buf, transformFn) {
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

    function replaceLuaStringsSinglePass(luaText, dict) {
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

    function applyExtraTranslationsToLangBundle(buf, translations, stats) {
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

    function patchNoticeBundle(buf) {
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

    function patchToolsBundle(buf) {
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

    // --- src/runtime/state.js ---
    const DEFAULT_DATA_BASE = 'https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/data/';

    const JP_FONT_TARGETS = {
        'MyAssets/fonts/jp/jp_gothic.ttf':     { label: 'jp_gothic.ttf',        role: 'simhei' },
        'MyAssets/fonts/jp/jp_jiye.ttf':       { label: 'jp_jiye.ttf',          role: 'kr'     },
        'MyAssets/fonts/jp/jp_haolong.otf':    { label: 'jp_haolong.otf',       role: 'kr'     },
        'MyAssets/fonts/common/haolong_0.otf': { label: 'common/haolong_0.otf', role: 'kr'     }
    };

    function getGmInfo() {
        if (typeof GM_info !== 'undefined') return GM_info;
        if (typeof GM !== 'undefined' && GM && GM.info) return GM.info;
        return null;
    }

    function resolveDataBase(rootWin) {
        try {
            const cfg = rootWin && rootWin.__MAJSOUL_KR_CONFIG__;
            if (cfg && typeof cfg.dataBase === 'string' && cfg.dataBase) {
                return cfg.dataBase.endsWith('/') ? cfg.dataBase : cfg.dataBase + '/';
            }
            const gmInfo = getGmInfo();
            const srcUrl = gmInfo && gmInfo.script && (gmInfo.script.downloadURL || gmInfo.script.updateURL);
            if (srcUrl && /^https?:\/\//i.test(srcUrl)) {
                return new URL('../data/', srcUrl).href;
            }
        } catch (e) {
            console.debug(TAG, 'Failed to resolve dataBase, using default:', e);
        }
        return DEFAULT_DATA_BASE;
    }

    function createStats(version, source = 'userscript') {
        return {
            version,
            source,
            fontsPatched: 0,
            langDocsPatched: 0,
            visualsPatched: 0,
            voicePatched: 0,
            noticesPatched: 0,
            extraTextReplaced: 0,
            fallbacks: 0
        };
    }

    function createState() {
        return {
            ready: false,
            cdn:    { jp: null, kr: null },
            font:   { jpBundles: new Map(), krBundle: null, krNotoBundle: null, simHeiBundle: null },
            voice:  { jpBundle: null, krBundle: null },
            notice: { jpBundle: null },
            tools:  { jpBundle: null },
            visual: { jpToKrBundles: new Map() },
            text:   { jpBundles: new Set(), foldersWithKrMat: new Set() },
            cache:  { krManifestPromise: null, translationsPromise: null, noticesPromise: null, configPromise: null, fontBytes: new Map() }
        };
    }

    // --- src/runtime/consent.js ---
    const CONSENT_STORAGE_KEY = 'krPatch_noticeReportOptIn';
    const SETTINGS_MSG_GET = 'MAJSOUL_KR_SETTINGS_GET';
    const SETTINGS_MSG_SET = 'MAJSOUL_KR_SETTINGS_SET';
    const SETTINGS_MSG_STATE = 'MAJSOUL_KR_SETTINGS_STATE';
    const PRIVACY_POLICY_URL = 'https://github.com/GomPam/mahjongsoul-jp-to-kr/blob/main/PRIVACY.md';

    function createConsentController({ rootWin, isExtension = false, onStateChange, onPatchEnabledChange } = {}) {
        let consent = null; // null = unset, true = opt-in, false = opt-out
        let initialized = false;
        let attached = false;
        let bannerHost = null;
        let initTimer = null;
        let domReadyHandler = null;

        function getConsent() {
            return consent;
        }

        function clearDomReadyHandler() {
            if (domReadyHandler && rootWin && rootWin.document && typeof rootWin.document.removeEventListener === 'function') {
                rootWin.document.removeEventListener('DOMContentLoaded', domReadyHandler);
            }
            domReadyHandler = null;
        }

        function removeBanner() {
            clearDomReadyHandler();
            if (bannerHost && bannerHost.parentNode) {
                bannerHost.parentNode.removeChild(bannerHost);
            }
            bannerHost = null;
        }

        function notifyStateChange() {
            if (typeof onStateChange === 'function') {
                onStateChange(consent);
            }
        }

        function persistConsent(value) {
            consent = Boolean(value);
            initialized = true;
            removeBanner();

            if (isExtension) {
                try {
                    rootWin.postMessage({ type: SETTINGS_MSG_SET, noticeReportOptIn: consent }, rootWin.location.origin);
                } catch (e) {}
            } else {
                try {
                    rootWin.localStorage.setItem(CONSENT_STORAGE_KEY, String(consent));
                } catch (e) {}
            }

            notifyStateChange();
            console.log(TAG, `Notice report consent set: ${consent ? 'opt-in' : 'opt-out'}`);
        }

        function showBanner() {
            if (consent !== null || bannerHost || !rootWin || !rootWin.document) return;

            const mount = () => {
                domReadyHandler = null;
                if (consent !== null || bannerHost || !rootWin || !rootWin.document) return;
                const doc = rootWin.document;
                const target = doc.body || doc.documentElement;
                if (!target) return;

                const host = doc.createElement('div');
                host.id = 'majsoul-kr-consent-host';
                host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;';
                const shadow = host.attachShadow({ mode: 'open' });

                const styleEl = doc.createElement('style');
                styleEl.textContent =
                    '.card{width:320px;max-width:calc(100vw - 32px);background:rgba(24,26,36,0.96);color:#f3f4f6;border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:14px 16px;box-shadow:0 10px 30px rgba(0,0,0,0.45);backdrop-filter:blur(8px);font-size:12.5px;line-height:1.5;}' +
                    '.title{font-weight:700;font-size:13.5px;margin-bottom:6px;color:#fff;}' +
                    '.desc{color:#d1d5db;margin-bottom:8px;}' +
                    '.desc a{color:#93c5fd;text-decoration:underline;}' +
                    '.sub{font-size:11px;color:#9ca3af;margin-bottom:10px;}' +
                    '.actions{display:flex;justify-content:flex-end;gap:8px;}' +
                    'button{border:none;border-radius:7px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;}' +
                    '.deny{background:rgba(255,255,255,0.1);color:#e5e7eb;}' +
                    '.deny:hover{background:rgba(255,255,255,0.18);}' +
                    '.allow{background:#3b82f6;color:#fff;}' +
                    '.allow:hover{background:#2563eb;}';

                const card = doc.createElement('div');
                card.className = 'card';
                card.setAttribute('role', 'dialog');
                card.setAttribute('aria-label', '미번역 공지사항 자동 제보 동의');

                const titleEl = doc.createElement('div');
                titleEl.className = 'title';
                titleEl.textContent = '미번역 공지사항 자동 제보';

                const descEl = doc.createElement('div');
                descEl.className = 'desc';
                descEl.appendChild(doc.createTextNode('신규 일본어 공지사항이 발견되면 자동 번역을 위해 '));
                const strongEl = doc.createElement('strong');
                strongEl.textContent = '공개된 공지사항 원문';
                descEl.appendChild(strongEl);
                descEl.appendChild(doc.createTextNode('을 번역 서버로 전송할 수 있습니다. 계정·로그인·대국 기록 등 개인정보는 수집하지 않습니다. ('));
                const privacyLink = doc.createElement('a');
                privacyLink.href = PRIVACY_POLICY_URL;
                privacyLink.target = '_blank';
                privacyLink.rel = 'noopener noreferrer';
                privacyLink.textContent = '개인정보처리방침';
                descEl.appendChild(privacyLink);
                descEl.appendChild(doc.createTextNode(')'));

                const subEl = doc.createElement('div');
                subEl.className = 'sub';
                subEl.textContent = isExtension
                    ? '확장 프로그램 설정에서 언제든 변경할 수 있습니다.'
                    : '브라우저 저장소에 선택이 기록되며 언제든 변경할 수 있습니다.';

                const actionsEl = doc.createElement('div');
                actionsEl.className = 'actions';
                const denyBtn = doc.createElement('button');
                denyBtn.type = 'button';
                denyBtn.className = 'deny';
                denyBtn.textContent = '거부';
                denyBtn.addEventListener('click', () => persistConsent(false));

                const allowBtn = doc.createElement('button');
                allowBtn.type = 'button';
                allowBtn.className = 'allow';
                allowBtn.textContent = '허용';
                allowBtn.addEventListener('click', () => persistConsent(true));

                actionsEl.appendChild(denyBtn);
                actionsEl.appendChild(allowBtn);
                card.appendChild(titleEl);
                card.appendChild(descEl);
                card.appendChild(subEl);
                card.appendChild(actionsEl);
                shadow.appendChild(styleEl);
                shadow.appendChild(card);

                target.appendChild(host);
                bannerHost = host;
            };

            if (rootWin.document.readyState === 'loading' && typeof rootWin.document.addEventListener === 'function') {
                clearDomReadyHandler();
                domReadyHandler = mount;
                rootWin.document.addEventListener('DOMContentLoaded', domReadyHandler, { once: true });
            } else {
                mount();
            }
        }

        function applyConsentState(value) {
            consent = typeof value === 'boolean' ? value : null;
            initialized = true;
            if (consent === null) {
                showBanner();
            } else {
                removeBanner();
            }
            notifyStateChange();
        }

        function handleSettingsMessage(event) {
            if (event.source !== rootWin || !event.data || event.data.type !== SETTINGS_MSG_STATE) return;
            if (event.data.patchEnabled === false && typeof onPatchEnabledChange === 'function') {
                onPatchEnabledChange(false);
                return;
            }
            applyConsentState(event.data.noticeReportOptIn);
        }

        function attach() {
            if (attached) return;
            attached = true;

            if (isExtension) {
                if (rootWin && typeof rootWin.addEventListener === 'function') {
                    rootWin.addEventListener('message', handleSettingsMessage);
                    try {
                        rootWin.postMessage({ type: SETTINGS_MSG_GET }, rootWin.location.origin);
                    } catch (e) {}
                    initTimer = setTimeout(() => {
                        initTimer = null;
                        if (!initialized && attached) applyConsentState(null);
                    }, 400);
                }
            } else {
                let stored = null;
                try {
                    const raw = rootWin && rootWin.localStorage ? rootWin.localStorage.getItem(CONSENT_STORAGE_KEY) : null;
                    if (raw === 'true') stored = true;
                    else if (raw === 'false') stored = false;
                } catch (e) {}
                applyConsentState(stored);
            }
        }

        function detach() {
            if (!attached) return;
            attached = false;
            if (initTimer !== null) {
                clearTimeout(initTimer);
                initTimer = null;
            }
            if (isExtension && rootWin && typeof rootWin.removeEventListener === 'function') {
                rootWin.removeEventListener('message', handleSettingsMessage);
            }
            removeBanner();
        }

        return {
            getConsent,
            applyConsentState,
            persistConsent,
            showBanner,
            removeBanner,
            attach,
            detach
        };
    }

    // --- src/runtime/notice-bridge.js ---
    const LOCAL_BRIDGE_PREFIX = 'https://__majsoul_kr__.local/';
    const NOTICE_REPORTED_KEY = 'majsoul_kr_reported_notices';

    function createNoticeBridge({ rootWin, state, dataBase, getOriginalFetch, getNotices, consent }) {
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

    // --- src/runtime/intercept.js ---
    /**
     * Completes a synthetic XMLHttpRequest response cleanly.
     * Uses dispatchEvent() only (browsers automatically invoke matching on* handlers),
     * avoiding duplicate callback invocations.
     */
    function completeSyntheticXhr(xhr, { status = 200, statusText = 'OK', data, url, isBuf = false, progressSize }) {
        Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
        Object.defineProperty(xhr, 'status', { value: status, configurable: true });
        Object.defineProperty(xhr, 'statusText', { value: statusText, configurable: true });
        Object.defineProperty(xhr, 'response', { value: data, configurable: true });
        if (!isBuf && typeof data === 'string') {
            Object.defineProperty(xhr, 'responseText', { value: data, configurable: true });
        }
        if (url !== undefined) {
            Object.defineProperty(xhr, 'responseURL', { value: url, configurable: true });
        }
        xhr.dispatchEvent(new Event('readystatechange'));
        const ProgEvent = typeof ProgressEvent !== 'undefined' ? ProgressEvent : Event;
        const progInit = typeof progressSize === 'number'
            ? { loaded: progressSize, total: progressSize, lengthComputable: true }
            : undefined;
        xhr.dispatchEvent(new ProgEvent('load', progInit));
        xhr.dispatchEvent(new ProgEvent('loadend', progInit));
    }

    function failSyntheticXhr(xhr) {
        Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
        Object.defineProperty(xhr, 'status', { value: 0, configurable: true });
        const ProgEvent = typeof ProgressEvent !== 'undefined' ? ProgressEvent : Event;
        xhr.dispatchEvent(new ProgEvent('error'));
        xhr.dispatchEvent(new ProgEvent('loadend'));
    }

    function getBundleNameFromUrl(urlStr) {
        if (!urlStr || typeof urlStr !== 'string') return null;
        if (!urlStr.includes('/resources/ab/')) return null;
        const clean = urlStr.split('?')[0];
        const slash = clean.lastIndexOf('/');
        return slash !== -1 ? clean.slice(slash + 1) : null;
    }

    function createInterceptor({ rootWin, state, stats, dataBase, consent }) {
        const charactersDataBase = dataBase + 'characters/';
        const uiDataBase = dataBase + 'ui/';
        const noticesDataBase = dataBase + 'notices/';

        let isAttached = false;
        let rawOriginalFetch = rootWin.fetch;
        let originalFetch = rawOriginalFetch.bind(rootWin);
        let originalXHR = null;
        let originalOpen = null;
        let originalSend = null;

        function parseBundleInfoSO(buf, url, fetchFn) {
            try {
                const jpInfo = decodeBundleInfoSO(buf);
                const { bundles, assets } = jpInfo;
                const bundleAssetSets = new Map();

                for (const [assetPath, bidx] of assets) {
                    if (assetPath === 'LuaByte/Lua/Excels/Langs/voice_sound_words_jp.lua.bytes') {
                        state.voice.jpBundle = bundles[bidx];
                    } else if (assetPath === 'LuaByte/Lua/Excels/Langs/voice_sound_words_kr.lua.bytes') {
                        state.voice.krBundle = bundles[bidx];
                    } else if (assetPath === 'LuaByte/Lua/UI/UI_Notice.lua.bytes') {
                        state.notice.jpBundle = bundles[bidx];
                    } else if (assetPath === 'LuaByte/Lua/Tools.lua.bytes') {
                        state.tools.jpBundle = bundles[bidx];
                    } else if (assetPath === 'MyAssets/fonts/kr/kr.ttf') {
                        state.font.krBundle = bundles[bidx];
                    } else if (assetPath === 'MyAssets/fonts/kr/NotoSansKR.ttf') {
                        state.font.krNotoBundle = bundles[bidx];
                    } else if (assetPath === 'MyAssets/fonts/common/SimHei.ttf') {
                        state.font.simHeiBundle = bundles[bidx];
                    } else if (JP_FONT_TARGETS[assetPath]) {
                        state.font.jpBundles.set(bundles[bidx], JP_FONT_TARGETS[assetPath]);
                    }

                    let set = bundleAssetSets.get(bidx);
                    if (!set) { set = new Set(); bundleAssetSets.set(bidx, set); }
                    set.add(assetPath.toLowerCase());
                }

                state.text.jpBundles.clear();
                state.text.foldersWithKrMat.clear();
                for (const [bidx, lows] of bundleAssetSets.entries()) {
                    let matched = false;
                    for (const p of lows) {
                        if (!p.includes('_kr.')) continue;
                        const jpPeer = p.replace('_kr.', '_jp.');
                        const basePeer = p.replace('_kr.', '.');
                        if (lows.has(jpPeer) || lows.has(basePeer)) {
                            matched = true;
                            if (p.endsWith('.mat') && p.includes('/material/')) {
                                state.text.foldersWithKrMat.add(p.slice(0, p.indexOf('/material/')));
                            }
                        }
                    }
                    if (matched) state.text.jpBundles.add(bundles[bidx]);
                }

                const slash = url.lastIndexOf('/');
                if (slash !== -1) {
                    state.cdn.jp = url.slice(0, slash + 1);
                    state.cdn.kr = state.cdn.jp.replace('/v4/jp/', '/v4/kr/');
                }
                state.ready = true;

                if (fetchFn && state.cdn.kr && state.cdn.kr !== state.cdn.jp) {
                    state.cache.krManifestPromise = fetchFn(state.cdn.kr + 'bundle_info_so.majset')
                        .then(r => {
                            if (!r.ok) throw new Error('KR BundleInfoSO HTTP ' + r.status);
                            return r.arrayBuffer();
                        })
                        .then(krBuf => {
                            const krInfo = decodeBundleInfoSO(krBuf);
                            buildKrVisualMapping(jpInfo, krInfo, state.visual.jpToKrBundles);
                        })
                        .catch(err => {
                            console.warn(TAG, 'Failed to load KR BundleInfoSO (UI images will stay JP):', err);
                        })
                        .finally(() => {
                            state.cache.krManifestPromise = null;
                        });
                }

                console.log(TAG, 'JP BundleInfoSO parsed!', {
                    textBundles: state.text.jpBundles.size,
                    fontJpBundles: state.font.jpBundles.size,
                    fontKrBundle: state.font.krBundle,
                    fontKrNotoBundle: state.font.krNotoBundle,
                    toolsBundle: state.tools.jpBundle,
                    voice: state.voice
                });
                return jpInfo;
            } catch (err) {
                console.error(TAG, 'Failed to parse BundleInfoSO:', err);
                return null;
            }
        }

        function fetchCachedFontBundle(cacheKey, bundleName, transformTtf) {
            if (!state.cache.fontBytes.has(cacheKey)) {
                const p = (async () => {
                    if (!bundleName) throw new Error('Missing font bundle for ' + cacheKey);
                    const r = await originalFetch(state.cdn.jp + bundleName);
                    if (!r.ok) throw new Error(`HTTP ${r.status} for ${cacheKey}`);
                    const data = extractFontBundleData(await r.arrayBuffer());
                    if (transformTtf) data.ttfBytes = transformTtf(data.ttfBytes);
                    return data;
                })().catch((err) => {
                    state.cache.fontBytes.delete(cacheKey);
                    throw err;
                });
                state.cache.fontBytes.set(cacheKey, p);
            }
            return state.cache.fontBytes.get(cacheKey);
        }

        async function getKrFontPayload(role) {
            const simHeiPromise = fetchCachedFontBundle('simhei', state.font.simHeiBundle, null);
            if (role === 'simhei') {
                try {
                    const sh = await simHeiPromise;
                    return { fontBytes: sh.ttfBytes, fallbackRef: sh.firstFallbackRef, fontMetrics: sh.metrics };
                } catch (e) {
                    console.warn(TAG, 'Official SimHei.ttf load failed, falling back to NotoSansKR:', e);
                    const noto = await fetchCachedFontBundle('noto', state.font.krNotoBundle, null);
                    return { fontBytes: noto.ttfBytes, fallbackRef: null, fontMetrics: null };
                }
            }
            const krPromise = fetchCachedFontBundle('kr', state.font.krBundle, stripEmptyGlyphsFromTtfCmap);
            try {
                const [kr, sh] = await Promise.all([krPromise, simHeiPromise.catch(() => null)]);
                return {
                    fontBytes: kr.ttfBytes,
                    fallbackRef: sh ? sh.firstFallbackRef : null,
                    fontMetrics: kr.metrics
                };
            } catch (e) {
                console.warn(TAG, 'Official kr.ttf load failed, falling back to NotoSansKR:', e);
                const noto = await fetchCachedFontBundle('noto', state.font.krNotoBundle, null);
                return { fontBytes: noto.ttfBytes, fallbackRef: null, fontMetrics: null };
            }
        }

        function makeBinaryResponse(u8, templateResp) {
            const headers = new Headers(templateResp ? templateResp.headers : undefined);
            headers.set('content-type', 'application/octet-stream');
            headers.set('content-length', String(u8.byteLength));
            headers.delete('content-encoding');
            return new Response(u8, { status: 200, statusText: 'OK', headers });
        }

        async function getExtraTranslations() {
            if (!state.cache.translationsPromise) {
                state.cache.translationsPromise = (async () => {
                    const combined = {};
                    const sources = [
                        { name: 'characters', base: charactersDataBase },
                        { name: 'ui', base: uiDataBase }
                    ];
                    let anyOk = false;
                    await Promise.all(sources.map(async ({ name, base }) => {
                        try {
                            const idxResp = await originalFetch(base + 'index.json');
                            if (!idxResp.ok) throw new Error('index.json HTTP ' + idxResp.status);
                            const indexMap = await idxResp.json();
                            anyOk = true;
                            await Promise.all(Object.entries(indexMap).map(async ([luaName, jsonFile]) => {
                                try {
                                    const r = await originalFetch(base + jsonFile);
                                    if (r.ok) {
                                        const dict = await r.json();
                                        combined[luaName] = Object.assign(combined[luaName] || {}, dict);
                                    }
                                } catch (e) {
                                    console.warn(TAG, `Failed to load ${name}/${jsonFile}:`, e);
                                }
                            }));
                        } catch (err) {
                            console.warn(TAG, `Optional data/${name}/ not loaded (skipping extra patch):`, err);
                        }
                    }));
                    if (!anyOk) state.cache.translationsPromise = null;
                    return Object.keys(combined).length ? combined : null;
                })();
            }
            return state.cache.translationsPromise;
        }

        async function getNotices(forceRefresh = false) {
            if (forceRefresh) state.cache.noticesPromise = null;
            if (!state.cache.noticesPromise) {
                state.cache.noticesPromise = (async () => {
                    try {
                        const idxResp = await originalFetch(noticesDataBase + 'index.json');
                        if (!idxResp.ok) throw new Error('index.json HTTP ' + idxResp.status);
                        const files = await idxResp.json();
                        if (!Array.isArray(files) || !files.length) return null;
                        const combined = {};
                        await Promise.all(files.map(async (jsonFile) => {
                            try {
                                const r = await originalFetch(noticesDataBase + jsonFile);
                                if (r.ok) {
                                    const item = await r.json();
                                    if (item && item.hash) combined[String(item.hash)] = item;
                                }
                            } catch (e) {
                                console.warn(TAG, `Failed to load notice ${jsonFile}:`, e);
                            }
                        }));
                        return Object.keys(combined).length ? combined : null;
                    } catch (err) {
                        state.cache.noticesPromise = null;
                        console.warn(TAG, 'Optional data/notices/ not loaded (skipping notice patch):', err);
                        return null;
                    }
                })();
            }
            return state.cache.noticesPromise;
        }

        const noticeBridge = createNoticeBridge({
            rootWin,
            state,
            dataBase,
            getOriginalFetch: () => originalFetch,
            getNotices,
            consent
        });

        async function maybePatchBundle(url, bundleName) {
            if (state.font.jpBundles.has(bundleName)) {
                const target = state.font.jpBundles.get(bundleName);
                const [origResp, { fontBytes, fallbackRef, fontMetrics }] = await Promise.all([
                    originalFetch(url),
                    getKrFontPayload(target.role)
                ]);
                const out = patchFontBundle(await origResp.arrayBuffer(), fontBytes, target.label, target.role, fallbackRef, fontMetrics);
                stats.fontsPatched++;
                return out;
            }

            if (bundleName === state.tools.jpBundle) {
                const resp = await originalFetch(url);
                return patchToolsBundle(await resp.arrayBuffer());
            }

            if (bundleName === state.voice.jpBundle && state.voice.krBundle) {
                const [resp, extraTranslations] = await Promise.all([
                    originalFetch(state.cdn.jp + state.voice.krBundle),
                    getExtraTranslations()
                ]);
                if (!resp.ok) throw new Error('Failed to fetch voice KR source: ' + resp.status);
                let out = patchVoiceSubtitleBundle(await resp.arrayBuffer());
                if (extraTranslations) {
                    try {
                        out = applyExtraTranslationsToLangBundle(out, extraTranslations, stats);
                    } catch (e) {
                        console.warn(TAG, 'Extra voice translations apply skipped:', e);
                    }
                }
                stats.voicePatched++;
                return out;
            }

            if (state.visual.jpToKrBundles.has(bundleName)) {
                const { krBundleName, pathMap } = state.visual.jpToKrBundles.get(bundleName);
                const resp = await originalFetch(state.cdn.kr + krBundleName);
                if (!resp.ok) throw new Error('Failed to fetch KR visual bundle: ' + resp.status);
                const patched = patchKrAssetBundle(await resp.arrayBuffer(), pathMap);
                stats.visualsPatched++;
                console.log(TAG, `Patched KR visual bundle (${pathMap.size} assets):`, Array.from(pathMap.values())[0]);
                return patched;
            }

            if (state.text.jpBundles.has(bundleName)) {
                const [resp, extraTranslations] = await Promise.all([
                    originalFetch(url),
                    getExtraTranslations()
                ]);
                let out = patchInPlaceSwapBundle(await resp.arrayBuffer(), state.text.foldersWithKrMat);
                if (extraTranslations) {
                    try {
                        out = applyExtraTranslationsToLangBundle(out, extraTranslations, stats);
                    } catch (e) {
                        console.warn(TAG, 'Extra translations apply skipped:', e);
                    }
                }
                stats.langDocsPatched++;
                return out;
            }

            if (bundleName === state.notice.jpBundle) {
                getNotices().catch(() => {});
                const resp = await originalFetch(url);
                const out = patchNoticeBundle(await resp.arrayBuffer());
                stats.noticesPatched++;
                return out;
            }

            return null;
        }

        function isKnownPatchTarget(bundleName) {
            return state.font.jpBundles.has(bundleName) ||
                bundleName === state.tools.jpBundle ||
                bundleName === state.voice.jpBundle ||
                bundleName === state.notice.jpBundle ||
                state.visual.jpToKrBundles.has(bundleName) ||
                state.text.jpBundles.has(bundleName);
        }

        async function patchedFetch(input, init) {
            const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
            if (url.startsWith(LOCAL_BRIDGE_PREFIX)) {
                return noticeBridge.handleBridgeResponse(url);
            }
            const bundleName = getBundleNameFromUrl(url);

            if (bundleName === 'bundle_info_so.majset' && url.includes('/v4/jp/')) {
                const resp = await originalFetch(input, init);
                try {
                    const cloneBuf = await resp.clone().arrayBuffer();
                    parseBundleInfoSO(cloneBuf, url, originalFetch);
                    if (state.cache.krManifestPromise) await state.cache.krManifestPromise;
                } catch (e) {
                    console.error(TAG, 'BundleInfoSO intercept error:', e);
                }
                return resp;
            }

            if (state.ready && bundleName && url.includes('/v4/jp/')) {
                if (state.cache.krManifestPromise) await state.cache.krManifestPromise;
                if (isKnownPatchTarget(bundleName)) {
                    try {
                        const patched = await maybePatchBundle(url, bundleName);
                        if (patched) return makeBinaryResponse(patched, null);
                    } catch (e) {
                        stats.fallbacks++;
                        console.error(TAG, `Patch failed for ${bundleName}, falling back:`, e);
                    }
                }
            }

            return originalFetch(input, init);
        }

        function patchedXhrOpen(method, url, ...rest) {
            this.__krPatchUrl = typeof url === 'string' ? url : String(url || '');
            return originalOpen.call(this, method, url, ...rest);
        }

        function patchedXhrSend(body) {
            const url = this.__krPatchUrl || '';
            if (url.startsWith(LOCAL_BRIDGE_PREFIX)) {
                const xhr = this;
                (async () => {
                    try {
                        const resp = await noticeBridge.handleBridgeResponse(url);
                        const isBuf = xhr.responseType === 'arraybuffer';
                        const data = isBuf ? await resp.arrayBuffer() : await resp.text();
                        completeSyntheticXhr(xhr, { status: resp.status, statusText: resp.statusText, data, url, isBuf });
                    } catch (e) {
                        console.debug(TAG, 'Notice bridge XHR error:', e);
                        failSyntheticXhr(xhr);
                    }
                })();
                return;
            }

            const bundleName = getBundleNameFromUrl(url);

            if (bundleName === 'bundle_info_so.majset' && url.includes('/v4/jp/')) {
                const xhr = this;
                (async () => {
                    try {
                        const resp = await originalFetch(url);
                        const ab = await resp.arrayBuffer();
                        parseBundleInfoSO(ab.slice(0), url, originalFetch);
                        if (state.cache.krManifestPromise) await state.cache.krManifestPromise;
                        completeSyntheticXhr(xhr, {
                            status: resp.status,
                            statusText: resp.statusText,
                            data: ab,
                            url,
                            isBuf: true,
                            progressSize: ab.byteLength
                        });
                    } catch (e) {
                        console.error(TAG, 'XHR BundleInfoSO intercept failed, falling back:', e);
                        originalSend.call(xhr, body);
                    }
                })();
                return;
            }

            if (state.ready && bundleName && url.includes('/v4/jp/')) {
                if (!state.cache.krManifestPromise && !isKnownPatchTarget(bundleName)) {
                    return originalSend.call(this, body);
                }
                const xhr = this;
                (async () => {
                    try {
                        if (state.cache.krManifestPromise) await state.cache.krManifestPromise;
                        if (!isKnownPatchTarget(bundleName)) {
                            originalSend.call(xhr, body);
                            return;
                        }
                        const patched = await maybePatchBundle(url, bundleName);
                        if (!patched) { originalSend.call(xhr, body); return; }
                        const ab = patched.buffer.slice(patched.byteOffset, patched.byteOffset + patched.byteLength);
                        completeSyntheticXhr(xhr, {
                            status: 200,
                            statusText: 'OK',
                            data: ab,
                            url,
                            isBuf: true,
                            progressSize: ab.byteLength
                        });
                    } catch (e) {
                        stats.fallbacks++;
                        console.error(TAG, 'XHR patch failed, falling back:', e);
                        originalSend.call(xhr, body);
                    }
                })();
                return;
            }

            return originalSend.call(this, body);
        }

        function attach(runtime) {
            if (isAttached) return;
            rawOriginalFetch = rootWin.fetch;
            originalFetch = rawOriginalFetch.bind(rootWin);
            rootWin.fetch = patchedFetch;

            if (rootWin.XMLHttpRequest && rootWin.XMLHttpRequest.prototype) {
                originalXHR = rootWin.XMLHttpRequest;
                originalOpen = originalXHR.prototype.open;
                originalSend = originalXHR.prototype.send;
                originalXHR.prototype.open = patchedXhrOpen;
                originalXHR.prototype.send = patchedXhrSend;
            }

            rootWin.__krPatchStats = stats;
            rootWin.__krPatchRuntime = runtime;
            isAttached = true;
        }

        function detach(runtime) {
            if (!isAttached) return;
            rootWin.fetch = rawOriginalFetch;
            if (originalXHR && originalXHR.prototype) {
                if (originalOpen) originalXHR.prototype.open = originalOpen;
                if (originalSend) originalXHR.prototype.send = originalSend;
            }
            if (rootWin.__krPatchRuntime === runtime) {
                delete rootWin.__krPatchRuntime;
            }
            isAttached = false;
        }

        return { attach, detach, parseBundleInfoSO, fetchCachedFontBundle, noticeBridge };
    }

    // --- src/index.js ---
    const PATCH_ENABLED_LOCAL_KEY = 'krPatch_enabled';

    function compareVersions(a, b) {
        const partsA = String(a || '0').split('.').map(Number);
        const partsB = String(b || '0').split('.').map(Number);
        const length = Math.max(partsA.length, partsB.length);
        for (let i = 0; i < length; i++) {
            const diff = (partsA[i] || 0) - (partsB[i] || 0);
            if (diff !== 0) return diff;
        }
        return 0;
    }

    function shouldTakeOver(nextVersion, nextSource, previousRuntime) {
        if (!previousRuntime) return true;
        const versionDiff = compareVersions(nextVersion, previousRuntime.version);
        if (versionDiff > 0) return true;
        if (versionDiff < 0) return false;
        return nextSource === 'extension' && previousRuntime.source !== 'extension';
    }

    function isPatchEnabled(rootWin) {
        try {
            const raw = rootWin && rootWin.localStorage ? rootWin.localStorage.getItem(PATCH_ENABLED_LOCAL_KEY) : null;
            return raw !== 'false';
        } catch (e) {
            return true;
        }
    }

    function bootstrap(version = '4.0.18.5', source = 'userscript', rootWinOverride) {
        const rootWin = rootWinOverride || (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);

        if (source === 'extension' && !isPatchEnabled(rootWin)) {
            console.log(TAG, `Disabled by user setting (v${version}, ${source})`);
            return null;
        }

        const previousRuntime = rootWin.__krPatchRuntime;
        if (previousRuntime) {
            if (!shouldTakeOver(version, source, previousRuntime)) {
                console.log(TAG, `Skipped (v${version}, ${source}) — already active (v${previousRuntime.version}, ${previousRuntime.source})`);
                return null;
            }
            if (typeof previousRuntime.detach === 'function') {
                previousRuntime.detach();
            }
            console.log(TAG, `Taking over from v${previousRuntime.version} (${previousRuntime.source}) → v${version} (${source})`);
        }

        const stats = createStats(version, source);
        const state = createState();
        const dataBase = resolveDataBase(rootWin);

        let noticeBridge = null;
        let runtime = null;
        const consent = createConsentController({
            rootWin,
            isExtension: source === 'extension',
            onStateChange: (value) => {
                if (noticeBridge) noticeBridge.onConsentChange(value);
            },
            onPatchEnabledChange: (enabled) => {
                if (enabled === false && runtime) {
                    console.log(TAG, `Detaching runtime because patch was disabled (v${version}, ${source})`);
                    runtime.detach();
                }
            }
        });
        const interceptor = createInterceptor({ rootWin, state, stats, dataBase, consent });
        noticeBridge = interceptor.noticeBridge;

        runtime = {
            source,
            version,
            attach: () => {
                interceptor.attach(runtime);
                consent.attach();
            },
            detach: () => {
                consent.detach();
                interceptor.detach(runtime);
            }
        };

        runtime.attach();
        console.log(TAG, `Initialized v${stats.version} (${source})`);
        return { state, stats, runtime, consent };
    }

    bootstrap("4.0.18.5", 'userscript');
})();

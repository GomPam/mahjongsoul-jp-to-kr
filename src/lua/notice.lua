do
    local _krN, _krC, _krM, _krL, _krF = {}, {}, false, false, false
    local _krB = "https://__majsoul_kr__.local/"
    local _krH = '0123456789abcdef'

    local function _h(s)
        local v = 0
        for i = 1, #s do
            v = (v * 131 + string.byte(s, i)) % 4294967296
        end
        local o = ''
        for _ = 1, 8 do
            local d = v % 16
            o = string.sub(_krH, d + 1, d + 1) .. o
            v = math.floor(v / 16)
        end
        return o
    end

    local function _enc(s)
        return (string.gsub(s, '[^%w%-_%.~]', function(c)
            return string.format('%%%02X', string.byte(c))
        end))
    end

    local function _rr()
        pcall(function()
            if UI_Notice.Inst and UI_Notice.noticeList then
                for _, it in ipairs(UI_Notice.noticeList) do
                    if it and it.transform and it.transform.gameObject.activeSelf then
                        UI_Notice.Inst:RenderLeft(it)
                    end
                end
                if UI_Notice.Inst.curNoticeIndex and UI_Notice.Inst.curNoticeIndex > 0 then
                    UI_Notice.Inst:RenderRight(UI_Notice.Inst.curNoticeIndex)
                end
            end
        end)
    end

    local function _sync()
        if _krF or (_krL and not _krM) or not LuaTools or not LuaTools.AsyncHttpsGet then return end
        _krF = true
        local u = _krB .. (_krL and 'notices?refresh=1' or 'notices')
        local ok = pcall(function()
            LuaTools.AsyncHttpsGet(u, function(body, err)
                _krF = false
                if err == nil and body then
                    local ok2, m = pcall(function() return require('cjson').decode(body) end)
                    if ok2 and type(m) == 'table' then
                        _krN, _krC, _krL, _krM = m, {}, true, false
                        _rr()
                    end
                end
            end)
        end)
        if not ok then _krF = false end
    end

    local function _get(B)
        if not B then return nil end
        local c = _krC[B]
        if c ~= nil then return c or nil end
        local k = _h((B.title or '') .. '\n' .. (B.content or ''))
        local tr = _krN[k] or false
        if _krL then
            _krC[B] = tr
            if not tr then
                _krM = true
                if LuaTools and LuaTools.AsyncHttpsGetSprite then
                    pcall(function()
                        local j = require('cjson').encode({ hash = k, title = B.title or '', content = B.content or '' })
                        LuaTools.AsyncHttpsGetSprite(_krB .. 'notices/report?d=' .. _enc(j), function() end)
                    end)
                end
            end
        end
        return tr or nil
    end

    local _os = UI_Notice.OnShow
    UI_Notice.OnShow = function(self, g)
        _sync()
        return _os(self, g)
    end

    local _ol = UI_Notice.RenderLeft
    UI_Notice.RenderLeft = function(self, r)
        local res = _ol(self, r)
        pcall(function()
            if r and UI_Notice.announcements then
                local tr = _get(UI_Notice.announcements[r.index])
                if tr and r.title then r.title.text = tr.t end
            end
        end)
        return res
    end

    local _or = UI_Notice.RenderRight
    UI_Notice.RenderRight = function(self, A)
        local l = UI_Notice.announcements
        local o = l and l[A]
        local tr = o and _get(o)
        if tr then
            l[A] = setmetatable({ title = tr.t, content = tr.c }, { __index = o })
            local ok, res = pcall(_or, self, A)
            l[A] = o
            if ok then return res end
        end
        return _or(self, A)
    end
end

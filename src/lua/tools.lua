do
    if Tools and Tools.originFontLocalizationMap and Tools.originFontLocalizationMap["HYWenHei-75W"] then
        Tools.originFontLocalizationMap["HYWenHei-75W"].jp = "jp/jp_jiye.ttf"
    end

    local _origFontOfLoc = Tools and Tools.FontOfLocalization
    if _origFontOfLoc then
        Tools.FontOfLocalization = function(et, eu)
            if eu and (LangMgr.prefer_language == ELangStr.Kr or LangMgr.prefer_language == ELangStr.Jp) then
                return "jp/jp_gothic.ttf"
            end
            return _origFontOfLoc(et, eu)
        end
    end

    if Tools and Tools.FitFont_NotoSansKR then
        Tools.FitFont_NotoSansKR = function(gm)
            if gm and (LangMgr.prefer_language == 'kr' or LangMgr.prefer_language == 'jp') then
                local f = LuaTools.LoadFont('jp/jp_gothic.ttf')
                if f then gm.font = f end
            end
        end
    end
end

-- The Places addon's narration across languages: an entry the active pack lacks, and where a
-- report on a clip goes. Language selection itself is older than this file and lives in
-- Language.lua. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local PLACES = here .. "/../../addons/Spoken_Places/"
local Expect, Failures = H.Expecter(print)

stub.SetClient("16001")
stub.LoadSpoken(SPOKEN)

-- What a player had saved before the settings moved into Spoken's profile. Each load below is a
-- first run, so the move is forgotten and the profile starts without Places' table.
-- A `language` in `settings` is the one picked on the Places page before it was Spoken's Text
-- Language, which it moves to as Places loads.
local function Legacy(settings)
    local db = _G.SpokenEnv.Addon.db
    db.profile.Modules, db.global.ModulesLegacy = nil, nil
    db.profile.Language.Text = nil
    _G.SpokenPlacesSettings = settings
end
local function TextLanguage() return _G.SpokenEnv.Addon.db.profile.Language.Text end
stub.SetAddOns({ { folder = "Spoken_Places", meta = { Version = "9.9.9" } } })

local MAP, BOTH, ONLY_ENGLISH = 1411, "valley of trials", "sen'jin village"

-- The voice is Spoken's Voice Language and If a Voice Is Missing, as for every module; the text's
-- language is Spoken's Text Language.
local function Voice(code, fallback)
    local language = _G.SpokenEnv.Addon.db.profile.Language
    language.Voice, language.Fallback = code, fallback
end

--- Load the addon with these packs installed.
local function Install(packs)
    Legacy({})
    _G.SpokenPlacesAudioPacks = {}
    for _, pack in ipairs(packs) do
        _G.SpokenPlacesAudioPacks[pack.addon] = pack
    end
    return H.LoadPlaces(PLACES)
end

local function Pack(addon, language, subzones)
    return { version = 1, addon = addon, language = language, bitrate = 128,
        zones = {}, subzones = { [MAP] = subzones } }
end

local ENGLISH = Pack("SpokenPlacesAudio", "enUS", {
    [BOTH] = { file = "en-valley", len = 3 }, [ONLY_ENGLISH] = { file = "en-senjin", len = 3 } })
ENGLISH.zones[MAP] = { file = "en-durotar", len = 5, times = "0 .5 1" }
local GERMAN = Pack("SpokenPlacesAudio_deDE", "deDE", { [BOTH] = { file = "de-valley", len = 3, times = "0 1" } })
local FRENCH = Pack("SpokenPlacesAudio_frFR", "frFR", { [ONLY_ENGLISH] = { file = "fr-senjin", len = 3 } })

---------------------------------------------------------------- the words a pack carries
do
    local function Worded(addon, language, text)
        local pack = Pack(addon, language, { [BOTH] = { file = addon, len = 3, text = text } })
        pack.zones[MAP] = { file = addon, len = 5, text = text and (text .. " zone") }
        return pack
    end
    local P = Install({ Worded("SpokenPlacesAudio_old", "enUS"), Worded("SpokenPlacesAudio", "enUS", "Pack words."),
        Worded("SpokenPlacesAudio_deDE", "deDE", "Deutsche Packung.") })
    stub.SetAddOns({ { folder = "SpokenPlacesAudio_deDE", meta = { ["X-SpokenPlaces-Language"] = "deDE" } } })
    P:RegisterLoreData("enUS", "zones", { [MAP] = { name = "Durotar", full = "English zone lore." } })
    P:RegisterLoreData("enUS", "subzones", { [MAP] = { [BOTH] = { full = "English valley lore." } } })
    P:RegisterLoreData("deDE", "subzones", { [MAP] = { [BOTH] = { full = "Deutsche Geschichte." } } })
    Voice("enUS")
    Expect("a pack's words caption a zone in its language", P:NewLoreSound(MAP, nil).present.transcript, "Pack words. zone")
    Expect("...and an area, from the pack that has them beside one that has not",
        P:NewLoreSound(MAP, BOTH).present.transcript, "Pack words.")
    Expect("...leaving the lore table alone, which the switch of language reads",
        P:GetLore(MAP).full, "English zone lore.")
    Voice("deDE")
    Expect("the words stay the language the player reads, over a voice in another",
        P:NewLoreSound(MAP, BOTH).present.transcript, "Pack words.")
    Expect("PackLoreText answers for a language", P:PackLoreText(MAP, BOTH, "deDE"), "Deutsche Packung.")
    Expect("...and nothing for a place no pack words", P:PackLoreText(MAP, "nowhere", "enUS"), nil)
    Voice("enUS")
    local function Timed(addon, text)
        return Pack(addon, "enUS", { [BOTH] = { file = addon, len = 3, text = text, times = "0 1" },
            ["pack only"] = { file = addon, len = 3, text = "Only the pack.", times = "0 1 2" } })
    end
    local T = Install({ Timed("SpokenPlacesAudio_a", "Take A words."), Timed("SpokenPlacesAudio_b", "Take B words.") })
    T:RegisterLoreData("enUS", "subzones", { [MAP] = { [BOTH] = { full = "English valley lore." } } })
    T:SetActiveAudioPack("SpokenPlacesAudio_b")
    Expect("the caption's words are the playing take's, beside another pack of the language",
        T:NewLoreSound(MAP, BOTH).present.transcript, "Take B words.")
    Expect("...timed by that take", T:NewLoreSound(MAP, BOTH).present.timings, "0 1")
    Expect("an area only the pack has words for is timed by its take",
        T:NewLoreSound(MAP, "pack only").present.timings, "0 1 2")
    local Q = Install({ Pack("SpokenPlacesAudio", "enUS", { [BOTH] = { file = "a", len = 3 } }) })
    Q:RegisterLoreData("enUS", "subzones", { [MAP] = { [BOTH] = { full = "English valley lore." } } })
    Expect("a pack from before it carried words leaves core's", Q:NewLoreSound(MAP, BOTH).present.transcript,
        "English valley lore.")
end

---------------------------------------------------------------- A. the active pack, then English
-- Spoken's registry reads every pack's .toc once, so a change to the AddOns list is a new session.
local function Packs(list)
    stub.SetAddOns(list)
    _G.SpokenEnv.Languages:Reset()
end

local Z = Install({ ENGLISH, GERMAN, FRENCH })
Packs({ { folder = "SpokenPlacesAudio_deDE", meta = { ["X-SpokenPlaces-Language"] = "deDE" } },
    { folder = "SpokenQuestsAudio_frFR", meta = { ["X-SpokenQuests-Language"] = "frFR" } } })
Z:RegisterLoreData("enUS", "zones", { [MAP] = { name = "Durotar", full = "English zone lore." } })
Z:RegisterLoreData("enUS", "subzones", { [MAP] = {
    [BOTH] = { full = "English valley lore." }, [ONLY_ENGLISH] = { full = "English village lore." } } })
Z:RegisterLoreData("deDE", "subzones", { [MAP] = { [BOTH] = { full = "Deutsche Geschichte." } } })
Expect("A. installed voice metadata retains captions before that pack loads", Z:ShouldLoadLanguage("deDE"), true)
Expect("A. unrelated languages do not allocate caption tables, a quests pack's included",
    Z:ShouldLoadLanguage("frFR"), false)
Expect("A. registering captions leaves the lore browser's language alone", Z:GetLore(MAP).full, "English zone lore.")
Expect("A. zones carry their full text", Z:NewLoreSound(MAP, nil).present.transcript, "English zone lore.")
Expect("A. ...timed by the take's word times",
    Z:NewLoreSound(MAP, nil).present.timings, "0 .5 1")
Voice("deDE")
Expect("A. captions are in the Text Language, not the voice's: English words under a German voice",
    Z:NewLoreSound(MAP, BOTH).present.transcript, "English valley lore.")
Expect("A. ...untimed, the German take's times not being those words'", Z:NewLoreSound(MAP, BOTH).present.timings, nil)
Expect("A. ...and under the English fallback",
    Z:NewLoreSound(MAP, ONLY_ENGLISH).present.transcript, "English village lore.")
local valley = Z.CaptionLore.enUS.subzones[MAP][BOTH]
Z.CaptionLore.enUS.subzones[MAP][BOTH] = nil
Expect("A. a place English has no words for is never captioned in the voice's language",
    tostring(Z:NewLoreSound(MAP, BOTH).present.transcript) .. "|" .. tostring(Z:NewLoreSound(MAP, BOTH).present.timings),
    "nil|nil")
Z.CaptionLore.enUS.subzones[MAP][BOTH] = valley
local _, _, pack = Z:GetAudioClip(MAP, BOTH)
Expect("A. the active pack answers what it has", pack and pack.addon, "SpokenPlacesAudio_deDE")
_, _, pack = Z:GetAudioClip(MAP, ONLY_ENGLISH)
Expect("A. an entry it lacks falls back to English, not to French", pack and pack.addon, "SpokenPlacesAudio")
Voice("deDE", "frFR")
_, _, pack = Z:GetAudioClip(MAP, ONLY_ENGLISH)
Expect("A. ...to French where If a Voice Is Missing says French", pack and pack.addon, "SpokenPlacesAudio_frFR")
Voice("deDE", "none")
Expect("A. ...and to nothing with Stay Silent", Z:GetAudioClip(MAP, ONLY_ENGLISH), nil)
Voice("frFR")
_, _, pack = Z:GetAudioClip(MAP, ONLY_ENGLISH)
Expect("A. the voice language picks the pack, whatever the text is in", pack and pack.addon, "SpokenPlacesAudio_frFR")

Z = Install({ ENGLISH, FRENCH })
Voice(nil)
Expect("A. an English pack falls back to nothing else", Z:GetAudioClip(MAP, "durotar coast"), nil)

-- German read, a French voice: a place German has no words for is captioned in English, not French.
do
    local VILLAGE = Pack("SpokenPlacesAudio_frFR", "frFR", { [ONLY_ENGLISH] = { file = "fr-senjin", len = 3, times = "0 1" } })
    Voice("frFR")
    Legacy({ language = "deDE" })
    _G.SpokenPlacesAudioPacks = { [VILLAGE.addon] = VILLAGE }
    Packs({ { folder = "SpokenPlacesAudio_frFR", meta = { ["X-SpokenPlaces-Language"] = "frFR" } } })
    local G = H.LoadPlaces(PLACES, { Languages = { { code = "enUS", ready = true }, { code = "deDE", ready = true },
        { code = "frFR", ready = true } } })
    G:RegisterLoreData("enUS", "subzones", { [MAP] = { [ONLY_ENGLISH] = { full = "English village lore." } } })
    G:RegisterLoreData("deDE", "subzones", { [MAP] = {} })
    G:RegisterLoreData("frFR", "subzones", { [MAP] = { [ONLY_ENGLISH] = { full = "Histoire du village." } } })
    local clip = G:NewLoreSound(MAP, ONLY_ENGLISH)
    Expect("A. German read, French heard: a place German has no words for is captioned in English",
        G:GetLanguage() .. "|" .. tostring(clip and clip.present.transcript), "deDE|English village lore.")
    Expect("A. ...untimed, the French take's times not being those words'", clip and clip.present.timings, nil)
    G:RegisterLoreData("deDE", "subzones", { [MAP] = { [ONLY_ENGLISH] = { full = "Deutsches Dorf." } } })
    Expect("A. ...and in German where German has them", G:NewLoreSound(MAP, ONLY_ENGLISH).present.transcript, "Deutsches Dorf.")
    Packs({})
    Voice(nil)
end

---------------------------------------------------------------- B. the language narration plays in
Z = Install({ ENGLISH, GERMAN })
Voice("deDE")
Expect("B. the active pack's language", Z:GetPackLanguage(), "deDE")
Z = Install({})
Expect("B. with no pack, the language being read", Z:GetPackLanguage(), Z:GetLanguage())

---------------------------------------------------------------- C. reports
Z = Install({ ENGLISH })
Expect("C. the lore window's report is filed under the language being read, English unprefixed",
    Z:GetLanguage() .. " " .. Z:ReportURL(MAP, BOTH), "enUS https://spoken.quest/places/r/1411/valley-of-trials")
Expect("C. a clip's report keeps the language it was narrated in",
    Z:ReportURL(MAP, BOTH, "deDE"), "https://spoken.quest/deDE/places/r/1411/valley-of-trials")

---------------------------------------------------------------- D. contributions
Z = Install({ ENGLISH, GERMAN })
Voice("deDE")
Z.Zones[1537] = { name = "Ironforge", pending = true }
local envelope = Z:CaptureContribution(1537, nil)
Expect("D. the locale is the client's", envelope:match("\nlocale=enUS\n") ~= nil, true)
Expect("D. ...and the language narration plays in goes beside it", envelope:match("\npack=deDE\n") ~= nil, true)
Voice(nil)

---------------------------------------------------------------- E. pack labels
-- One pack per language now, so a pack is named by the language it narrates, the one
-- being read included; bitrate only tells apart two packs in the same language.
Z = Install({ ENGLISH, GERMAN })
Expect("E. the pack in the language being read is named too", Z:GetAudioPackLabel(ENGLISH), "English")
Expect("E. another language by its own name", Z:GetAudioPackLabel(GERMAN), "Deutsch")
local RETIRED = Pack("ZoneLoreAudio64", "enUS", {})
RETIRED.bitrate = 64
Z = Install({ ENGLISH, RETIRED, GERMAN })
Expect("E. two packs in one language are told apart by bitrate", Z:GetAudioPackLabel(ENGLISH), "English (128 kbps)")
Expect("E. ...both of them", Z:GetAudioPackLabel(RETIRED), "English (64 kbps)")
Expect("E. a language with one pack still needs no bitrate", Z:GetAudioPackLabel(GERMAN), "Deutsch")

---------------------------------------------------------------- F. Auto follows the client, a pick does not
-- One SavedVariables file read by the same install switched between game languages. Auto
-- is stored as no language at all, so it answers each client with its own; anything the
-- player picked stays picked, whichever language the game runs in.
local READY = { { code = "enUS", ready = true }, { code = "esES", ready = true },
    { code = "frFR", ready = true } }
-- The same table again is a reload: the profile already holds the settings, so nothing is moved.
local lastInstalled
local function InstallOn(locale, db)
    stub.SetLocale(locale)
    if db ~= lastInstalled then Legacy(db) end
    lastInstalled = db
    _G.SpokenPlacesAudioPacks = {}
    return H.LoadPlaces(PLACES, { Languages = READY })
end

local saved = {}
Z = InstallOn("esES", saved)
Expect("F. Auto is the default", Z:GetLanguagePreference(), nil)
Expect("F. ...and reads the client's language", Z:GetLanguage(), "esES")
Z = InstallOn("frFR", saved)
Expect("F. the same saved choice on a French client reads French", Z:GetLanguage(), "frFR")
Expect("F. ...and names it as what Auto reads", Z:GetAutoLanguage(), "frFR")
Z = InstallOn("koKR", saved)
Expect("F. a client whose translation is not finished reads English", Z:GetLanguage(), "enUS")
Expect("F. ...and Auto says so", Z:GetAutoLanguage(), "enUS")

Z = InstallOn("esES", saved)
Z:SetLanguage("esES")
Z = InstallOn("frFR", saved)
Expect("F. a language picked on one client stays on another", Z:GetLanguage(), "esES")
Expect("F. ...while Auto still names the client's own", Z:GetAutoLanguage(), "frFR")
Z:SetLanguage(nil)
Z = InstallOn("frFR", saved)
Expect("F. going back to Auto follows the client again", Z:GetLanguage(), "frFR")

---------------------------------------------------------------- G. what the client's font draws
-- Another script is offered where the page's font files draw it, or the client's own font for that
-- script does.
local HANGUL, HAN, CYRILLIC = { [234] = true, [235] = true, [236] = true, [237] = true },
    { [228] = true, [229] = true, [230] = true, [231] = true, [232] = true, [233] = true },
    { [208] = true, [209] = true }
local YORUBA = { [195] = true, [225] = true }   -- ù and á, and ẹ and ọ (U+1EB9, U+1ECD)
local HEBREW = { [215] = true }
local function With(base, extra)
    local set = {}
    for key in pairs(base) do set[key] = true end
    for _, key in ipairs(extra) do set[key] = true end
    return set
end
-- Han, and private-use glyphs (U+E000 on) as wide as them, as a Big5 font can have.
local HAN_AND_PRIVATE = With(HAN, { 238 })
local fontHas = {   -- the lead bytes each file draws
    ["Fonts\\FRIZQT__.TTF"] = CYRILLIC,
    ["Fonts\\QUEST.TTF"] = CYRILLIC,
    ["Fonts\\LATIN.TTF"] = {},
    ["Fonts\\FRIZQT___CYR.TTF"] = CYRILLIC,
    ["Fonts\\2002.TTF"] = HANGUL,
    ["Fonts\\ARKai_T.ttf"] = HAN,
    ["Fonts\\blei00d.TTF"] = HAN_AND_PRIVATE,
}
local realParent = _G.UIParent.CreateFontString
local realHighlight, realQuest = _G.GameFontHighlight, _G.QuestFont
local function Faces(highlight, quest)
    _G.GameFontHighlight = { GetFont = function() return highlight, 12 end }
    _G.QuestFont = { GetFont = function() return quest, 12 end }
end
_G.UIParent.CreateFontString = function()
    local fs = { text = "", font = nil }
    function fs:SetText(t) self.text = t end
    -- A file the client cannot load is refused, and the font stays the object's own.
    function fs:SetFont(path) self.font = path; return fontHas[path] ~= nil end
    function fs:Hide() end
    function fs:GetStringWidth()
        local has = fontHas[self.font] or { [208] = true, [209] = true }   -- the object's fallbacks
        local w = 0
        for ch in self.text:gmatch("[%z\1-\127\194-\244][\128-\191]*") do
            w = w + ((has[ch:byte(1)] or has[ch]) and 7 or 10)   -- a glyph it has, or the same box as any other
        end
        return w
    end
    return fs
end
-- As a string, so code without FontFor fails these checks rather than stopping the file.
local function Font(fontObject, code) return tostring(Z.FontFor and Z:FontFor(fontObject, code)) end
-- Forgets what the fonts were found to draw, after a test changes them.
local function Reset() Z.drawable, Z.fonts = {}, {} end
Faces("Fonts\\FRIZQT__.TTF", "Fonts\\QUEST.TTF")
Z = InstallOn("deDE", nil)
Z.drawable = {}
Expect("G. a German client whose font has Cyrillic offers Russian", Z:CanRenderLanguage("ruRU"), true)
Expect("G. ...written in that font", Font(_G.GameFontHighlight, "ruRU"), "Fonts\\FRIZQT__.TTF")
Expect("G. it offers Korean, which its font cannot draw, in the client's Korean font",
    tostring(Z:CanRenderLanguage("koKR")) .. " " .. Font(_G.GameFontHighlight, "koKR"),
    "true Fonts\\2002.TTF")
Expect("G. ...and Chinese in its Chinese fonts", Font(_G.QuestFont, "zhCN") .. " "
    .. Font(_G.QuestFont, "zhTW"), "Fonts\\ARKai_T.ttf Fonts\\blei00d.TTF")
Expect("G. Traditional Chinese is offered though its font has private-use glyphs as wide as its Han",
    Z:CanRenderLanguage("zhTW"), true)
Expect("G. ...by Spoken's own probe, which the Voice Language lists use too",
    tostring(Spoken:LanguageDraws("zhTW", "Fonts\\blei00d.TTF")) .. " "
    .. tostring(Spoken:LanguageDraws("zhTW", "Fonts\\FRIZQT__.TTF")), "true false")
-- A font with some Hanja draws the name of Traditional Chinese and still lacks most of its characters.
fontHas["Fonts\\2002.TTF"] = With(HANGUL, { "中", "文", "繁", "體", "這", "國" })
Faces("Fonts\\2002.TTF", "Fonts\\2002.TTF")
Reset()
Expect("G. a Korean font with Hanja does not write Traditional Chinese, so the client's own font does",
    Font(_G.GameFontHighlight, "zhTW"), "Fonts\\blei00d.TTF")
fontHas["Fonts\\2002.TTF"] = HANGUL
Faces("Fonts\\FRIZQT__.TTF", "Fonts\\QUEST.TTF")
Reset()
-- A file the client cannot load keeps the object's own font in the probe, whose fallbacks draw.
Expect("G. a font file the client cannot load draws nothing, whatever the fonts it falls back to",
    tostring(Spoken:LanguageDraws("ruRU", "Fonts\\MISSING.TTF")) .. " "
    .. tostring(Spoken:LanguageDraws("ruRU", "Fonts\\FRIZQT___CYR.TTF")), "false true")
local blei = fontHas["Fonts\\blei00d.TTF"]
fontHas["Fonts\\blei00d.TTF"] = nil
fontHas["Fonts\\bKAI00M.TTF"] = HAN
Reset()
Expect("G. Traditional Chinese is written in bKAI00M.TTF where the client lacks blei00d.TTF, as on Forever",
    Font(_G.QuestFont, "zhTW"), "Fonts\\bKAI00M.TTF")
fontHas["Fonts\\bKAI00M.TTF"] = nil
Reset()
Expect("G. ...and in no stock font where the client has neither",
    Font(_G.QuestFont, "zhTW"), "nil")
fontHas["Fonts\\blei00d.TTF"] = blei
Reset()
Expect("G. a Latin language needs no asking", Z:CanRenderLanguage("frFR"), true)
Expect("G. ...and keeps the page's font", Font(_G.GameFontHighlight, "frFR"), "Fonts\\FRIZQT__.TTF")
-- Yoruba is no built-in language: its pack declares it, its name and the font that draws it.
local YORUBA_FONT = "Interface\\AddOns\\SpokenPlacesAudio_yoNG\\Fonts\\Yoruba.ttf"
fontHas[YORUBA_FONT] = YORUBA
Spoken:DeclareLanguage("yoNG", "SpokenPlacesAudio_yoNG",
    { name = "Yoruba", native = "Èdè Yorùbá", font = YORUBA_FONT })
Expect("G. Yoruba, which the page's font cannot draw, is written in its pack's font",
    tostring(Z:CanRenderLanguage("yoNG")) .. " " .. Font(_G.GameFontHighlight, "yoNG"),
    "true " .. YORUBA_FONT)
-- A pack language whose pack names no font, or one the page cannot use, has Arial Narrow to try.
fontHas[YORUBA_FONT] = {}
fontHas["Fonts\\ARIALN.TTF"] = YORUBA
Reset()
Expect("G. ...and without one, in the stock font most likely to draw its accents",
    tostring(Z:CanRenderLanguage("yoNG")) .. " " .. Font(_G.GameFontHighlight, "yoNG"),
    "true Fonts\\ARIALN.TTF")
fontHas["Fonts\\ARIALN.TTF"] = nil
fontHas[YORUBA_FONT] = YORUBA
Reset()

-- The captions set a font file too: a clip of Korean lore on a German client names the one to use.
local realNormal = _G.GameFontNormal
_G.GameFontNormal = { GetFont = function() return "Fonts\\FRIZQT__.TTF", 12 end }
local KOREAN = Pack("SpokenPlacesAudio_koKR", "koKR", {})
KOREAN.zones[MAP] = { file = "ko-durotar", len = 5 }
local GERMAN_ZONE = Pack("SpokenPlacesAudio_deDE", "deDE", {})
GERMAN_ZONE.zones[MAP] = { file = "de-durotar", len = 5 }
local function Lore(pack)
    Voice(pack.language)
    stub.SetLocale("deDE")
    Legacy({ language = pack.language })
    _G.SpokenPlacesAudioPacks = { [pack.addon] = pack }
    Z = H.LoadPlaces(PLACES, { Languages = { { code = "enUS", ready = true }, { code = "deDE", ready = true },
        { code = "koKR", ready = true } } })
    local clip = Z:NewLoreSound(MAP, nil)
    return clip and clip.present
end
local korean = Lore(KOREAN)
Expect("G. Korean lore on a German client is captioned in the client's Korean font",
    tostring(korean and korean.font), "Fonts\\2002.TTF")
local german = Lore(GERMAN_ZONE)
Expect("G. ...German lore names no font, so the window's own is kept",
    tostring(german ~= nil) .. " " .. tostring(german and german.font), "true nil")
_G.GameFontNormal = realNormal
Voice(nil)

Faces("Fonts\\LATIN.TTF", "Fonts\\QUEST.TTF")
Reset()
Expect("G. a font file without Cyrillic writes Russian in the client's Cyrillic font",
    tostring(Z:CanRenderLanguage("ruRU")) .. " " .. Font(_G.GameFontHighlight, "ruRU"),
    "true Fonts\\FRIZQT___CYR.TTF")
fontHas["Fonts\\2002.TTF"] = {}
Reset()
Expect("G. a client whose Korean font cannot draw Korean does not offer it",
    Z:CanRenderLanguage("koKR"), false)
fontHas[YORUBA_FONT] = {}
Reset()
Expect("G. ...nor Yoruba where no font draws its accents", Z:CanRenderLanguage("yoNG"), false)

---------------------------------------------------------------- H. lore a pack brings
-- A language Spoken does not build in has lore when its pack says so in its .toc, which the
-- menu reads at login. The pack's Lua loads after Places and hands the tables over then.
local HEBREW_FOLDER = "SpokenCommunity_Places_heIL"
local HEBREW_FONT = "Interface\\AddOns\\" .. HEBREW_FOLDER .. "\\Fonts\\Hebrew.ttf"
fontHas[HEBREW_FONT] = HEBREW
local function Hebrew(folder, key, extra)
    local meta = { [key] = "heIL", ["X-Spoken-LanguageName"] = "Hebrew",
        ["X-Spoken-LanguageNative"] = "עברית", ["X-Spoken-LanguageFont"] = "Fonts/Hebrew.ttf" }
    for name, value in pairs(extra or {}) do meta[name] = value end
    return { folder = folder, meta = meta }
end
local function Codes(list)
    local codes = {}
    for _, locale in ipairs(list) do table.insert(codes, locale.code) end
    return table.concat(codes, " ")
end
-- The coverage the addon ships with, so that the list without packs is the one players have now.
local shipped = {}
assert(loadfile(PLACES .. "Data/Languages.lua"))("Spoken_Places", shipped)
local function OnEnglish(db)
    stub.SetLocale("enUS")
    Legacy(db)
    _G.SpokenPlacesAudioPacks = {}
    return H.LoadPlaces(PLACES, { Languages = shipped.Languages })
end

Packs({ { folder = "Spoken_Places", meta = { Version = "9.9.9" } } })
Z = OnEnglish({})
Expect("H. with no packs, an English client is offered the finished built-in lore it has today",
    Codes(Z:GetSelectableLanguages()), "enUS deDE esES esMX frFR ptBR ruRU zhCN zhTW")

Packs({ Hebrew(HEBREW_FOLDER, "X-SpokenPlaces-Language", { ["X-SpokenPlaces-Lore"] = "1" }) })
Z = OnEnglish({})
Expect("H. a pack's lore language is offered after the built-in ones",
    Codes(Z:GetSelectableLanguages()), "enUS deDE esES esMX frFR ptBR ruRU zhCN zhTW heIL")
Expect("H. ...named, in the game's font, in English", Z:GetLanguageName("heIL"), "Hebrew")
Expect("H. ...which is also the label of its audio pack",
    Z:GetAudioPackLabel({ language = "heIL", addon = "SpokenPlacesAudio_heIL" }), "Hebrew")
Expect("H. Spoken gives the face the menu draws it in", Spoken:LanguageFace("heIL"), HEBREW_FONT)
Expect("H. ...but Auto still reads the client's", Z:GetLanguage(), "enUS")
-- Spoken's Text Language row lists it, named in the pack's font (Spoken:LanguageFace, above).
do
    local listed = " " .. table.concat(_G.SpokenEnv.Texts:Choices(), " ") .. " "
    Expect("H. Spoken's Text Language offers the pack's lore language", listed:find(" heIL ", 1, true) ~= nil, true)
end
Z = OnEnglish({ language = "heIL" })
Expect("H. picked, its lore is what loads", Z.language, "heIL")
Expect("H. ...written in its pack's font", Font(_G.GameFontHighlight, "heIL"), HEBREW_FONT)
local hebrewZones = { [MAP] = { name = "דורוטאר", full = "סיפור." } }
Z:RegisterLoreData("heIL", "zones", hebrewZones)
Expect("H. the pack's tables, handed over after Places loaded, are the lore read",
    tostring(Z.Zones == hebrewZones), "true")
_G.SpokenEnv.Addon.db.profile.Language.Text = nil
SlashCmdList["SPOKENPLACES"]("lang heil")
Expect("H. /spp lang finds it in whatever case it is typed", TextLanguage(), "heIL")
stub.SetLocale("heIL")
Expect("H. a client claiming the language still reads English on Auto", Z:GetAutoLanguage(), "enUS")
stub.SetLocale("enUS")

Packs({ Hebrew("SpokenCommunity_Quests_heIL", "X-SpokenQuests-Language") })
Z = OnEnglish({ language = "heIL" })
Expect("H. a quests pack brings no lore, so its language is not offered",
    tostring(Z:IsLanguageSelectable("heIL")) .. " " .. Codes(Z:GetSelectableLanguages()),
    "false enUS deDE esES esMX frFR ptBR ruRU zhCN zhTW")
Expect("H. ...and a stored pick of it reads the client's", Z.language, "enUS")
Expect("H. ...without rewriting it", TextLanguage(), "heIL")
Z:SetLanguagePreview(true)
Expect("H. ...not even in preview, which would show empty pages", Z:IsLanguageSelectable("heIL"), false)
Z:SetLanguagePreview(false)
for i = #stub.chat, 1, -1 do stub.chat[i] = nil end
SlashCmdList["SPOKENPLACES"]("lang heil force")
Expect("H. /spp lang says it has no lore, rather than suggest a preview that cannot help",
    tostring(stub.chat[#stub.chat]):find("no lore in", 1, true) ~= nil, true)
Expect("H. ...and leaves preview off", Z:IsPreviewingLanguage(), false)

Packs({ Hebrew(HEBREW_FOLDER, "X-SpokenPlaces-Language",
    { ["X-SpokenPlaces-Lore"] = "1", ["X-Spoken-LanguageFont"] = "Fonts/Missing.ttf" }) })
Z = OnEnglish({ language = "heIL" })
Expect("H. a lore pack whose font cannot load is not offered", Z:IsLanguageSelectable("heIL"), false)
Expect("H. ...and its lore does not load", Z.language, "enUS")
-- A text pack (Spoken's Texts.lua) brings Polish places: read where Polish is the Text Language.
local latin = {}
for byte = 32, 126 do latin[byte] = true end
local arial = fontHas["Fonts\\ARIALN.TTF"]
fontHas["Fonts\\ARIALN.TTF"] = latin
Packs({ { folder = "WoWPoPolsku_Spoken", meta = H.TextPackMeta("plPL") } })
Legacy({})
H.ReadText("plPL")
Spoken:RegisterText("plPL", "places", { zones = { [MAP] = { name = "Durotar", full = "Opowieść o Durotarze." } } })
_G.SpokenPlacesAudioPacks = {}
Z = H.LoadPlaces(PLACES, { Languages = shipped.Languages })
Expect("H. a text pack's places are offered", Z:IsLanguageSelectable("plPL"), true)
Z:RegisterLoreData("plPL", "zones", { [MAP] = { name = "Durotar", full = "Bundled." }, [1412] = { name = "Mulgore", full = "Kept." } })
Expect("H. ...and win over the language's own file that loads after them, place by place",
    Z.Zones[MAP].full .. "|" .. Z.Zones[1412].full, "Opowieść o Durotarze.|Kept.")
H.ReadText("plPL")
Spoken:RegisterText("plPL", "places", { zones = { [MAP] = { name = "Durotar", full = "Opowieść o Durotarze." } } })
Expect("H. ...and read where Polish is the Text Language", tostring(Z.language) .. " "
    .. tostring(Z.Zones and Z.Zones[MAP] and Z.Zones[MAP].full), "plPL Opowieść o Durotarze.")
Packs({ { folder = "WoWPoPolsku_Spoken", meta = H.TextPackMeta("plPL") } })
Legacy({})
H.ReadText("plPL")
Spoken:RegisterText("plPL", "readables", { pages = { [1] = "Strona." } })
Z = H.LoadPlaces(PLACES, { Languages = shipped.Languages })
Expect("H. a text pack without places leaves the client's lore, rather than empty pages", Z.language, "enUS")
H.ReadText(nil)
fontHas["Fonts\\ARIALN.TTF"] = arial

---------------------------------------------------------------- V. voices: a language, or a language and a team
do
    local SECOND = "razor hill"
    local STIMMEN = Pack("SpokenPlacesAudio_deDE_stimmen", "deDE", {
        [BOTH] = { file = "st-valley", len = 3 }, [SECOND] = { file = "st-razor", len = 3 } })
    local PLAIN = Pack("SpokenPlacesAudio_deDE", "deDE", {
        [BOTH] = { file = "de-valley", len = 3 }, [ONLY_ENGLISH] = { file = "de-senjin", len = 3 } })
    local PLAIN64 = Pack("SpokenPlacesAudio_deDE64", "deDE", { [BOTH] = { file = "de64-valley", len = 3 } })
    PLAIN64.bitrate = 64
    local EN = Pack("SpokenPlacesAudio", "enUS", { [BOTH] = { file = "en-valley", len = 3 },
        [ONLY_ENGLISH] = { file = "en-senjin", len = 3 }, [SECOND] = { file = "en-razor", len = 3 } })
    Legacy({})
    _G.SpokenPlacesAudioPacks = { [STIMMEN.addon] = STIMMEN, [PLAIN.addon] = PLAIN, [PLAIN64.addon] = PLAIN64,
        [EN.addon] = EN }
    Packs({
        { folder = "SpokenPlacesAudio_deDE_stimmen", meta = { ["X-SpokenPlaces-Language"] = "deDE",
            ["X-Spoken-Team"] = "stimmen", ["X-Spoken-TeamName"] = "Stimmen" } },
        { folder = "SpokenPlacesAudio_deDE", meta = { ["X-SpokenPlaces-Language"] = "deDE" } },
        { folder = "SpokenPlacesAudio_deDE64", meta = { ["X-SpokenPlaces-Language"] = "deDE" } },
        { folder = "SpokenPlacesAudio", meta = { ["X-SpokenPlaces-Language"] = "enUS" } },
    })
    local V = H.LoadPlaces(PLACES)
    local function File(key)
        local _, _, pack, file = V:GetAudioClip(MAP, key)
        return file and (pack.addon .. ":" .. file) or nil
    end
    Spoken:SetVoiceOrder({ "deDE_stimmen", "deDE", "enUS" })
    Expect("V. team first: the team's pack is active", V:GetActiveAudioPack().addon, "SpokenPlacesAudio_deDE_stimmen")
    Expect("V. ...and plays its take", File(BOTH), "SpokenPlacesAudio_deDE_stimmen:st-valley")
    Expect("V. an area the team lacks comes from the plain pack", File(ONLY_ENGLISH), "SpokenPlacesAudio_deDE:de-senjin")
    Expect("V. the team's pack is named for its team", V:GetAudioPackLabel(STIMMEN), "Deutsch • Stimmen")
    Spoken:SetVoiceOrder({ "deDE" })
    Expect("V. plain German: the plain pack", File(BOTH), "SpokenPlacesAudio_deDE:de-valley")
    Expect("V. plain German: never the team's, even where only it has the area", File(SECOND), nil)
    Spoken:SetVoiceOrder({ "deDE_stimmen", "enUS" })
    Expect("V. the team's voice, then English: never the plain pack", File(ONLY_ENGLISH), "SpokenPlacesAudio:en-senjin")
    -- /spp audio's choice from before there were voices keeps naming the plain pack.
    V:Set("audioPack", { deDE = "SpokenPlacesAudio_deDE64" })
    Spoken:SetVoiceOrder({ "deDE", "enUS" })
    Expect("V. a 64 kbps pack chosen for deDE is still the plain voice's", V:GetActiveAudioPack().addon,
        "SpokenPlacesAudio_deDE64")
    Expect("V. an area the chosen 64 kbps pack lacks comes from the voice's other pack, not English",
        File(ONLY_ENGLISH), "SpokenPlacesAudio_deDE:de-senjin")
    Spoken:SetVoiceOrder({ "deDE" })
    Expect("V. ...and with no voice after it, rather than silence", File(ONLY_ENGLISH),
        "SpokenPlacesAudio_deDE:de-senjin")
    Spoken:SetVoiceOrder({ "deDE_stimmen", "deDE" })
    Expect("V. ...and does not take the team's place", V:GetActiveAudioPack().addon, "SpokenPlacesAudio_deDE_stimmen")
    Expect("V. switching to the team's pack keeps the plain voice's choice",
        V:SetActiveAudioPack("SpokenPlacesAudio_deDE_stimmen") and V:Get("audioPack").deDE, "SpokenPlacesAudio_deDE64")
    local language = _G.SpokenEnv.Addon.db.profile.Language
    language.Voices, language.Voice, language.Fallback = nil, nil, nil
    V:Set("audioPack", nil)
end

Packs({ { folder = "Spoken_Places", meta = { Version = "9.9.9" } } })
_G.UIParent.CreateFontString = realParent
_G.GameFontHighlight, _G.QuestFont = realHighlight, realQuest

stub.SetLocale("enUS")

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll places language tests passed")

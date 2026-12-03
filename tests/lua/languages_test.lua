-- The registry of languages: the built-in ones, and those an installed pack declares in its
-- .toc. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

local QUESTS_KEY = "X-SpokenQuests-DataModule-Version"

--- Install the given addons and load Spoken. Each is { folder, meta, loadable, reason }.
local function Install(addons)
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers()
    stub.SetAddOns(addons)
    return stub.LoadSpoken(SPOKEN)
end

local function Pack(folder, meta, extra)
    local entry = { folder = folder, meta = meta }
    for k, v in pairs(extra or {}) do entry[k] = v end
    return entry
end

local function Codes(env)
    local codes = {}
    for _, entry in ipairs(env.Languages:Installed()) do codes[#codes + 1] = entry.code end
    return table.concat(codes, ",")
end

local env = Install({})
Expect("no packs: nothing installed", #env.Languages:Installed(), 0)
stub.SetLocale("zhCN")
env = Install({})
Expect("Simplified Chinese uses the client-safe middle dot", env.SEPARATOR, "·")
Expect("Simplified Chinese voice labels use the middle dot", env.L.OPT_VOICE_TEAM_FMT:format("Deutsch", "Stimmen"), "Deutsch · Stimmen")
Expect("Simplified Chinese narrator cards use the middle dot", env.L.NARRATOR_CARD_FMT:format("Style", "Addon"), "Style |cff8a8a8a· Addon|r")
stub.SetLocale("zhTW")
env = Install({})
Expect("Traditional Chinese uses the client-safe middle dot", env.SEPARATOR, "·")
Expect("Traditional Chinese voice labels use the middle dot", env.L.OPT_VOICE_TEAM_FMT:format("Deutsch", "Stimmen"), "Deutsch · Stimmen")
Expect("Traditional Chinese narrator cards use the middle dot", env.L.NARRATOR_CARD_FMT:format("Style", "Addon"), "Style |cff8a8a8a· Addon|r")
stub.SetLocale("enUS")
env = Install({})
Expect("other clients use the bullet separator", env.SEPARATOR, "•")
Expect("deDE is built in", env.Languages:Get("deDE").builtin, true)
Expect("deDE is a client language", env.Languages:Get("deDE").client, true)
Expect("deDE script", env.Languages:Get("deDE").script, "latin")
Expect("zhTW sample", env.Languages:Get("zhTW").sample, "嗎妳麼為")
Expect("heIL is unknown", env.Languages:Get("heIL"), nil)
Expect("IsCode accepts deDE", env.Languages:IsCode("deDE"), true)
Expect("IsCode rejects a word", env.Languages:IsCode("hebrew"), false)
Expect("IsCode rejects a number", env.Languages:IsCode(12), false)

env = Install({ Pack("SpokenQuestsAudio", { [QUESTS_KEY] = "1" }) })
Expect("a quests pack without a language is English", Codes(env), "enUS")

local HEBREW = {
    ["X-SpokenQuests-Language"] = "heIL",
    ["X-Spoken-LanguageName"] = "Hebrew",
    ["X-Spoken-LanguageNative"] = "עברית",
    ["X-Spoken-LanguageFont"] = "Fonts/Hebrew.ttf",
}
env = Install({ Pack("SpokenCommunity_ivrit", HEBREW) })
local he = env.Languages:Get("heIL")
Expect("heIL name", he.name, "Hebrew")
Expect("heIL native", he.native, "עברית")
Expect("heIL is no client language", he.client, false)
Expect("heIL is not built in", he.builtin, false)
Expect("heIL font is a full path", he.font, "Interface\\AddOns\\SpokenCommunity_ivrit\\Fonts\\Hebrew.ttf")
Expect("heIL folders", table.concat(he.folders, ","), "SpokenCommunity_ivrit")

env = Install({ Pack("SpokenCommunity_swedish", { ["X-SpokenQuests-Language"] = "svSE" }) })
Expect("svSE without a name has none", env.Languages:Get("svSE").name, nil)
Expect("svSE without a name is still installed", Codes(env), "svSE")

env = Install({ Pack("SpokenCommunity_deutsch", {
    ["X-SpokenQuests-Language"] = "deDE", ["X-Spoken-LanguageName"] = "Deutschish" }) })
Expect("the built-in name wins", env.Languages:Get("deDE").name, "German")

env = Install({
    Pack("SpokenCommunity_a", { ["X-SpokenQuests-Language"] = "plPL", ["X-Spoken-LanguageName"] = "Polish" }),
    Pack("SpokenCommunity_b", { ["X-SpokenQuests-Language"] = "plPL", ["X-Spoken-LanguageName"] = "Polski2" }),
})
Expect("the first pack's name wins", env.Languages:Get("plPL").name, "Polish")
Expect("both packs are listed", #env.Languages:Get("plPL").folders, 2)

-- A pack's voice is its language, and its team where its .toc names one.
local STIMMEN = { ["X-SpokenPlaces-Language"] = "deDE", ["X-Spoken-Team"] = "stimmen", ["X-Spoken-TeamName"] = "Stimmen" }
local function VoiceCodes(env)
    local codes = {}
    for _, voice in ipairs(env.Languages:Voices()) do codes[#codes + 1] = voice.code end
    return table.concat(codes, ",")
end
env = Install({
    Pack("SpokenPlacesAudio_deDE_stimmen", STIMMEN),
    Pack("SpokenPlacesAudio_deDE", { ["X-SpokenPlaces-Language"] = "deDE" }),
    Pack("SpokenPlacesAudio_deDE_alpha", { ["X-SpokenPlaces-Language"] = "deDE", ["X-Spoken-Team"] = "alpha",
        ["X-Spoken-TeamName"] = "Zeta" }),
    Pack("SpokenPlacesAudio", { ["X-SpokenPlaces-Language"] = "enUS" }),
})
local de = env.Languages:Get("deDE")
Expect("team: folders still lists every pack of the language", #de.folders, 3)
Expect("team: the plain pack is the language's voice", table.concat(de.voices.deDE.folders, ","), "SpokenPlacesAudio_deDE")
Expect("team: the team's pack is its own voice", table.concat(de.voices.deDE_stimmen.folders, ","),
    "SpokenPlacesAudio_deDE_stimmen")
Expect("team: the voice keeps its team", de.voices.deDE_stimmen.team, "stimmen")
Expect("team: ...and the team's name", de.voices.deDE_stimmen.teamName, "Stimmen")
Expect("team: a plain voice has no team", de.voices.deDE.team, nil)
Expect("team: plain voices in Installed order, each followed by its teams by name", VoiceCodes(env),
    "enUS,deDE,deDE_stimmen,deDE_alpha")
Expect("team: VoiceOf a team's folder", env.Languages:VoiceOf("SpokenPlacesAudio_deDE_stimmen"), "deDE_stimmen")
Expect("team: VoiceOf a plain folder", env.Languages:VoiceOf("SpokenPlacesAudio_deDE"), "deDE")
Expect("team: VoiceOf a folder no scan saw is its language's plain voice",
    env.Languages:VoiceOf("SpokenReadablesAudio_frFR", "frFR"), "frFR")
Expect("team: Spoken answers it too", Spoken:VoiceOf("SpokenPlacesAudio_deDE_stimmen", "deDE"), "deDE_stimmen")
env = Install({ Pack("SpokenPlacesAudio_deDE_bad", { ["X-SpokenPlaces-Language"] = "deDE", ["X-Spoken-Team"] = "Stimmen!" }) })
Expect("team: a malformed team makes the pack plain", VoiceCodes(env), "deDE")
env = Install({ Pack("SpokenPlacesAudio_deDE_stimmen", STIMMEN) })
Expect("team: a language with only a team's pack lists only that voice", VoiceCodes(env), "deDE_stimmen")
local lang, team = env.Languages:SplitVoice("deDE_stimmen")
Expect("SplitVoice: language", lang, "deDE")
Expect("SplitVoice: team", team, "stimmen")
lang, team = env.Languages:SplitVoice("deDE")
Expect("SplitVoice: a plain voice's language", lang, "deDE")
Expect("SplitVoice: ...and no team", team, nil)
Expect("IsVoice: a language", env.Languages:IsVoice("deDE"), true)
Expect("IsVoice: a language and team", env.Languages:IsVoice("deDE_stimmen"), true)
Expect("IsVoice: a team too short", env.Languages:IsVoice("deDE_s"), false)
Expect("IsVoice: an upper case team", env.Languages:IsVoice("deDE_Stimmen"), false)
Expect("IsVoice: auto is no voice", env.Languages:IsVoice("auto"), false)
Expect("IsVoice: nil", env.Languages:IsVoice(nil), false)

-- A team's donation page, named in its packs' .toc, listed once per page in Voices order, with the
-- name to thank.
local function Donations(env)
    local out = {}
    for _, d in ipairs(env.Languages:Donations()) do out[#out + 1] = d.name .. "=" .. d.url end
    return table.concat(out, ",")
end
local KOFI = "https://ko-fi.com/stimmen"
env = Install({
    Pack("SpokenPlacesAudio_deDE_stimmen", { ["X-SpokenPlaces-Language"] = "deDE", ["X-Spoken-Team"] = "stimmen",
        ["X-Spoken-TeamName"] = "Stimmen", ["X-Spoken-Donation"] = KOFI, ["X-Spoken-DonationName"] = "Stimmen" }),
    Pack("SpokenBossesAudio_deDE_stimmen", { ["X-SpokenBosses-Language"] = "deDE", ["X-Spoken-Team"] = "stimmen",
        ["X-Spoken-TeamName"] = "Stimmen", ["X-Spoken-Donation"] = KOFI, ["X-Spoken-DonationName"] = "Stimmen" }),
    Pack("SpokenPlacesAudio_frFR", { ["X-SpokenPlaces-Language"] = "frFR",
        ["X-Spoken-Donation"] = "https://www.patreon.com/voix", ["X-Spoken-DonationName"] = "Voix" }),
    Pack("SpokenPlacesAudio_esES", { ["X-SpokenPlaces-Language"] = "esES", ["X-Spoken-Donation"] = "https://ko-fi.com/voces" }),
    Pack("SpokenPlacesAudio_ruRU", { ["X-SpokenPlaces-Language"] = "ruRU", ["X-Spoken-Donation"] = "https://ko-fi.com/a|cffff0000" }),
    Pack("SpokenPlacesAudio_koKR", { ["X-SpokenPlaces-Language"] = "koKR", ["X-Spoken-Donation"] = "https://phish.example/login",
        ["X-Spoken-DonationName"] = "Spoken" }),
    Pack("SpokenPlacesAudio_zhCN", { ["X-SpokenPlaces-Language"] = "zhCN", ["X-Spoken-Donation"] = "https://github.com/someone" }),
    Pack("SpokenPlacesAudio_zhTW", { ["X-SpokenPlaces-Language"] = "zhTW",
        ["X-Spoken-Donation"] = "https://github.com/sponsors/shengyin", ["X-Spoken-DonationName"] = "Sheng|cffff0000" }),
    Pack("SpokenPlacesAudio", { ["X-SpokenPlaces-Language"] = "enUS" }),
})
Expect("donation: each team's page once, a plain pack's by the team it names, else by its language", Donations(env),
    "Stimmen=" .. KOFI .. ",Spanish (Spain)=https://ko-fi.com/voces,Voix=https://www.patreon.com/voix,"
        .. "Chinese (Traditional)=https://github.com/sponsors/shengyin")
Expect("donation: kept on the voice", env.Languages:Voice("deDE_stimmen").donation, KOFI)
Expect("donation: a page with a text escape in it is none", env.Languages:Voice("ruRU").donation, nil)
Expect("donation: a page on no donation service is none", env.Languages:Voice("koKR").donation, nil)
Expect("donation: a GitHub page that is no Sponsors page is none", env.Languages:Voice("zhCN").donation, nil)

env = Install({ Pack("SpokenCommunity_ivrit", HEBREW, { loadable = false, reason = "DISABLED" }) })
Expect("a switched-off pack does not count", env.Languages:Get("heIL"), nil)
Expect("a switched-off pack lists nothing", #env.Languages:Installed(), 0)

env = Install({ Pack("SpokenCommunity_missing", HEBREW, { loadable = false, reason = "MISSING" }) })
Expect("a pack that cannot load for another reason still counts", env.Languages:Get("heIL") ~= nil, true)

for _, bad in ipairs({ "hebrew", "he", "HEil" }) do
    env = Install({ Pack("SpokenCommunity_bad", { [QUESTS_KEY] = "1", ["X-SpokenQuests-Language"] = bad }) })
    Expect("malformed " .. bad .. " reads as English", Codes(env), "enUS")
    Expect("malformed " .. bad .. " is no language", env.Languages:Get(bad), nil)
end

for _, key in ipairs({ "X-SpokenPlaces-Language", "X-SpokenZones-Language", "X-SpokenBosses-Language",
    "X-SpokenReadables-Language" }) do
    env = Install({ Pack("SpokenCommunity_x", { [key] = "heIL" }) })
    Expect(key .. " counts", Codes(env), "heIL")
end

env = Install({ Pack("SpokenPlacesAudio_ivrit", { ["X-SpokenPlaces-Language"] = "heIL", ["X-SpokenPlaces-Lore"] = "1" }) })
Expect("lore is carried", env.Languages:Get("heIL").lore, true)
env = Install({ Pack("SpokenPlacesAudio_ivrit", { ["X-SpokenPlaces-Language"] = "heIL" }) })
Expect("lore is off by default", env.Languages:Get("heIL").lore, false)
env = Install({ Pack("SpokenCommunity_mixed", { ["X-SpokenQuests-Language"] = "jaJP",
    ["X-SpokenPlaces-Language"] = "enUS", ["X-SpokenPlaces-Lore"] = "1" }) })
Expect("lore goes to the language under Places' key", env.Languages:Get("enUS").lore, true)
Expect("...not to the pack's other language", env.Languages:Get("jaJP").lore, false)

env = Install({ Pack("SpokenQuestsAudio", { [QUESTS_KEY] = "1" }) })
Expect("before the declaration", env.Languages:Get("jaJP"), nil)
env.Languages:Declare("jaJP", "SpokenReadablesAudio_jaJP")
Expect("a declared language is installed", Codes(env), "enUS,jaJP")
env.Languages:Declare("jaJP", "SpokenReadablesAudio_jaJP")
Expect("a folder declares once", #env.Languages:Get("jaJP").folders, 1)
env.Languages:Declare("hebrew", "SpokenReadablesAudio_x")
Expect("a non-code is ignored", env.Languages:Get("hebrew"), nil)
env.Languages:Reset()
Expect("Reset forgets declarations", env.Languages:Get("jaJP"), nil)

env = Install({
    Pack("SpokenCommunity_a", { ["X-SpokenQuests-Language"] = "heIL" }),
    Pack("SpokenCommunity_b", { ["X-SpokenQuests-Language"] = "deDE" }),
    Pack("SpokenCommunity_c", { [QUESTS_KEY] = "1" }),
    Pack("SpokenCommunity_d", { ["X-SpokenQuests-Language"] = "plPL" }),
})
Expect("built-in first, the rest by code", Codes(env), "enUS,deDE,heIL,plPL")

env = Install({ Pack("SpokenQuestsAudio", { [QUESTS_KEY] = "1", ["X-SpokenQuests-Language"] = "enGB" }) })
Expect("enGB is read as enUS", Codes(env), "enUS")

env = Install({ Pack("SpokenCommunity_a", { ["X-SpokenQuests-Language"] = "heIL" }) })
Expect("the API answers", Spoken:Language("heIL").code, "heIL")
Expect("the API lists", #Spoken:InstalledLanguages(), 1)
Spoken:DeclareLanguage("jaJP", "SpokenReadablesAudio_jaJP")
Expect("the API declares", #Spoken:InstalledLanguages(), 2)
Expect("the API tests a code", Spoken:IsLanguageCode("heIL"), true)

-- Spoken's menus list what is installed, named as this client can draw it.
local function HebrewInstalled(meta)
    local m = { ["X-SpokenQuests-Language"] = "heIL" }
    for k, v in pairs(meta or {}) do m[k] = v end
    return Install({ Pack("SpokenCommunity_ivrit", m), Pack("SpokenCommunity_deutsch", { ["X-SpokenQuests-Language"] = "deDE" }) })
end
local function List(list) return table.concat(list, ",") end
env = HebrewInstalled(HEBREW)
Expect("voice choices", List(env.Options:VoiceChoices()), "auto,deDE,heIL")
env = Install({})
Expect("no packs: only auto", List(env.Options:VoiceChoices()), "auto")
env = Install({ Pack("SpokenPlacesAudio_deDE_stimmen", STIMMEN), Pack("SpokenPlacesAudio_deDE", { ["X-SpokenPlaces-Language"] = "deDE" }),
    Pack("SpokenPlacesAudio", { ["X-SpokenPlaces-Language"] = "enUS" }) })
Expect("voice choices: a team's voice after its language's", List(env.Options:VoiceChoices()), "auto,enUS,deDE,deDE_stimmen")
Expect("a team's voice is named for its team", env.Options:VoiceName("deDE_stimmen"), "Deutsch • Stimmen")
Expect("a plain voice is its language's name", env.Options:VoiceName("deDE"), "Deutsch")
Expect("an installed voice is installed", env.Options:VoiceInstalled("deDE_stimmen"), true)
Expect("...a team's voice whose pack is gone is not", env.Options:VoiceInstalled("deDE_other"), false)
Expect("...and Auto always is", env.Options:VoiceInstalled("auto"), true)
env = Install({ Pack("SpokenCommunity_swedish", { ["X-SpokenQuests-Language"] = "svSE" }) })
Expect("a pack without names shows its code", env.Options:LanguageName("svSE"), "svSE")
Expect("an unknown language shows its code", env.Options:LanguageName("jaJP"), "jaJP")
Expect("a built-in Latin language shows its native name", env.Options:LanguageName("deDE"), "Deutsch")
Expect("a language the registry lacks draws nothing", env.Options:LanguageDraws("jaJP"), false)

-- Every glyph but ASCII is a box here, so only a pack's own font can draw Hebrew.
stub.TextWidth = function(fs)
    local width = 0
    for ch in tostring(fs.text or ""):gmatch("[%z\1-\127\194-\244][\128-\191]*") do
        width = width + ((fs.fontFile == "Interface\\AddOns\\SpokenCommunity_ivrit\\Fonts\\Hebrew.ttf"
            and #ch > 1 and ch ~= "\205\184") and 7 or (#ch > 1 and 10 or 7))
    end
    return width
end
env = HebrewInstalled(HEBREW)
local drawn = env.Options:MenuLanguageName("heIL")
Expect("the pack's font draws the native name in a menu that wears it", drawn, "עברית")
Expect("...but text in the game's font gets the English name", env.Options:LanguageName("heIL"), "Hebrew")
Expect("...as does a menu's Latin language its own", env.Options:MenuLanguageName("deDE"), "Deutsch")
do
    local language = env.Addon.db.profile.Language
    language.Voice, language.Fallback = "heIL", "none"
    Expect("a silent note is in the game's font too", Spoken:SilentNote("places"),
        SpokenEnv.L.MODULE_NO_VOICE_FMT:format("Hebrew"))
end
Expect("...and is offered for the menu", env.Options:LanguageFace("heIL"),
    "Interface\\AddOns\\SpokenCommunity_ivrit\\Fonts\\Hebrew.ttf")
Expect("a Latin language needs no face", env.Options:LanguageFace("deDE"), nil)

stub.refusedFonts = { ["Interface\\AddOns\\SpokenCommunity_ivrit\\Fonts\\Hebrew.ttf"] = true }
env = HebrewInstalled(HEBREW)
Expect("a font the client cannot load falls back to the English name", env.Options:LanguageName("heIL"), "Hebrew")
Expect("...and offers no face", env.Options:LanguageFace("heIL"), nil)
stub.refusedFonts, stub.TextWidth = nil, nil

-- Layout:Dropdown draws an entry in its own font where `fontOf` gives one, and puts the font back
-- where it does not: the game's menu buttons are pooled, so a face must not outlive its entry.
local FACE, OWN = "Interface\\AddOns\\SpokenCommunity_ivrit\\Fonts\\Hebrew.ttf", "Fonts\\FRIZQT__.TTF"
local function FaceOf(value) return value == "heIL" and FACE or nil end
local function Layout() return env.SpokenLayout or _G.SpokenLayout end
env = Install({})
-- The classic menu.
local closedText = stub.Widget("FontString", "SpokenLayoutDropdown1Text")
closedText:SetFont(OWN, 12, "")
_G.SpokenLayoutDropdown1Text = closedText
local chosen = "heIL"
local classic = Layout().New(stub.Widget("Frame"), 25, -16)
local control = classic:Dropdown("Language", nil, { "deDE", "heIL" }, function() return chosen end,
    function(v) chosen = v end, nil, tostring, FaceOf)
-- The stub's widgets do not name themselves, as the game's do.
function control:GetName() return "SpokenLayoutDropdown1" end
control.layoutSync()
local entries = stub.OpenDropdown(control)
Expect("classic: an entry with a face gets a font object", entries[2].fontObject ~= nil, true)
Expect("classic: an entry without one gets none", entries[1].fontObject, nil)
Expect("classic: the closed text wears the chosen entry's face", closedText.fontFile, FACE)
chosen = "deDE"
control.layoutSync()
Expect("classic: ...and gets its own font back", closedText.fontFile, OWN)
_G.SpokenLayoutDropdown1Text = nil

-- The modern menu: a radio's initializer is added for every entry, and refonts its pooled button.
local realCreate, realMenu = _G.CreateFrame, _G.MenuUtil
_G.MenuUtil = {}
local initializers, resetters = {}, {}
local dropdown = stub.Widget("Frame")
dropdown.Text = stub.Widget("FontString")
dropdown.Text:SetFont(OWN, 12, "")
function dropdown:SetupMenu(generator) self.generator = generator end
function dropdown:GenerateMenu()
    initializers, resetters = {}, {}
    self.generator(self, { CreateRadio = function(_, text)
        local element = { text = text }
        function element:AddInitializer(fn) initializers[text] = fn end
        function element:AddResetter(fn) resetters[text] = fn end
        return element
    end })
end
_G.CreateFrame = function(kind, name, parent, template)
    if template == "SettingsDropdownWithButtonsTemplate" then
        local frame = stub.Widget("Frame")
        frame.Dropdown = dropdown
        return frame
    end
    return realCreate(kind, name, parent, template)
end
chosen = "heIL"
local modern = Layout().New(stub.Widget("Frame"), 25, -16)
local modernControl = modern:Dropdown("Language", nil, { "deDE", "heIL" }, function() return chosen end,
    function(v) chosen = v end, nil, tostring, FaceOf)
local button = { fontString = stub.Widget("FontString") }
button.fontString:SetFont(OWN, 12, "")
-- The game's menu forbids SetFont on its entries' text ("Use of function 'SetFont' is disallowed").
function button.fontString:SetFont() error("Use of function 'SetFont' is disallowed.") end
initializers.heIL(button)
Expect("modern: an entry with a face draws in it", button.fontString.fontFile, FACE)
initializers.deDE(button)
Expect("modern: a pooled button reused for an entry without one gets its font back", button.fontString.fontFile, OWN)
initializers.heIL(button)
resetters.heIL(button)
Expect("modern: a button going back to the pool gets its font back, for another menu", button.fontString.fontFile, OWN)
Expect("modern: the closed text wears the chosen entry's face", dropdown.Text.fontFile, FACE)
chosen = "deDE"
modernControl.layoutSync()
Expect("modern: ...and gets its own font back", dropdown.Text.fontFile, OWN)
_G.CreateFrame, _G.MenuUtil = realCreate, realMenu

-- A built-in language is the game's, so a pack's font does not take it over.
env = Install({ Pack("SpokenCommunity_deutsch", { ["X-SpokenQuests-Language"] = "deDE",
    ["X-Spoken-LanguageFont"] = "Fonts/Hebrew.ttf" }) })
Expect("a built-in language takes no pack font", env.Languages:Get("deDE").font, nil)

-- Courtesy names for languages whose shipped packs predate the name keys.
env = Install({})
Expect("a courtesy name is no language until a pack declares it", env.Languages:Get("plPL"), nil)
Expect("...and is not listed", Codes(env), "")
env = Install({ Pack("SpokenCommunity_pl", { ["X-SpokenQuests-Language"] = "plPL" }) })
Expect("a pack without names gets the courtesy native name", env.Languages:Get("plPL").native, "Polski")
Expect("...and English name", env.Languages:Get("plPL").name, "Polish")
Expect("...yet is no built-in language", tostring(env.Languages:Get("plPL").builtin), "false")
Expect("...nor a client's", tostring(env.Languages:Get("plPL").client), "false")
env = Install({ Pack("SpokenCommunity_he", { ["X-SpokenQuests-Language"] = "heIL", ["X-Spoken-LanguageName"] = "Ivrit" }) })
Expect("a pack's own name beats the courtesy one", env.Languages:Get("heIL").name, "Ivrit")
Expect("...while the other key is filled in", env.Languages:Get("heIL").native, "עברית")

-- A clip's text keeps the player's face whatever its language's pack declares: the name and title
-- it styles are the client's own text. A clip that names a font itself is drawn in it.
env = HebrewInstalled(HEBREW)
local function ClipText()
    local text = stub.Widget("FontString")
    -- The stub's own GetFont always answers the same face; the client reports what was set.
    function text:GetFont() return self.fontFile, self.fontSize, self.fontFlags end
    text:SetFont(OWN, 12, "OUTLINE")
    return text
end
local text = ClipText()
env.Addon:ClipFont(text, { present = { lang = "heIL" } })
Expect("clip: a pack's language font is not put on the client's text", text.fontFile, OWN)
env.Addon:ClipFont(text, { present = { lang = "heIL", font = FACE } })
Expect("clip: present.font draws the clip", text.fontFile, FACE)
Expect("clip: ...at the player's size", text.fontSize, 12)
Expect("clip: ...and flags", text.fontFlags, "OUTLINE")
env.Addon:ClipFont(text, { present = { lang = "heIL" } })
Expect("clip: the next clip without one goes back to the player's own", text.fontFile, OWN)
text = ClipText()
stub.refusedFonts = { [FACE] = true }
env.Addon:ClipFont(text, { present = { font = FACE } })
Expect("clip: a font the client refuses leaves the player's face", text.fontFile, OWN)
stub.refusedFonts = nil

stub.ResetAddOns()
if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll language registry tests passed")

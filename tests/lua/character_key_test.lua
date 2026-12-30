-- The key a character's settings are saved under. Forever's names are unique across its rulesets
-- and its client reports no realm, so there it is the first name and the surname; what was saved
-- under the first name and a realm or server ID is copied to it once. Runs the real AceDB. Run with
-- `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local Expect, Failures = H.Expecter(print)

_G.UnitFactionGroup = _G.UnitFactionGroup or function() return "Alliance", "Alliance" end
_G.GetCurrentRegion = _G.GetCurrentRegion or function() return 3 end
_G.GetCurrentRegionName = _G.GetCurrentRegionName or function() return "EU" end
_G.UNKNOWNOBJECT = "Unknown"
-- The real CallbackHandler calls through it, as AceDB tells Spoken of a profile chosen.
_G.securecallfunction = _G.securecallfunction or function(f, ...) return f(...) end

local uniqueNames, realm, guid = true, "", "Player-6948-0000ABCD"
_G.RegionalUniqueNamesEnabled = function() return uniqueNames end
_G.Enum = _G.Enum or {}
_G.Enum.GameRule = { RPRuleset = 1, PvPRuleset = 2, HardcoreRuleset = 3 }
_G.C_GameRules = _G.C_GameRules or {}
_G.C_GameRules.IsGameRuleActive = function(rule) return rule == 2 end
_G.GetRealmName = function() return realm end
local UnitGUID = _G.UnitGUID
_G.UnitGUID = function(unit) if unit == "player" then return guid end return UnitGUID(unit) end

local function RealLibraries()
    for _, lib in ipairs({ "CallbackHandler-1.0", "AceDB-3.0" }) do
        local made = _G.LibStub:NewLibrary(lib, 1)
        for key in pairs(made) do made[key] = nil end
        dofile(SPOKEN .. "Libs/" .. lib .. "/" .. lib .. ".lua")
    end
end

-- The stub keeps every frame, so a login's addons would still answer the next login's events.
local madeFrames = {}
local CreateFrame = _G.CreateFrame
_G.CreateFrame = function(...)
    local frame = CreateFrame(...)
    madeFrames[#madeFrames + 1] = frame
    return frame
end

local env, VO
--- A login, `during` the session, then a logout. `opts.nameAtLoad` is the first name the client
--- gives as AceDB's file loads, or with `opts.untilLogin` until PLAYER_LOGIN, and `opts.guidAtLogin`
--- holds the GUID back until then. `opts.modules` runs where the other modules' files load.
local function Play(name, surname, during, opts)
    opts = opts or {}
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
    stub.ldbObjects = {}; stub.dbIcons = {}
    stub.world.playerName, stub.world.playerSurname = opts.nameAtLoad or name, surname
    RealLibraries()
    if not opts.untilLogin then stub.world.playerName = name end
    local realGuid = guid
    if opts.guidAtLogin then guid = nil end
    VO, env = stub.LoadQuests(QUESTS, SPOKEN)
    VO.Addon:OnInitialize()
    if opts.modules then opts.modules(env) end
    stub.world.playerName, guid = name, realGuid
    stub.FireEvent("PLAYER_LOGIN")
    local seen = {
        key = env.Addon.db.keys.char, spoken = env.Addon.db:GetCurrentProfile(),
        quests = VO.Addon.db:GetCurrentProfile(), channel = env.Addon.db.profile.Audio.SoundChannel,
        fontSize = env.Addon.db.profile.Transcript.FontSize, autoplay = VO.Addon.db.profile.Audio.Autoplay,
        muted = env.Addon.db.char.IsMuted, heard = VO.Addon.db.char.hasSeenGossipForNPC or {},
    }
    if during then during(env.Addon.db, VO.Addon.db) end
    local AceDB = _G.LibStub("AceDB-3.0")
    AceDB.frame.scripts.OnEvent(AceDB.frame, "PLAYER_LOGOUT")
    for _, frame in ipairs(madeFrames) do frame:UnregisterAllEvents() end
    madeFrames = {}
    return seen
end

local function Channel(channel)
    return function(db) db.profile.Audio.SoundChannel = channel end
end

local function Empty() _G.SpokenSettings, _G.SpokenQuestsSettings = nil, nil end

--- Razzl as an earlier Spoken saved him, under his first name and `suffix`.
local function SeedOld(suffix)
    local key = "Razzl - " .. suffix
    _G.SpokenSettings = {
        profileKeys = { [key] = key },
        profiles = { [key] = { Audio = { SoundChannel = "Ambience" }, Transcript = { FontSize = 20 } },
            Shared = { Transcript = { FontSize = 12 } } },
        char = { [key] = { voiceLanguageFromQuests = true, IsMuted = true } },
    }
    _G.SpokenQuestsSettings = {
        profileKeys = { [key] = key },
        profiles = { [key] = { Audio = { Autoplay = false } } },
        char = { [key] = { hasSeenGossipForNPC = { [100] = { aaaaaaaa = true } } } },
    }
    return key
end

---------------------------------------------------------------- Forever: the full name
Empty()
local seen = Play("Razzl", "Dazzl", Channel("Ambience"))
Expect("on Forever a character is kept under its full name", seen.key, "Razzl Dazzl")
Expect("...as is its profile", seen.spoken, "Razzl Dazzl")
Expect("...in the quests module too", seen.quests, "Razzl Dazzl")
Expect("...and a setting is there at the next login", Play("Razzl", "Dazzl").channel, "Ambience")

seen = Play("Razzl", "Other", Channel("Music"))
Expect("another character with that first name starts from the defaults", seen.channel, "Master")
Expect("...and its settings leave the first one's alone", Play("Razzl", "Dazzl").channel, "Ambience")

---------------------------------------------------------------- Forever: saved under the first name
for _, suffix in ipairs({ "6948", "" }) do
    local label = "saved as \"Razzl - " .. suffix .. "\""
    for _, opts in ipairs({ {}, { guidAtLogin = true }, { nameAtLoad = "Unknown" },
        { nameAtLoad = "Unknown", untilLogin = true } }) do
        local when = label .. (opts.guidAtLogin and ", GUID known at login" or "")
            .. (opts.nameAtLoad and ", Unknown as AceDB loads" or "") .. (opts.untilLogin and " and until login" or "")
        local old = SeedOld(suffix)
        seen = Play("Razzl", "Dazzl", nil, opts)
        Expect(when .. ": plays under the full name", seen.key, "Razzl Dazzl")
        Expect("...on a profile of that name", seen.spoken, "Razzl Dazzl")
        Expect("...with its settings", seen.channel, "Ambience")
        Expect("...and the quests module's", seen.autoplay, false)
        Expect("...muted as it was", seen.muted, true)
        Expect("...greetings heard stay heard", seen.heard[100] and seen.heard[100].aaaaaaaa, true)
        Expect("...the old profile stays saved", SpokenSettings.profiles[old].Audio.SoundChannel, "Ambience")
        Expect("...nothing is kept under Unknown", SpokenSettings.profileKeys["Unknown Dazzl"], nil)
        Expect("...and the next login is on the same settings", Play("Razzl", "Dazzl", nil, opts).channel, "Ambience")
    end
end

SeedOld("6948")
Play("Razzl", "Dazzl", Channel("Master"))
Expect("a setting put back to its default is not filled from the old key again", Play("Razzl", "Dazzl").channel, "Master")

SeedOld("6948")
SpokenSettings.profileKeys["Razzl - 6948"] = "Shared"
SpokenSettings.global = { NewCharacterProfile = "Shared" }
seen = Play("Razzl", "Dazzl")
Expect("on a shared profile, the character stays on it", seen.spoken, "Shared")
Expect("...and is not taken for a new character", env.Addon.newCharacterProfile, nil)
Expect("...the next login too", Play("Razzl", "Dazzl").spoken, "Shared")

SeedOld("6948")
SpokenSettings.global = { NewCharacterProfile = "Shared" }
seen = Play("Razzl", "Dazzl")
Expect("with a profile chosen for new characters, one saved before keeps its own", seen.spoken, "Razzl Dazzl")
Expect("...with its settings", seen.fontSize, 20)

SeedOld("6948")
SpokenSettings.profileKeys["Alt Name"] = "Razzl - 6948"
Expect("a profile another character plays on stays the one both use", Play("Razzl", "Dazzl").spoken, "Razzl - 6948")

SeedOld("Realm")
SpokenSettings.global = { realmByServer = { ["6948"] = "Realm" } }
Expect("saved under the realm its server was seen with, it keeps its settings", Play("Razzl", "Dazzl").channel, "Ambience")

SeedOld("Realm 10 RP")
Expect("what was saved on another realm is left there", Play("Razzl", "Dazzl").channel, "Master")

---------------------------------------------------------------- Forever: saved under both
SeedOld("6948")
SpokenSettings.profileKeys["Razzl Dazzl"] = "Razzl Dazzl"
SpokenSettings.profiles["Razzl Dazzl"] = { Transcript = { FontSize = 14 } }
SpokenQuestsSettings.profileKeys["Razzl Dazzl"] = "Razzl Dazzl"
SpokenQuestsSettings.char["Razzl Dazzl"] = { hasSeenGossipForNPC = { [100] = { bbbbbbbb = true } } }
seen = Play("Razzl", "Dazzl")
Expect("saved under both names, the full name's settings win", seen.fontSize, 14)
Expect("...the old key fills what it lacks", seen.channel, "Ambience")
Expect("...greetings heard under both count", seen.heard[100].aaaaaaaa and seen.heard[100].bbbbbbbb, true)
Expect("...but a mute left on under the old key does not silence Spoken", seen.muted, false)

-- With "Razzl - " still saved, an earlier Spoken moved him to his server's key at every login.
for _, opts in ipairs({ {}, { guidAtLogin = true }, { nameAtLoad = "Unknown", untilLogin = true } }) do
    local when = opts.guidAtLogin and ", GUID known at login" or opts.untilLogin and ", Unknown until login" or ""
    SeedOld("6948")
    SpokenSettings.profileKeys["Razzl - "] = "Razzl - "
    SpokenSettings.profileKeys["Razzl Dazzl"] = "Shared"
    SpokenSettings.profiles["Razzl Dazzl"] = { Transcript = { FontSize = 14 }, Audio = { LineGap = 3 } }
    SpokenSettings.char["Razzl - 6948"].IsMuted = nil
    SpokenSettings.char["Razzl Dazzl"] = { IsMuted = true }
    SpokenQuestsSettings.profileKeys["Razzl - "] = "Razzl - "
    SpokenQuestsSettings.profileKeys["Razzl Dazzl"] = "Razzl Dazzl"
    SpokenQuestsSettings.char["Razzl Dazzl"] = { hasSeenGossipForNPC = { [100] = { bbbbbbbb = true } } }
    seen = Play("Razzl", "Dazzl", nil, opts)
    Expect("with \"Razzl - \" saved too, the server's key was last played" .. when .. ": its settings win", seen.fontSize, 20)
    Expect("...on a profile of the full name", seen.spoken, "Razzl Dazzl")
    Expect("...and the quests module's", seen.autoplay, false)
    Expect("...a mute left on under the full name is off", seen.muted, false)
    Expect("...greetings heard under both count", seen.heard[100].aaaaaaaa and seen.heard[100].bbbbbbbb, true)
    Expect("...and the full name's older settings are gone", (SpokenSettings.profiles["Razzl Dazzl"].Audio or {}).LineGap ~= 3, true)
end

---------------------------------------------------------------- Forever: a profile chosen while Unknown at load
Empty()
Play("Razzl", "Dazzl", function(db) db:SetProfile("Raid") end, { nameAtLoad = "Unknown" })
Expect("a profile chosen after an Unknown load is the character's", SpokenSettings.profileKeys["Razzl Dazzl"], "Raid")
Expect("...and not Unknown's", SpokenSettings.profileKeys["Unknown Dazzl"], nil)

_G.SpokenSettings = { profileKeys = { ["Alt Name"] = "Shared" }, profiles = { Shared = { Transcript = { FontSize = 12 } } },
    global = { NewCharacterProfile = "Shared" } }
_G.SpokenQuestsSettings = {}
seen = Play("Razzl", "Dazzl", nil, { nameAtLoad = "Unknown" })
Expect("a new character named Unknown at load starts on the profile for new characters", seen.spoken, "Shared")
Expect("...in the quests module too", seen.quests, "Shared")

---------------------------------------------------------------- Forever: the Text Language
local PLACES = here .. "/../../addons/Spoken_Places/"
local MAP = 1411
local LORE = { enUS = "English lore.", deDE = "Deutsche Kunde.", esES = "Historia." }
local places, keptAtLoad, printed

--- The files that ask for the Text Language as they load: the quests' words and Places.
local function Modules()
    keptAtLoad = {}
    for _, lang in ipairs({ "deDE", "esES", "frFR" }) do
        assert(loadfile(QUESTS .. "Text/" .. lang .. ".lua"))("Spoken_Quests", {})
        if _G.Spoken:TextIn(lang, "quests", "titles", 5) then table.insert(keptAtLoad, lang) end
    end
    places = H.LoadPlaces(PLACES, { Languages = { { code = "enUS", ready = true }, { code = "deDE", ready = true },
        { code = "esES", ready = true }, { code = "frFR", ready = true } } })
    printed = {}
    places.Print = function(_, ...) table.insert(printed, string.format(...)) end
    for code, words in pairs(LORE) do
        places:RegisterLoreData(code, "zones", { [MAP] = { name = "Durotar", full = words } })
    end
    places.db = _G.SpokenPlacesSettings
    -- A voice pack that brings a quest Spoken lacks, in Spanish.
    _G.SpokenPackContent = { { addon = "Pack", language = "esES", section = "quests", data = { text = { [1] = "Hola" } } } }
    _G.packQuests = {}
    _G.Spoken:ApplyContent("quests", { text = _G.packQuests })
end

--- Razzl reads Spanish and another character German.
local function SeedLanguages()
    Empty()
    _G.SpokenPackContent = nil
    _G.SpokenPlacesSettings, _G.SpokenPlacesCharacter = { voiceEnabled = false }, nil
    _G.SpokenSettings = {
        profileKeys = { ["Razzl Dazzl"] = "Razzl Dazzl", ["Alt Name"] = "Alt Name" },
        profiles = { ["Razzl Dazzl"] = { Language = { Text = "esES" } }, ["Alt Name"] = { Language = { Text = "deDE" } } },
        global = { fullNames = { ["Razzl Dazzl"] = true }, ModulesLegacy = { Places = { voiceEnabled = false } } },
    }
end

for _, opts in ipairs({ {}, { nameAtLoad = "Unknown" }, { nameAtLoad = "Unknown", untilLogin = true }, { guidAtLogin = true } }) do
    local when = (opts.untilLogin and "Unknown until login" or opts.nameAtLoad and "Unknown as AceDB loads"
        or opts.guidAtLogin and "GUID known at login" or "known at load") .. ": "
    local late = opts.untilLogin or opts.guidAtLogin
    SeedLanguages()
    opts.modules = Modules
    Play("Razzl", "Dazzl", function(db)
        local Spoken = _G.Spoken
        Expect(when .. "the session reads the character's Text Language", (Spoken:TextLanguage()), "esES")
        Expect("...as chosen", (select(2, Spoken:TextLanguage())), true)
        Expect("...with the words Spoken ships in it", Spoken:TextIn("esES", "quests", "titles", 5) ~= nil, true)
        Expect("...at load, only words a saved profile reads are kept", table.concat(keptAtLoad, " "), late and "deDE esES" or "esES")
        Expect("...and after login, no other language's", Spoken:TextIn("deDE", "quests", "titles", 5), nil)
        Expect("...a word for another language is refused again", Spoken:RegisterText("deDE", "quests", { titles = {} }), false)
        Expect("...a voice pack's words in it are taken", _G.packQuests[1], "Hola")
        Expect("Places reads it", places:GetLanguage(), "esES")
        Expect("...with its lore", places:GetLore(MAP).full, LORE.esES)
        Expect("...holds no other lore but English", places.CaptionLore.deDE == nil and places.CaptionLore.enUS ~= nil, true)
        Expect("...does not ask for a reload", #printed, 0)
        Expect("...and has the settings saved before they were in profiles", _G.SpokenPlacesSettings.voiceEnabled, false)
        Expect("...in the character's profile", (db.profile.Modules or {}).Places == _G.SpokenPlacesSettings, true)
        db:SetProfile("Alt Name")
        Expect("a profile chosen later waits for a reload", (Spoken:TextLanguage()) .. " " .. #printed, "esES 1")
    end, opts)
end

SeedLanguages()
Play("New", "Face", nil, { nameAtLoad = "Unknown", untilLogin = true, modules = Modules })
Expect("a new character Unknown until login reads the client's language", (_G.Spoken:TextLanguage()), "enUS")
Expect("...and holds no other words", _G.Spoken:TextIn("esES", "quests", "titles", 5), nil)

SeedLanguages()
SpokenSettings.profiles["Razzl Dazzl"] = { Modules = { Places = { language = "esES" } } }
Play("Razzl", "Dazzl", nil, { nameAtLoad = "Unknown", untilLogin = true, modules = Modules })
Expect("a choice still on the Places page is read too", (_G.Spoken:TextLanguage()), "esES")

SeedLanguages()
SpokenSettings.profiles["Razzl Dazzl"], SpokenSettings.global.ModulesLegacy = {}, nil
SpokenSettings.profiles["Unknown Dazzl"] = { Language = { Text = "deDE" } }
_G.SpokenPlacesSettings = { language = "esES" }
Play("Razzl", "Dazzl", nil, { nameAtLoad = "Unknown", untilLogin = true, modules = Modules })
Expect("a choice only Places' own old settings hold leaves the stories loaded", places:GetLore(MAP) and places:GetLore(MAP).full, LORE.deDE)
Expect("...and asks for a reload", #printed, 1)

SeedOld("6948")
SpokenSettings.global = { ModulesLegacy = { Places = { voiceEnabled = false } } }
Play("Razzl", "Dazzl", nil, { guidAtLogin = true, modules = Modules })
Expect("settings copied from the first name at login are the ones Places goes on writing",
    (env.Addon.db.profile.Modules or {}).Places == _G.SpokenPlacesSettings, true)
_G.SpokenPackContent, _G.packQuests = nil, nil

-- A text pack, whose language no client runs in.
stub.SetAddOns({ { folder = "Polish", meta = H.TextPackMeta("plPL"), loadOnDemand = true, onLoad = function()
    _G.Spoken:RegisterText("plPL", "readables", { pages = { [15] = "Rejestr." } })
    return true
end } })
SeedLanguages()
SpokenSettings.profiles["Razzl Dazzl"].Language.Text = "plPL"
Play("Razzl", "Dazzl", nil, { nameAtLoad = "Unknown", untilLogin = true })
Expect("a text pack's words are there for a character Unknown until login",
    _G.Spoken:TextIn("plPL", "readables", "pages", 15), "Rejestr.")
stub.SetAddOns({})

---------------------------------------------------------------- the other clients
uniqueNames, realm = false, "Realm"
SeedOld("Realm")
seen = Play("Razzl", nil)
Expect("where names are not unique, the realm stays in the key", seen.key, "Razzl - Realm")
Expect("...with the settings saved under it", seen.channel, "Ambience")
Expect("...and nothing is saved about full names", SpokenSettings.global and SpokenSettings.global.fullNames, nil)

stub.world.playerName, stub.world.playerSurname = nil, nil
if Failures() > 0 then print(Failures() .. " failure(s)"); os.exit(1) end

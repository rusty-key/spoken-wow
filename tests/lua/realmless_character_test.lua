-- A character AceDB keyed "Black - " or "Unknown - " because the Forever client did not know its
-- realm or name as AceDB loaded, or reported no realm all session. Runs the real AceDB. Run with
-- `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local Expect, Failures = H.Expecter(print)
local Copy = stub.DeepCopy

_G.UnitFactionGroup = _G.UnitFactionGroup or function() return "Alliance", "Alliance" end
_G.GetCurrentRegion = _G.GetCurrentRegion or function() return 3 end
_G.GetCurrentRegionName = _G.GetCurrentRegionName or function() return "EU" end
_G.UNKNOWNOBJECT = "Unknown"
-- The real CallbackHandler calls through it, as AceDB tells Spoken of a profile chosen.
_G.securecallfunction = _G.securecallfunction or function(f, ...) return f(...) end

local realm = "Realm"
_G.GetRealmName = function() return realm end
local guid
local UnitGUID = _G.UnitGUID
_G.UnitGUID = function(unit) if unit == "player" then return guid end return UnitGUID(unit) end

local function RealLibraries(name)
    stub.world.playerName = name
    for _, lib in ipairs({ "CallbackHandler-1.0", "AceDB-3.0" }) do
        local made = _G.LibStub:NewLibrary(lib, 1)
        for key in pairs(made) do made[key] = nil end
        dofile(SPOKEN .. "Libs/" .. lib .. "/" .. lib .. ".lua")
    end
end

local function Same(a, b)
    if type(a) ~= "table" or type(b) ~= "table" then return a == b end
    for key, value in pairs(a) do if not Same(value, rawget(b, key)) then return false end end
    for key in pairs(b) do if rawget(a, key) == nil then return false end end
    return true
end

local function Profile(fontSize)
    return { Transcript = { FontSize = fontSize }, Frame = { Style = "classic" }, Audio = { LineGap = 0 },
        Minimap = { LibDBIcon = { minimapPos = 204 } } }
end

--- Black as saved before 3.9: under the realm, with what he heard then.
local function SeedWithRealm()
    _G.SpokenSettings = {
        profileKeys = { ["Black - Realm"] = "Black - Realm" },
        profiles = { ["Black - Realm"] = Profile(20), Shared = Profile(12) },
        char = { ["Black - Realm"] = { voiceLanguageFromQuests = true } },
    }
    _G.SpokenQuestsSettings = {
        profileKeys = { ["Black - Realm"] = "Black - Realm" },
        profiles = { ["Black - Realm"] = { Audio = { Autoplay = false } } },
        char = { ["Black - Realm"] = {
            hasSeenGossipForNPC = { [100] = { aaaaaaaa = true }, o200 = { bbbbbbbb = true } },
            ignoredGossipNPCs = { [300] = "Guard" },
        } },
    }
end

--- ...and as played since, without the realm: other settings, and other greetings heard.
local function SeedBoth()
    SeedWithRealm()
    SpokenSettings.profileKeys["Black - "] = "Black - "
    SpokenSettings.profiles["Black - "] = Profile(14)
    SpokenSettings.char["Black - "] = { voiceLanguageFromQuests = true }
    SpokenQuestsSettings.profileKeys["Black - "] = "Black - "
    SpokenQuestsSettings.profiles["Black - "] = { Audio = { Autoplay = true } }
    SpokenQuestsSettings.char["Black - "] = {
        hasSeenGossipForNPC = { [100] = { cccccccc = true }, [400] = { dddddddd = true } },
        ignoredGossipNPCs = { [300] = "City Guard", [500] = "Innkeeper" },
    }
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
--- A login of Black: `atLoad` is the realm as AceDB's file loads, `atInit` as the addons set up
--- their settings, `atLogin` at PLAYER_LOGIN. `during` plays the session. Then a logout.
--- `nameAtLoad` is the name the client gives as AceDB's file loads, and `beforeLogin` plays the
--- time between the addons setting up and PLAYER_LOGIN.
local function Play(atLoad, atInit, atLogin, during, nameAtLoad, beforeLogin)
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
    stub.ldbObjects = {}; stub.dbIcons = {}
    realm = atLoad
    RealLibraries(nameAtLoad or "Black")
    stub.world.playerName = "Black"
    realm = atInit
    VO, env = stub.LoadQuests(QUESTS, SPOKEN)
    VO.Addon:OnInitialize()
    if beforeLogin then beforeLogin() end
    realm = atLogin
    stub.FireEvent("PLAYER_LOGIN")
    if during then during() end
    local seen = {
        spoken = env.Addon.db:GetCurrentProfile(), quests = VO.Addon.db:GetCurrentProfile(),
        fontSize = env.Addon.db.profile.Transcript.FontSize, autoplay = VO.Addon.db.profile.Audio.Autoplay,
    }
    local AceDB = _G.LibStub("AceDB-3.0")
    AceDB.frame.scripts.OnEvent(AceDB.frame, "PLAYER_LOGOUT")
    for _, frame in ipairs(madeFrames) do frame:UnregisterAllEvents() end
    madeFrames = {}
    return seen
end

local function NoRealmless(label)
    Expect(label .. ": no character without a realm in Spoken", SpokenSettings.char and SpokenSettings.char["Black - "], nil)
    Expect("...nor its profile key", SpokenSettings.profileKeys["Black - "], nil)
    Expect("...nor its profile", SpokenSettings.profiles and SpokenSettings.profiles["Black - "], nil)
    Expect("...nor in the quests module", SpokenQuestsSettings.char and SpokenQuestsSettings.char["Black - "], nil)
    Expect("...nor its profile key there", SpokenQuestsSettings.profileKeys["Black - "], nil)
    Expect("...nor its profile there", SpokenQuestsSettings.profiles and SpokenQuestsSettings.profiles["Black - "], nil)
end

local function HeardAt(key, npc, line)
    local char = SpokenQuestsSettings.char[key]
    local heard = char and char.hasSeenGossipForNPC and char.hasSeenGossipForNPC[npc]
    return heard and heard[line]
end

local function Heard()
    local char = SpokenQuestsSettings.char["Black - Realm"]
    return char and char.hasSeenGossipForNPC or {}
end

local function SeedRealmless()
    SeedWithRealm()
    for _, saved in ipairs({ SpokenSettings, SpokenQuestsSettings }) do
        for _, section in ipairs({ "profileKeys", "profiles", "char" }) do
            saved[section]["Black - "], saved[section]["Black - Realm"] = saved[section]["Black - Realm"], nil
        end
        saved.profileKeys["Black - "] = "Black - "
    end
end
local function HeardNow() VO.Addon.db.char.hasSeenGossipForNPC[600] = { eeeeeeee = true } end

---------------------------------------------------------------- the realm known as AceDB loads
SeedWithRealm()
local spokenBefore, questsBefore = Copy(SpokenSettings), Copy(SpokenQuestsSettings)
local seen = Play("Realm", "Realm", "Realm")
Expect("with the realm known, Black plays on his profile", seen.spoken, "Black - Realm")
Expect("...with its settings", seen.fontSize, 20)
Expect("...Spoken's saved profiles are as they were", Same(SpokenSettings.profiles, spokenBefore.profiles), true)
Expect("...and which character is on which", Same(SpokenSettings.profileKeys, spokenBefore.profileKeys), true)
Expect("...and the quests module's", Same(SpokenQuestsSettings.profileKeys, questsBefore.profileKeys), true)
Expect("...with what he heard", Same(SpokenQuestsSettings.char, questsBefore.char), true)

---------------------------------------------------------------- the realm missing as AceDB loads
for _, case in ipairs({ { "known when Spoken sets up", "Realm" }, { "known only at login", "" } }) do
    local label, atInit = case[1], case[2]
    SeedWithRealm()
    seen = Play("", atInit, "Realm", function()
        VO.Addon.db.char.hasSeenGossipForNPC[600] = { eeeeeeee = true }
    end)
    Expect("no realm as AceDB loads, " .. label .. ": Black plays on his profile", seen.spoken, "Black - Realm")
    Expect("...with its settings", seen.fontSize, 20)
    Expect("...and the quests module's", seen.quests, "Black - Realm")
    Expect("...with its settings", seen.autoplay, false)
    Expect("...a greeting heard before is still heard", Heard()[100] and Heard()[100].aaaaaaaa, true)
    Expect("...and one heard now is kept with it", Heard()[600] and Heard()[600].eeeeeeee, true)
    NoRealmless("no realm as AceDB loads, " .. label)
end

---------------------------------------------------------------- a character saved twice
for _, case in ipairs({ { "realm known when Spoken sets up", "", "Realm" }, { "realm known only at login", "", "" },
    { "realm known as AceDB loads", "Realm", "Realm" } }) do
    local label, atLoad, atInit = case[1], case[2], case[3]
    SeedBoth()
    seen = Play(atLoad, atInit, "Realm")
    Expect("saved twice, " .. label .. ": Black plays under his realm", seen.spoken, "Black - Realm")
    Expect("...on the settings last played, those saved without the realm", seen.fontSize, 14)
    Expect("...in the quests module too", seen.quests, "Black - Realm")
    Expect("...with its settings last played", seen.autoplay, true)
    Expect("...greetings heard under the realm stay heard", Heard()[100] and Heard()[100].aaaaaaaa, true)
    Expect("...and an object's", Heard().o200 and Heard().o200.bbbbbbbb, true)
    Expect("...with those heard without it, from the same NPC", Heard()[100] and Heard()[100].cccccccc, true)
    Expect("...and from another", Heard()[400] and Heard()[400].dddddddd, true)
    local muted = SpokenQuestsSettings.char["Black - Realm"].ignoredGossipNPCs or {}
    Expect("...NPCs muted under the realm stay muted, by the name last saved", muted[300], "City Guard")
    Expect("...with those muted without it", muted[500], "Innkeeper")
    Expect("...other profiles are as they were", Same(SpokenSettings.profiles.Shared, Profile(12)), true)
    NoRealmless("saved twice, " .. label)
end

---------------------------------------------------------------- another profile chosen
SeedWithRealm()
Play("", "", "Realm", function() env.Addon.db:SetProfile("Shared") end)
Expect("a profile chosen without the realm is Black's under it", SpokenSettings.profileKeys["Black - Realm"], "Shared")
seen = Play("", "", "Realm")
Expect("...and he plays on it at the next login", seen.spoken, "Shared")
NoRealmless("another profile chosen")

---------------------------------------------------------------- the realm never known
SeedWithRealm()
seen = Play("", "", "")
Expect("with no realm and no GUID all session, Black plays without it, as before", seen.spoken, "Black - ")
Expect("...and his profile under the realm is as it was", Same(SpokenSettings.profiles["Black - Realm"], Profile(20)), true)

guid = "Player-4321-0000ABCD"
SeedRealmless()
seen = Play("", "", "", HeardNow)
Expect("with no realm all session, Black plays under his server's ID", seen.spoken, "Black - 4321")
Expect("...in the quests module too", seen.quests, "Black - 4321")
Expect("...with the settings he had without it", seen.fontSize, 20)
Expect("...and keeps what he heard before",
    HeardAt("Black - 4321", 100, "aaaaaaaa"), true)
Expect("...and now", HeardAt("Black - 4321", 600, "eeeeeeee"), true)
NoRealmless("no realm all session")
seen = Play("", "", "")
Expect("...and plays under it again at the next login", seen.spoken, "Black - 4321")
Expect("...still with what he heard",
    HeardAt("Black - 4321", 600, "eeeeeeee"), true)

SeedWithRealm()
Play("Realm", "Realm", "Realm")
seen = Play("", "", "", HeardNow)
Expect("no realm after a login that had it: Black plays under the realm's name", seen.spoken, "Black - Realm")
Expect("...with its settings", seen.fontSize, 20)
Expect("...with what he heard before", Heard()[100] and Heard()[100].aaaaaaaa, true)
Expect("...and now", Heard()[600] and Heard()[600].eeeeeeee, true)
NoRealmless("no realm after a login that had it")

---------------------------------------------------------------- the realm on some logins only
for _, case in ipairs({ { "known as AceDB loads", "Realm" }, { "known only at login", "" } }) do
    local label, atLoad = case[1], case[2]
    SeedRealmless()
    Play("", "", "", HeardNow)
    seen = Play(atLoad, atLoad, "Realm")
    Expect("under his server's ID, then the realm " .. label .. ": he plays under the realm", seen.spoken, "Black - Realm")
    Expect("...with the settings he had", seen.fontSize, 20)
    Expect("...and what he heard under the ID", Heard()[600] and Heard()[600].eeeeeeee, true)
    Expect("...and before it", Heard()[100] and Heard()[100].aaaaaaaa, true)
    Expect("...the ID's key is gone", SpokenQuestsSettings.char["Black - 4321"], nil)
    Expect("...and its profile key", SpokenSettings.profileKeys["Black - 4321"], nil)
    NoRealmless("under his server's ID, then the realm " .. label)
end
guid = nil

---------------------------------------------------------------- defaults filled in before login
local function SeedFeature(key, saved)
    _G.FeatureSettings = { profileKeys = { [key] = key }, char = { [key] = { Shown = saved } } }
end

local function FeatureLogin(atLogin, default)
    Play("", "", atLogin, nil, nil, function()
        local feature = env.Addon:NewSettingsDB("FeatureSettings", { char = { Shown = default } })
        local _ = feature.char.Shown
    end)
end

for _, case in ipairs({ { true, false }, { false, true } }) do
    local default, saved = case[1], case[2]
    local label = " (default " .. tostring(default) .. ")"
    SeedWithRealm()
    SeedFeature("Black - Realm", saved)
    FeatureLogin("Realm", default)
    Expect("a feature addon's setting read before login keeps its saved value" .. label,
        FeatureSettings.char["Black - Realm"].Shown, saved)

    guid = "Player-4321-0000ABCD"
    SeedRealmless()
    SeedFeature("Black - ", saved)
    FeatureLogin("", default)
    FeatureLogin("", default)
    Expect("...as under his server's ID, login after login" .. label, FeatureSettings.char["Black - 4321"].Shown, saved)
    guid = nil
end

---------------------------------------------------------------- a new character named Unknown as AceDB loads
_G.SpokenSettings = {
    profileKeys = { ["Other - Realm"] = "Shared" },
    profiles = { Shared = Profile(12) },
    global = { NewCharacterProfile = "Shared" },
}
_G.SpokenQuestsSettings = {}
seen = Play("Realm", "Realm", "Realm", nil, "Unknown")
Expect("a new character named Unknown as AceDB loads starts on the profile for new characters", seen.spoken, "Shared")
Expect("...with its settings", seen.fontSize, 12)
Expect("...in the quests module too", seen.quests, "Shared")

---------------------------------------------------------------- his own profile, its key gone
SeedWithRealm()
SpokenSettings.profileKeys["Black - Realm"] = nil
seen = Play("", "", "Realm")
Expect("a character whose profile was deleted keeps his own profile", seen.spoken, "Black - Realm")
Expect("...with its settings", seen.fontSize, 20)
Expect("...as saved", (SpokenSettings.profiles["Black - Realm"].Transcript or {}).FontSize, 20)

---------------------------------------------------------------- the name unknown as AceDB loads
SeedWithRealm()
seen = Play("Realm", "Realm", "Realm", function()
    VO.Addon.db.char.hasSeenGossipForNPC[600] = { eeeeeeee = true }
end, "Unknown")
Expect("named Unknown as AceDB loads, Black plays on his profile", seen.spoken, "Black - Realm")
Expect("...with its settings", seen.fontSize, 20)
Expect("...a greeting heard before is still heard", Heard()[100] and Heard()[100].aaaaaaaa, true)
Expect("...and one heard now is kept with it", Heard()[600] and Heard()[600].eeeeeeee, true)

SeedBoth()
seen = Play("Realm", "Realm", "Realm", nil, "Unknown")
Expect("named Unknown as AceDB loads, saved twice: on the settings last played", seen.fontSize, 14)
Expect("...greetings heard under both", Heard()[100] and Heard()[100].cccccccc and Heard()[100].aaaaaaaa, true)
NoRealmless("named Unknown as AceDB loads, saved twice")

---------------------------------------------------------------- another Black on another realm
SeedBoth()
SpokenSettings.profileKeys["Black - Other"] = "Black - Other"
SpokenQuestsSettings.profileKeys["Black - Other"] = "Black - Other"
seen = Play("", "", "Realm")
Expect("with another Black, \"Black - \" could be either's: he keeps his profile", seen.spoken, "Black - Realm")
Expect("...with its settings", seen.fontSize, 20)
Expect("...in the quests module too", seen.autoplay, false)
Expect("...greetings heard under both count", Heard()[100] and Heard()[100].aaaaaaaa and Heard()[100].cccccccc, true)
Expect("...from every NPC", Heard()[400] and Heard()[400].dddddddd, true)
muted = SpokenQuestsSettings.char["Black - Realm"].ignoredGossipNPCs or {}
Expect("...an NPC he muted keeps his name for it", muted[300], "Guard")
Expect("...and one muted without the realm is muted", muted[500], "Innkeeper")
Expect("...\"Black - \" stays for the other Black", SpokenQuestsSettings.char["Black - "] ~= nil, true)
Expect("...as does its profile", type(SpokenSettings.profiles["Black - "]), "table")

stub.world.playerName = nil
if Failures() > 0 then print(Failures() .. " failure(s)"); os.exit(1) end

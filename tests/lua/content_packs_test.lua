-- Content packs (Spoken's Content.lua): an addon of a client's dungeons, bosses, books and places,
-- declared in its .toc, loaded with Spoken before its modules, and merged by id into the tables the
-- modules read. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local PLACES = here .. "/../../addons/Spoken_Places/"
local Expect, Failures = H.Expecter(print)

local FOLDER = "SpokenMidnight"
local QUELTHALAS, EVERSONG, VOIDSTORM = 2537, 2395, 2405
local loads = 0

local function Pack(meta, onLoad)
    local base = { ["X-Spoken-Content"] = "midnight", ["X-Spoken-ContentFormat"] = "1" }
    for key, value in pairs(meta or {}) do base[key] = value end
    return { folder = FOLDER, title = "|cffb48cffSpoken|r Midnight", meta = base, loadOnDemand = true,
        onLoad = function()
            loads = loads + 1
            if onLoad then onLoad() end
            return true
        end }
end

local loaded = {}
local function Boot(addons)
    _G.Spoken, _G.SpokenEnv = nil, nil
    _G.SpokenSettings = nil
    _G.SpokenBosses, _G.SpokenBossStories = nil, nil
    loaded = { Spoken = true }
    _G.IsAddOnLoaded = function(name) return loaded[name] == true end
    stub.SetClient("120105"); stub.ResetSound(); stub.ResetTimers(); stub.SetLocale("enUS")
    stub.SetAddOns(addons)
    stub.chat = {}
    loads = 0
    local env = stub.LoadSpoken(SPOKEN)
    return env, _G.Spoken
end

local MIDNIGHT = function()
    _G.Spoken:RegisterContent("dungeons", {
        dungeons = { [2805] = { zone = VOIDSTORM, "Voidscar Arena" } },
    })
    _G.Spoken:RegisterContent("bosses", {
        maps = { [2805] = { { key = "taz'rah", ids = { 3120 } } } },
        stories = { [2805] = { ["taz'rah"] = "A voidbound gladiator." } },
    })
    _G.Spoken:RegisterContent("places", {
        zones = { enUS = { [EVERSONG] = { name = "Eversong Woods", full = "Golden woods." } } },
        subzones = { enUS = { [QUELTHALAS] = { silvermoon = { name = "Silvermoon", full = "A city." } } } },
        pictures = { [EVERSONG] = { [""] = { "2395-eversong", 4, folder = [[Interface\AddOns\SpokenMidnight\Pictures\]] } } },
    })
end

---------------------------------------------------------------- loading
local env, Spoken = Boot({ Pack(nil, MIDNIGHT) })
Expect("a content pack loads with Spoken", loads, 1)
Expect("Spoken says it takes content packs", Spoken:Supports("content-packs"), true)
Expect("RegisterContent is on the Public API", type(Spoken.RegisterContent), "function")

---------------------------------------------------------------- Spoken's own tables, at once
Expect("its dungeons join Spoken's", SpokenDungeons.dungeons[2805] and SpokenDungeons.dungeons[2805][1], "Voidscar Arena")
Expect("...beside the ones Spoken ships", SpokenDungeons.dungeons[33] ~= nil, true)

---------------------------------------------------------------- a module's tables, once it has loaded
Expect("a module's tables wait for the module", _G.SpokenBosses, nil)
-- The module's own data file runs and assigns its global afresh.
_G.SpokenBosses = { version = 1, maps = { [33] = { { key = "archmage arugal", ids = { 1 } } } } }
_G.SpokenBossStories = { [33] = { ["archmage arugal"] = "A mage." } }
loaded.Spoken_Bosses = true
stub.FireEvent("ADDON_LOADED", "Spoken_Bosses")
Expect("...then join its own", SpokenBosses.maps[2805] and SpokenBosses.maps[2805][1].key, "taz'rah")
Expect("...which keeps its own", SpokenBosses.maps[33][1].key, "archmage arugal")
Expect("...in every table the section names", SpokenBossStories[2805]["taz'rah"], "A voidbound gladiator.")

-- A second pack for a module already loaded goes straight in.
Spoken:RegisterContent("bosses", { maps = { [2806] = { { key = "zarq", ids = { 3121 } } } } })
Expect("a pack after the module loaded joins at once", SpokenBosses.maps[2806] ~= nil, true)
-- A list is taken whole: two packs' boss orders never interleave.
Spoken:RegisterContent("bosses", { maps = { [2805] = { { key = "other", ids = { 3122 } } } } })
Expect("a list is replaced, not merged item by item", #SpokenBosses.maps[2805], 1)
Expect("...by the later pack's", SpokenBosses.maps[2805][1].key, "other")

---------------------------------------------------------------- what is refused
Expect("an unknown section is refused", Spoken:RegisterContent("quests", { lines = {} }), false)
Expect("...as is a section that is no table", Spoken:RegisterContent("bosses", "maps"), false)
Expect("an unknown kind is skipped", Spoken:RegisterContent("bosses", { mobs = {} }), false)

---------------------------------------------------------------- Places
local Z = H.LoadPlaces(PLACES)
local zones = { [947] = { name = "Azeroth", full = "A world." } }
Z:RegisterLoreData("enUS", "zones", zones)
Expect("Places lays a pack's zones over its own", zones[EVERSONG] and zones[EVERSONG].full, "Golden woods.")
Expect("...and keeps its own", zones[947].name, "Azeroth")
local subzones = { [QUELTHALAS] = { sunwell = { name = "Sunwell Plateau", full = "A well." } } }
Z:RegisterLoreData("enUS", "subzones", subzones)
Expect("a pack's areas join a map's own, area by area", subzones[QUELTHALAS].silvermoon ~= nil, true)
Expect("...keeping the map's", subzones[QUELTHALAS].sunwell ~= nil, true)
Z.pictures = { [947] = { [""] = { "947-azeroth", 1 } } }
Z:TakeContentPictures()
Z.Get = function() return true end
local picture, mask = Z:Picture(EVERSONG, "")
Expect("a pack's picture is drawn from its own folder", picture, [[Interface\AddOns\SpokenMidnight\Pictures\2395-eversong]])
Expect("...with Places' mask", mask, [[Interface\AddOns\Spoken_Places\Textures\Pictures\Mask4]])
Expect("Places' own pictures stay where they are", (Z:Picture(947, "")), [[Interface\AddOns\Spoken_Places\Textures\Pictures\947-azeroth]])

-- A text pack's own table, registered as a language with only a text pack's places is.
local translated = { [EVERSONG] = { name = "Immersangwald", full = "Goldene Wälder." } }
local textSection = Spoken.TextSection
Spoken.TextSection = function() return { zones = translated } end
Z:RegisterLoreData("enUS", "zones", translated)
Spoken.TextSection = textSection
Expect("a text pack's translation is kept over a pack's place", translated[EVERSONG].full, "Goldene Wälder.")

---------------------------------------------------------------- a pack this Spoken cannot read
env, Spoken = Boot({ Pack({ ["X-Spoken-ContentFormat"] = "2" }, MIDNIGHT) })
Expect("a pack in another format is not loaded", loads, 0)

local off = Pack({ ["X-Spoken-Needs"] = "delves" }, MIDNIGHT)
off.loadable, off.reason = false, "DISABLED"
env, Spoken = Boot({ off })
env.Content:Announce()
Expect("a pack the player switched off is never named as needing an update", #stub.chat, 0)

env, Spoken = Boot({ Pack({ ["X-Spoken-Needs"] = "content-packs, delves" }, MIDNIGHT) })
Expect("a pack needing a feature Spoken lacks is not loaded", loads, 0)
env.Content:Announce()
Expect("...and the player is told to update Spoken", stub.chat[1] ~= nil
    and stub.chat[1]:find("Spoken Midnight needs a newer version of Spoken", 1, true) ~= nil, true)

env, Spoken = Boot({ Pack({ ["X-Spoken-Needs"] = "content-packs" }, MIDNIGHT) })
Expect("a pack whose needs Spoken has is loaded", loads, 1)
env.Content:Announce()
Expect("...and nothing is said", #stub.chat, 0)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll content pack tests passed")

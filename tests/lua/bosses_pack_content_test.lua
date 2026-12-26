-- A bosses voice pack's own content (SpokenPackContent): bosses Data/Bosses.lua lacks, new dungeons
-- and new bosses of a dungeon it has, listed and found like its own from a pack in any language,
-- their stories only from one in the Text Language, and taken when they arrive after the module
-- loaded. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local ADDONS = here .. "/../../addons/"
local Expect, Failures = H.Expecter(stub.print)

stub.SetClient("16001")
_G.C_Texture = { GetAtlasInfo = function(name) return stub.ListAtlas(name) end }
_G.SPELLBOOK_FONT_COLOR = { GetRGB = function() return 0.24, 0.15, 0.07 end }
_G.UISpecialFrames = _G.UISpecialFrames or {}
_G.tinsert = _G.tinsert or table.insert
_G.GameFontHighlight = _G.GameFontHighlight or { GetFont = function() return "font.ttf", 12 end }
_G.hooksecurefunc = _G.hooksecurefunc or function() end
H.StubCompendiumFrames()
_G.C_Map = { GetMapInfo = function(id) return { name = "map " .. id, mapID = id } end,
    GetBestMapForUnit = function() return 1436 end }
_G.GetInstanceInfo = function() return "Deadmines", "party", 1, "", 5, 0, false, 36 end

local function Boss(id, key, name, names)
    local boss = { id = id, ids = { id }, key = key, name }
    for code, text in pairs(names or {}) do boss[code] = text end
    return boss
end
local FOREMAN, LATE, GERMAN, ARENA = 90001, 90004, 90003, 90002
local ENGLISH_PACK = { addon = "SpokenBossesAudio", language = "enUS", section = "bosses", data = {
    maps = {
        [36] = { Boss(1, "edwin vancleef", "Someone Else"),
            Boss(FOREMAN, "goblin foreman", "Goblin Foreman", { deDE = "Goblinvorarbeiter" }) },
        [2805] = { Boss(ARENA, "tazrah", "Taz'rah") },
    },
    stories = { [36] = { ["goblin foreman"] = { "He runs the mine.", deDE = "Er leitet die Mine." } } },
} }
local GERMAN_PACK = { addon = "SpokenBossesAudio_deDE", language = "deDE", section = "bosses", data = {
    maps = { [36] = { Boss(GERMAN, "vorarbeiter", "Vorarbeiter") } },
    stories = { [36] = { ["vorarbeiter"] = { deDE = "Er arbeitet vor." } } },
} }

-- Spoken and the module loaded afresh on a `locale` client reading `text` (nil for Auto), with
-- these voice packs' content installed.
local Bosses, OWN
local function Boot(locale, text, entries)
    dofile(ADDONS .. "Spoken/Data/Dungeons.lua")
    dofile(ADDONS .. "Spoken_Bosses/Data/Bosses.lua")
    dofile(ADDONS .. "Spoken_Bosses/Data/Creatures.lua")
    _G.SpokenBossStories = { [36] = { ["edwin vancleef"] = "He led the Brotherhood." } }
    _G.SpokenBossesSettings, _G.SpokenBossesCharacter = nil, nil
    -- Before Spoken loads, which takes what is there as addons load.
    _G.SpokenPackContent = entries
    OWN = #SpokenBosses.maps[36]
    stub.SetLocale(locale); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
    stub.LoadSpoken(ADDONS .. "Spoken/").Addon:Enable()
    H.ReadText(text)
    Bosses = {}
    for _, file in ipairs({ "Locale/enUS", "Core", "Audio", "UI/Bosses", "UI/Options", "Story", "Events" }) do
        assert(loadfile(ADDONS .. "Spoken_Bosses/" .. file .. ".lua"))("Spoken_Bosses", Bosses)
    end
    stub.FireEvent("ADDON_LOADED", "Spoken_Bosses")
    SpokenBossesSettings.unlockUnfound = true
    SpokenBossesSettings.compendiumFoundOnly = false
    Bosses:SetupBosses()
    Bosses:ShowBosses()
end

local function Keys(map)
    local keys = {}
    for _, boss in ipairs(SpokenBosses.maps[map] or {}) do table.insert(keys, boss.key) end
    return keys
end
local function Named(map, key)
    for _, boss in ipairs(SpokenBosses.maps[map] or {}) do if boss.key == key then return boss[1] end end
end
local function Found(id)
    local bosses = Bosses:BossesOfEncounter(id)
    return bosses[1] and (bosses[1].map .. ":" .. bosses[1].key) or "none"
end
local function Row(label) return H.RowsIn(SpokenCompendium:Window())[label] end
local function Page(label)
    local row = Row(label)
    if not row then return "no row" end
    row.scripts.OnClick(row)
    local page = Bosses.bosses.page
    return page.body.text.text
end

---------------------------------------------------------------- an English reader, both packs
Boot("enUS", nil, { ENGLISH_PACK, GERMAN_PACK })
local keys = Keys(36)
Expect("a pack's boss new to a dungeon Bosses.lua has is added, after the dungeon's own",
    #keys .. "|" .. keys[OWN + 1] .. "|" .. keys[OWN + 2], (OWN + 2) .. "|goblin foreman|vorarbeiter")
Expect("...which keep their order", keys[1], "rhahkzor")
Expect("...and found by its encounter", Found(FOREMAN), "36:goblin foreman")
Expect("a boss Bosses.lua has keeps its name", Named(36, "edwin vancleef"), "Edwin VanCleef")
Expect("a dungeon Bosses.lua lacks is added with its bosses", table.concat(Keys(2805), ","), "tazrah")
Expect("...found by their encounter", Found(ARENA), "2805:tazrah")
Expect("a pack in another language still adds its bosses, which hold no words but names", Found(GERMAN), "36:vorarbeiter")
Expect("the tab lists the pack's boss in its dungeon, and its page tells the pack's story",
    Page("Goblin Foreman"), "He runs the mine.")
Expect("...but a pack's story in another language is not told", Page("Vorarbeiter") ~= "Er arbeitet vor.", true)

-- A world boss met alive, then dead.
local WORLD, WORLD_CREATURE = 2789, 990009
_G.UnitGUID = function() return "Creature-0-1-0-1-" .. WORLD_CREATURE .. "-0000000001" end
local function Slain()
    stub.world.npcDead = false
    Bosses:UnitSeen("target")
    stub.world.npcDead = true
    Bosses:CheckUnit("target")
    stub.world.npcDead = false
end
Slain()

-- A pack loaded after the module built its lookups.
table.insert(SpokenPackContent, { addon = "SpokenBossesAudio_late", language = "enUS", section = "bosses", data = {
    maps = { [36] = { Boss(LATE, "late boss", "Late Boss") }, [WORLD] = { Boss(90009, "late dragon", "Late Dragon") } },
    creatures = { [WORLD] = { ["late dragon"] = { creature = WORLD_CREATURE, display = 1 } } },
} })
stub.FireEvent("ADDON_LOADED", "SpokenBossesAudio_late")
Expect("a pack loaded later adds its boss, found by its encounter", Found(LATE), "36:late boss")
Bosses:RefreshBosses()
Slain()
Expect("...and its world boss is met when it falls", Bosses:IsBossFound(WORLD, "late dragon"), true)
Expect("...and the tab drawn again lists it", Row("Late Boss") ~= nil, true)

---------------------------------------------------------------- a German reader, the English pack only
Boot("enUS", "deDE", { ENGLISH_PACK })
Expect("German read, English pack: the pack's boss is found by its encounter", Found(FOREMAN), "36:goblin foreman")
Expect("...listed under its German name", Row("Goblinvorarbeiter") ~= nil, true)
Expect("...with no story: the English pack's German words are not taken, and the addon has none",
    Page("Goblinvorarbeiter"), SpokenCompendium.NotWritten())
Expect("a boss of the addon's own with no German story tells its English", Page("Edwin van Cleef"), "He led the Brotherhood.")

-- The English pack's own words, which Stories.lua's have moved on from since the take.
_G.SpokenBossesAudioPacks = { SpokenBossesAudio = { version = 1, format = "ogg", language = "enUS", bosses = { [36] = {
    ["edwin vancleef"] = { file = "36\\edwin", len = 4, times = "0 1 2 3", text = "He once led them." },
    ["goblin foreman"] = { file = "36\\foreman", len = 4, times = "0 1 2 3", text = "He runs the mine." },
} } } }
Boot("enUS", "deDE", { ENGLISH_PACK })
Expect("the English a German reader falls back to is what the English voice says",
    Bosses:StoryClip(36, "edwin vancleef").present.transcript, "He once led them.")
local foreman = Bosses:StoryClip(36, "goblin foreman")
Expect("...so a boss only the English pack has is played", foreman and foreman.packFolder, "SpokenBossesAudio")
Expect("...and its page tells it", Page("Goblinvorarbeiter"), "He runs the mine.")
_G.SpokenBossesAudioPacks = nil

---------------------------------------------------------------- a German reader on a French client
Boot("frFR", "deDE", { { addon = "SpokenBossesAudio", language = "enUS", section = "bosses", data = {
    maps = { [36] = { Boss(FOREMAN, "goblin foreman", "Goblin Foreman", { frFR = "Contremaître" }) } },
} } })
Expect("a name with none in the Text Language is the English, not the client's", Row("Goblin Foreman") ~= nil
    and Row("Contremaître") == nil, true)

_G.SpokenPackContent = nil
stub.SetLocale("enUS")
if Failures() > 0 then os.exit(1) end

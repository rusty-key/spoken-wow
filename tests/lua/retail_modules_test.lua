-- The four modules on Retail: loaded by their .toc files as the client loads them, with none of the
-- Classic data they ship, filled by content packs alone; and on Forever, Era and TBC Anniversary
-- with all of it. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local Expect, Failures = H.Expecter(print)
local ADDONS = here .. "/../../addons/"
local SPOKEN = ADDONS .. "Spoken/"
local MODULES = { "Spoken_Quests", "Spoken_Places", "Spoken_Readables", "Spoken_Bosses" }

local QUELTHALAS, EVERSONG, VOIDSTORM = 2537, 2395, 2405
local MAPS = { [947] = { "Azeroth" }, [12] = { "Kalimdor", 947 }, [13] = { "Eastern Kingdoms", 947 },
    [QUELTHALAS] = { "Quel'Thalas", 13 }, [EVERSONG] = { "Eversong Woods", QUELTHALAS },
    [VOIDSTORM] = { "Voidstorm", QUELTHALAS }, [2393] = { "Silvermoon City", EVERSONG }, [84] = { "Stormwind City", 13 },
    [2274] = { "Khaz Algar", 946 }, [1414] = { "Kalimdor", 947 }, [1415] = { "Eastern Kingdoms", 947 },
    [1429] = { "Elwynn Forest", 1415 } }

-- The suffixed .toc a client prefers to the plain one, where a module has it.
local FLAVOR = { ["11509"] = "_Vanilla", ["20506"] = "_TBC" }

local function Read(path)
    local file = io.open(path, "rb")
    if not file then return nil end
    local text = file:read("*a")
    file:close()
    return text
end

-- Run a module's files in its .toc's order, through its XML files. The libraries are the stub's.
local function LoadModule(folder, client)
    local ns = {}
    local Run
    local function RunXML(path)
        local dir = path:match("^(.*/)") or ""
        for file in assert(Read(path), path):gmatch('<%a+%s+file="([^"]+)"') do
            file = file:gsub("\\", "/")
            if not file:find("Libs/", 1, true) then Run(dir .. file) end
        end
    end
    function Run(path)
        if path:find("%.xml$") then return RunXML(path) end
        if path:find("%.lua$") then assert(loadfile(path))(folder, ns) end
    end
    local toc = Read(ADDONS .. folder .. "/" .. folder .. (FLAVOR[client] or "") .. ".toc")
        or assert(Read(ADDONS .. folder .. "/" .. folder .. ".toc"))
    for line in toc:gmatch("[^\r\n]+") do
        local file = line:match("^([^#%s]%S*)")
        local locale = line:match("%[AllowLoadTextLocale (%a+)%]")
        if file and file ~= "embeds.xml" and (not locale or locale == GetLocale()) then
            Run(ADDONS .. folder .. "/" .. file:gsub("\\", "/"))
        end
    end
    stub.FireEvent("ADDON_LOADED", folder)
    return ns
end

_G.UISpecialFrames = _G.UISpecialFrames or {}

local GLOBALS = { "Spoken", "SpokenEnv", "SpokenSettings", "SpokenCompendium", "SpokenDungeons", "VoiceOver",
    "SpokenQuestsCompendium", "SpokenQuestsText", "SpokenQuestFaces", "SpokenReadablesData", "SpokenReadablesBookInfo",
    "SpokenBosses", "SpokenBossCreatures", "SpokenBossStories", "SpokenBossCameraGroups", "SpokenBossCameraNudges" }

-- Every frame made, so the one before's events can be dropped when Spoken is loaded again.
local made = {}
local createFrame = _G.CreateFrame
_G.CreateFrame = function(...)
    local frame = createFrame(...)
    table.insert(made, frame)
    return frame
end

--- Spoken and its modules on `client`, up to each one's own ADDON_LOADED. `voicePack` is an installed
--- quest voice pack, as SetAddOns takes it.
local function Boot(client, pack, locale, voicePack)
    for _, name in ipairs(GLOBALS) do _G[name] = nil end
    for i = #made, 1, -1 do made[i].events, made[i] = {}, nil end
    stub.SetClient(client); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames(); stub.ResetUIActions()
    stub.SetLocale(locale or "enUS")
    _G.IsAddOnLoaded = function() return false end
    _G.C_Map.GetMapInfo = function(id)
        local map = MAPS[id]
        return { mapType = 3, name = map and map[1] or ("Map " .. id), parentMapID = map and map[2] or nil }
    end
    local addons = { voicePack }
    if pack then
        table.insert(addons, { folder = "SpokenMidnight", title = "Midnight", loadOnDemand = true,
            meta = { ["X-Spoken-Content"] = "midnight", ["X-Spoken-ContentFormat"] = "1" },
            onLoad = function() pack(_G.Spoken) return true end })
    end
    stub.SetAddOns(addons)
    stub.LoadSpoken(SPOKEN).Addon:Enable()
    local loaded = {}
    for _, folder in ipairs(MODULES) do loaded[folder] = LoadModule(folder, client) end
    -- Its export may hold nothing yet, which would pass for dropped.
    _G.VoiceOver.FollowupText[1] = { { id = 1, quest = 1, text = "Well met." } }
    -- What AceAddon does at the module's own ADDON_LOADED.
    _G.VoiceOver.Addon:OnInitialize()
    return loaded
end

local function Count(data)
    local n = 0
    for _ in pairs(data or {}) do n = n + 1 end
    return n
end

--- Every table of content Spoken and its modules ship, by name.
local function Shipped(loaded)
    local VO, Z = _G.VoiceOver, loaded.Spoken_Places
    return {
        ["the dungeons"] = SpokenDungeons.dungeons, ["the world bosses"] = SpokenDungeons.worldBosses,
        ["the quests"] = SpokenQuestsCompendium.quests, ["the quest sorts"] = SpokenQuestsCompendium.sorts,
        ["the quest text"] = SpokenQuestsText, ["the quest givers' faces"] = SpokenQuestFaces,
        ["the gossip aliases"] = VO.GossipAliases, ["the lines after a quest"] = VO.FollowupLines,
        ["the NPC chat"] = VO.ChatterLines, ["the words said after a quest"] = VO.FollowupText,
        ["the zones' stories"] = Z.Zones, ["the areas' stories"] = Z.Subzones, ["the pictures"] = Z.pictures,
        ["the areas' other zones"] = Z.AreaZones, ["Forever's areas"] = Z.ForeverOnlyAreas,
        ["Forever's names"] = Z.ForeverNames, ["the areas not on Forever"] = Z.NotOnForever,
        ["the book index"] = SpokenReadablesData.index, ["the loose index"] = SpokenReadablesData.loose,
        ["the pages"] = SpokenReadablesData.pages, ["the books"] = SpokenReadablesData.books,
        ["the books' owners"] = SpokenReadablesData.owners, ["the books' places"] = SpokenReadablesBookInfo.books,
        ["the bosses"] = SpokenBosses.maps, ["the bosses' creatures"] = SpokenBossCreatures,
        ["the bosses' stories"] = SpokenBossStories, ["the camera groups"] = SpokenBossCameraGroups,
        ["the camera nudges"] = SpokenBossCameraNudges,
    }
end

---------------------------------------------------------------- the Classic clients keep it all
-- The files alone, counted by a client that drops nothing.
local shipped = {}
for name, data in pairs(Shipped(Boot("16001"))) do shipped[name] = Count(data) end
for name, count in pairs(shipped) do Expect("Forever has " .. name, count > 0, true) end
for _, client in ipairs({ "11509", "20506" }) do
    local short = {}
    for name, data in pairs(Shipped(Boot(client))) do
        if Count(data) ~= shipped[name] then table.insert(short, name) end
    end
    table.sort(short)
    Expect(client .. " has as much of each", table.concat(short, ","), "")
    Expect("..." .. client .. "'s report link names no game", Spoken:ReportURL("places", "1429/x"), "https://spoken.quest/places/r/1429/x")
    Expect("..." .. client .. "'s continents are Classic's", table.concat(SpokenCompendium.CONTINENTS, ","), "1414,1415")
    Expect("..." .. client .. " hides Forever's dungeon", Spoken:IsDungeonOnClient(2959), false)
    Expect("..." .. client .. " has Molten Core as a raid", Spoken:IsRaid(409), true)
end

---------------------------------------------------------------- Retail with no pack has nothing
local loaded = Boot("120105")
for name, data in pairs(Shipped(loaded)) do
    Expect("Retail has none of " .. name, type(data) == "table" and Count(data), 0)
end
stub.FireEvent("PLAYER_ENTERING_WORLD")
local C = _G.SpokenCompendium
for _, tab in ipairs({ "quests", "places", "readables", "bosses" }) do
    Expect("...and the " .. tab .. " tab is still there", C:Tab(tab) ~= nil, true)
    C:Open(tab)
    -- The bosses' tab shows only where there are bosses.
    Expect("......and opens where it has a place empty", C:IsOpen(tab), tab ~= "bosses")
end

loaded = Boot("120105", nil, "deDE")
Expect("German Retail has no gossip text", Count(_G.VoiceOver.GossipText), 0)
Expect("...no quest givers' names", Count(_G.VoiceOver.GiverNames), 0)
Expect("...no place aliases", Count(loaded.Spoken_Places.Aliases), 0)
Expect("...and reads English, with no German places to read", loaded.Spoken_Places:GetLanguage(), "enUS")
loaded = Boot("16001", nil, "deDE")
Expect("German Forever has its gossip text", Count(_G.VoiceOver.GossipText) > 0, true)
Expect("...its quest givers' names", Count(_G.VoiceOver.GiverNames) > 0, true)
Expect("...its place aliases", Count(loaded.Spoken_Places.Aliases.deDE) > 0, true)
Expect("...and reads German", loaded.Spoken_Places:GetLanguage(), "deDE")

---------------------------------------------------------------- Retail with a pack has the pack's
local QUEST, FACE = 86733, 240000
local function Midnight(Spoken)
    Spoken:RegisterContent("dungeons", { dungeons = {
        [2805] = { zone = EVERSONG, "Windrunner Spire" },
        [2912] = { zone = VOIDSTORM, raid = true, "The Voidspire" },
        [409] = { zone = VOIDSTORM, "A dungeon under a Classic raid's id" },
    } })
    Expect("the quests section is taken", Spoken:RegisterContent("quests", {
        quests = { [QUEST] = { "A Retail Quest", zones = { EVERSONG } }, [QUEST + 1] = { "A Sort of Quest", sort = -900 } },
        sorts = { [-900] = "Prey" },
        text = { [QUEST] = { accept = "The road burns, $N." } },
        faces = { [FACE] = 130000 },
    }), true)
    Spoken:RegisterContent("bosses", { maps = { [2912] = { { "Averzian", key = "averzian", ids = { 3176 } } } } })
    Spoken:RegisterContent("readables", { books = { [990001] = { title = "Sunstrider's Diary", pages = { 990001 } } } })
    Spoken:RegisterContent("places", {
        zones = { enUS = { [EVERSONG] = { name = "Eversong Woods", full = "Golden woods." } },
            deDE = { [EVERSONG] = { name = "Immersangwald", full = "Goldene Wälder." } } },
        subzones = { enUS = { [EVERSONG] = { ["the scar"] = { name = "The Scar", full = "A wound." } } } },
        pictures = { [EVERSONG] = { [""] = { "2395-eversong", 4, folder = "x" } } },
    })
end
loaded = Boot("120105", Midnight)
local Z = loaded.Spoken_Places
Expect("a pack's quest is the only list's", Count(SpokenQuestsCompendium.quests) .. SpokenQuestsCompendium.quests[QUEST][1], "2A Retail Quest")
Expect("...with its sort", SpokenQuestsCompendium.sorts[-900], "Prey")
Expect("...its words", SpokenQuestsText[QUEST].accept, "The road burns, $N.")
Expect("...and its giver's face", SpokenQuestFaces[FACE], 130000)
Expect("a pack's dungeons are all there are", Count(SpokenDungeons.dungeons), 3)
Expect("...and past Classic's last map are on the client", Spoken:IsDungeonOnClient(2805), true)
Expect("a pack says which instance is a raid", Spoken:IsRaid(2912), true)
Expect("...and which is not", Spoken:IsRaid(2805), false)
Expect("...a Classic raid's id is none on Retail", Spoken:IsRaid(409), false)
Expect("a pack's bosses are all there are", Count(SpokenBosses.maps), 1)
Expect("a pack's books are all there are", Count(SpokenReadablesData.books), 1)
Expect("a pack's zones are all there are", Count(Z.Zones) .. Z.Zones[EVERSONG].full, "1Golden woods.")
Expect("...as are its areas", Count(Z.Subzones) .. Z.Subzones[EVERSONG]["the scar"].full, "1A wound.")
Expect("...and its pictures", Count(Z.pictures) .. Z.pictures[EVERSONG][""][1], "12395-eversong")
loaded = Boot("120105", Midnight, "deDE")
Expect("a pack with German places is read in German", loaded.Spoken_Places:GetLanguage(), "deDE")
Expect("...in its words", loaded.Spoken_Places.Zones[EVERSONG].full, "Goldene Wälder.")

---------------------------------------------------------------- the tabs list them
loaded = Boot("120105", Midnight)
stub.FireEvent("PLAYER_ENTERING_WORLD")
C = _G.SpokenCompendium
for _, tab in ipairs({ "quests", "places", "readables", "bosses" }) do
    C:Open(tab)
    Expect("the " .. tab .. " tab opens on a pack's content", C:IsOpen(tab), true)
end
Expect("the Quests tab lists a quest past Classic's ids", _G.VoiceOver.QuestsTab:Lists(QUEST), true)

---------------------------------------------------------------- continents
Expect("Retail's continents", table.concat(C.CONTINENTS, ","), "12,13,2537")
Expect("...all start open", Count(C.OpenContinents()), 3)
Expect("a zone is on the nearest continent above it", C.ContinentOf(EVERSONG), QUELTHALAS)
Expect("...a city in it too", C.ContinentOf(2393), QUELTHALAS)
Expect("...and one in the Eastern Kingdoms on that", C.ContinentOf(84), 13)
Expect("Quel'Thalas is a continent, not a zone of the Eastern Kingdoms", C.ContinentOf(QUELTHALAS), nil)
Expect("a zone on another continent is on none of these", C.ContinentOf(2274), nil)
Expect("a Classic zone's id is on none", C.ContinentOf(1429), nil)
stub.world.playerMapID = QUELTHALAS
Expect("the player on Quel'Thalas is on it", C.PlayerContinent(C.CONTINENTS), QUELTHALAS)

---------------------------------------------------------------- the rows a tab shows
stub.world.playerMapID = EVERSONG
loaded.Spoken_Places:Set("loreDiscoveredOnly", false)
loaded.Spoken_Places:ToggleLoreWindow()
Expect("a zone whose continent has no story is shown under Other Lands, opened",
    H.RowsIn(loaded.Spoken_Places.window)["Eversong Woods"] ~= nil, true)
loaded.Spoken_Places:ToggleLoreWindow()
stub.world.playerMapID = 84
loaded.Spoken_Places:ToggleLoreWindow()
Expect("where neither the player's zone nor any continent has a story, the tab lands on Other Lands",
    loaded.Spoken_Places.window.page.title.text, "Other Lands")

--- Whether the Quests tab on `client` names a pack's group 367 `name`.
local function HasGroup(client, name)
    Boot(client, function(Spoken)
        Spoken:RegisterContent("quests", { quests = { [QUEST] = { "A Quest", sort = 367 } }, sorts = { [367] = { "Renown" } } })
    end)
    stub.FireEvent("PLAYER_ENTERING_WORLD")
    _G.VoiceOver.Addon.db.global.Compendium = { FoundOnly = false }
    _G.VoiceOver.QuestsTab:Open(QUEST)
    return H.RowsIn(_G.VoiceOver.QuestsTab.panel)[name] ~= nil
end
Expect("a pack's name for a quest group is the one shown", HasGroup("120105", "Renown"), true)
Expect("...where Classic's quests are, the tab's own name is", HasGroup("16001", "Commendation Signets"), true)

---------------------------------------------------------------- who may take a quest
-- Each race's bit in a quest's mask: ChrRaces' PlayableRaceBit.
local race = stub.world.playerRaceID
local BITS = { [1] = 0, [34] = 11, [35] = 12, [36] = 13, [37] = 14, [52] = 16, [70] = 15, [84] = 17, [85] = 18,
    [86] = 20, [91] = 19 }
Boot("120105", function(Spoken)
    local quests = {}
    for id, bit in pairs(BITS) do
        quests[QUEST + 2 * id] = { "Theirs", zones = { EVERSONG }, races = 2 ^ bit }
        quests[QUEST + 2 * id + 1] = { "Everyone else's", zones = { EVERSONG }, races = 2 ^ 34 - 1 - 2 ^ bit }
    end
    Spoken:RegisterContent("quests", { quests = quests })
end)
stub.FireEvent("PLAYER_ENTERING_WORLD")
for id in pairs(BITS) do
    stub.world.playerRaceID = id
    -- The tab reads who may take a quest once, so each race loads it again.
    assert(loadfile(ADDONS .. "Spoken_Quests/UI/QuestsTab.lua"))("Spoken_Quests", {})
    local Tab = _G.VoiceOver.QuestsTab
    Tab:Setup()
    Expect("race " .. id .. " has its own quests and no other race's",
        tostring(Tab:Lists(QUEST + 2 * id)) .. tostring(Tab:Lists(QUEST + 2 * id + 1)), "truefalse")
end
stub.world.playerRaceID = race

---------------------------------------------------------------- no voice pack
local function NoPacksDialog(client, voicePack)
    Boot(client, nil, nil, voicePack)
    stub.FireEvent("PLAYER_ENTERING_WORLD")
    stub.Advance(5)
    return stub.PopupText("VOICEOVER_ERROR")
end
--- A quest pack that never registers, loaded by Spoken Quests or by the client at login.
local function QuestPack(loadOnDemand)
    return { folder = "BrokenPack", loadOnDemand = loadOnDemand, onLoad = function() return false, "CORRUPT" end,
        meta = { ["X-VoiceOver-DataModule-Version"] = "1", Version = "1.0.0", Title = "BrokenPack" } }
end
Expect("Retail with no voice pack is not told to install Classic's", NoPacksDialog("120105"), nil)
Expect("...Forever still is", NoPacksDialog("16001") ~= nil, true)
local broken = NoPacksDialog("120105", QuestPack(true))
Expect("...and Retail is told of a pack that did not load", broken and broken:find("BrokenPack", 1, true) ~= nil, true)

local OTHER_PACKS = {
    Places = { "SpokenPlacesAudioPacks", { version = 1, zones = {}, subzones = {} } },
    Readables = { "SpokenReadablesAudioPacks", { version = 1, pages = {} } },
    Bosses = { "SpokenBossesAudioPacks", { version = 1, bosses = {} } },
}
for module, pack in pairs(OTHER_PACKS) do
    _G[pack[1]] = { ["Spoken" .. module .. "Audio"] = pack[2] }
    Expect("with only a " .. module .. " pack, a login warns of nothing", NoPacksDialog("16001"), nil)
    _G[pack[1]] = nil
end
_G.SpokenPlacesAudioPacks = { SpokenPlacesAudio = OTHER_PACKS.Places[2] }
broken = NoPacksDialog("16001", QuestPack(true))
Expect("...a quest pack that did not load is still named", broken and broken:find("BrokenPack", 1, true) ~= nil, true)
Expect("...and one that loads at login and never registered is still warned of",
    NoPacksDialog("16001", QuestPack(false)) ~= nil, true)
_G.SpokenPlacesAudioPacks = nil

---------------------------------------------------------------- frames a client lacks
local function SetupFailures()
    local said = {}
    for _, line in ipairs(stub.chat) do
        if line:find("failed:", 1, true) then table.insert(said, line) end
    end
    return table.concat(said, "\n")
end
local worldMap, worldFrame, itemText = _G.WorldMapFrame, _G.WorldFrame, _G.ItemTextFrame
local questFrames = { "QuestFrame", "GossipFrame", "QuestMapFrame", "QuestScrollFrame", "QuestLogFrame",
    "QuestFrame_OnEvent", "QuestLogQuests_Update", "QuestMapFrame_ShowQuestDetails", "AbandonQuest" }
local kept = {}
for _, name in ipairs(questFrames) do kept[name], _G[name] = _G[name], nil end
_G.WorldMapFrame, _G.WorldFrame, _G.ItemTextFrame = nil, nil, nil
stub.chat = {}
loaded = Boot("120105", Midnight)
stub.FireEvent("PLAYER_ENTERING_WORLD")
Expect("without the map, the quest log and the book frame every module still sets up", SetupFailures(), "")
for _, tab in ipairs({ "quests", "places", "readables", "bosses" }) do
    Expect("...the " .. tab .. " tab included", SpokenCompendium:Tab(tab) ~= nil, true)
end
-- The map without the method, which a client may rename: hooking it raises.
_G.WorldMapFrame, _G.WorldFrame = CreateFrame("Frame"), worldFrame
rawset(_G.WorldMapFrame, "OnMapChanged", false)
WorldMapFrame.ScrollContainer = CreateFrame("Frame")
stub.chat = {}
Boot("120105", Midnight)
stub.FireEvent("PLAYER_ENTERING_WORLD")
Expect("...as with a map that has no OnMapChanged", SetupFailures() .. tostring(SpokenCompendium:Tab("places") ~= nil), "true")
_G.WorldMapFrame, _G.ItemTextFrame = worldMap, itemText
for name, value in pairs(kept) do _G[name] = value end

---------------------------------------------------------------- report links
Expect("a report link names the game", Spoken:ReportURL("quests", "86733"), "https://spoken.quest/quests/r/86733?game=retail")
Expect("...in another language too", Spoken:ReportURL("bosses", "2912/averzian", "deDE"),
    "https://spoken.quest/deDE/bosses/r/2912/averzian?game=retail")
Expect("...joined to the file that played", _G.VoiceOver.ReportButton:Link("86733", nil, "86733-accept"),
    "https://spoken.quest/quests/r/86733?game=retail&file=86733-accept")
Expect("...and to the recordings for the player's race and class",
    _G.VoiceOver.ReportButton:Link("86733", nil, "86733-accept", "11,13"),
    "https://spoken.quest/quests/r/86733?game=retail&file=86733-accept&variants=11%2C13")
Boot("16001")
Expect("Forever's link is as it was", _G.VoiceOver.ReportButton:Link("86733", nil, "86733-accept"),
    "https://spoken.quest/quests/r/86733?file=86733-accept")

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll Retail module tests passed")

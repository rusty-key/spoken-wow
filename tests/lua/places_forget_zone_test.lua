-- Forget This Zone: the places of one zone are new again, and every other place stays heard.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"
local PLACES = here .. "/../../addons/Spoken_Places/"
local after = C_Timer.After

local clock = 1000000
_G.time = function() return clock end

local BARRENS, ELWYNN, STORMWIND, WESTERN, EASTERN = 1413, 1429, 1453, 1422, 1423
local NEEDLES, DUROTAR = 1441, 1411

local function Boot(record, settings)
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers()
    stub.world.inCombat = false
    stub.world.playerLevel = 12
    SpokenPlacesSettings = nil
    SpokenPlacesCharacter = record
    SpokenPlacesAudioPacks = {
        SpokenPlacesAudio = { version = 1, addon = "SpokenPlacesAudio", language = "enUS",
            zones = { [DUROTAR] = { file = "1411\\zone", len = 80 } },
            subzones = { [DUROTAR] = { ["razor hill"] = { file = "1411\\razor-hill", len = 35 } } } },
    }
    local env = stub.LoadSpoken(SPOKEN)
    env.Addon:Enable()
    C_Timer.After = after
    dofile(SPOKEN .. "Data/Dungeons.lua")
    local Z = H.LoadPlaces(PLACES)
    for _, file in ipairs({ "Locale/enUS", "Autoplay", "Data/AreaZones" }) do
        assert(loadfile(PLACES .. file .. ".lua"))("Spoken_Places", Z)
    end
    Z.CityIn = SpokenCompendium.CITY_IN
    Z.Zones[DUROTAR] = { name = "Durotar", full = "Durotar lore." }
    Z.Subzones[DUROTAR] = { ["razor hill"] = { name = "Razor Hill", full = "Razor Hill lore." } }
    stub.SetZone({ map = DUROTAR, zone = "Durotar", subzone = "Razor Hill" })
    stub.FireEvent("ADDON_LOADED", "Spoken_Places")
    Z:SetupAudio()
    for key, value in pairs(settings or {}) do Z:Set(key, value) end
    Z:SetupAutoplay()
    return Z
end

-- A character that heard `...` an hour ago.
local function Heard(...)
    local record = { heard = {}, readAt = {}, visited = {}, greeted = true }
    for _, entry in ipairs({ ... }) do
        record.heard[entry], record.readAt[entry], record.visited[entry] = true, clock - 3600, true
    end
    return record
end

SpokenPlacesAccountHistory = nil
do
    local Z = Boot(Heard("1429", "1429/goldshire", "1453", "1453/stockade", "1413", "14290"))
    Expect("a zone counts its story, its areas and its city", Z:HeardCount(ELWYNN), 4)
    Expect("...and the city counts its own alone", Z:HeardCount(STORMWIND), 2)
    Z:ForgetAutoplayHistory(STORMWIND)
    Expect("forgetting the city forgets its dungeon", Z:HasHeard(STORMWIND, "stockade"), false)
    Expect("...but not the zone around it", Z:HasHeard(ELWYNN), true)
    Z:ForgetAutoplayHistory(ELWYNN)
    Expect("forgetting a zone forgets its story", Z:HasHeard(ELWYNN), false)
    Expect("...and its areas", Z:HasHeard(ELWYNN, "goldshire"), false)
    Expect("...and when they were read", SpokenPlacesCharacter.readAt["1429/goldshire"], nil)
    Expect("...but no other zone", Z:HeardCount(), 2)
    Expect("...nor the places discovered", SpokenPlacesCharacter.visited["1429/goldshire"], true)
    Expect("sharing off, the account is not touched", SpokenPlacesAccountHistory, nil)
end
do
    local Z = Boot(Heard("1441", "1441/razorfen downs", "1441/great lift", "1422/darrowmere lake"))
    Expect("a dungeon belongs to its entrance's zone, and a border area to it too", Z:HeardCount(BARRENS), 2)
    Expect("...the zone keeping the dungeon's story does not forget it", Z:HeardCount(NEEDLES), 2)
    Expect("a border area belongs to both its zones", Z:HeardCount(WESTERN) + Z:HeardCount(EASTERN), 2)
    Z:ForgetAutoplayHistory(BARRENS)
    Expect("the greeting stays with its own zone", SpokenPlacesCharacter.greeted, true)
    Z:ForgetAutoplayHistory(DUROTAR)
    Expect("...and is forgotten with it", SpokenPlacesCharacter.greeted, nil)
end

-- Every wait of Read Each Place reads a forgotten zone again on the next zone change.
for name, settings in pairs({
    ["Once"] = { autoplayExplored = true, autoplayEveryVisit = false },
    ["Once a Day"] = { autoplayEveryVisit = true, autoplayEveryVisitGap = 24 * 3600 },
}) do
    local Z = Boot(Heard("1411", "1411/razor hill"), settings)
    local function Arrive()
        for _, subzone in ipairs({ "Razor Hill", "" }) do
            stub.SetZone({ map = DUROTAR, zone = "Durotar", subzone = subzone })
            for _, callback in ipairs(Z.zoneChangedCallbacks) do callback(Z:GetPlayerMapID()) end
        end
        return Spoken:GetQueueSize()
    end
    stub.Advance(3)
    Expect(name .. ": a heard zone reads nothing", Arrive(), 0)
    Z:ForgetAutoplayHistory(Z:CurrentZone())
    Expect(name .. ": forgotten, the zone and its area are read again", Arrive(), 2)
end

do
    SpokenPlacesAccountHistory = { shared = true }
    local first = Heard("1429", "1429/goldshire", "1413")
    local alt = Heard("1429", "1453", "1429/northshire valley", "1440")
    local Z = Boot(first)
    clock = clock + 10
    Z:ForgetAutoplayHistory(ELWYNN)
    Expect("sharing: the account forgets the zone", SpokenPlacesAccountHistory.heard["1429/goldshire"], nil)
    Expect("...and when it was read", SpokenPlacesAccountHistory.readAt["1429"], nil)
    Expect("...but not another zone", Z:HasHeard(BARRENS), true)
    Expect("...nor the shared discoveries", SpokenPlacesAccountHistory.visited["1429"], true)
    Z = Boot(alt)
    Expect("an alt's login does not bring the zone back", Z:HasHeard(ELWYNN), false)
    Expect("...nor an area or a city only the alt had heard", Z:HeardCount(ELWYNN), 0)
    Expect("...and still merges its other zones", Z:HasHeard(1440), true)
    clock = clock + 10
    Z:MarkHeard(ELWYNN)
    Z = Boot(SpokenPlacesCharacter)
    Expect("a story heard after forgetting stays heard at the next login", Z:HasHeard(ELWYNN), true)
    Z = Boot(first)
    Expect("...and on the other character", Z:HasHeard(ELWYNN), true)
    clock = clock + 10
    Z:ForgetAutoplayHistory()
    Z = Boot(alt)
    Expect("Forget Visited Places still forgets everything", Z:HeardCount(), 0)
end

do
    local Z = Boot(Heard())
    Expect("in a zone, it is that zone", Z:CurrentZone(), DUROTAR)
    Z.GetPlayerMapID = function() return nil end
    Expect("inside a dungeon, with no map, there is none", Z:CurrentZone(), nil)
    Z.GetPlayerMapID = function() return 1414 end
    Z.Zones[1414] = { name = "Kalimdor", full = "Kalimdor lore." }
    local info = C_Map.GetMapInfo
    C_Map.GetMapInfo = function(id) return id == 1414 and { name = "Kalimdor", mapType = 2 } or info(id) end
    Expect("at sea, on the continent's map, there is none", Z:CurrentZone(), nil)
    C_Map.GetMapInfo = info
end

if Failures() > 0 then stub.print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
stub.print("\nAll forget zone tests passed")

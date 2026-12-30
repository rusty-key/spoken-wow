-- Places the client puts on another map than the zone listing them, checked with the shipped data:
-- a second story of an area the client has in one zone only (Timbermaw Hold in Moonglade and
-- Winterspring, the Gates of Ironforge in Ironforge), and the Deeprun Tram, whose map has no uiMap.
-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local Expect, Failures = H.Expecter(print)
local SPOKEN = here .. "/../../addons/Spoken/"
local PLACES = here .. "/../../addons/Spoken_Places/"
local after = C_Timer.After

local DUN_MOROGH, FELWOOD, MOONGLADE, WINTERSPRING, STORMWIND, IRONFORGE = 1426, 1448, 1450, 1452, 1453, 1455
local HOLD, GATES, TRAM = "timbermaw hold", "gates of ironforge", "deeprun tram"
local TRAM_MAP = 369

-- The world map the player is on, as GetInstanceInfo gives it outdoors too.
local worldMap = 0
local inside = false
function IsInInstance() return inside, inside and "party" or "none" end
function GetInstanceInfo() return "Somewhere", "none", 0, "", 0, 0, false, worldMap end

-- The client has no uiMap for the player on the tram's map or a dungeon's.
C_Map.GetBestMapForUnit = function() return stub.world.playerMapID end

local function Boot()
    stub.SetClient("16001")
    stub.ResetSound(); stub.ResetTimers()
    stub.world.inCombat, stub.world.playerDead = false, false
    stub.world.playerLevel = 40
    worldMap, inside = 0, false
    SpokenSettings, SpokenPlacesSettings = nil, nil
    SpokenPlacesCharacter = { greeted = true }
    SpokenPlacesAudioPacks = {
        SpokenPlacesAudio = { version = 1, addon = "SpokenPlacesAudio", language = "enUS", zones = {},
            subzones = {
                [1429] = { ["northshire abbey"] = { file = "1429\\northshire-abbey", len = 40 } },
                [STORMWIND] = { [TRAM] = { file = "1453\\deeprun-tram", len = 40 } },
                [IRONFORGE] = { [TRAM] = { file = "1455\\deeprun-tram", len = 30 } },
                [FELWOOD] = { [HOLD] = { file = "1448\\timbermaw-hold", len = 30 } },
                [MOONGLADE] = { [HOLD] = { file = "1450\\timbermaw-hold", len = 30 } },
            } },
    }
    local env = stub.LoadSpoken(SPOKEN)
    env.Addon:Enable()
    C_Timer.After = after
    local Z = H.LoadPlaces(PLACES)
    for _, file in ipairs({ "Locale/enUS", "Data/enUS/Zones", "Data/enUS/Subzones", "Data/AreaZones",
        "Data/ForeverAreas", "Autoplay", "Discovery" }) do
        assert(loadfile(PLACES .. file .. ".lua"))("Spoken_Places", Z)
    end
    stub.SetZone({ map = DUN_MOROGH, zone = "Dun Morogh", subzone = "" })
    stub.FireEvent("ADDON_LOADED", "Spoken_Places")
    Z:SetupAudio()
    Z:Set("autoplayExplored", false)
    Z:SetupAutoplay()
    Z:SetupDiscovery()
    stub.Advance(2)
    return Z
end

local function Playing()
    local current = Spoken:GetCurrent()
    return current and Spoken:IsPlaying() and current.key or nil
end

---------------------------------------------------------------- one area, a story in each zone
local Z = Boot()
Expect("before Timbermaw Hold is entered, Moonglade's is not found", Z:IsFound(MOONGLADE, HOLD), false)
stub.SetZone({ map = FELWOOD, zone = "Felwood", subzone = "Timbermaw Hold" })
stub.FireEvent("ZONE_CHANGED")
Expect("standing in Timbermaw Hold, which the client has in Felwood, finds Felwood's", Z:IsFound(FELWOOD, HOLD), true)
Expect("...Moonglade's", Z:IsFound(MOONGLADE, HOLD), true)
Expect("...and Winterspring's", Z:IsFound(WINTERSPRING, HOLD), true)
Expect("...but not Moonglade itself", Z:IsFound(MOONGLADE), false)
local _, key, story = Z:GetSubzoneLore(FELWOOD, "Timbermaw Hold")
Expect("Felwood still tells its own story", story .. "/" .. key, "1448/timbermaw hold")
stub.FireEvent("CHAT_MSG_SYSTEM", "Discovered Timbermaw Hold: 10 experience gained.")
Expect("...and discovering the hold reads that one", Playing(), "s:1448:timbermaw hold")
Expect("...alone", Spoken:GetQueueSize(), 1)

Z = Boot()
stub.SetZone({ map = DUN_MOROGH, zone = "Dun Morogh", subzone = "Gates of Ironforge" })
stub.FireEvent("ZONE_CHANGED")
Expect("the Gates of Ironforge, stood in on Dun Morogh's map, are found in Ironforge too",
    tostring(Z:IsFound(DUN_MOROGH, GATES)) .. "|" .. tostring(Z:IsFound(IRONFORGE, GATES)), "true|true")

---------------------------------------------------------------- the Deeprun Tram
-- The loading screen into the tram: the client has no map for the player there, no subzone, and
-- does not call it an instance.
local function Ride()
    stub.SetZone({ map = nil, zone = "Deeprun Tram", subzone = "", minimap = "Deeprun Tram" })
    worldMap = TRAM_MAP
    Z.autoplayFrame.scripts.OnEvent(Z.autoplayFrame, "PLAYER_ENTERING_WORLD", false, false)
    stub.FireEvent("ZONE_CHANGED_NEW_AREA")
end
local function TramFound()
    return tostring(Z:IsFound(STORMWIND, TRAM)) .. "|" .. tostring(Z:IsFound(IRONFORGE, TRAM))
end

Z = Boot()
Expect("before the tram is entered it is not found", TramFound(), "false|false")
Ride()
Expect("entering the Deeprun Tram finds it in Stormwind City and in Ironforge", TramFound(), "true|true")
Expect("...and reads its story", Playing(), "s:1453:deeprun tram")
Expect("...one of its two, not both", Spoken:GetQueueSize(), 1)
stub.Advance(90)
Ride()
Expect("...and not again on the next ride", Spoken:GetQueueSize(), 0)

Z = Boot()
Z:MarkHeard(IRONFORGE, TRAM)
Ride()
Expect("with Ironforge's story of it heard, nothing is read", Spoken:GetQueueSize(), 0)

Z = Boot()
Z:Set("autoplay", false)
Ride()
Expect("with Read Automatically off, entering reads nothing", Spoken:GetQueueSize(), 0)
Expect("...and still finds it", TramFound(), "true|true")

---------------------------------------------------------------- an area inside a dungeon
Z = Boot()
stub.SetZone({ map = nil, zone = "Ruins of Lordaeron", subzone = "King's Alley" })
worldMap, inside = 2999, true
Expect("before it is stood in, King's Alley is not found", Z:IsFound(1420, "kings alley"), false)
stub.FireEvent("ZONE_CHANGED")
Expect("King's Alley, inside the Ruins of Lordaeron, is found by standing in it", Z:IsFound(1420, "kings alley"), true)
Expect("...and no other area there is", Z:IsFound(1420, "lordaeron graveyard"), false)

---------------------------------------------------------------- a building named by its rooms
-- Not the event itself, which every earlier Boot's addon would answer too.
local function ZoneChanged()
    for _, callback in ipairs(Z.zoneChangedCallbacks) do callback(Z:GetPlayerMapID()) end
end
Z = Boot()
stub.SetZone({ map = 1429, zone = "Elwynn Forest", subzone = "Main Hall" })
Expect("before it is entered, Northshire Abbey is not found", Z:IsFound(1429, "northshire abbey"), false)
ZoneChanged()
Expect("standing in its Main Hall finds Northshire Abbey", Z:IsFound(1429, "northshire abbey"), true)
Expect("...and reads it on Only When Discovered, as the game announces no discovery of a room",
    Playing(), "s:1429:northshire abbey")
stub.SetZone({ map = 1429, zone = "Elwynn Forest", subzone = "Library Wing" })
ZoneChanged()
Expect("...once, not again in its next room", Spoken:GetQueueSize(), 1)
stub.Advance(90)
ZoneChanged()
Expect("...nor after it was heard", Spoken:GetQueueSize(), 0)
Z = Boot()
Z:Set("autoplaySubzones", false)
stub.SetZone({ map = 1429, zone = "Elwynn Forest", subzone = "Main Hall" })
ZoneChanged()
Expect("with smaller areas off, the abbey is not read", Spoken:GetQueueSize(), 0)
Z:Set("autoplaySubzones", true)
Z = Boot()
stub.SetZone({ map = 1429, zone = "Elwynn Forest", subzone = "", minimap = "Main Hall" })
ZoneChanged()
Expect("...as it does where only the minimap names the room", Z:IsFound(1429, "northshire abbey"), true)
Expect("a Main Hall in another zone is not the abbey", (Z:ResolveAreaKey("Main Hall", 1423)), "main hall")

---------------------------------------------------------------- the abbey, then the zone around it
Z = Boot()
SpokenPlacesAudioPacks.SpokenPlacesAudio.zones[1429] = { file = "1429\\zone", len = 80 }
Z:Set("autoplayExplored", true)
stub.SetZone({ map = 1429, zone = "Elwynn Forest", subzone = "Main Hall" })
ZoneChanged()
Expect("on Once, entering the abbey reads the abbey", Playing(), "s:1429:northshire abbey")
Expect("...and not Elwynn Forest", Spoken:GetQueueSize(), 1)
stub.Advance(90)
stub.SetZone({ map = 1429, zone = "Elwynn Forest", subzone = "" })
ZoneChanged()
Expect("...which is read on its open ground", Playing(), "z:1429")
Z:Set("autoplayExplored", false)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll places on another map tests passed")

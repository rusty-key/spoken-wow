-- Which story a discovery reads on a client whose names have no Latin letters: discovering an area
-- reads that area's story, and only the zone's own discovery reads the zone's.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local Expect, Failures = H.Expecter(print)
local SPOKEN = here .. "/../../addons/Spoken/"
local PLACES = here .. "/../../addons/Spoken_Places/"
local after = C_Timer.After

local DUSKWOOD = 1431

local function Boot(locale, zoneName)
    stub.SetClient("16001")
    stub.ResetSound(); stub.ResetTimers()
    stub.world.inCombat = false
    -- Past level 1, so the new-character greeting settles at once and reads nothing.
    stub.world.playerLevel = 25
    SpokenPlacesSettings, SpokenPlacesCharacter, SpokenPlacesAccountHistory = nil, nil, nil
    SpokenPlacesAudioPacks = {
        SpokenPlacesAudio = { version = 1, addon = "SpokenPlacesAudio", language = "enUS",
            zones = { [DUSKWOOD] = { file = "1431\\zone", len = 87 } },
            subzones = { [DUSKWOOD] = {
                ["raven hill"] = { file = "1431\\raven-hill", len = 30 },
                darkshire = { file = "1431\\darkshire", len = 30 } } } },
    }
    local env = stub.LoadSpoken(SPOKEN)
    env.Addon:Enable()
    C_Timer.After = after
    local Z = H.LoadPlaces(PLACES)
    assert(loadfile(PLACES .. "Locale/enUS.lua"))("Spoken_Places", Z)
    assert(loadfile(PLACES .. "Autoplay.lua"))("Spoken_Places", Z)
    Z.clientLocale = locale
    if locale ~= "enUS" then
        assert(loadfile(PLACES .. "Data/" .. locale .. "/Aliases.lua"))("Spoken_Places", Z)
    end
    Z.Zones[DUSKWOOD] = { name = "Duskwood", full = "Duskwood lore." }
    Z.Subzones[DUSKWOOD] = {
        ["raven hill"] = { name = "Raven Hill", full = "Raven Hill lore." },
        darkshire = { name = "Darkshire", full = "Darkshire lore." },
    }
    -- The client names its maps in its own language.
    C_Map.GetMapInfo = function() return { mapType = 3, name = zoneName } end
    stub.SetZone({ map = DUSKWOOD, zone = zoneName, subzone = "" })
    stub.FireEvent("ADDON_LOADED", "Spoken_Places")
    Z:SetupAudio()
    Z:Set("autoplayExplored", false)
    Z:Set("autoplayEveryVisit", false)
    Z:Set("autoplaySubzones", true)
    Z:SetupAutoplay()
    stub.Advance(5)
    return Z
end

-- The story a discovery starts, heard to its end.
local function Discover(Z, name)
    Z:OnAreaDiscovered(name)
    local clip = Spoken:GetQueue()[1]
    stub.Advance(300)
    return clip and clip.key
end

local function NameFor(Z, key)
    for name, english in pairs(Z.Aliases[Z.clientLocale] or {}) do
        if english == key then return name end
    end
end

for _, client in ipairs({
    { "enUS", "Duskwood" },
    { "koKR", "그늘숲" },
    { "ruRU", "Сумеречный лес" },
    { "zhCN", "暮色森林" },
    { "zhTW", "暮色森林" },
}) do
    local locale, zoneName = client[1], client[2]
    local Z = Boot(locale, zoneName)
    local ravenHill = locale == "enUS" and "Raven Hill" or NameFor(Z, "raven hill")
    local darkshire = locale == "enUS" and "Darkshire" or NameFor(Z, "darkshire")
    local zoneKey = Z:NewLoreSound(DUSKWOOD).key
    Expect(locale .. ": discovering the zone reads the zone", Discover(Z, zoneName), zoneKey)
    Expect(locale .. ": discovering Raven Hill reads Raven Hill", Discover(Z, ravenHill),
        Z:NewLoreSound(DUSKWOOD, "raven hill").key)
    Expect(locale .. ": discovering Darkshire reads Darkshire", Discover(Z, darkshire),
        Z:NewLoreSound(DUSKWOOD, "darkshire").key)
    Z:Set("autoplaySubzones", false)
    Expect(locale .. ": without areas, discovering one reads nothing", Discover(Z, ravenHill), nil)
end

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll discovery name tests passed")

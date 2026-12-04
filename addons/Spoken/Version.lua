setfenv(1, SpokenEnv)
Version = {}

local CLIENT_VERSION, _, _, INTERFACE_VERSION = GetBuildInfo()

Version.Client                  = CLIENT_VERSION
Version.Interface               = INTERFACE_VERSION

-- Which client and realm this is, as one of:
--   "forever"      WoW Forever: vanilla content on the modern engine
--   "era"          Classic Era, Hardcore included
--   "sod"          Season of Discovery: the Era client, with the season's own maps and quests
--   "anniversary"  TBC Anniversary
--   "retail"       Retail (Midnight and later), where only the player and its UI are made to work
-- Told apart by the interface number, never by WOW_PROJECT_ID: Forever build 69913 answered
-- WOW_PROJECT_MAINLINE, 70170 answers a project of its own (18), and Forever can report the
-- Classic project too. Era stays at 115xx and Anniversary at 205xx, so any 1.6x and later 1.x
-- release of Forever lands in its band. Retail's interface has six digits. SoD shares Era's
-- client, so only the season names it.
local function Resolve(interface)
    if interface >= 100000 then
        return "retail"
    elseif interface >= 16000 and interface < 20000 then
        return "forever"
    elseif interface >= 20000 then
        return "anniversary"
    end
    local season = C_Seasons and C_Seasons.GetActiveSeason and C_Seasons.GetActiveSeason()
    if season and Enum and Enum.SeasonID and season == Enum.SeasonID.SeasonOfDiscovery then
        return "sod"
    end
    return "era"
end

Version.Variant                 = Resolve(INTERFACE_VERSION)
-- Forever and Retail share the modern engine: its HD models and its model framing.
Version.ModernEngine            = Version.Variant == "forever" or Version.Variant == "retail"

setfenv(1, SpokenEnv)

-- Content packs: a client's dungeons, bosses, books and places as an addon of their own beside
-- Spoken, so Retail's expansions ship and update apart from the player, which carries only code:
--
--   ## X-Spoken-Content: midnight
--   ## X-Spoken-ContentFormat: 1
--   ## X-Spoken-Needs: content-packs
--   ## LoadOnDemand: 1
--   ## Dependencies: Spoken
--
-- and calls Spoken:RegisterContent(section, data) as it loads. Spoken loads every content pack
-- while it loads, before its modules, as it loads text packs. The sections and their tables are in
-- docs/contributors/CONTENT-PACKS.md.
Content = {}

local FORMAT = "1"
local CHAT_TAG = "|cffffff00[|r|cffffd100Spoken|r|cffffff00]|r "

-- Where each section's kinds go: { global, field } is merged into the global's field (the global
-- itself where there is no field). A module's own data file assigns its global afresh as it runs,
-- so its kinds wait for the module to finish loading (`owner`). Places keeps its tables in its own
-- namespace, where no global reaches: its kinds are kept for it to ask for (Content:Get).
local SECTIONS = {
    dungeons = {
        owner = "Spoken",
        kinds = { dungeons = { "SpokenDungeons", "dungeons" }, worldBosses = { "SpokenDungeons", "worldBosses" } },
    },
    bosses = {
        owner = "Spoken_Bosses",
        kinds = {
            maps = { "SpokenBosses", "maps" },
            creatures = { "SpokenBossCreatures" },
            stories = { "SpokenBossStories" },
            cameraGroups = { "SpokenBossCameraGroups" },
            cameraNudges = { "SpokenBossCameraNudges" },
        },
    },
    readables = {
        owner = "Spoken_Readables",
        kinds = {
            index = { "SpokenReadablesData", "index" },
            loose = { "SpokenReadablesData", "loose" },
            pages = { "SpokenReadablesData", "pages" },
            books = { "SpokenReadablesData", "books" },
            owners = { "SpokenReadablesData", "owners" },
            places = { "SpokenReadablesPlaces", "books" },
        },
    },
    places = {
        kinds = { zones = true, subzones = true, pictures = true },
    },
}

-- [section][kind] = every pack's table, merged. `waiting` holds what a module not yet loaded takes.
local registered, waiting = {}, {}
-- The packs this Spoken did not load because it lacks a feature they need: { folder, title }.
local refused = {}

local function IsList(value)
    return type(value) == "table" and value[1] ~= nil
end

--- `from` laid over `into`, key by key: a table under a key both have is merged in turn, so two
--- packs can each bring dungeons of one map list. A list is taken whole, as a boss list or a
--- book's pages merged item by item would interleave two packs' orders.
local function Merge(into, from)
    for key, value in pairs(from) do
        if type(value) == "table" and type(into[key]) == "table" and not IsList(value) then
            Merge(into[key], value)
        else
            into[key] = value
        end
    end
end
Content.Merge = Merge

local function OwnerLoaded(owner)
    if owner == AddonFolder then return true end
    return IsAddOnLoaded and IsAddOnLoaded(owner) or false
end

local function Apply(target, data)
    local root = _G[target[1]]
    if type(root) ~= "table" then
        root = {}
        _G[target[1]] = root
    end
    if target[2] then
        if type(root[target[2]]) ~= "table" then root[target[2]] = {} end
        root = root[target[2]]
    end
    Merge(root, data)
end

--- Take a content pack's tables for `section`. Each kind a section does not have is said in the
--- developer's log and skipped, so a misspelt one is found while the pack is written. Returns
--- whether any kind was taken.
function Content:Register(section, data)
    local spec = type(section) == "string" and SECTIONS[section]
    if not (spec and type(data) == "table") then
        Developer:Log("content", "refused content for %s: no such section", tostring(section))
        return false
    end
    local took = false
    for kind, value in pairs(data) do
        local target = spec.kinds[kind]
        if not target or type(value) ~= "table" then
            Developer:Log("content", "refused %s.%s: no such kind", section, tostring(kind))
        else
            took = true
            registered[section] = registered[section] or {}
            local kept = registered[section][kind]
            if kept then Merge(kept, value) else registered[section][kind] = value end
            if target ~= true then
                if OwnerLoaded(spec.owner) then
                    Apply(target, value)
                else
                    table.insert(waiting, { owner = spec.owner, target = target, data = value })
                end
            end
        end
    end
    return took
end

--- A section's kind as every pack registered it, merged, or nil: for a module whose tables no
--- global reaches (Places' zones, subzones and pictures).
function Content:Get(section, kind)
    return registered[section] and registered[section][kind]
end

--- Lay what waits for `owner` over its tables, now that its own data files have run.
function Content:OwnerLoaded(owner)
    local rest = {}
    for _, item in ipairs(waiting) do
        if item.owner == owner then Apply(item.target, item.data) else table.insert(rest, item) end
    end
    waiting = rest
end

--- Whether this Spoken has every feature in a pack's X-Spoken-Needs ("content-packs, captions").
local function HasNeeds(needs)
    for feature in tostring(needs or ""):gmatch("[^,%s]+") do
        if not Spoken:Supports(feature) then return false end
    end
    return true
end

local function Metadata(folder, key)
    local read = (C_AddOns and C_AddOns.GetAddOnMetadata) or GetAddOnMetadata
    local value = read and read(folder, key)
    if value == "" then return nil end
    return value
end

--- Load every content pack installed. At Spoken's own load, before its modules, so their data is
--- there as their files run. A pack whose format this Spoken cannot read, or which needs a feature
--- it lacks, is not loaded: its tables would be misread, or read by code that is not there.
function Content:Load()
    if not (GetNumAddOns and GetAddOnInfo and LoadAddOn) then return end
    for i = 1, GetNumAddOns() do
        local folder, title, _, loadable, reason = GetAddOnInfo(i)
        -- Switched off, it is the player's choice, not a pack to tell them to update Spoken for.
        local off = not loadable and reason == "DISABLED"
        if folder and not off and Metadata(folder, "X-Spoken-Content") then
            if Metadata(folder, "X-Spoken-ContentFormat") ~= FORMAT then
                Developer:Log("content", "content pack %s skipped: format %s", folder,
                    tostring(Metadata(folder, "X-Spoken-ContentFormat")))
            elseif not HasNeeds(Metadata(folder, "X-Spoken-Needs")) then
                table.insert(refused, { folder = folder, title = title or folder })
            elseif not (IsAddOnLoaded and IsAddOnLoaded(folder)) then
                local ok, loaded, reason = pcall(LoadAddOn, folder)
                if not ok or not loaded then
                    Developer:Log("content", "content pack %s did not load: %s", folder,
                        tostring(ok and reason or loaded))
                end
            end
        end
    end
end

--- Name, in chat, each pack this Spoken was too old to load, so the player knows to update it.
function Content:Announce()
    for _, pack in ipairs(refused) do
        local title = tostring(pack.title):gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")
        DEFAULT_CHAT_FRAME:AddMessage(CHAT_TAG .. format(L.CONTENT_NEEDS_UPDATE, title))
    end
end

--- The packs this Spoken did not load for a feature it lacks.
function Content:Refused()
    return refused
end

--- For tests: forget every pack.
function Content:Reset()
    registered, waiting, refused = {}, {}, {}
end

local watcher = CreateFrame("Frame")
watcher:RegisterEvent("ADDON_LOADED")
watcher:SetScript("OnEvent", function(_, _, name)
    if name ~= AddonFolder then Content:OwnerLoaded(name) end
end)

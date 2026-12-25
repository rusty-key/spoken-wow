setfenv(1, SpokenEnv)

-- Content packs: a client's dungeons, bosses, quests, books and places as addons of their own, so
-- Retail's expansions ship and update apart from the player. Their format is docs/contributors/CONTENT-PACKS.md.
Content = {}

local FORMAT = "1"
local CHAT_TAG = "|cffffff00[|r|cffffd100Spoken|r|cffffff00]|r "

-- The kinds each section takes. A module applies its section to its own tables once its data files
-- have run (Spoken:ApplyContent), as each data file assigns its tables afresh.
local SECTIONS = {
    dungeons = { dungeons = true, worldBosses = true },
    bosses = { maps = true, creatures = true, stories = true, cameraGroups = true, cameraNudges = true },
    readables = { index = true, loose = true, pages = true, books = true, owners = true, places = true },
    places = { zones = true, subzones = true, pictures = true },
    quests = { quests = true, sorts = true, text = true, faces = true },
}

-- [section][kind] = every pack's table, merged.
local registered = {}
-- The packs this Spoken did not load because it lacks a feature they need: { title }.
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

--- Take a content pack's tables for `section`. Each kind a section does not have is said in the
--- developer's log and skipped, so a misspelt one is found while the pack is written. Returns
--- whether any kind was taken.
function Content:Register(section, data)
    local kinds = type(section) == "string" and SECTIONS[section]
    if not (kinds and type(data) == "table") then
        Developer:Log("content", "refused content for %s: no such section", tostring(section))
        return false
    end
    local took = false
    for kind, value in pairs(data) do
        if not kinds[kind] or type(value) ~= "table" then
            Developer:Log("content", "refused %s.%s: no such kind", section, tostring(kind))
        else
            took = true
            registered[section] = registered[section] or {}
            local kept = registered[section][kind]
            if kept then Merge(kept, value) else registered[section][kind] = value end
        end
    end
    return took
end

function Content:Get(section, kind)
    return registered[section] and registered[section][kind]
end

function Content:Apply(section, tables)
    for kind, into in pairs(tables) do
        local from = self:Get(section, kind)
        if from and type(into) == "table" then Merge(into, from) end
    end
end

--- Whether the data Spoken and its modules ship is this client's. It was made for the Classic
--- clients, so Retail has only what content packs bring.
function Content:HasBuiltin()
    return Version.Variant ~= "retail"
end

--- Empty each table given, a module's own data, on a client that data is not for. In place, as a
--- file may hold the table already. Call it before a pack's tables are applied, which it would
--- empty too. Returns whether the data was dropped.
function Content:DropBuiltin(...)
    if self:HasBuiltin() then return false end
    -- By count: a table a module lacks is a nil among the rest.
    for i = 1, select("#", ...) do
        local data = select(i, ...)
        if type(data) == "table" then wipe(data) end
    end
    return true
end

--- Whether this Spoken has every feature in a pack's X-Spoken-Needs ("content-packs, captions").
local function HasNeeds(needs)
    for feature in tostring(needs or ""):gmatch("[^,%s]+") do
        if not Spoken:Supports(feature) then return false end
    end
    return true
end

local function Metadata(addon, key)
    local read = (C_AddOns and C_AddOns.GetAddOnMetadata) or GetAddOnMetadata
    local value = read and read(addon, key)
    if value == "" then return nil end
    return value
end

--- Load every content pack installed. At Spoken's own load, before its modules, so their data is
--- there as their files run. A pack whose format this Spoken cannot read, or which needs a feature
--- it lacks, is not loaded: its tables would be misread, or read by code that is not there.
function Content:Load()
    if _G.SpokenDungeons then self:DropBuiltin(SpokenDungeons.dungeons, SpokenDungeons.worldBosses) end
    if not (GetNumAddOns and GetAddOnInfo) then return end
    for i = 1, GetNumAddOns() do
        if Metadata(i, "X-Spoken-Content") then
            local folder, title, _, loadable, reason = GetAddOnInfo(i)
            local format = Metadata(i, "X-Spoken-ContentFormat")
            -- Switched off, it is the player's choice, not a pack to tell them to update Spoken for.
            if not loadable and reason == "DISABLED" then
            elseif format ~= FORMAT then
                Developer:Log("content", "content pack %s skipped: format %s", folder, tostring(format))
            elseif not HasNeeds(Metadata(i, "X-Spoken-Needs")) then
                table.insert(refused, { title = title or folder })
            elseif not (IsAddOnLoaded and IsAddOnLoaded(folder)) then
                Languages:LoadPack(folder, "content")
            end
        end
    end
    -- Spoken's own dungeons are loaded by now; a module applies its own as it loads.
    if _G.SpokenDungeons then
        self:Apply("dungeons", { dungeons = SpokenDungeons.dungeons, worldBosses = SpokenDungeons.worldBosses })
    end
end

--- Name, in chat, each pack this Spoken was too old to load, so the player knows to update it.
function Content:Announce()
    for _, pack in ipairs(refused) do
        local title = tostring(pack.title):gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")
        DEFAULT_CHAT_FRAME:AddMessage(CHAT_TAG .. format(L.CONTENT_NEEDS_UPDATE, title))
    end
end

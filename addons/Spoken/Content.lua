setfenv(1, SpokenEnv)

-- Content packs: a client's dungeons, bosses, quests, books and places as addons of their own, so
-- Retail's expansions ship and update apart from the player. Their format is docs/contributors/CONTENT-PACKS.md.
Content = {}

local FORMAT = "1"
local CHAT_TAG = "|cffffff00[|r|cffffd100Spoken|r|cffffff00]|r "

-- The kinds each section takes. A module applies its section to its own tables once its data files
-- have run (Spoken:ApplyContent), as each data file assigns its tables afresh. How a voice pack's
-- content joins a kind: `depth`, how many levels of ids lead to an entry, 1 where it says none, as an
-- entry Spoken has is kept whole; `records`, the field naming each record of an entry that is a list,
-- so a new boss joins a dungeon's; `shared`, the kind holds no words, so it is taken whatever the
-- Text Language.
local SECTIONS = {
    dungeons = { dungeons = {}, worldBosses = {} },
    bosses = {
        maps = { records = "key", shared = true }, creatures = { depth = 2, shared = true }, stories = { depth = 2 },
        cameraGroups = { shared = true }, cameraNudges = { depth = 2, shared = true },
    },
    readables = { index = { depth = 3 }, loose = {}, pages = {}, books = {}, owners = { depth = 2 }, places = {} },
    places = { zones = {}, subzones = {}, pictures = {} },
    quests = { quests = {}, sorts = {}, text = {}, faces = { shared = true } },
}

-- [section][kind] = every pack's table, merged.
local registered = {}
-- [section] = { tables, onAdded, seen }: what the module last applied, and how many of the
-- SpokenPackContent entries it has been through.
local targets = {}
local origins = {}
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

function Content:Apply(section, tables, onAdded)
    for kind, into in pairs(tables) do
        local from = self:Get(section, kind)
        if from and type(into) == "table" then Merge(into, from) end
    end
    local before = targets[section]
    targets[section] = { tables = tables, onAdded = onAdded, seen = before and before.seen or 0 }
    self:TakePacks()
end

local function HasRecord(list, field, name)
    for _, record in ipairs(list) do
        if type(record) == "table" and record[field] == name then return true end
    end
    return false
end

--- `value` added at `into[id]` where `into` has nothing `depth` levels of ids down: an entry there is
--- never replaced or filled in, so a voice pack never retitles a book, or puts its words beside
--- another language's in one quest. Returns whether anything was added.
local function AddOnly(into, id, value, depth, records)
    local have = into[id]
    if have == nil then
        into[id] = value
        return true
    end
    if type(have) ~= "table" or type(value) ~= "table" then return false end
    local added = false
    if depth > 1 then
        for key, inner in pairs(value) do added = AddOnly(have, key, inner, depth - 1, records) or added end
    elseif records then
        for _, record in ipairs(value) do
            if type(record) == "table" and not HasRecord(have, records, record[records]) then
                table.insert(have, record)
                added = true
            end
        end
    end
    return added
end

local function Take(entry, into, reading)
    local section, added = entry.section, false
    for kind, from in pairs(type(entry.data) == "table" and entry.data or {}) do
        local options = SECTIONS[section][kind]
        if not (options and type(from) == "table" and type(into[kind]) == "table") then
            Developer:Log("content", "%s: refused %s.%s", tostring(entry.addon), section, tostring(kind))
        -- Words in any other language would be shown to a player reading this one.
        elseif entry.language ~= reading and not options.shared then
            Developer:Log("content", "%s: %s.%s skipped, in %s not %s", tostring(entry.addon),
                section, kind, tostring(entry.language), tostring(reading))
        else
            origins[section] = origins[section] or {}
            origins[section][kind] = origins[section][kind] or {}
            local byId = origins[section][kind]
            for id, value in pairs(from) do
                if AddOnly(into[kind], id, value, options.depth or 1, options.records) then
                    byId[id] = byId[id] or entry.addon
                    added = true
                end
            end
        end
    end
    return added
end

--- Voice packs load in no order against Spoken or its modules, so this runs as each module applies
--- and as each addon loads.
function Content:TakePacks()
    local entries = _G.SpokenPackContent
    -- An entry is gone through once, and only the words in the session's language are taken.
    if type(entries) ~= "table" or Texts:Open() then return end
    local grew = {}
    for section, target in pairs(targets) do
        for i = target.seen + 1, #entries do
            local entry = entries[i]
            if type(entry) == "table" and entry.section == section and Take(entry, target.tables, Texts:Reading()) then
                grew[section] = true
            end
        end
        target.seen = math.max(target.seen, #entries)
    end
    -- After every section is through, as a module may apply again from here.
    for section in pairs(grew) do
        local onAdded = targets[section].onAdded
        if onAdded then onAdded() end
    end
end

function Content:Origin(section, kind, id)
    return origins[section] and origins[section][kind] and origins[section][kind][id]
end

--- Whether the data Spoken and its modules ship, made for the Classic clients, is this client's.
function Content:HasBuiltin()
    return Version.Variant ~= "retail"
end

--- Empty a module's own data tables on a client they are not for, and return whether it did. In
--- place, as a file may hold the table already. Called after a pack's are applied, it empties those too.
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

local addonName, ns = ...

local Alternatives = { found = {} }
ns.QuestAlternatives = Alternatives

local BATCH = 200
local REPEATABLE = 1
local DAILY_OR_WEEKLY = 4096 + 32768
local provider, getCompleted, allowed, onChange, pending, active

local function Lookup(field, id)
    return provider[field](id)
end

local function Read(field, id)
    local ok, value = pcall(Lookup, field, id)
    if ok then return value, true end
    return nil, false
end

local function OneTime(id)
    local flags, flagsOK = Read("questFlags", id)
    local special, specialOK = Read("specialFlags", id)
    if not flagsOK or not specialOK then return false end
    if (flags ~= nil and type(flags) ~= "number") or (special ~= nil and type(special) ~= "number") then return false end
    return bit.band(flags or 0, DAILY_OR_WEEKLY) == 0 and bit.band(special or 0, REPEATABLE) == 0
end

local function Discover(id, completed, choices)
    local related = Read("exclusiveTo", id)
    if type(related) ~= "table" or not OneTime(id) then return end
    -- A one-way exclusion may describe a lockout after several otherwise valid quests.
    for _, other in ipairs(related) do
        if type(other) == "number" and other > 0 and other % 1 == 0
            and not completed[other] and not choices[other] and OneTime(other) then
            local races, racesOK = Read("requiredRaces", other)
            local classes, classesOK = Read("requiredClasses", other)
            local reverse = Read("exclusiveTo", other)
            if racesOK and classesOK and (races == nil or type(races) == "number")
                and (classes == nil or type(classes) == "number") and type(reverse) == "table"
                and allowed({ races = races, classes = classes }) then
                for _, from in ipairs(reverse) do
                    if from == id then
                        choices[other] = true
                        break
                    end
                end
            end
        end
    end
end

local function Scan()
    pending = false
    local completed, ids, choices = getCompleted(), {}, {}
    for id in pairs(completed) do ids[#ids + 1] = id end
    active = ids
    local position = 1
    local function Batch()
        if active ~= ids then return end
        local stop = math.min(position + BATCH - 1, #ids)
        for i = position, stop do Discover(ids[i], completed, choices) end
        position = stop + 1
        if position <= #ids then
            C_Timer.After(0.01, Batch)
            return
        end

        local changed = {}
        for id in pairs(Alternatives.found) do
            if not choices[id] then changed[id] = true end
        end
        for id in pairs(choices) do
            if not Alternatives.found[id] then changed[id] = true end
        end
        Alternatives.found, active = choices, nil
        if next(changed) then onChange(changed) end
    end
    Batch()
end

function Alternatives.Schedule()
    if not provider or pending then return end
    active, pending = nil, true
    C_Timer.After(0, Scan)
end

function Alternatives.Start(completed, filter, callback)
    local ok, library = pcall(GetLibQuestieDB, 6, addonName)
    if not ok or type(library) ~= "table" or type(library.Quest) ~= "table" then return end
    provider, getCompleted, allowed, onChange = library.Quest, completed, filter, callback
    if library.RegisterCorrectionsChangedCallback then
        pcall(library.RegisterCorrectionsChangedCallback, addonName, function(types)
            if type(types) == "table" and types.Quest then Alternatives.Schedule() end
        end)
    end
    Alternatives.Schedule()
end

function Alternatives.Title(id)
    if not provider then return end
    local name = Read("name", id)
    if type(name) == "string" and name ~= "" then return name end
end

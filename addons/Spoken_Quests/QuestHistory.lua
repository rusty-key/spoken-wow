local addonName, ns = ...

local History = {}
ns.QuestHistory = History

local BATCH = 200
local changed, running, rescan, pending, requestedLegacy, checkedKnown
local catalog, onChange, provider, allowsAlternative, rebuilding

local function Call(api, ...)
    if api then
        local ok, result = pcall(api, ...)
        if ok then return result end
    end
end

local function ValidID(id)
    return type(id) == "number" and id > 0 and id < math.huge and id % 1 == 0
end

local function OneTime(quests, id)
    local resetFlags = 4096 + 32768 + 65536 -- Daily, weekly and monthly.
    return bit.band(quests.specialFlags(id) or 0, 1) == 0
        and bit.band(quests.questFlags(id) or 0, resetFlags) == 0
end

local function DiscoverAlternatives(id, choices)
    local related = provider.exclusiveTo(id)
    if not related or not OneTime(provider, id) then return end
    -- A one-way exclusion can be a lockout. Only reciprocal choices open both ways.
    for _, other in ipairs(related) do
        if other ~= id and ValidID(other) and not choices[other]
            and OneTime(provider, other) and allowsAlternative(other, provider) then
            for _, reverse in ipairs(provider.exclusiveTo(other) or {}) do
                if reverse == id then
                    choices[other] = true
                    if choices == History.alternatives then changed[other] = true end
                    break
                end
            end
        end
    end
end

local function Record(id)
    if not ValidID(id) or History.completed[id] then return end
    History.completed[id] = true
    changed[id] = true
    if rebuilding then
        rebuilding[#rebuilding + 1] = id
    elseif provider then
        DiscoverAlternatives(id, History.alternatives)
    end
end

local function Notify()
    if not next(changed) then return end
    local ids = changed
    changed = {}
    onChange(ids)
end

local function ReadChoices()
    local ids, choices = {}, {}
    rebuilding = ids
    for id in pairs(History.completed) do ids[#ids + 1] = id end
    local position = 1
    local function Batch()
        if rebuilding ~= ids then return end
        local stop = math.min(position + BATCH - 1, #ids)
        for i = position, stop do DiscoverAlternatives(ids[i], choices) end
        position = stop + 1
        if position <= #ids then
            C_Timer.After(0.01, Batch)
            return
        end
        -- Keep the previous choices visible until the entire replacement is ready.
        for id in pairs(History.alternatives) do
            if not choices[id] then changed[id] = true end
        end
        for id in pairs(choices) do
            if not History.alternatives[id] then changed[id] = true end
        end
        History.alternatives, rebuilding = choices, nil
        Notify()
    end
    Batch()
end

function History.Start(saved, quests, allowed, callback)
    History.completed, History.alternatives = saved, {}
    catalog, changed, onChange, allowsAlternative = quests, {}, callback, allowed
    local library = Call(GetLibQuestieDB, 6, addonName)
    provider = library and library.Quest
    if not provider then return end
    if library.RegisterCorrectionsChangedCallback then
        local queued
        library.RegisterCorrectionsChangedCallback(addonName, function(types)
            if not types.Quest or queued then return end
            queued = true
            C_Timer.After(0, function()
                queued = false
                ReadChoices()
            end)
        end)
    end
    if next(saved) then ReadChoices() end
end

function History.TurnedIn(id)
    Record(id)
    Notify()
end

local function Snapshot()
    local ids = Call(C_QuestLog and C_QuestLog.GetAllCompletedQuestIDs)
    if type(ids) == "table" and next(ids) then return ids, true end
    if GetQuestsCompleted then
        local supplied = {}
        local done = Call(GetQuestsCompleted, supplied)
        if type(done) == "table" then return done, false end
        if next(supplied) then return supplied, false end
    end
    if type(ids) == "table" then return ids, true end
end

function History.IsCompleted(id)
    if History.completed[id] then return true end
    local flagged = (C_QuestLog and C_QuestLog.IsQuestFlaggedCompleted) or IsQuestFlaggedCompleted
    if flagged then return Call(flagged, id) == true end
    local supplied = {}
    local done = Call(GetQuestsCompleted, supplied)
    return (type(done) == "table" and done[id] or supplied[id]) == true
end

function History.Title(id)
    return provider and provider.name and provider.name(id)
end

local function Scan()
    pending = false
    if running then
        rescan = true
        return
    end
    local source, array = Snapshot()
    local flag
    if not source and not checkedKnown then
        flag = (C_QuestLog and C_QuestLog.IsQuestFlaggedCompleted) or IsQuestFlaggedCompleted
        if flag then
            source, checkedKnown = catalog, true
        end
    end
    if not source then return end
    running = true
    local position
    local function Batch()
        for _ = 1, BATCH do
            local key, value = next(source, position)
            if key == nil then
                running = false
                Notify()
                if rescan then
                    rescan = false
                    History.Schedule()
                end
                return
            end
            position = key
            if array then
                Record(value)
            elseif flag then
                if not History.completed[key] and Call(flag, key) == true then Record(key) end
            elseif value == true or value == 1 then
                Record(key)
            end
        end
        C_Timer.After(0.01, Batch)
    end
    Batch()
end

function History.Schedule(delay)
    if pending then return end
    pending = true
    C_Timer.After(delay or 1, Scan)
end

function History.EnterWorld()
    if not (C_QuestLog and C_QuestLog.GetAllCompletedQuestIDs) and not requestedLegacy and QueryQuestsCompleted then
        requestedLegacy = true
        Call(QueryQuestsCompleted)
    end
    if not pending then Scan() end
    -- The first snapshot can be empty while the server is sending quest flags.
    C_Timer.After(3, History.Schedule)
end

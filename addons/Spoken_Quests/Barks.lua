setfenv(1, VoiceOver)

-- NPC barks (Audio.Barks, on with a pack that carries them): the game's own greeting, farewell
-- and pissed clips are muted, and an NPC says ours at the same moments, so one voice runs from
-- the click to the goodbye. As in the game, one bark plays at a time: one that would start while
-- another plays is dropped, so a window shut at once says only its greeting. Spoken's line waits
-- for the greeting, whose length is known.
Barks = {}

-- Windows an NPC greets with, and the ones whose closing ends a visit.
local OPEN_EVENTS = { "GOSSIP_SHOW", "QUEST_GREETING", "QUEST_DETAIL", "MERCHANT_SHOW", "TRAINER_SHOW",
    "BANKFRAME_OPENED", "TAXIMAP_OPENED" }
local CLOSE_EVENTS = { "GOSSIP_CLOSED", "QUEST_FINISHED", "MERCHANT_CLOSED", "TRAINER_CLOSED",
    "BANKFRAME_CLOSED", "TAXIMAP_CLOSED" }
local WINDOWS = { "GossipFrame", "QuestFrame", "MerchantFrame", "ClassTrainerFrame", "BankFrame", "TaxiFrame",
    "DUIQuestFrame", "ImmersionFrame" }
-- The game is annoyed by the third visit to one NPC in a short while.
local PISSED_VISITS, PISSED_WINDOW = 3, 10
-- A window opening as another closes (gossip turning into a quest) is still one visit.
local CLOSE_GRACE = 0.1

local muted = {}         -- the game's files this addon muted, to give back
local visit              -- the NPC whose windows are open
local opened = 0         -- windows opened, to tell a closing visit from one window following another
local visits = {}        -- recent visit start times per NPC, for the pissed count
local busyUntil = 0      -- a bark plays until then
local greetingUntil = 0  -- Spoken's lines wait until then

--- The pack whose bark tables are used: the first that carries them.
function Barks:Module()
    for _, module in DataModules:GetModules() do
        if module.BarkPoolsByType then
            return module
        end
    end
end

function Barks:IsAvailable()
    return MuteSoundFile ~= nil and self:Module() ~= nil
end

function Barks:IsOn()
    return Addon.db and Addon.db.profile.Audio.Barks ~= false and self:IsAvailable()
end

--- Mutes the game's clips the pack voices, or gives them back when barks are off.
function Barks:Apply()
    local module = self:IsOn() and self:Module()
    if module then
        for _, file in ipairs(module.BarkMuteFiles or {}) do
            if not muted[file] and pcall(MuteSoundFile, file) then
                muted[file] = true
            end
        end
    else
        for file in pairs(muted) do
            if UnmuteSoundFile then pcall(UnmuteSoundFile, file) end
            muted[file] = nil
        end
    end
end

function Barks:IsWaiting()
    return GetTime() < greetingUntil
end

--- Which of `count` lines to say; a seam for tests.
function Barks.Random(count)
    return math.random(count)
end

--- The NPC type a GUID speaks as: the pack's own answer, else its model's race and gender with
--- that race-gender's default flavor. Nil for an NPC the pack does not voice.
local function TypeOf(module, guid)
    local id = guid and Utils:GetCreatureIDFromGUID(guid)
    if not id then
        return nil
    end
    local known = module.BarkTypeByNPCID and module.BarkTypeByNPCID[id]
    if known and module.BarkPoolsByType[known] then
        return known
    end
    -- Not in the pack: the site learns its body from the contribution log.
    if not known and Contribute and Contribute.SeeSpeaker then
        Contribute:SeeSpeaker()
    end
    local body = Utils:GetBodyForGUID(guid)
    local flavor = body and module.BarkDefaultFlavor and module.BarkDefaultFlavor[body]
    local guess = flavor and body .. "-" .. flavor
    return guess and module.BarkPoolsByType[guess] and guess or nil
end

local function Retry()
    for _, source in ipairs({ Player.source, Player.gossipSource, Player.chatterSource }) do
        if source and source.Retry then source:Retry() end
    end
end

--- Says one of the NPC's `kinds` lines, unless a bark is already playing. Returns its length.
local function Say(guid, kinds)
    if GetTime() < busyUntil or not Barks:IsOn() then
        return nil
    end
    local module = Barks:Module()
    local pools = module.BarkPoolsByType[TypeOf(module, guid) or ""]
    if not pools then
        return nil
    end
    local choices = {}
    for _, kind in ipairs(kinds) do
        for _, file in ipairs(pools[kind] or {}) do
            choices[#choices + 1] = file
        end
    end
    if #choices == 0 then
        return nil
    end
    local file = choices[Barks.Random(#choices)]
    local length = module.SoundLengthLookupByFileName and module.SoundLengthLookupByFileName[file]
    if not length then
        return nil
    end
    local path = format([[Interface\AddOns\%s\%s]], module.METADATA and module.METADATA.AddonName or "",
        module:GetSoundPath(file, Enums.SoundEvent.NPCBark))
    -- Not on Dialog: Spoken silences that channel as an NPC's window opens, which would take ours too.
    local channel = Player.source and Player.source:GetChannel() or "Master"
    if not PlaySoundFile(path, channel) then
        return nil
    end
    busyUntil = GetTime() + length
    return length
end

local function Opened(event)
    opened = opened + 1
    local guid = Utils:GetNPCGUID()
    if not guid or visit == guid then
        return
    end
    visit = guid
    local now, recent = GetTime(), {}
    for _, at in ipairs(visits[guid] or {}) do
        if now - at < PISSED_WINDOW then recent[#recent + 1] = at end
    end
    recent[#recent + 1] = now
    visits[guid] = recent
    local kinds = #recent >= PISSED_VISITS and { "pissed" }
        or event == "MERCHANT_SHOW" and { "greeting", "shop" } or { "greeting" }
    local length = Say(guid, kinds)
    if length and kinds[1] ~= "pissed" then
        greetingUntil = now + length
        Addon:ScheduleTimer(Retry, length)
    end
end

local function Closed()
    local before, guid = opened, visit
    Addon:ScheduleTimer(function()
        if opened ~= before or visit ~= guid then
            return
        end
        for _, name in ipairs(WINDOWS) do
            local frame = _G[name]
            if frame and frame.IsVisible and frame:IsVisible() then
                return
            end
        end
        visit = nil
        Say(guid, { "farewell" })
    end, CLOSE_GRACE)
end

function Barks:Setup()
    if self.ready or not Player.source then
        return
    end
    self.ready = true
    for _, source in ipairs({ Player.source, Player.gossipSource, Player.chatterSource }) do
        source:AddGate(function()
            if Barks:IsWaiting() then
                return L.QUEUE_HELD_GREETING
            end
        end)
    end
    local frame = CreateFrame("Frame")
    for _, event in ipairs(OPEN_EVENTS) do pcall(frame.RegisterEvent, frame, event) end
    for _, event in ipairs(CLOSE_EVENTS) do pcall(frame.RegisterEvent, frame, event) end
    frame:SetScript("OnEvent", function(_, event)
        if event:find("CLOSED$") or event == "QUEST_FINISHED" then
            Closed()
        else
            Opened(event)
        end
    end)
    -- Packs load after login; the mutes follow them.
    Spoken:RegisterCallback("VOICE_PACKS_LOADED", function() Barks:Apply() end)
    self:Apply()
end

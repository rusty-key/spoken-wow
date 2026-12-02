setfenv(1, VoiceOver)

-- NPC barks (Audio.Barks, on with a pack that carries them): the game's own greeting, farewell
-- and pissed clips are muted, and an NPC says ours at the same moments, so one voice runs from
-- the click to the goodbye. As in the game, one bark plays at a time: one that would start while
-- another plays is dropped, so a window shut at once says only its greeting. Ours follows
-- Spoken's rule for the game's greeting: cut where Spoken reads the window, unless the player
-- turned on NPC Voice Before Reading, when Spoken's line waits for it instead.
Barks = {}

-- Every window the game greets with, and the events that close them.
local OPEN_EVENTS = { "GOSSIP_SHOW", "QUEST_GREETING", "QUEST_DETAIL", "QUEST_PROGRESS", "QUEST_COMPLETE",
    "MERCHANT_SHOW", "TRAINER_SHOW", "BANKFRAME_OPENED", "TAXIMAP_OPENED", "AUCTION_HOUSE_SHOW",
    "PET_STABLE_SHOW", "CONFIRM_BINDER", "PETITION_VENDOR_SHOW", "OPEN_TABARD_FRAME" }
local CLOSE_EVENTS = { "GOSSIP_CLOSED", "QUEST_FINISHED", "MERCHANT_CLOSED", "TRAINER_CLOSED",
    "BANKFRAME_CLOSED", "TAXIMAP_CLOSED", "AUCTION_HOUSE_CLOSED", "PET_STABLE_CLOSED",
    "PETITION_VENDOR_CLOSED", "CLOSE_TABARD_FRAME" }
local IS_CLOSE = {}
for _, event in ipairs(CLOSE_EVENTS) do IS_CLOSE[event] = true end
local WINDOWS = { "GossipFrame", "QuestFrame", "MerchantFrame", "ClassTrainerFrame", "BankFrame", "TaxiFrame",
    "AuctionFrame", "PetStableFrame", "PetitionFrame", "TabardFrame", "DUIQuestFrame", "ImmersionFrame" }
-- The game is annoyed by the third visit to one NPC in a short while.
local PISSED_VISITS, PISSED_WINDOW = 3, 10
-- The game greets as an NPC is selected; a window it opens within this long is the same greeting.
local SELECT_GRACE = 3
-- An addon's sound has no position, so it is as loud from across the street as up close. A pack
-- carries quieter copies (BarkLevels); the client tells an addon only whether a unit is within
-- about 10 yards (check 3) or 28 (check 4), so those pick the copy.
local NEAR_CHECK, MID_CHECK = 3, 4
-- After the last window hides, how long the NPC may open another and still be the same visit: a
-- quest accepted or turned in closes its window, and the next one comes back from the server.
local REVISIT_GRACE = 0.5
-- How often a closing visit looks again for windows still on screen (a dialog addon fades out),
-- and how long before it stops looking.
local POLL, POLL_LIMIT = 0.1, 5

local muted = {}         -- the game's files this addon muted, to give back
local visit              -- the NPC whose windows are open
local closing            -- the close being waited out, until a window opens or it ends the visit
local pending            -- a visit waiting for its NPC's model before it can greet
local visits = {}        -- recent visit start times per NPC, for the pissed count
local greetedAt = {}     -- when each NPC last greeted on being selected
local busyUntil = 0      -- a bark plays until then
local playing            -- the playing bark's sound handle
local greetingUntil = 0  -- Spoken's lines wait until then

--- The pack whose bark tables are used: the first that carries them, in the voice language. A
--- pack in another language would replace the game's own greetings in the client's language.
function Barks:Module()
    local wanted = Language:GetVoiceLanguage()
    for _, module in DataModules:GetModules() do
        local language = module.METADATA and module.METADATA.Language or "enUS"
        if module.BarkPoolsBySet and language == wanted then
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
        for _, file in ipairs(module.BarkMuteFiles) do
            if not muted[file] and pcall(MuteSoundFile, file) then
                muted[file] = true
            end
        end
    elseif UnmuteSoundFile then
        -- A mute outlives /reload while this table does not, so every pack's list is given back,
        -- whatever its language: a pack no longer in the voice language may have muted them.
        for _, pack in DataModules:GetModules() do
            for _, file in ipairs(pack.BarkMuteFiles or {}) do
                pcall(UnmuteSoundFile, file)
            end
        end
        for file in pairs(muted) do
            pcall(UnmuteSoundFile, file)
        end
        muted = {}
    end
end

function Barks:IsWaiting()
    return GetTime() < greetingUntil
end

--- A creature's pools by its own set or its type, and whether the pack names it at all. A named
--- NPC whose own set is not muted has nil pools: its voice stays the game's.
local function KnownPools(module, id)
    local set = module.BarkSetByNPCID[id]
    if set then
        return module.BarkPoolsBySet[set], true
    end
    local known = module.BarkTypeByNPCID[id]
    if known then
        return module.BarkPoolsByType[known], true
    end
    return nil, false
end

--- Whether a creature's barks depend on its model, which then has to be loaded before it greets.
function Barks:NeedsModel(id)
    local module = self:IsOn() and self:Module()
    return module and not select(2, KnownPools(module, id)) or false
end

--- Which of `count` lines to say; a seam for tests.
function Barks.Random(count)
    return math.random(count)
end

--- The pools an NPC plays from, or nil where the game's own voice stays. False while its model,
--- which decides, is still loading.
local function PoolsOf(module, guid)
    local id = guid and Utils:GetCreatureIDFromGUID(guid)
    if not id then
        return nil
    end
    -- Only a muted set has pools: an NPC with a voice of its own keeps it.
    local pools, named = KnownPools(module, id)
    if named then
        return pools
    end
    -- Not in the pack: the site learns its body from the contribution log.
    if Contribute and Contribute.SeeSpeaker then
        Contribute:SeeSpeaker()
    end
    local body = Utils:GetBodyForGUID(guid)
    if not body then
        -- Never asked for, or on its way: worth waiting for. A model that came back empty is not.
        if NPCModel and not NPCModel:HasAnswered(guid) then
            return false
        end
        return nil
    end
    local flavor = module.BarkDefaultFlavor[body]
    return flavor and module.BarkPoolsByType[body .. "-" .. flavor] or nil
end

-- The sources whose lines wait for a greeting: quests, gossip and NPC chat.
local function Sources()
    return { Player.source, Player.gossipSource, Player.chatterSource }
end

local function Retry()
    for _, source in ipairs(Sources()) do
        if source and source.Retry then source:Retry() end
    end
end

--- Says one of the NPC's `kinds` lines, unless a bark is already playing. Returns its length, or
--- false while the NPC's model is still loading.
local function Within(unit, check)
    local ok, inside = pcall(CheckInteractDistance or error, unit, check)
    return not ok or inside
end

--- The quieter copy for an NPC at `unit`'s distance, or nil for full volume.
local function LevelOf(module, unit)
    if not unit or Within(unit, NEAR_CHECK) then
        return nil
    end
    local wanted = Within(unit, MID_CHECK) and "mid" or "far"
    for _, level in ipairs(module.BarkLevels or {}) do
        if level == wanted then
            return level
        end
    end
end

--- `unit` is where the NPC stands, for its distance; nil plays at full volume.
local function Say(guid, kinds, unit)
    local module = GetTime() >= busyUntil and Barks:IsOn() and Barks:Module()
    if not module then
        return nil
    end
    local pools = PoolsOf(module, guid)
    if not pools then
        return pools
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
    local level = LevelOf(module, unit)
    if level then
        path = path:gsub("([\\/])barks([\\/])", "%1barks-" .. level .. "%2", 1)
    end
    -- Not on Dialog: Spoken silences that channel as an NPC's window opens, which would take ours too.
    local channel = Player.source and Player.source:GetChannel() or "Master"
    local willPlay, handle = PlaySoundFile(path, channel)
    if not willPlay then
        return nil
    end
    playing = handle
    busyUntil = GetTime() + length
    return length
end

local function Greet(guid, kinds, unit)
    local length = Say(guid, kinds, unit)
    if length == false then
        pending = { guid = guid, kinds = kinds, unit = unit }
        NPCModel:Prime(guid, "npc")
    elseif length and kinds[1] ~= "pissed" then
        greetingUntil = GetTime() + length
        Addon:ScheduleTimer(Retry, length)
    end
end

--- A visit or a selection of the NPC: greets, or grumbles on the third in a short while.
local function Approach(guid, shop, unit)
    local now, recent = GetTime(), {}
    for _, at in ipairs(visits[guid] or {}) do
        if now - at < PISSED_WINDOW then recent[#recent + 1] = at end
    end
    recent[#recent + 1] = now
    visits[guid] = recent
    pending = nil
    -- The shopkeeper's lines are in a shopkeeper's set already; `shop` is for one known by type.
    Greet(guid, #recent >= PISSED_VISITS and { "pissed" } or shop and { "greeting", "shop" } or { "greeting" }, unit)
end

local function Opened(event)
    local guid = Utils:GetNPCGUID()
    if not guid then
        return
    end
    -- Another window of the visit, or the NPC's next one coming back from the server.
    closing = nil
    if visit == guid then
        return
    end
    visit = guid
    -- Selected a moment ago, it has greeted already.
    if greetedAt[guid] and GetTime() - greetedAt[guid] < SELECT_GRACE then
        return
    end
    -- Spoken silences the game's greeting where it is about to read the window, unless the
    -- player asked to hear the NPC first; ours is that greeting, so it stays unsaid too. Asked a
    -- frame later: Spoken decides in its own handler for the same event, which may run after this.
    Addon:ScheduleTimer(function()
        if visit ~= guid or not GreetingFirst:IsOn() and Spoken.IsMutingGameDialogueAhead
            and Spoken:IsMutingGameDialogueAhead() then
            return
        end
        Approach(guid, event == "MERCHANT_SHOW", "npc")
    end, 0)
end

local function Selected()
    local guid = NotSecret(UnitGUID("target"))
    if not (guid and Utils:GetCreatureIDFromGUID(guid)) or UnitIsPlayer("target") or UnitCanAttack("player", "target") then
        return
    end
    if visit == guid then
        return
    end
    greetedAt[guid] = GetTime()
    Approach(guid, false, "target")
end

local function AnyWindowShown()
    for _, name in ipairs(WINDOWS) do
        local frame = _G[name]
        if frame and frame.IsVisible and frame:IsVisible() then
            return true
        end
    end
    return false
end

local function Closed()
    local token, started = {}, GetTime()
    closing = token
    local function Settle()
        if closing ~= token then
            return
        end
        if AnyWindowShown() and GetTime() - started < POLL_LIMIT then
            return Addon:ScheduleTimer(Settle, POLL)
        end
        Addon:ScheduleTimer(function()
            if closing ~= token or AnyWindowShown() then
                return
            end
            closing, pending = nil, nil
            local guid = visit
            visit = nil
            if guid then Say(guid, { "farewell" }) end
        end, REVISIT_GRACE)
    end
    Addon:ScheduleTimer(Settle, POLL)
end

function Barks:Setup()
    if self.ready or not Player.source then
        return
    end
    self.ready = true
    for _, source in ipairs(Sources()) do
        source:AddGate(function()
            if GreetingFirst:IsOn() and Barks:IsWaiting() then
                return L.QUEUE_HELD_GREETING
            end
        end)
    end
    -- A greeting that waited for the NPC's model says itself once the model is in.
    table.insert(NPCModel.onLoaded, function(guid)
        if pending and pending.guid == guid then
            local kinds, unit = pending.kinds, pending.unit
            pending = nil
            Greet(guid, kinds, unit)
        end
    end)
    local frame = CreateFrame("Frame")
    for _, event in ipairs(OPEN_EVENTS) do pcall(frame.RegisterEvent, frame, event) end
    for _, event in ipairs(CLOSE_EVENTS) do pcall(frame.RegisterEvent, frame, event) end
    pcall(frame.RegisterEvent, frame, "PLAYER_TARGET_CHANGED")
    frame:SetScript("OnEvent", function(_, event)
        if event == "PLAYER_TARGET_CHANGED" then
            Selected()
        elseif IS_CLOSE[event] then
            Closed()
        else
            Opened(event)
        end
    end)
    -- Packs load after login; the mutes follow them.
    Spoken:RegisterCallback("VOICE_PACKS_LOADED", function() Barks:Apply() end)
    -- A quest or gossip line silences the game's NPC voice as it starts, where Spoken mutes game
    -- dialogue and the player did not ask to hear the NPC first; a bark playing then goes with it.
    Spoken:RegisterCallback("CLIP_STARTED", function(clip)
        local event = clip and clip.event
        local line = event and (Enums.SoundEvent:IsQuestEvent(event) or Enums.SoundEvent:IsGossipEvent(event))
        local muting = SpokenEnv and SpokenEnv.Addon and SpokenEnv.Addon.db
            and SpokenEnv.Addon.db.profile.Audio.AutoToggleDialog
        if line and muting and not GreetingFirst:IsOn() and playing and GetTime() < busyUntil then
            pcall(StopSound, playing, 300)
            playing, busyUntil, greetingUntil = nil, 0, 0
        end
    end)
    self:Apply()
end

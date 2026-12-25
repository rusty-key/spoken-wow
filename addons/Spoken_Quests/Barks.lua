setfenv(1, VoiceOver)

-- NPC barks (Audio.Barks, with a pack that carries them): the game's own greeting, farewell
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
local applied            -- the pack whose mutes are in place
local visit              -- the NPC whose windows are open
local closing            -- the close being waited out, until a window opens or it ends the visit
local pending            -- a visit waiting for its NPC's model before it can greet
local visits = {}        -- recent visit start times per NPC, for the pissed count
local greetedAt = {}     -- when each NPC last greeted on being selected
local busyUntil = 0      -- a bark plays until then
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

--- The pack barks play from, or nil while they or Gossip are off, or no pack carries them.
function Barks:Active()
    if MuteSoundFile and Addon.db and Addon.db.profile.Audio.Barks == true and Addon:IsPartOn("gossip") then
        return self:Module()
    end
end

function Barks:IsOn()
    return self:Active() ~= nil
end

--- Mutes the game's clips the pack voices, or gives them back when barks are off.
function Barks:Apply()
    local module = self:Active()
    applied = module
    if module then
        local wanted = {}
        for _, file in ipairs(module.BarkMuteFiles) do
            wanted[file] = true
            if not muted[file] and pcall(MuteSoundFile, file) then
                muted[file] = true
            end
        end
        -- Another pack's mutes, from before the voice language changed.
        for file in pairs(muted) do
            if not wanted[file] then
                pcall(UnmuteSoundFile, file)
                muted[file] = nil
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

--- Whether the unit is a creature the game greets the player with: not a player, a foe, a
--- corpse or the player's own summon. A client that hides the answer in combat gets no greeting.
local function Greets(unit)
    return NotSecret(UnitIsPlayer(unit)) == false and NotSecret(UnitCanAttack("player", unit)) == false
        and NotSecret(UnitIsDead(unit)) == false and NotSecret(UnitPlayerControlled(unit)) == false
end

--- Whether a creature's barks depend on its model, which then has to be loaded before it greets.
--- `unit`, when given, leaves out a creature that never greets, so mobs passed over are not loaded.
function Barks:NeedsModel(id, unit)
    local module = self:Active()
    if not module or (unit and not Greets(unit)) then
        return false
    end
    return not select(2, KnownPools(module, id))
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

--- Says one of the NPC's `kinds` lines, unless a bark is already playing. Returns its length, or
--- false while the NPC's model is still loading. `unit` is where the NPC stands, for its
--- distance; nil plays at full volume.
local function Say(guid, kinds, unit)
    local module = GetTime() >= busyUntil and Barks:Active()
    -- Unheard, it would still hold Spoken's lines for its length.
    if not module or SpokenEnv.SoundUtils:WhyInaudible("Dialog") then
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
    -- On Dialog, as the game's own: Spoken switches that channel off while it reads, so a bark
    -- is cut or never starts there, just as the clip it replaces would be.
    if not PlaySoundFile(path, "Dialog") then
        return nil
    end
    busyUntil = GetTime() + length
    return length
end

local function Greet(guid, kinds, unit)
    local length = Say(guid, kinds, unit)
    if length == false then
        pending = { guid = guid, kinds = kinds, unit = unit }
        NPCModel:Prime(guid, unit or "npc")
    elseif length and kinds[1] ~= "pissed" then
        greetingUntil = GetTime() + length
        Addon:ScheduleTimer(Retry, length)
    end
end

--- Counts a visit or a selection of the NPC, and returns how many in a short while.
local function Count(guid)
    local now, recent = GetTime(), {}
    for _, at in ipairs(visits[guid] or {}) do
        if now - at < PISSED_WINDOW then recent[#recent + 1] = at end
    end
    recent[#recent + 1] = now
    visits[guid] = recent
    return #recent
end

--- A visit or a selection of the NPC: greets, or grumbles on the third in a short while.
local function Approach(guid, shop, unit)
    local count = Count(guid)
    pending = nil
    -- The shopkeeper's lines are in a shopkeeper's set already; `shop` is for one known by type.
    Greet(guid, count >= PISSED_VISITS and { "pissed" } or shop and { "greeting", "shop" } or { "greeting" }, unit)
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
        if visit ~= guid then
            return
        end
        -- Unheard, it is still a visit: the game counts it towards the NPC's annoyance.
        if not GreetingFirst:IsOn() and Spoken.IsMutingGameDialogueAhead and Spoken:IsMutingGameDialogueAhead() then
            Count(guid)
            return
        end
        Approach(guid, event == "MERCHANT_SHOW", "npc")
    end, 0)
end

local function Selected()
    local guid = NotSecret(UnitGUID("target"))
    if not (guid and Utils:GetCreatureIDFromGUID(guid)) or not Greets("target") then
        return
    end
    -- The game's greeting fades out by about 45 yards, and the client tells an addon nothing past
    -- 28: one selected from farther stays unsaid rather than heard across a city.
    if not Within("target", MID_CHECK) then
        return
    end
    if visit == guid then
        return
    end
    greetedAt[guid] = GetTime()
    Approach(guid, false, "target")
end

--- A click in the world. Clicking the NPC already selected changes no target, and the game greets
--- on it all the same.
local function Clicked()
    local guid = NotSecret(UnitGUID("mouseover"))
    if not guid or guid ~= NotSecret(UnitGUID("target")) then
        return
    end
    -- After Spoken's own handler for the click, which may silence the greeting ahead of a window
    -- it will read: the window then counts the visit, as an unheard greeting.
    Addon:ScheduleTimer(function()
        if not GreetingFirst:IsOn() and Spoken.IsMutingGameDialogueAhead and Spoken:IsMutingGameDialogueAhead() then
            return
        end
        Selected()
    end, 0)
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
            -- A window mostly closes as the player walks off; the NPC is still their target then.
            if guid then Say(guid, { "farewell" }, NotSecret(UnitGUID("target")) == guid and "target" or nil) end
        end, REVISIT_GRACE)
    end
    Addon:ScheduleTimer(Settle, POLL)
end

function Barks:Setup()
    if self.ready or not Player.source then
        return
    end
    self.ready = true
    if Spoken.SuggestOption then
        Spoken:SuggestOption("barks", {
            title = L.OPT_BARKS,
            text = L.BARKS_OFFER_TEXT,
            accept = L.BARKS_OFFER_ACCEPT,
            decline = L.BARKS_OFFER_DECLINE,
            isAvailable = function() return Barks:IsAvailable() and Addon:IsPartOn("gossip") end,
            isOn = function() return Addon.db.profile.Audio.Barks == true end,
            set = function(on)
                Addon.db.profile.Audio.Barks = on
                Barks:Apply()
            end,
        })
    end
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
    WorldFrame:HookScript("OnMouseDown", Clicked)
    frame:SetScript("OnEvent", function(_, event)
        -- No event tells of a change of voice language; the next NPC brings the mutes in line.
        if Barks:Active() ~= applied then
            Barks:Apply()
        end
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
    Spoken:RegisterCallback("PART_SWITCHED", function(part)
        if part == "gossip" then Barks:Apply() end
    end)
    -- A line that switches Dialog off cuts the bark; what waited on its length need not.
    Spoken:RegisterCallback("CLIP_STARTED", function()
        if GetTime() < busyUntil and SpokenEnv.SoundUtils:IsMutedByPlayer("Dialog") then
            busyUntil, greetingUntil = 0, 0
            Retry()
        end
    end)
    self:Apply()
end

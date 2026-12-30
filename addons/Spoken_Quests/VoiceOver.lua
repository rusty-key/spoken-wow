setfenv(1, VoiceOver)

---@class Addon : AceAddon, AceAddon-3.0, AceEvent-3.0, AceTimer-3.0
---@field db VoiceOverConfig|AceDBObject-3.0
local AceAddon = LibStub("AceAddon-3.0")

-- Upstream's players, oldest first: the AceAddon name each registers under, and the folder it
-- installs into. This project's own old folders are found by Spoken (Core.lua, OLD_FOLDERS).
local SUPERSEDED_PLAYERS = {
    { name = "VoiceOver", folder = "AI_VoiceOver" },
    { name = "VoiceOverContinued", folder = "AI_VoiceOver_Continued" },
}

-- The folders of the players that actually registered. Two players handle the same events and
-- queue the same line, so each is stopped here for this session and its folder disabled for
-- the next login further down; loading two also used to cause a duplicate AceAddon error.
--
-- Registering is what makes a folder a duplicate, rather than merely existing: a folder that
-- registered nothing is an old install already switched off.
local supersededFolders = {}
for _, player in ipairs(SUPERSEDED_PLAYERS) do
    local supersededAddon = AceAddon:GetAddon(player.name, true)
    if supersededAddon then
        if supersededAddon.Disable then
            supersededAddon:Disable()
        end
        table.insert(supersededFolders, player.folder)
    end
end
Addon = AceAddon:NewAddon("SpokenQuests", "AceEvent-3.0", "AceTimer-3.0")

local AUTO_POLL_INTERVAL = 0.1
local QUEST_ACCEPT_GRACE = 0.5

-- Store original function before EQL3 (Extended Quest Log 3) overrides it and starts prepending quest level
local GetTitleText = GetTitleText

-- The open quest's title, or "" where there is none or the game hides it from addons (in
-- instances on the Forever client): it keys tables, which take no nil.
local function QuestTitle()
    return GetTitleText and NotSecret(GetTitleText()) or ""
end

local function IsFrameVisible(frame)
    if not frame then
        return false
    elseif frame.IsVisible then
        return frame:IsVisible()
    end
    return frame:IsShown()
end

-- The last quest event the client fired, and the only way to tell an offer from a turn-in
-- when Blizzard's quest panels never appear. An addon that replaces the quest frame -
-- DialogueUI calls QuestFrame:UnregisterAllEvents() - leaves every panel hidden while the
-- player is in a dialog, so classifying by panel alone read every interaction as an offer.
-- The client still fires the events themselves; only Blizzard's frame stopped listening.
local lastQuestEvent

-- Defined with the handlers below, and asked by functions above them.
local ResolveQuestID, NoteGossipPage

-- The quest globals as they stood when the client fired each quest event, oldest first. An
-- addon that accepts or turns in the quest from its own handler - Leatrix Plus, Enhance QoL,
-- RestedXP, Zygor - closes the dialog in the same frame the event arrived in, so GetQuestID
-- is back to 0 by the time the 10 Hz watcher first polls and the interaction would never be
-- read at all. An auto turn-in shows two pages before the watcher can read either, so each
-- page keeps its own record. The watcher still owns dispatch: a page is replayed from here
-- only once the dialog has closed, or the quest was accepted or turned in, with nothing read
-- for it. A page whose event arrived with neither a quest ID nor a title names no quest, and
-- no later event could tie it to one, so it is not recorded.
local questSnapshots = {}

-- Long enough for the server to answer an accept or a turn-in, short enough that a quest
-- accepted later some other way (an escort a party member starts) does not read an old offer.
local SNAPSHOT_LIFETIME = 10

-- Set while a handler is being replayed from a snapshot, so it reads that instead of globals
-- the client has already cleared.
local questSnapshotInUse

-- A quest page is read once whichever route finds it first: the key of the last page handled, and
-- when. A quest the client reports again within this long is the same interaction.
local HANDLED_AGAIN_AFTER = 5

local function HandledRecently(state, key)
    return key == state.lastHandledKey and GetTime() - state.lastHandledAt < HANDLED_AGAIN_AFTER
end

local function MarkHandled(state, key)
    state.lastHandledKey = key
    state.lastHandledAt = GetTime()
end

local function PageKey(event, questID, title)
    return format("%s:%s:%s", event, tostring(questID), title or "")
end

-- Each quest event's line: the sound it is keyed by, the data module's name for the
-- interaction, and the global its text is read from.
local QUEST_EVENTS = {
    QUEST_DETAIL = { sound = Enums.SoundEvent.QuestAccept, source = "accept",
        text = function() return GetQuestText and NotSecret(GetQuestText()) or "" end },
    QUEST_PROGRESS = { sound = Enums.SoundEvent.QuestProgress, source = "progress",
        text = function() return GetProgressText and NotSecret(GetProgressText()) or "" end },
    QUEST_COMPLETE = { sound = Enums.SoundEvent.QuestComplete, source = "complete",
        text = function() return GetRewardText and NotSecret(GetRewardText()) or "" end },
}

--- The model picks a split creature's voice, as UnitSex can call a woman a man.
local function AwaitsBody(guid, unit)
    return DataModules:IsSplitGUID(guid) and NPCModel:Await(guid, unit)
end

local function HoldForBody()
    local guid = Utils:GetNPCGUID()
    if DataModules:IsSplitGUID(guid) then
        NPCModel:Hold(guid, "npc")
    end
end

--- The quest the open dialog shows, 0 when none.
local function CurrentQuestID()
    return NotSecret(GetQuestID()) or 0
end

-- More than one quest can have a queued turn-in line while an addon moves straight from one
-- dialog to the next. Keep each record until its own turn-in event or close timer handles it;
-- replacing the record would strand the earlier line without a record to mark or stop.
local function QuestTurnInRecords()
    Addon.openQuestTurnIns = Addon.openQuestTurnIns or {}
    return Addon.openQuestTurnIns
end

local function SameQuest(questID, title, otherID, otherTitle)
    local id, other = tonumber(questID), tonumber(otherID)
    return id and other and id == other and (id ~= 0 or title == otherTitle)
end

local function FindQuestTurnIn(questID, title, includeTurnedIn)
    for i = #QuestTurnInRecords(), 1, -1 do
        local turnIn = QuestTurnInRecords()[i]
        if (includeTurnedIn or not turnIn.turnedIn) and SameQuest(questID, title, turnIn.questID, turnIn.title) then
            return turnIn
        end
    end
end

local function NewQuestTurnIn(questID, title)
    local turnIn = { questID = questID, title = title, soundData = {} }
    table.insert(QuestTurnInRecords(), turnIn)
    Addon.openQuestTurnIn = turnIn
    return turnIn
end

local EVENT_OF_SOUND = {}
for event, quest in pairs(QUEST_EVENTS) do
    EVENT_OF_SOUND[quest.sound] = event
end

-- The account hears a quest's offer, progress and reward separately. File names vary with
-- language, NPC and wording, so the stable quest ID and moment, not the audio file, identify it.
local function QuestMoment(event)
    local quest = QUEST_EVENTS[EVENT_OF_SOUND[event]]
    return quest and quest.source
end

local function HeardQuestKey(event, questID)
    local moment = QuestMoment(event)
    return moment and type(questID) == "number" and questID > 0 and
        (tostring(questID) .. ":" .. moment) or nil
end

function Addon:SkipsHeardQuestLines()
    return self.db and self.db.global.SkipHeardQuestLines == true
end

function Addon:SetSkipsHeardQuestLines(on)
    self.db.global.SkipHeardQuestLines = on and true or false
    if DialogPlayButton and DialogPlayButton.Refresh then DialogPlayButton:Refresh() end
end

--- Why a quest line does not read itself: "muted", "heard", or nil when it does.
function Addon:SkipsQuestLine(event, questID)
    if self:IsLineMuted({ event = event, questID = questID }) then
        return "muted"
    elseif self:SkipsHeardQuestLines() and self:HasHeardQuestLine(event, questID) then
        return "heard"
    end
end

function Addon:HasHeardQuestLine(event, questID)
    local key = HeardQuestKey(event, questID)
    local history = self.db and self.db.global.heardQuestLines
    return key ~= nil and type(history) == "table" and history[key] == true
end

function Addon:MarkQuestLineHeard(event, questID)
    local key = HeardQuestKey(event, questID)
    if not key or not self.db then return end
    local global = self.db.global
    if type(global.heardQuestLines) ~= "table" then global.heardQuestLines = {} end
    global.heardQuestLines[key] = true
end

local function PruneQuestSnapshots()
    local now = GetTime()
    for i = #questSnapshots, 1, -1 do
        if now - questSnapshots[i].at > SNAPSHOT_LIFETIME then
            table.remove(questSnapshots, i)
        end
    end
end

local function CaptureQuestSnapshot(event)
    local quest = QUEST_EVENTS[event]
    if not quest then
        return
    end
    PruneQuestSnapshots()
    local questID = CurrentQuestID()
    local questTitle = QuestTitle()
    -- Nothing to replay, and nothing to identify a quest by either.
    if questID == 0 and questTitle == "" then
        return
    end
    local text, targetName, guid = quest.text(), Utils:GetNPCName(), Utils:GetNPCGUID()
    -- Resolved now, the way the handler would: QUEST_ACCEPTED and QUEST_TURNED_IN find a page by
    -- its quest ID, and the brief 0 a Classic client reports would match neither.
    if questID == 0 then
        questID = ResolveQuestID(quest.source, questID, questTitle, targetName, text, true) or 0
    end
    local snapshot = {
        event = event,
        at = GetTime(),
        questID = questID,
        title = questTitle,
        text = text,
        guid = guid,
        npcSex = Utils:GetSexForGUID(guid),
        targetName = targetName,
        isObjectOrItem = Utils:IsNPCObjectOrItem(),
    }
    if event == "QUEST_DETAIL" then
        local offer = Addon.openQuestOffer
        if not offer or offer.accepted or offer.questID ~= questID or offer.title ~= questTitle then
            Addon.openQuestOffer = { questID = questID, title = questTitle }
        end
    elseif event == "QUEST_PROGRESS" or event == "QUEST_COMPLETE" then
        local turnIn = FindQuestTurnIn(questID, questTitle)
        if not turnIn then
            NewQuestTurnIn(questID, questTitle)
        else
            Addon.openQuestTurnIn = turnIn
        end
    end
    -- The same page shown again replaces its record, and keeps what was done with it, so a page
    -- read in the open window is not read again after it closes.
    for i = #questSnapshots, 1, -1 do
        local old = questSnapshots[i]
        if old.event == event and old.questID == questID and old.title == questTitle then
            snapshot.dispatched = old.dispatched
            table.remove(questSnapshots, i)
        end
    end
    table.insert(questSnapshots, snapshot)
end

--- A page of `event` of quest `questID` was read while its dialog was open: the newest record of
--- that event is that page, whatever the globals held when its event arrived. The earlier pages of
--- `questID` were passed over by the player, as they always were, so they are not replayed after it
--- either. The record's own quest ID is not used for that: it may be the previous quest's, and
--- that quest's pages may still be waiting for their own accept or turn-in.
local function MarkQuestSnapshotRead(event, questID)
    for i = #questSnapshots, 1, -1 do
        if questSnapshots[i].event == event then
            questSnapshots[i].dispatched = true
            for j = 1, i - 1 do
                if questSnapshots[j].questID == questID then
                    questSnapshots[j].dispatched = true
                end
            end
            return
        end
    end
end

--- The page would be playing by now, and waits only for its giver's model: a window closed on it
--- ends its line as it would have ended the playing one.
local function MarkQuestSnapshotAwaited(event, questID)
    for i = #questSnapshots, 1, -1 do
        local snapshot = questSnapshots[i]
        if snapshot.event == event and snapshot.questID == questID then
            snapshot.awaited = true
            return
        end
    end
end

-- With Read After Accepting on, an automatic read waits for QUEST_ACCEPTED or QUEST_TURNED_IN, the
-- newest page of each quest and event kept. A held read outlives its window by SNAPSHOT_LIFETIME,
-- because the server's answer arrives after the window has closed.
local heldReads = {}

local function PruneHeldReads()
    local now = GetTime()
    for i = #heldReads, 1, -1 do
        local closedAt = heldReads[i].closedAt
        if closedAt and now - closedAt > SNAPSHOT_LIFETIME then
            table.remove(heldReads, i)
        end
    end
end

local function HoldRead(soundData)
    PruneHeldReads()
    local event = EVENT_OF_SOUND[soundData.event]
    for i = #heldReads, 1, -1 do
        local held = heldReads[i]
        if held.event == event and held.soundData.questID == soundData.questID then
            table.remove(heldReads, i)
        end
    end
    table.insert(heldReads, { event = event, soundData = soundData })
end

--- The quest `questID` was accepted or handed in: its held read of one of `events` starts, and its
--- snapshots are spent so the replay after this does not read them again. Without `questID` (Forever
--- hides it in instances and combat) the newest such read is the one just committed to.
local function ReleaseHeldReads(events, questID)
    PruneHeldReads()
    for i = #heldReads, 1, -1 do
        local held = heldReads[i]
        local heldID = held.soundData.questID
        if events[held.event] and (not questID or heldID == questID) then
            table.remove(heldReads, i)
            for _, snapshot in ipairs(questSnapshots) do
                if snapshot.event == held.event and snapshot.questID == heldID then
                    snapshot.dispatched = true
                end
            end
            -- Its window has closed, so no later close may stop it as that window's line.
            held.soundData.addedCallback = nil
            -- It can have been muted from Playback History while it waited.
            if not Addon:IsLineMuted(held.soundData) then
                Player:Enqueue(held.soundData)
            end
            return
        end
    end
end

local function CloseHeldReads()
    local closedAt = GetTime()
    for _, held in ipairs(heldReads) do
        held.closedAt = held.closedAt or closedAt
    end
end

--- An offer recorded after a progress or reward page of its quest: it carries the globals of the
--- quest just handed in, not an offer of its own.
local function IsStaleOffer(i)
    local offer = questSnapshots[i]
    if offer.event ~= "QUEST_DETAIL" then
        return false
    end
    for j = 1, i - 1 do
        local earlier = questSnapshots[j]
        if earlier.questID == offer.questID and earlier.event ~= "QUEST_DETAIL" then
            return true
        end
    end
    return false
end

-- Where a quest handler's fields come from: the live globals, or the snapshot being replayed.
local function ReadQuestFields(event)
    local snapshot = questSnapshotInUse
    if snapshot then
        return snapshot.questID, snapshot.title, snapshot.text, snapshot.guid, snapshot.targetName,
            snapshot.isObjectOrItem
    end
    return CurrentQuestID(), QuestTitle(), QUEST_EVENTS[event].text(), Utils:GetNPCGUID(),
        Utils:GetNPCName(), Utils:IsNPCObjectOrItem()
end

local function GetVisibleQuestEvent()
    -- Completion and progress take priority over detail. IsVisible accounts
    -- for hidden parents; IsShown can remain true on an inactive child panel.
    if IsFrameVisible(QuestFrameRewardPanel) then
        return "QUEST_COMPLETE"
    elseif IsFrameVisible(QuestFrameProgressPanel) then
        return "QUEST_PROGRESS"
    elseif IsFrameVisible(QuestFrameDetailPanel) then
        return "QUEST_DETAIL"
    elseif IsFrameVisible(QuestFrameGreetingPanel) then
        return "QUEST_GREETING"
    end

    local questID = NotSecret(GetQuestID())
    if not questID or questID == 0 then
        return
    end

    -- Quest-log detail views do not use the NPC QuestFrame panels, but GetQuestID is
    -- authoritative while they are visible, and they only ever show the offer text.
    if IsFrameVisible(QuestLogDetailFrame) or IsFrameVisible(QuestMapDetailsFrame) then
        return "QUEST_DETAIL"
    end

    -- No panel of either kind: trust the last event instead of assuming an offer. It is
    -- cleared by QUEST_FINISHED, so a quest ID the client keeps reporting after the dialog
    -- closed no longer replays anything.
    return lastQuestEvent
end

local QUEST_PANELS = { QUEST_DETAIL = "QuestFrameDetailPanel", QUEST_PROGRESS = "QuestFrameProgressPanel",
    QUEST_COMPLETE = "QuestFrameRewardPanel" }

-- Replacement quest windows keep the game's panels hidden, so the page they show counts as open.
local function IsPageOpen(event, windowPage)
    return event == windowPage or IsFrameVisible(_G[QUEST_PANELS[event]])
end

--- Whether `questID`'s own dialog is still open on one of the given pages. QUEST_FINISHED also
--- fires as one page gives way to the next, so a window that is still up after the grace period
--- only keeps a line if it shows the same quest; another quest's window means the player left.
local function IsQuestDialogOpen(questID, ...)
    local windowPage = Utils:QuestWindowPage()
    local open = false
    for i = 1, select("#", ...) do
        if IsPageOpen(select(i, ...), windowPage) then
            open = true
            break
        end
    end
    if not open then return false end
    local shownID, ownID = tonumber(NotSecret(GetQuestID())), tonumber(questID)
    -- Classic can report 0 for a moment while the panel is already filled in.
    return not shownID or shownID == 0 or not ownID or ownID == 0 or shownID == ownID
end

-- Under the Forever client's gamepad UI, a popup an addon opens taints the gamepad's bindings and
-- can hang the client, so messages go to chat there. Checked here rather than through Spoken,
-- which may be the addon that is missing.
local function IsGamepadUI()
    return GetCVar("InputDeviceInterfaceStyle") == "1"
end

local function Say(text)
    DEFAULT_CHAT_FRAME:AddMessage("|cff66bbffSpoken Quests:|r " .. text)
end

function Addon:ShowError(text)
    if IsGamepadUI() then
        Say(text)
        return
    end
    StaticPopup_Show("VOICEOVER_ERROR", text)
end

function Addon:ShowMissingDataModulePopup()
    if DataModules:HasRegisteredModules() then
        return
    end
    -- A player who installed only another part's voices chose to have no quest pack. An installed
    -- quest pack that did not register is still a fault, whatever else is installed.
    if not DataModules:HasPresentModules() and Spoken and Spoken.NoVoicePacks and not Spoken:NoVoicePacks() then
        return
    end

    local loadDetails = {}
    for _, module in DataModules:GetPresentModules() do
        local reason = DataModules:GetModuleLoadError(module.AddonName)
        if reason then
            table.insert(loadDetails, format("%s: %s", module.AddonName, reason))
        end
    end
    local failed = #loadDetails > 0
    -- The packs this names are Classic's, so Retail hears of it only for a pack that failed to load.
    if not failed and Spoken and Spoken.HasBuiltinContent and not Spoken:HasBuiltinContent() then
        return
    end
    local details = failed and ("|n|nDetected but not loaded:|n" .. table.concat(loadDetails, "|n")) or ""
    local text = [[No usable voice packs were loaded.|n|nKeep a voice pack installed beside this addon - "Spoken Audio: Quests", or the older "AI_VoiceOverData_Vanilla". Run "/spq diagnostics" for details.]] .. details
    self:ShowError(text)
end

--- Every read goes through here, automatic or not. `manual` is a player asking for this
--- line - the Play button, /spq read - rather than the client reporting a dialog, so it reads
--- whatever autoplay and the greeting frequency say.
--- `snapshot` is a page replayed from the record of its event: it is read as recorded, and does
--- not wait for DialogueUI's window, which is no longer the page's.
function Addon:InvokeQuestHandler(event, source, manual, snapshot)
    local handler = self[event]
    if not handler then
        Debug:Record("handler-missing", format("No handler exists for %s", tostring(event)))
        return false
    end
    -- Only a read waits on autoplay: a window closing must still stop a line the Play button started.
    if not manual and event ~= "QUEST_FINISHED" and event ~= "GOSSIP_CLOSED" and not self:ReadsItself(event) then
        Debug:Record("autoplay-off", format("Not reading %s: %s", event,
            self:IsAutoplayOn() and "Read Quest Progress Text is off" or "autoplay is off"))
        return false
    end
    -- Read while DialogueUI's window is still appearing, the voice would run ahead of the words
    -- it marks, so autoplay waits for the window.
    local bridge = not manual and not snapshot and rawget(VoiceOver, "DialogueUIBridge")
    if bridge and bridge.Defer and bridge:Defer(event, function()
        self:InvokeQuestHandler(event, source, manual)
    end) then
        Debug:Record("dialogueui-wait", format("Waiting for DialogueUI's window to read %s", event))
        return true
    end

    Debug:Record("quest-dispatch", format("Dispatching %s through %s", event, source or "manual reader"))
    -- Where the lines this queues come from, for the debug log (Player:Enqueue keeps it on each).
    Player.origin = Player:Origin(event, source, manual)
    questSnapshotInUse = snapshot
    local succeeded, errorMessage = pcall(handler, self, event, manual)
    questSnapshotInUse = nil
    Player.origin = nil
    -- The bridge keeps the page blank for this read's line; it shows the page at once if none came.
    if bridge and bridge.Read then
        local stage = Debug.runtime.stage
        bridge:Read(event, succeeded and (stage == "queued" or stage == "queue-paused" or stage == "playing"))
    end
    if not succeeded then
        Debug:Record("handler-error", format("%s failed: %s", event, tostring(errorMessage)))
        local errorHandler = geterrorhandler and geterrorhandler()
        if errorHandler then
            errorHandler(errorMessage)
        end
        return false
    end
    return true
end

--- Whether the player has a part of Spoken switched on (Spoken's settings): "quests", or
--- "gossip" for what NPCs say. Off, none of its buttons show on the game's frames.
function Addon:IsPartOn(part)
    return not (Spoken and Spoken.IsPartOn) or Spoken:IsPartOn(part or "quests")
end

--- The part a window belongs to, told by the game event that opens it: greeting and gossip
--- windows are Gossip's, every quest window Quests'.
function Addon:PartOfPage(event)
    return (event == "GOSSIP_SHOW" or event == "QUEST_GREETING") and "gossip" or "quests"
end

--- Whether the part the window `event` opens belongs to is switched on.
function Addon:IsPageOn(event)
    return self:IsPartOn(self:PartOfPage(event))
end

function Addon:IsAutoplayOn()
    return self.db.profile.Audio.Autoplay ~= false
end

function Addon:IsProgressTextOn()
    return self.db.profile.Audio.ProgressText ~= false
end

--- Autoplay on, and for the progress page Read Quest Progress Text too.
function Addon:ReadsItself(event)
    return self:IsAutoplayOn() and (event ~= "QUEST_PROGRESS" or self:IsProgressTextOn())
end

--- Why this page waits for its Play button, as the button's tip says it, or nil when it reads
--- itself.
function Addon:WhyHeld(event)
    if not self:IsAutoplayOn() then
        return L.OPT_AUTOPLAY_OFF_TIP
    elseif event == "QUEST_PROGRESS" and not self:IsProgressTextOn() then
        return L.OPT_PROGRESS_OFF_TIP
    elseif event and self:PartOfPage(event) == "gossip" and self:IsNever() then
        return L.OPT_NEVER_TIP
    elseif event and self:PartOfPage(event) == "gossip"
        and (self:IsNPCMuted(Utils:GetNPCGUID()) or self:IsVisibleGreetingMuted(event)) then
        return L.OPT_MUTED_TIP
    elseif event and QUEST_EVENTS[event] then
        local quest = QUEST_EVENTS[event]
        local questID = ResolveQuestID(quest.source, CurrentQuestID(), QuestTitle(),
            Utils:GetNPCName() or "", quest.text(), true)
        local skipped = self:SkipsQuestLine(quest.sound, questID)
        if skipped then
            return skipped == "muted" and L.OPT_MUTED_TIP or L.OPT_HEARD_QUEST_LINE
        end
    end
end

--- Read Greetings is at Never: no NPC window reads itself, whatever Read Automatically says.
function Addon:IsNever()
    return self.db.profile.Audio.GossipFrequency == Enums.GossipFrequency.Never
end

-- The Play button stands in for autoplay, so it appears or goes with these settings even while
-- a dialog is already open.
local function SetAudioFlag(key, on)
    Addon.db.profile.Audio[key] = on and true or false
    if DialogPlayButton and DialogPlayButton.Refresh then
        DialogPlayButton:Refresh()
    end
end

function Addon:SetProgressText(on)
    SetAudioFlag("ProgressText", on)
end

function Addon:SetAutoplay(on)
    SetAudioFlag("Autoplay", on)
    if on and self.WakeAutoQuestWatcher then
        self:WakeAutoQuestWatcher()
    end
end

--- The quest panels and the gossip frame, in the priority GetVisibleQuestEvent gives them.
--- Gossip is last because it is the one a quest dialog replaces.
local function GetVisibleDialogueEvent()
    local event = GetVisibleQuestEvent()
    if not event and IsFrameVisible(GossipFrame) then
        event = "GOSSIP_SHOW"
    end
    return event
end

local SPEECH_EVENTS = {
    QUEST_GREETING = { sound = Enums.SoundEvent.QuestGreeting, text = function() return NotSecret(GetGreetingText()) end },
    GOSSIP_SHOW = { sound = Enums.SoundEvent.Gossip, text = function() return NotSecret(GetGossipText()) end },
}

--- The line the open dialog would read, resolved against the packs, or nil when no dialog
--- is open or no pack has its line. Asked without reading anything. The second value is
--- the client event it stands for. A caller that already knows the event passes it: under
--- DialogueUI the event is the only record of which panel is up, and DialogueUI hears it
--- before this addon's recorder does.
---@param event string?
---@return SoundData?, string?
function Addon:GetVisibleLine(event)
    event = event or GetVisibleDialogueEvent()
    -- A part that is off reads nothing and offers nothing: no Listen button, no DialogueUI Play.
    if event and not self:IsPageOn(event) then
        return nil, event
    end
    local quest = event and QUEST_EVENTS[event]
    local speech = event and SPEECH_EVENTS[event]
    local probe
    if quest then
        local text = quest.text()
        local questID = ResolveQuestID(quest.source, CurrentQuestID(),
            QuestTitle(), Utils:GetNPCName() or "", text, true)
        if not questID then
            return nil
        end
        -- The text and giver too: a moment in several wordings is found by the words on screen.
        probe = { event = quest.sound, questID = questID, text = text, unitGUID = Utils:GetNPCGUID() }
    elseif speech then
        local guid, name = Utils:GetNPCGUID(), Utils:GetNPCName()
        if not guid and not name then
            return nil
        end
        probe = {
            event = speech.sound,
            name = name,
            text = speech.text() or "",
            unitGUID = guid,
            unitIsObjectOrItem = Utils:IsNPCObjectOrItem(),
        }
    else
        return nil
    end
    if not DataModules:PrepareSound(probe) then
        return nil
    end
    return probe, event
end

--- Read the dialog on screen because the player asked to.
function Addon:ReadVisibleQuest(source)
    local event = GetVisibleDialogueEvent()
    if not event then
        Debug:Record("visible-panel-missing", "GetQuestID returned 0 and no Blizzard quest or gossip panel is visible")
        return false
    end
    return self:InvokeQuestHandler(event, source or "visible quest reader", true)
end

---@class VoiceOverConfig
local defaults = {
    profile = {
        -- The frame, the minimap button and the paused flag are the Spoken player's settings now.
        Audio = {
            -- A quest giver's greeting is read once; other NPCs greet every time. A profile
            -- that stored a choice of its own keeps it.
            GossipFrequency = Enums.GossipFrequency.OncePerQuestNPC,
            -- The sound channel and the muting of the client's own NPC dialogue used to
            -- live here. They describe how anything is played rather than what this addon
            -- reads, so they are Spoken's settings now.
            StopAudioOnDisengage = false,
            StopOnAccept = true,
            -- Off, the progress text plays to its end on the reward page, and the reward's waits.
            StopProgressOnReward = true,
            -- On, the NPC's own greeting is heard and what Spoken reads waits for it
            -- (GreetingFirst.lua); off, Silence NPC Voices cuts it where a pack has one.
            GreetingFirst = false,
            -- Off until the player says so: it mutes the game's own NPC greetings.
            Barks = false,
            -- Off, no quest dialog, greeting or gossip reads itself: nothing plays until
            -- the Play button on the window is pressed (UI/DialogPlayButton.lua) or
            -- /spq read is typed. GossipFrequency then has nothing to decide.
            Autoplay = true,
            OGThrall = false,
            -- On, an automatic quest read waits until the quest is accepted or handed in, and a
            -- window closed without either reads nothing.
            ReadAfterAccept = false,
            -- What NPCs say in chat after this player accepts or turns in a quest
            -- (Followup.lua). Autoplay off silences these too: they read themselves.
            FollowupLines = true,
            -- On, a World Chatter line plays once a session, whoever says it.
            ChatterOncePerSession = false,
            -- Off, the progress page does not read itself; its Play button and /spq read still play it.
            ProgressText = true,
            -- Follow the client, and fall back on English. Every pack that exists today
            -- is English and declares no language, so an English-speaking player with the
            -- packs they already have resolves enUS on the first pass and hears exactly
            -- what they heard before this setting existed.
            VoiceLanguage = "auto",
            FallbackLanguage = "enUS",
        },
        -- These do nothing without the DialogueUI addon.
        DialogueUI = {
            -- Typed out, lit, or both, by Spoken's Type Words Out and Highlight Words.
            Captions = true,
            AutoScroll = true,
            -- Shown whether or not DialogueUI's Text To Speech is on.
            PlayButton = true,
        },
        QuestLogPlayButton = true,
        TrackerPlayButton = true,
        DebugEnabled = false,
    },
    char = {
        hasSeenGossipForNPC = {},
        npcsRepeatingGreeting = {},
        ignoredGossipNPCs = {},
        mutedLines = {},
    }
}

Addon.DialogueUIDefaults = defaults.profile.DialogueUI

local lastGossipOptions
local selectedGossipOption
-- Set by picking any option, even one whose label could not be found, until the window closes:
-- every page after the greeting was asked for.
local gossipOptionPicked
-- Whose notice that this character does not know their language was given in the window open.
local toldUnreadable
-- The gossip or greeting event whose window took a mute ahead, until the next window opens, it
-- closes, or a read gives the NPC its voice back; and how often it has been read again for its text.
local greetingMutedFor
-- A right-click took a mute ahead that no window has ruled on yet.
local clickTookMute
local greetingTextTries = 0
local GREETING_TEXT_TRIES, GREETING_TEXT_WAIT = 5, 0.2
-- Moved on whenever a wait ends, so a read again for one window never runs in the next: a quest
-- page replaces the greeting in the same window with no close at all.
local greetingWait = 0

local function EndGreetingTextWait()
    greetingMutedFor = nil
    greetingTextTries = 0
    greetingWait = greetingWait + 1
end

--- A read of a window that took a mute will not speak its greeting: the NPC has its voice back
--- now, not at the mute's deadline.
local function GiveVoiceBack(event)
    if greetingMutedFor == event then
        EndGreetingTextWait()
        if Spoken.EndMuteGameDialogueAhead then
            Spoken:EndMuteGameDialogueAhead()
        end
    end
end
local currentQuestSoundData
local currentGossipSoundData
-- Gossip and greeting lines whose window closed, until the grace period decides if they stop.
local closingGossipLines = setmetatable({}, { __mode = "k" })
-- Once per Session reads this instead of hasSeenGossipForNPC, which still records every
-- greeting. In memory only, so every NPC greets again after a reload or relog.
local sessionGreetingsHeard = {}

local function IsQuestTurnInSoundData(soundData)
    return soundData and (soundData.event == Enums.SoundEvent.QuestProgress
        or soundData.event == Enums.SoundEvent.QuestComplete)
end

--- Lay the content packs' and voice packs' quests over the module's own data, which on Retail is dropped first.
function Addon:TakeContent()
    if not (Spoken and Spoken.ApplyContent) then return end
    local compendium = _G.SpokenQuestsCompendium or {}
    Spoken:DropBuiltinContent(compendium.quests, compendium.sorts, _G.SpokenQuestsText, _G.SpokenQuestFaces,
        GossipText, GossipAliases, GiverNames, FollowupLines, ChatterLines)
    Spoken:ApplyContent("quests", { quests = compendium.quests, sorts = compendium.sorts,
        text = _G.SpokenQuestsText, faces = _G.SpokenQuestFaces },
        function() if QuestsTab then QuestsTab:Reindex() end end)
end

function Addon:OnInitialize()
    self:TakeContent()
    -- A character Spoken put on the profile chosen for new characters starts on it here too, so the
    -- two stay one profile. AceDB uses it only where these settings have not seen the character.
    local profile = Spoken and Spoken.NewCharacterStartProfile and Spoken:NewCharacterStartProfile()
    self.db = Spoken and Spoken.NewSettingsDB and Spoken:NewSettingsDB("SpokenQuestsSettings", defaults, profile)
        or LibStub("AceDB-3.0"):New("SpokenQuestsSettings", defaults, profile)
    -- A Started Only saved while it was on by default cannot be told from the player's choice:
    -- cleared once behind this marker, as unset reads as off. An on set after that is kept.
    local global = self.db.global
    if not global.startedOnlyDefaultOff then
        global.startedOnlyDefaultOff, global.startedOnlyDefaultOn = true, nil
        if global.Compendium then global.Compendium.FoundOnly = nil end
    end
    self:FoldGreetingsHeardByGUID()
    -- Read After Accepting replaced Read When Window Closes: dropping the old key alone would put its
    -- players back to reading on open.
    for _, profile in pairs(self.db.sv and self.db.sv.profiles or {}) do
        local audio = profile.Audio
        if audio then
            if audio.ReadAfterClose then
                audio.ReadAfterAccept = true
            end
            audio.ReadAfterClose = nil
        end
    end
    self.db.RegisterCallback(self, "OnProfileChanged", "RefreshConfig")
    self.db.RegisterCallback(self, "OnProfileCopied", "RefreshConfig")
    self.db.RegisterCallback(self, "OnProfileReset", "RefreshConfig")
    self:ReportPlayButtons()

    StaticPopupDialogs["VOICEOVER_ERROR"] =
    {
        text = "Spoken Quests|n|n%s",
        button1 = OKAY,
        timeout = 0,
        whileDead = 1,
    }

    Player:Setup()
    GreetingFirst:Setup()
    if Barks then Barks:Setup() end
    if WorldFrame then
        WorldFrame:HookScript("OnMouseDown", function(_, button) self:MuteGreetingOnClick(button) end)
    end
    -- The copy-link popup behind the Report button. Guarded because a failure to build a
    -- dialog must not stop playback initializing.
    local reportButtonReady, reportButtonError = pcall(ReportButton.Initialize, ReportButton)
    if not reportButtonReady then
        Debug:Record("report-button-error", tostring(reportButtonError))
    end

    -- The Contribute button, on the Blizzard quest/gossip frame rather than the Spoken player
    -- frame -- see UI/ContributeButton.lua's header for why the player frame will not do. Its
    -- own event frame (built in Setup, not here) is what keeps it in sync with what's on
    -- screen; no timer. Guarded like ReportButton just above: a failed build here must not
    -- take playback down with it.
    local contributeButtonReady, contributeButtonError = pcall(function()
        if ContributeButton and ContributeButton.Setup then
            ContributeButton:Setup()
        end
    end)
    if not contributeButtonReady then
        Debug:Record("contribute-button-error", tostring(contributeButtonError))
    end

    -- The Play button autoplay's off position leaves the player with. Guarded the same
    -- way, for the same reason.
    local dialogPlayButtonReady, dialogPlayButtonError = pcall(function()
        if DialogPlayButton and DialogPlayButton.Setup then
            DialogPlayButton:Setup()
        end
    end)
    if not dialogPlayButtonReady then
        Debug:Record("dialog-play-button-error", tostring(dialogPlayButtonError))
    end

    -- Guarded: DialogueUI is someone else's addon, and a change there must not take narration
    -- down with it.
    local dialogueUIReady, dialogueUIError = pcall(function()
        if DialogueUIBridge and DialogueUIBridge.Setup then
            DialogueUIBridge:Setup()
        end
    end)
    if not dialogueUIReady then
        Debug:Record("dialogueui-error", tostring(dialogueUIError))
    end
    local immersionReady, immersionError = pcall(function()
        if ImmersionBridge and ImmersionBridge.Setup then
            ImmersionBridge:Setup()
        end
    end)
    if not immersionReady then
        Debug:Record("immersion-error", tostring(immersionError))
    end

    -- The lines NPCs say after a quest. Guarded the same way: a failed hook here must not
    -- take quest narration down with it.
    local followupReady, followupError = pcall(function()
        if Followup and Followup.Setup then
            Followup:Setup()
        end
    end)
    if not followupReady then
        Debug:Record("followup-error", tostring(followupError))
    end

    -- What NPCs say in the world: a failed hook here must not take quest narration down either.
    local chatterReady, chatterError = pcall(function()
        if Chatter and Chatter.Setup then
            Chatter:Setup()
        end
    end)
    if not chatterReady then
        Debug:Record("chatter-error", tostring(chatterError))
    end

    -- Discover data packs now, but load their multi-megabyte generated Lua
    -- tables after entering the world. Keeping LoadAddOn out of AceAddon's
    -- shared initialization/login stack avoids Hardcore's stricter script
    -- time budget being charged to AceAddon-3.0. One pack per callback: several
    -- in one still run past the client's script-time limit.
    -- The watcher starts once a dialog opens; wake it here too if one opened while packs loaded.
    local WakeAutoQuestWatcher
    DataModules:EnumerateAddons(false)
    self.dataModulesPending = not DataModules:HasRegisteredModules()
    -- A position rather than "the first pack not registered", so a pack that fails is tried once
    -- and cannot hold back the packs after it.
    local nextPack = 1
    local function LoadDeferredDataModules()
        if not self.dataModulesPending then
            return
        end
        -- result is the pack tried, or the error when the call itself failed.
        local succeeded, result = pcall(DataModules.LoadPresentModuleAt, DataModules, nextPack)
        if succeeded and result then
            nextPack = nextPack + 1
            local reason = DataModules:GetModuleLoadError(result.AddonName)
            if reason then
                Debug:Record("data-load-error", format("%s: %s", result.AddonName, reason))
            end
            -- The next frame's callback starts with a fresh script-time budget.
            C_Timer.After(0, LoadDeferredDataModules)
            return
        end
        self.dataModulesPending = nil
        if not succeeded then
            self.dataModulesDeferredError = tostring(result)
            Debug:Record("data-load-error", self.dataModulesDeferredError)
        elseif DataModules:HasRegisteredModules() then
            Debug:Record("data-ready", "Deferred sound packs finished loading")
        end
        -- The settings pages were built before this, with every pack still to register.
        SpokenEnv.Callbacks:Fire("VOICE_PACKS_LOADED")
        self:ShowMissingDataModulePopup()
        if WakeAutoQuestWatcher then
            WakeAutoQuestWatcher()
        end
    end
    local function ScheduleDeferredDataLoad()
        C_Timer.After(1, LoadDeferredDataModules)
    end
    if self.dataModulesPending then
        if IsLoggedIn and IsLoggedIn() then
            ScheduleDeferredDataLoad()
        else
            self.dataLoaderFrame = CreateFrame("Frame")
            self.dataLoaderFrame:RegisterEvent("PLAYER_ENTERING_WORLD")
            self.dataLoaderFrame:SetScript("OnEvent", function(frame)
                frame:UnregisterEvent("PLAYER_ENTERING_WORLD")
                ScheduleDeferredDataLoad()
            end)
        end
    end
    local optionsSucceeded, optionsError = pcall(Options.Initialize, Options)
    if not optionsSucceeded then
        self.optionsInitializationError = tostring(optionsError)
        Debug:Record("options-ui-failed", self.optionsInitializationError)
    end

    -- Install this before all optional event registration. AceAddon deliberately
    -- safe-calls OnInitialize, so a later registration failure must not take
    -- automatic playback down with it.
    Debug:Record("options-ready", "Options and manual quest reader are registered")
    self.autoQuestState = {
        candidateAge = 0,
        retryDelay = 0,
        lastHandledAt = 0,
    }

    local function ResetCandidate(state)
        state.candidateKey = nil
        state.candidateAge = 0
        state.retryDelay = 0
        state.completedKey = nil
    end

    --- Reads the recorded pages nothing has read yet, oldest first. With `questID` (from
    --- QUEST_ACCEPTED or QUEST_TURNED_IN) only that quest's pages of `events`; without it, the
    --- newest unread page of each event whose dialog has closed: of offers opened and closed
    --- unread, the last is the one the player was left with. The others are passed over, and
    --- stay for their own accept or turn-in. An offer recorded after its quest's own pages
    --- carries the globals of the quest just handed in, so it is not read.
    --- `inOpenWindow`: the page's window is still open, so its close still stops the line.
    local function ReplaySnapshot(snapshot, source, inOpenWindow)
        local state = self.autoQuestState
        snapshot.dispatched = true
        snapshot.inOpenWindow = inOpenWindow
        local key = PageKey(snapshot.event, snapshot.questID, snapshot.title)
        if HandledRecently(state, key) then
            return
        end
        MarkHandled(state, key)
        local function Read()
            if AwaitsBody(snapshot.guid) then
                self:ScheduleTimer(Read, AUTO_POLL_INTERVAL)
                return
            end
            Debug:Record("auto-watcher-snapshot", format("Reading %s quest %s from its event snapshot: %s",
                snapshot.event, tostring(snapshot.questID), source))
            self:InvokeQuestHandler(snapshot.event, "event snapshot", false, snapshot)
        end
        Read()
    end

    -- Index of the newest unread page of each event, refilled on every close-time replay.
    local newest = {}
    local PROGRESS_ONLY = { QUEST_PROGRESS = true }

    local function ReplayQuestSnapshots(source, questID, events, inOpenWindow)
        PruneQuestSnapshots()
        -- The watcher calls this ten times a second whenever no quest is open.
        if #questSnapshots == 0 then
            return
        end
        local audio = self.db.profile.Audio
        local function EndedByClose(snapshot)
            return snapshot.awaited and audio.StopAudioOnDisengage
        end
        if questID then
            for _, snapshot in ipairs(questSnapshots) do
                if not snapshot.dispatched and events[snapshot.event] and snapshot.questID == questID then
                    if not inOpenWindow and audio.StopOnAccept and EndedByClose(snapshot) then
                        snapshot.dispatched = true
                    else
                        ReplaySnapshot(snapshot, source, inOpenWindow)
                    end
                end
            end
            return
        end
        wipe(newest)
        for i, snapshot in ipairs(questSnapshots) do
            if not snapshot.dispatched and not snapshot.passed then
                newest[snapshot.event] = i
            end
        end
        for i, snapshot in ipairs(questSnapshots) do
            if not snapshot.dispatched and not snapshot.passed then
                -- Passed over, not spent: its own QUEST_ACCEPTED or QUEST_TURNED_IN still reads it.
                if newest[snapshot.event] ~= i or IsStaleOffer(i) or EndedByClose(snapshot) then
                    snapshot.passed = true
                else
                    ReplaySnapshot(snapshot, source)
                end
            end
        end
    end

    local function FinishPage(state, key, event, questID)
        state.completedKey = key
        MarkHandled(state, key)
        MarkQuestSnapshotRead(event, questID)
    end

    local function HasUnreadQuestSnapshots()
        PruneQuestSnapshots()
        for _, snapshot in ipairs(questSnapshots) do
            if not snapshot.dispatched and not snapshot.passed then
                return true
            end
        end
        return false
    end

    local function HasVisibleQuestPanel()
        return IsFrameVisible(QuestFrameRewardPanel)
            or IsFrameVisible(QuestFrameProgressPanel)
            or IsFrameVisible(QuestFrameDetailPanel)
            or IsFrameVisible(QuestLogDetailFrame)
            or IsFrameVisible(QuestMapDetailsFrame)
    end

    local function StopAutoQuestWatcher()
        if self.autoQuestTicker then
            self:CancelTimer(self.autoQuestTicker)
            self.autoQuestTicker = nil
        end
    end

    local function PollAutomaticQuest()
        local state = self.autoQuestState
        if self.dataModulesPending then
            Debug:Note("watcher", "pending", "quest watcher waits: the voice packs are still loading")
            StopAutoQuestWatcher()
            return
        end
        if not self:IsAutoplayOn() then
            -- Nothing to poll for: InvokeQuestHandler would refuse every read. The snapshots are
            -- dropped too, so turning autoplay back on does not replay a dialog long closed.
            wipe(questSnapshots)
            wipe(heldReads)
            ResetCandidate(state)
            -- Said once for each quest opened meanwhile, which is the question a player asks.
            local open = CurrentQuestID()
            if open ~= 0 then
                Debug:Note("watcher", "off:" .. tostring(open),
                    "quest %s open, not read: Read Automatically is off", tostring(open))
            end
            StopAutoQuestWatcher()
            return
        end
        local questID = CurrentQuestID()
        if questID == 0 then
            -- The dialog is gone. Pages it closed on with nothing dispatched for them are the
            -- whole record of the interaction, so read them before the candidate state is cleared.
            -- A window closed is not a quest accepted or handed in: its pages wait for that event.
            if not self.db.profile.Audio.ReadAfterAccept then
                ReplayQuestSnapshots("the dialog closed before it could stabilize")
            end
            ResetCandidate(state)
            -- Keep polling while an open quest panel or recorded event still awaits its quest ID.
            if not lastQuestEvent and not HasVisibleQuestPanel() then
                StopAutoQuestWatcher()
            end
            return
        end

        local titleSucceeded, questTitle = pcall(QuestTitle)
        if not titleSucceeded then
            error(questTitle)
        end
        local eventSucceeded, event = pcall(GetVisibleQuestEvent)
        if not eventSucceeded then
            error(event)
        end
        if not event then
            -- Some clients keep reporting the last quest ID after QUEST_FINISHED; keep polling
            -- until it clears when unread close-time snapshots still wait to replay.
            ResetCandidate(state)
            if self.db.profile.Audio.ReadAfterAccept or not HasUnreadQuestSnapshots() then
                StopAutoQuestWatcher()
            end
            return
        end
        local key = PageKey(event, questID, questTitle)
        if key ~= state.candidateKey then
            state.candidateKey = key
            state.candidateAge = 0
            state.retryDelay = 0
            state.completedKey = nil
            Debug:Record("auto-watcher-stabilizing", format("Waiting for %s quest %s to finish populating", event,
                tostring(questID)))
            return
        end

        -- Finished once, or the watcher would ask again every poll.
        if not self:ReadsItself(event) then
            if key ~= state.completedKey then
                FinishPage(state, key, event, questID)
            end
            return
        end

        -- A synchronous Classic quest event can expose the previous quest's
        -- globals briefly while switching NPCs. Do not replay the most recent
        -- quest key during that transition; /spq read remains an explicit way
        -- to replay it.
        if HandledRecently(state, key) then
            state.completedKey = key
            return
        end

        state.candidateAge = state.candidateAge + AUTO_POLL_INTERVAL
        state.retryDelay = math.max(0, state.retryDelay - AUTO_POLL_INTERVAL)
        local expectedSoundEvent = QUEST_EVENTS[event] and QUEST_EVENTS[event].sound
        for _, queuedSound in ipairs(Player:Queued()) do
            if queuedSound.questID == questID and queuedSound.event == expectedSoundEvent then
                FinishPage(state, key, event, questID)
                return
            end
        end

        if key ~= state.completedKey and state.candidateAge >= 0.4 and state.retryDelay <= 0 then
            if AwaitsBody(Utils:GetNPCGUID(), "npc") then
                MarkQuestSnapshotAwaited(event, questID)
                return
            end
            state.retryDelay = 0.5
            Debug:Record("auto-watcher-dispatch", format("Automatically reading %s quest %s", event,
                tostring(questID)))
            local visibleEvent = GetVisibleQuestEvent()
            -- An auto turn-in shows the progress page for less than the 0.4 s above: read it
            -- before the reward page marks it passed over. Read After Accepting never reads it, and
            -- under Stop Progress Text on Reward Page it would be stopped already.
            if visibleEvent == "QUEST_COMPLETE" and not self.db.profile.Audio.ReadAfterAccept
                and not self:StopsProgressOnReward() then
                ReplayQuestSnapshots("the reward page replaced it before it could stabilize", questID,
                    PROGRESS_ONLY, true)
            end
            if visibleEvent then
                self:InvokeQuestHandler(visibleEvent, "automatic GetQuestID timer", false)
            else
                Debug:Record("visible-panel-missing", "GetQuestID returned 0 and no Blizzard quest panel is visible")
            end

            local stage = Debug.runtime and Debug.runtime.stage
            if stage == "queued" or stage == "queue-paused" or stage == "playing" or
               stage == "sound-disabled" or stage == "file-playback-failed" or stage == "playback-failed" or
               stage == "data-lookup-failed" or stage == "quest-heard" then
                FinishPage(state, key, visibleEvent, questID)
            end
        end
    end

    local function PollTick()
        local succeeded, pollError = pcall(PollAutomaticQuest)
        if not succeeded then
            Debug:Record("auto-watcher-error", tostring(pollError))
        end
    end

    local function StartAutoQuestWatcher()
        if self.autoQuestTicker or self.dataModulesPending then
            return
        end
        local tickerInstalled, tickerOrError = pcall(self.ScheduleRepeatingTimer, self, PollTick, AUTO_POLL_INTERVAL)
        if tickerInstalled then
            self.autoQuestTicker = tickerOrError
        else
            Debug:Record("auto-watcher-install-failed", tostring(tickerOrError))
        end
    end

    WakeAutoQuestWatcher = function()
        if CurrentQuestID() ~= 0 or lastQuestEvent or HasVisibleQuestPanel()
            or (not self.db.profile.Audio.ReadAfterAccept and HasUnreadQuestSnapshots()) then
            StartAutoQuestWatcher()
        end
    end
    self.WakeAutoQuestWatcher = WakeAutoQuestWatcher
    Debug:Record("auto-watcher-ready", "AceTimer GetQuestID polling is active")
    WakeAutoQuestWatcher()

    for _, name in ipairs({ "QuestFrame", "QuestFrameDetailPanel", "QuestFrameProgressPanel",
        "QuestFrameRewardPanel", "QuestLogDetailFrame", "QuestMapDetailsFrame" }) do
        local panel = _G[name]
        if panel and panel.HookScript then
            pcall(panel.HookScript, panel, "OnShow", StartAutoQuestWatcher)
        end
    end
    if hooksecurefunc then
        if QuestLog_UpdateQuestDetails then
            pcall(hooksecurefunc, "QuestLog_UpdateQuestDetails", WakeAutoQuestWatcher)
        end
        if QuestMapFrame_ShowQuestDetails then
            pcall(hooksecurefunc, "QuestMapFrame_ShowQuestDetails", WakeAutoQuestWatcher)
        end
    end

    local slashInstalled, slashError = pcall(function()
        _G.SLASH_SPOKENQUESTSREAD1 = "/spqread"
        _G.SlashCmdList.SPOKENQUESTSREAD = function()
            self:ReadVisibleQuest("/spqread")
        end
    end)
    if not slashInstalled then
        Debug:Record("standalone-slash-failed", tostring(slashError))
    end

    self.eventBridgeErrors = {}

    -- Quest detail/progress/completion are intentionally absent here. On Classic Era those
    -- synchronous events can fire before GetQuestID and the text globals change, replaying the
    -- previous quest. The stabilized 10 Hz watcher above is their single automatic dispatcher.
    local directEvents = {
        "QUEST_GREETING",
        "QUEST_FINISHED",
        "GOSSIP_SHOW",
        "GOSSIP_CLOSED",
    }
    -- Recording a quest event is not the same as dispatching it: an event can fire before the
    -- quest globals change, which is why the watcher owns dispatch, but the event name itself is
    -- trustworthy the moment it arrives.
    -- QUEST_FINISHED is here to clear the record, so that a quest ID the client keeps
    -- reporting after the dialog closed cannot be read as a fresh interaction.
    -- QUEST_ACCEPTED and QUEST_TURNED_IN say the dialog closed on an accepted or handed-in quest,
    -- not a declined one, on a client that keeps reporting the quest ID after the dialog closed.
    -- The pages each of them reads.
    local REPLAYED_ON = {
        QUEST_ACCEPTED = { QUEST_DETAIL = true },
        QUEST_TURNED_IN = { QUEST_PROGRESS = true, QUEST_COMPLETE = true },
    }
    local REWARD_ONLY = { QUEST_COMPLETE = true }
    self.questEventRecorderFrame = CreateFrame("Frame")
    for _, event in ipairs({ "QUEST_DETAIL", "QUEST_PROGRESS", "QUEST_COMPLETE", "QUEST_FINISHED",
        "QUEST_ACCEPTED", "QUEST_TURNED_IN" }) do
        pcall(self.questEventRecorderFrame.RegisterEvent, self.questEventRecorderFrame, event)
    end
    self.questEventRecorderFrame:SetScript("OnEvent", function(_, event, questIDArg, ...)
        if event == "QUEST_FINISHED" then
            lastQuestEvent = nil
            CloseHeldReads()
            local state = self.autoQuestState
            if state then
                state.lastHandledKey = nil
                state.lastHandledAt = 0
                state.candidateKey = nil
                state.candidateAge = 0
                state.retryDelay = 0
                state.completedKey = nil
            end
            if not self.db.profile.Audio.ReadAfterAccept and HasUnreadQuestSnapshots() then
                StartAutoQuestWatcher()
            end
        elseif REPLAYED_ON[event] then
            -- QUEST_TURNED_IN carries the quest ID first and the rewards after it. QUEST_ACCEPTED
            -- carries the quest ID alone, except on Classic clients, where it follows the quest log
            -- index. A secret quest ID there is no ID, and the index is never taken for one.
            if event == "QUEST_ACCEPTED" and select("#", ...) > 0 then
                questIDArg = (...)
            end
            local questID = NotSecret(questIDArg)
            if event == "QUEST_ACCEPTED" then
                self:MarkQuestOfferAccepted(questID)
            elseif event == "QUEST_TURNED_IN" then
                self:MarkQuestTurnedIn(questID)
            end
            if self.dataModulesPending then
                return
            end
            local events = REPLAYED_ON[event]
            -- "Have you got the items?" is never what a player who handed the quest in wants to hear.
            if event == "QUEST_TURNED_IN" and self.db.profile.Audio.ReadAfterAccept then
                events = REWARD_ONLY
            end
            local usableID = type(questID) == "number" and questID ~= 0 and questID or nil
            ReleaseHeldReads(events, usableID)
            if not usableID then
                return
            end
            local succeeded, replayError = pcall(ReplayQuestSnapshots, event, questID, events)
            if not succeeded then
                Debug:Record("auto-watcher-error", tostring(replayError))
            end
        else
            lastQuestEvent = event
            -- Through pcall because a snapshot is a fallback, and a client that refuses one
            -- of these globals must not stop the event from being recorded.
            pcall(CaptureQuestSnapshot, event)
            pcall(self.StopReplacedLines, self, event)
            pcall(self.MuteGreetingAhead, self, event)
            pcall(HoldForBody)
            StartAutoQuestWatcher()
        end
    end)

    local directEventLookup = {}
    local lastDispatch = {}
    local dispatching = {}
    local function DispatchDirectEvent(event, source)
        if SPEECH_EVENTS[event] then
            self:StopReplacedLines(event)
        end
        local now = GetTime()
        if dispatching[event] or lastDispatch[event] and now - lastDispatch[event] < 0.5 then
            return
        end

        if event == "GOSSIP_SHOW" then
            -- Whether or not autoplay reads this page, the next one's label depends on it.
            NoteGossipPage()
        end

        dispatching[event] = true
        local succeeded = self:InvokeQuestHandler(event, source, false)
        dispatching[event] = nil
        if not succeeded then
            return
        end

        -- Only suppress the panel/watcher fallback when this route
        -- actually reached the queue or playback stage. An early event
        -- with unpopulated quest globals must be allowed to retry.
        local stage = Debug.runtime and Debug.runtime.stage
        if stage == "queued" or stage == "queue-paused" or stage == "playing" then
            lastDispatch[event] = GetTime()
        else
            lastDispatch[event] = nil
        end
    end
    self.DispatchDirectEvent = function(addon, event, source)
        return DispatchDirectEvent(event, source or "manual dispatch")
    end

    -- Greeting globals can have the same synchronous-event race. Coalesce the
    -- event/frame signals and read them on a later frame after Blizzard has
    -- populated the new NPC and text.
    local deferredSpeechEvents = {
        QUEST_GREETING = true,
        GOSSIP_SHOW = true,
    }
    local deferredEventGeneration = {}
    -- The last read asked for an event wins, and a close of its window cancels it.
    local function DispatchLater(event, source, delay)
        local generation = (deferredEventGeneration[event] or 0) + 1
        deferredEventGeneration[event] = generation
        self:ScheduleTimer(function()
            if deferredEventGeneration[event] == generation then
                DispatchDirectEvent(event, source)
            end
        end, delay)
    end
    local function SignalDirectEvent(event, source)
        if event == "QUEST_FINISHED" then
            deferredEventGeneration.QUEST_GREETING = (deferredEventGeneration.QUEST_GREETING or 0) + 1
        elseif event == "GOSSIP_CLOSED" then
            deferredEventGeneration.GOSSIP_SHOW = (deferredEventGeneration.GOSSIP_SHOW or 0) + 1
        end
        if not deferredSpeechEvents[event] then
            DispatchDirectEvent(event, source)
            return
        end
        DispatchLater(event, source .. " (deferred)", 0.1)
    end

    self.directEventFrame = CreateFrame("Frame")
    for _, event in ipairs(directEvents) do
        local registered, registerError = pcall(self.directEventFrame.RegisterEvent, self.directEventFrame, event)
        if registered then
            directEventLookup[event] = true
        else
            table.insert(self.eventBridgeErrors, format("Direct %s: %s", event, tostring(registerError)))
        end
    end
    self.directEventFrame:SetScript("OnEvent", function(frame, event)
        -- Before the deferral: the greeting is already playing.
        if deferredSpeechEvents[event] then
            pcall(self.MuteGreetingAhead, self, event)
        end
        SignalDirectEvent(event, "direct frame")
    end)

    -- Keep UI fallbacks only for NPC greetings. Quest narration is exclusively
    -- handled by the stabilized watcher.
    local panelEvents = {
        { frame = QuestFrameGreetingPanel, event = "QUEST_GREETING" },
        { frame = GossipFrame, event = "GOSSIP_SHOW" },
    }
    for _, binding in ipairs(panelEvents) do
        if binding.frame and binding.frame.HookScript then
            local event = binding.event
            local hooked, hookError = pcall(binding.frame.HookScript, binding.frame, "OnShow", function()
                    SignalDirectEvent(event, "panel OnShow")
                end)
            if not hooked then
                table.insert(self.eventBridgeErrors, format("Panel %s: %s", event, tostring(hookError)))
            end
        end
    end

    -- Hook the exact Blizzard dispatcher that updates the visible quest
    -- panels. This runs after Blizzard has populated GetQuestID/GetTitleText.
    if QuestFrame_OnEvent then
        local hooked, hookError = pcall(hooksecurefunc, "QuestFrame_OnEvent", function(frame, event)
                if directEventLookup[event] then
                    SignalDirectEvent(event, "QuestFrame_OnEvent hook")
                end
            end)
        if not hooked then
            table.insert(self.eventBridgeErrors, "QuestFrame_OnEvent: " .. tostring(hookError))
        end
    end

    if next(self.eventBridgeErrors) then
        Debug:Record("event-bridge-partial", format("Quest watcher is active; %d optional bridge component(s) failed",
            #self.eventBridgeErrors))
    else
        Debug:Record("event-bridge-ready", "Stabilized quest watcher and deferred greeting bridge are registered")
    end

    -- The folders of the players that registered this session, stopped at the top of this
    -- file. Disabling one takes effect on the next login only. Nothing is read from their
    -- saved variables: every player starts this release with settings of its own.
    --
    -- Through pcall in case a client refuses DisableAddOn to an addon (Forever accepts it,
    -- checked 2026-10-04): every quest hook below this still has to be installed. The
    -- duplicate is stopped for the session either way.
    local disabled = {}
    for _, folder in ipairs(supersededFolders) do
        pcall(DisableAddOn, folder)
        table.insert(disabled, format('"%s"', folder))
    end

    if next(disabled) and not self.db.profile.SeenDuplicatePlayerDialog then
        local text = format([[%s was also enabled. It has been disabled for the next login, and its event handler was stopped for this session.|n|nKeep your sound pack enabled - "Spoken Audio: Quests" or the older "AI_VoiceOverData_Vanilla", either works. You can delete or leave the old player disabled, then /reload.]],
            table.concat(disabled, " and "))
        if IsGamepadUI() then
            Say(text)
        else
            StaticPopupDialogs["VOICEOVER_REDUX_DUPLICATE_ADDON"] =
            {
                text = "Spoken Quests|n|n" .. text,
                button1 = OKAY,
                timeout = 0,
                whileDead = 1,
                OnAccept = function()
                    self.db.profile.SeenDuplicatePlayerDialog = true
                end,
            }
            StaticPopup_Show("VOICEOVER_REDUX_DUPLICATE_ADDON")
        end
    end

    local function MakeAbandonQuestHook(field, getFieldData)
        return function()
            local data = NotSecret(getFieldData())
            if data == nil then
                return
            end
            local soundsToRemove = {}
            for _, soundData in ipairs(Player:Queued()) do
                if Enums.SoundEvent:IsQuestEvent(soundData.event) and soundData[field] == data then
                    table.insert(soundsToRemove, soundData)
                end
            end

            -- From the last, so the speaking line goes after its quest's waiting lines: then it fades
            -- out if nothing at all waits behind it, and is cut when any line waits behind it.
            for i = #soundsToRemove, 1, -1 do
                Player:Remove(soundsToRemove[i])
            end
        end
    end
    if C_QuestLog and C_QuestLog.AbandonQuest then
        hooksecurefunc(C_QuestLog, "AbandonQuest", MakeAbandonQuestHook("questID", function() return C_QuestLog.GetAbandonQuest() end))
    elseif AbandonQuest then
        hooksecurefunc("AbandonQuest", MakeAbandonQuestHook("questName", function() return GetAbandonQuestName() end))
    end

    if QuestLog_Update then
        hooksecurefunc("QuestLog_Update", function()
            QuestOverlayUI:Update()
        end)
    end

    if C_GossipInfo and C_GossipInfo.SelectOption then
        -- The game's window picks by id, DialogueUI by the option's index in the page.
        for name, field in pairs({ SelectOption = "gossipOptionID", SelectOptionByIndex = "orderIndex" }) do
            if C_GossipInfo[name] then
                hooksecurefunc(C_GossipInfo, name, function(pick)
                    gossipOptionPicked = true
                    pick = NotSecret(pick)
                    if lastGossipOptions and pick then
                        for _, info in ipairs(lastGossipOptions) do
                            if NotSecret(info[field]) == pick then
                                selectedGossipOption = NotSecret(info.name)
                                break
                            end
                        end
                        lastGossipOptions = nil
                    end
                end)
            end
        end
    elseif SelectGossipOption then
        hooksecurefunc("SelectGossipOption", function(index)
            gossipOptionPicked = true
            index = NotSecret(index)
            if lastGossipOptions and index then
                selectedGossipOption = NotSecret(lastGossipOptions[1 + (index - 1) * 2])
                lastGossipOptions = nil
            end
        end)
    end
end

--- Tells Spoken the player's choice, so another addon's tracker or quest log can follow it.
function Addon:ReportPlayButtons()
    if not (Spoken and Spoken.SetPlayButtonsShown) then return end
    local profile = self.db.profile
    Spoken:SetPlayButtonsShown("quest-log", profile.QuestLogPlayButton ~= false)
    Spoken:SetPlayButtonsShown("tracker", profile.TrackerPlayButton ~= false)
end

function Addon:RefreshConfig()
    Player:RefreshConfig()
    self:ReportPlayButtons()
    QuestOverlayUI:RefreshQuestLog()
    QuestOverlayUI.UpdateTrackerButtons()
    if self:IsAutoplayOn() and self.WakeAutoQuestWatcher then
        self:WakeAutoQuestWatcher()
    end
end

local function GossipSoundDataAdded(soundData)
    -- Save current gossip sound data for dialog/frame sync option
    currentGossipSoundData = soundData
end

--- Whether `soundData` is the open quest or gossip page's line, not one played from the quest log
--- or the Compendium.
function Addon:IsPageLine(soundData)
    return soundData ~= nil and (soundData == currentQuestSoundData or soundData == currentGossipSoundData)
end

local function QuestSoundDataAdded(soundData)
    -- Save current quest sound data for dialog/frame sync option
    currentQuestSoundData = soundData
    local offer = Addon.openQuestOffer
    if offer and soundData.event == Enums.SoundEvent.QuestAccept then
        -- CaptureQuestSnapshot may have seen the previous quest's globals. The dispatched page's
        -- resolved ID is authoritative for the offer that is now being queued.
        offer.questID = soundData.questID
        offer.soundData = soundData
    end
    if IsQuestTurnInSoundData(soundData) then
        local turnIn = FindQuestTurnIn(soundData.questID, soundData.title)
        if not turnIn then
            turnIn = NewQuestTurnIn(soundData.questID, soundData.title)
        else
            Addon.openQuestTurnIn = turnIn
        end
        table.insert(turnIn.soundData, soundData)
    end
end

--- QUEST_FINISHED has no accepted/turned-in flag. QUEST_ACCEPTED and QUEST_TURNED_IN are the
--- signals that prove completion, but the normal click path reports QUEST_FINISHED first, while
--- other clients report the completion signal first. Keep the offer alive briefly so the direct
--- signal can cancel its close stop; a declined offer is removed only when the stop waits for
--- acceptance.
function Addon:MarkQuestOfferAccepted(questID)
    local offer = self.openQuestOffer
    local acceptedID, offerID = tonumber(questID), tonumber(offer and offer.questID)
    if not offer or acceptedID and acceptedID ~= 0 and offerID and offerID ~= acceptedID then return end
    offer.accepted = true
    if offer.closeTimer then
        self:CancelTimer(offer.closeTimer)
        offer.closeTimer = nil
    end
    -- The line plays on now, so the narrator may show it.
    Player:RefreshConfig()
end

--- QUEST_FINISHED can arrive before QUEST_TURNED_IN, just as it can before QUEST_ACCEPTED. There
--- is no separate decline event, so keep the turn-in pages alive briefly so the direct
--- QUEST_TURNED_IN signal can cancel their close stop.
function Addon:MarkQuestTurnedIn(questID)
    local turnIn = FindQuestTurnIn(questID)
    local turnedInID = tonumber(questID)
    if not turnIn and (not turnedInID or turnedInID == 0) then
        turnIn = self.openQuestTurnIn
    end
    if not turnIn then return end
    turnIn.turnedIn = true
    -- Stop only after a real hand-in. QUEST_FINISHED also closes the progress panel while the
    -- player advances to the reward panel, so stopping there would cut off the progress text.
    if self.db.profile.Audio.StopAudioOnDisengage and self.db.profile.Audio.StopOnAccept then
        for _, soundData in ipairs(turnIn.soundData) do
            Player:Remove(soundData)
        end
    end
    if turnIn.closeTimer then
        self:CancelTimer(turnIn.closeTimer)
        turnIn.closeTimer = nil
    end
    Player:RefreshConfig()
end

local function TurnInOf(soundData)
    for _, record in ipairs(QuestTurnInRecords()) do
        for _, line in ipairs(record.soundData) do
            if line == soundData then
                return record
            end
        end
    end
end

--- Whether closing the window stops `soundData`, at once or after the accept grace, as
--- QUEST_FINISHED and GOSSIP_CLOSED do. DialogueUI tells the game only after hiding its window, and
--- the narrator must not show the line in between.
function Addon:EndsWithWindow(soundData)
    local audio = self.db.profile.Audio
    if not audio.StopAudioOnDisengage then
        return false
    end
    local offer = self.openQuestOffer
    if offer and offer.soundData == soundData then
        return audio.StopOnAccept or not offer.accepted
    end
    local turnIn = TurnInOf(soundData)
    if turnIn then
        return audio.StopOnAccept or not turnIn.turnedIn
    end
    return self:IsPageLine(soundData) or soundData ~= nil and closingGossipLines[soundData] == true
end

function Addon:StopsProgressOnReward()
    local audio = self.db.profile.Audio
    return audio.StopAudioOnDisengage and audio.StopProgressOnReward
end

--- With Stop When Window Closes on, stops the lines whose text `event`'s page has just replaced.
--- A trainer's or vendor's window has no text to replace them, so they play on there.
---@param event string
function Addon:StopReplacedLines(event)
    if not self.db.profile.Audio.StopAudioOnDisengage then
        return
    end
    local speech = SPEECH_EVENTS[event]
    local shown = speech and speech.text()
    -- Gossip text can arrive after its event, and until then it replaces nothing.
    if speech and not (shown and shown:find("%S")) then
        return
    end
    local queued = Player:Queued()
    -- From the last, so a waiting line does not start as the speaking one goes.
    for i = #queued, 1, -1 do
        local line = queued[i]
        if Enums.SoundEvent:IsGossipEvent(line.event) then
            if speech and line.text == shown then
                -- Back on the page it was read from, so it ends with this window again.
                currentGossipSoundData = line
            else
                Player:Remove(line)
            end
        elseif event == "QUEST_COMPLETE" and line.event == Enums.SoundEvent.QuestProgress
            and self:StopsProgressOnReward() then
            local turnIn = TurnInOf(line)
            -- After a hand-in, Stop Narration When Accepting decides.
            if turnIn and not turnIn.turnedIn then
                Player:Remove(line)
            end
        end
    end
end

function ResolveQuestID(source, questID, questTitle, targetName, questText, quiet)
    if questID and questID ~= 0 then
        return questID
    end

    -- On current Classic clients GetQuestID can briefly return 0 while the
    -- QUEST_DETAIL frame is already populated. Resolve it through the loaded
    -- data module's title/NPC/text index instead of silently abandoning the
    -- event. This also handles ambiguous repeated quest titles.
    local fallbackID = DataModules:GetQuestID(source, questTitle or "", targetName or "", questText or "")
    if fallbackID then
        if quiet then
            return fallbackID
        end
        Debug:Record("quest-id-fallback", format("Resolved %q to quest ID %d", questTitle or "", fallbackID))
        return fallbackID
    end

    if quiet then
        return
    end
    Debug:Record("quest-id-missing", format("The client returned quest ID 0 and the data module could not resolve %q",
        questTitle or ""))
end

local function QueueRead(soundData, manual)
    local skipped = not manual and Addon:SkipsQuestLine(soundData.event, soundData.questID)
    if skipped then
        Debug:Record("quest-heard", format("Not reading quest %d: its %s %s", soundData.questID,
            QuestMoment(soundData.event), skipped == "muted" and "is muted" or "was heard on this account"))
        if Spoken and Spoken.EndMuteGameDialogueAhead then Spoken:EndMuteGameDialogueAhead() end
        return
    end
    -- Read now: the giver may be out of sight by the time a line that waits is looked up.
    -- A shared quest is read as its giver's, not as the player's whose window it was.
    local page = questSnapshotInUse
    soundData.npcSex = page and page.guid == soundData.unitGUID and page.npcSex
        or Utils:GetSexForGUID(soundData.unitGUID)
    -- A read from the snapshot of a window that has already closed has nothing left to wait for.
    -- A quest-log page has no NPC window behind it and is never accepted, so it is not held.
    if not manual and Addon.db.profile.Audio.ReadAfterAccept and not questSnapshotInUse
        and lastQuestEvent then
        HoldRead(soundData)
        -- Held counts as handled for the watcher, or it would read the quest again once the window closes.
        MarkQuestSnapshotRead(EVENT_OF_SOUND[soundData.event], soundData.questID)
        local state = Addon.autoQuestState
        if state then
            state.completedKey = state.candidateKey
            MarkHandled(state, state.candidateKey)
        end
        return
    end
    if questSnapshotInUse and not questSnapshotInUse.inOpenWindow then
        -- Its window closed before it started, so no later close is its own.
        soundData.addedCallback = nil
    end
    Player:Enqueue(soundData, manual)
end

function Addon:QUEST_DETAIL(_, manual)
    local questID, questTitle, questText, guid, targetName, isObjectOrItem = ReadQuestFields("QUEST_DETAIL")

    Debug:Record("quest-detail", format("QUEST_DETAIL: raw ID %s, title %q, NPC %q",
        tostring(questID or "nil"), questTitle or "", targetName or ""))
    questID = ResolveQuestID("accept", questID, questTitle, targetName, questText)
    if not questID then
        return
    end

    local type = guid and Utils:GetGUIDType(guid)
    if type == Enums.GUID.Item then
        -- Allow quests started from items to have VO, book icon will be displayed for them
    elseif not type or not Enums.GUID:CanHaveID(type) then
        -- If the quest is started by something that we cannot extract the ID of (e.g. Player, when sharing a quest) - try to fallback to a questgiver from a module's database
        local id
        type, id = DataModules:GetQuestLogQuestGiverTypeAndID(questID)
        guid = id and Enums.GUID:CanHaveID(type) and Utils:MakeGUID(type, id) or guid
        targetName = id and DataModules:GetObjectName(type, id) or targetName or "Unknown Name"
    end

    -- print("QUEST_DETAIL", questID, questTitle);
    ---@type SoundData
    local soundData = {
        event = Enums.SoundEvent.QuestAccept,
        questID = questID,
        name = targetName,
        title = questTitle,
        text = questText,
        unitGUID = guid,
        unitIsObjectOrItem = isObjectOrItem,
        addedCallback = QuestSoundDataAdded,
    }
    QueueRead(soundData, manual)
end

function Addon:QUEST_PROGRESS(_, manual)
    local questID, questTitle, questText, guid, targetName, isObjectOrItem = ReadQuestFields("QUEST_PROGRESS")

    Debug:Record("quest-progress", format("QUEST_PROGRESS: raw ID %s, title %q, NPC %q",
        tostring(questID or "nil"), questTitle or "", targetName or ""))
    questID = ResolveQuestID("progress", questID, questTitle, targetName, questText)
    if not questID then
        return
    end

    ---@type SoundData
    local soundData = {
        event = Enums.SoundEvent.QuestProgress,
        questID = questID,
        name = targetName,
        title = questTitle,
        text = questText,
        unitGUID = guid,
        unitIsObjectOrItem = isObjectOrItem,
        addedCallback = QuestSoundDataAdded,
    }
    QueueRead(soundData, manual)
end

function Addon:QUEST_COMPLETE(_, manual)
    local questID, questTitle, questText, guid, targetName, isObjectOrItem = ReadQuestFields("QUEST_COMPLETE")

    Debug:Record("quest-complete", format("QUEST_COMPLETE: raw ID %s, title %q, NPC %q",
        tostring(questID or "nil"), questTitle or "", targetName or ""))
    questID = ResolveQuestID("complete", questID, questTitle, targetName, questText)
    if not questID then
        return
    end


    -- print("QUEST_COMPLETE", questID, questTitle);
    ---@type SoundData
    local soundData = {
        event = Enums.SoundEvent.QuestComplete,
        questID = questID,
        name = targetName,
        title = questTitle,
        text = questText,
        unitGUID = guid,
        unitIsObjectOrItem = isObjectOrItem,
        addedCallback = QuestSoundDataAdded,
    }
    QueueRead(soundData, manual)
end

-- A greeting's text as a short key: the full text of every greeting heard would swell the saved
-- variables. A sum kept below 2^31, so it stays exact in a double.
local function TextKey(text)
    local h = 5381
    for i = 1, string.len(text) do
        h = h * 33 + string.byte(text, i)
        h = h - math.floor(h / 2147483647) * 2147483647
    end
    return format("%08x", h)
end

-- Keyed by ID because a GUID's last part is the spawn: new on a respawn, a server restart and,
-- on Forever, each session. Object IDs overlap creature IDs, so an object's key is a string.
local function LastingSpeakerKey(guid)
    local id, guidType = Utils:ReadIDFromGUID(guid)
    if guidType == Enums.GUID.GameObject then
        return "o" .. id
    end
    return id
end

local function SpeakerKey(guid)
    return LastingSpeakerKey(guid) or guid or "unknown"
end

local function HeardTexts(seen, key)
    if type(seen[key]) ~= "table" then
        seen[key] = {}
    end
    return seen[key]
end

local function HeardStore(self)
    if self.db.profile.Audio.GossipFrequency == Enums.GossipFrequency.OncePerSession then
        return sessionGreetingsHeard
    end
    return self.db.char.hasSeenGossipForNPC
end

--- A key that holds anything but a table names no text, so it counts as unheard.
function Addon:HasHeardGreeting(guid, text)
    if not text then
        return false
    end
    local heard = HeardStore(self)[SpeakerKey(guid)]
    return type(heard) == "table" and heard[TextKey(text)] == true
end

--- For when the text is not known yet.
function Addon:HasHeardAnyGreeting(guid)
    return type(HeardStore(self)[SpeakerKey(guid)]) == "table"
end

--- Clears this session's greetings too.
function Addon:ForgetGreetingsHeard()
    self.db.char.hasSeenGossipForNPC = {}
    sessionGreetingsHeard = {}
end

--- Keeps greetings heard under GUIDs from playing again. A GUID marked `true` holds no text and
--- counts as unheard anyway, so it goes.
function Addon:FoldGreetingsHeardByGUID()
    local seen = self.db.char.hasSeenGossipForNPC
    local lastingKeyOf = {}
    for key in pairs(seen) do
        local lastingKey = LastingSpeakerKey(key)
        if lastingKey then
            lastingKeyOf[key] = lastingKey
        end
    end
    -- Collected first: a key added to a table while `pairs` walks it breaks the walk.
    for guid, lastingKey in pairs(lastingKeyOf) do
        local texts = seen[guid]
        seen[guid] = nil
        if type(texts) == "table" then
            local merged = HeardTexts(seen, lastingKey)
            for textKey, heard in pairs(texts) do
                merged[textKey] = heard
            end
        end
    end
end

function Addon:MarkGreetingHeard(guid, text)
    local key, textKey = SpeakerKey(guid), TextKey(text)
    HeardTexts(self.db.char.hasSeenGossipForNPC, key)[textKey] = true
    HeardTexts(sessionGreetingsHeard, key)[textKey] = true
end

-- The saved names of the two mute lists: NPCs by SpeakerKey, lines by LineKey.
local MUTED_NPCS, MUTED_LINES = "ignoredGossipNPCs", "mutedLines"

function Addon:SharesMutes()
    return self.db.global.ShareMutes == true
end

--- Moves this character's lists to where Mutes Apply To keeps them, so switching unmutes nothing here.
--- Runs on every read because each character is behind the choice until it next logs in, and Forever
--- can change db.char after OnInitialize.
local function SettleMutes(db, shared)
    local char, global = db.char, db.global
    if (char.mutesShared == true) == shared then
        return
    end
    for _, list in ipairs({ MUTED_NPCS, MUTED_LINES }) do
        local from, to = global, char
        if shared then from, to = char, global end
        to[list] = to[list] or {}
        for key, name in pairs(from[list] or {}) do
            to[list][key] = to[list][key] or name
        end
        if shared then char[list] = {} end
    end
    char.mutesShared = shared or nil
end

local function Muted(self, list)
    local shared = self:SharesMutes()
    SettleMutes(self.db, shared)
    local home = shared and self.db.global or self.db.char
    home[list] = home[list] or {}
    return home[list]
end

function Addon:SetSharesMutes(on)
    -- Settled first: a character still behind an earlier choice would otherwise skip it.
    Muted(self, MUTED_NPCS)
    if on and not self:SharesMutes() then
        -- Lists left from an earlier All Characters would mute again what was unmuted since.
        self.db.global[MUTED_NPCS], self.db.global[MUTED_LINES] = nil, nil
    end
    self.db.global.ShareMutes = on and true or nil
    self:MutesChanged()
end

function Addon:MutedNPCs() return Muted(self, MUTED_NPCS) end
function Addon:MutedLines() return Muted(self, MUTED_LINES) end

--- Keyed by creature ID, so one choice covers every spawn.
function Addon:IsNPCMuted(guid)
    return guid ~= nil and self:MutedNPCs()[SpeakerKey(guid)] ~= nil
end

-- The speaker is left out: several beggars share one line and one recording. Nil for a line that
-- cannot be told again.
local function LineKey(clip)
    local event = clip.event
    if event == Enums.SoundEvent.NPCChatter or event == Enums.SoundEvent.QuestFollowup then
        return clip.lineID and "f" .. clip.lineID or nil
    elseif Enums.SoundEvent:IsGossipEvent(event) then
        return clip.text and "g" .. TextKey(clip.text) or nil
    end
    local quest = HeardQuestKey(event, clip.questID)
    return quest and "q" .. quest
end

function Addon:IsLineMuted(clip)
    local key = LineKey(clip)
    return key ~= nil and self:MutedLines()[key] ~= nil
end

function Addon:IsVisibleGreetingMuted(event)
    local speech = SPEECH_EVENTS[event]
    return speech ~= nil and self:IsLineMuted({ event = speech.sound, text = speech.text() })
end

function Addon:IsChatterMuted(npcID, lineID)
    return self:MutedNPCs()[npcID] ~= nil
        or self:IsLineMuted({ event = Enums.SoundEvent.NPCChatter, lineID = lineID })
end

function Addon:CanMuteLine(clip)
    return LineKey(clip) ~= nil
end

--- Not on a quest's line: muting an NPC leaves its quests read, so the button would seem to do nothing.
function Addon:CanMuteSpeaker(clip)
    return clip.unitGUID ~= nil
        and (clip.event == Enums.SoundEvent.NPCChatter or Enums.SoundEvent:IsGossipEvent(clip.event))
end

--- Only an NPC a pack voices, so the toggle never sits on a window Spoken has nothing to read for.
function Addon:CanIgnoreNPC(clip)
    return clip.unitGUID ~= nil and Enums.SoundEvent:IsGossipEvent(clip.event) and DataModules:HasGossipFor(clip)
end

--- A clip-shaped record stands in when nothing has been queued for the NPC yet.
function Addon:CurrentGossipClip()
    local event = GetVisibleDialogueEvent()
    local speech = SPEECH_EVENTS[event]
    local guid = speech and Utils:GetNPCGUID()
    if not guid then
        return nil
    end
    if currentGossipSoundData and currentGossipSoundData.unitGUID == guid
        and Enums.SoundEvent:IsGossipEvent(currentGossipSoundData.event) then
        return currentGossipSoundData, event
    end
    return { event = speech.sound, unitGUID = guid, name = Utils:GetNPCName(),
        unitIsObjectOrItem = Utils:IsNPCObjectOrItem() }, event
end

--- Chat lines from Gossip, under its own name.
function Addon:GossipSay(text)
    print("|cFF00CCFFSpoken Gossip:|r " .. text)
end

--- Not under Gossip's name: a mute covers more than Gossip.
function Addon:MuteSay(text)
    print("|cFF00CCFFSpoken:|r " .. text)
end

function Addon:MutesChanged()
    if DialogPlayButton then DialogPlayButton:Refresh() end
    if Spoken and Spoken.RefreshHistory then Spoken:RefreshHistory() end
end

--- `name` nil unmutes. `covers` says which waiting clips the mute silences.
local function SetMuted(self, list, key, name, covers)
    Muted(self, list)[key] = name
    if name then
        for _, clip in ipairs(Player:Queued()) do
            if covers(clip) then
                Player:Remove(clip)
            end
        end
    end
    self:MutesChanged()
end

--- Mute or restore by the list's key, which the settings page holds where no GUID is at hand.
--- The name is kept for that list; the key alone names no one.
function Addon:SetNPCMutedKey(key, name, muted)
    SetMuted(self, MUTED_NPCS, key, muted and (name or "NPC") or nil,
        function(clip) return self:CanMuteSpeaker(clip) and SpeakerKey(clip.unitGUID) == key end)
end

function Addon:SetLineMutedKey(key, words, muted)
    SetMuted(self, MUTED_LINES, key, muted and words or nil,
        function(clip) return LineKey(clip) == key end)
end

function Addon:ToggleNPCMuted(guid, name)
    local muted = not self:IsNPCMuted(guid)
    self:SetNPCMutedKey(SpeakerKey(guid), name, muted)
    self:MuteSay(format(muted and L.MUTE_NPC_DONE or L.UNMUTE_NPC_DONE, name or "NPC"))
end

local EXCERPT_LENGTH = 80

--- The start of `text` on one line: the list of mutes gives each a single row, and saves it.
local function Excerpt(text)
    text = string.gsub(text, "[ \t\r\n]+", " ")
    local chars = {}
    for char in string.gmatch(text, "[%z\1-\127\194-\244][\128-\191]*") do
        if #chars == EXCERPT_LENGTH then
            return table.concat(chars) .. "..."
        end
        table.insert(chars, char)
    end
    return text
end

function Addon:ToggleLineMuted(clip)
    local muted = not self:IsLineMuted(clip)
    local whose = clip.questID and clip.title or clip.name or "NPC"
    self:SetLineMutedKey(LineKey(clip), format("%s: %s", whose, Excerpt(clip.text or "")), muted)
    self:MuteSay(muted and L.MUTE_LINE_DONE or L.UNMUTE_LINE_DONE)
end

function Addon:ToggleTargetMuted()
    local guid = UnitExists("target") and NotSecret(UnitGUID("target"))
    if not (guid and Utils:GetCreatureIDFromGUID(guid)) then
        self:MuteSay(L.MUTE_NO_TARGET)
        return
    end
    self:ToggleNPCMuted(guid, NotSecret(UnitName("target")))
end

function Addon:ForgetMutes()
    wipe(self:MutedNPCs())
    wipe(self:MutedLines())
    self:MutesChanged()
end

local function OpenPageHasQuests()
    return GetNumGossipActiveQuests() > 0 or GetNumGossipAvailableQuests() > 0
end

--- For the next right-click on this NPC. Called as the window is read, not as it opens: until then
--- the NPC and text can still be the last window's.
local function NoteRepeatingGreeting(self, guid, text)
    -- A page behind an option does not list the quests the NPC opens with.
    if gossipOptionPicked then
        return
    end
    local key = LastingSpeakerKey(guid)
    if key then
        -- The line, not a flag: the player can mute or unmute it before the next click.
        self.db.char.npcsRepeatingGreeting[key] = not OpenPageHasQuests()
            and LineKey({ event = Enums.SoundEvent.Gossip, text = text }) or nil
    end
end

--- A guess, made before the window opens. Muting for a greeting that is not read silences the NPC
--- for nothing, so an unsure answer is no.
function Addon:ExpectsGreetingRead(guid)
    local frequency = self.db.profile.Audio.GossipFrequency
    if frequency == Enums.GossipFrequency.Always or not self:HasHeardAnyGreeting(guid) then
        return true
    end
    local line = self.db.char.npcsRepeatingGreeting[SpeakerKey(guid)]
    return frequency == Enums.GossipFrequency.OncePerQuestNPC
        and line ~= nil and self:MutedLines()[line] == nil
end

---@param followsOption boolean? the page was reached by picking one of the NPC's options
function Addon:ShouldPlayGossip(guid, text, manual, followsOption)
    local npcKey = guid or "unknown"

    -- Asked for by name, so having heard it before does not stand in the way.
    if manual then
        return true
    end

    if self:IsNPCMuted(guid) then
        Debug:Note("gossip", npcKey .. ":ignored", "line from %s not read: this NPC is muted", npcKey)
        return
    end
    if self:IsLineMuted({ event = Enums.SoundEvent.Gossip, text = text }) then
        Debug:Note("gossip", npcKey .. ":line-muted", "line from %s not read: this line is muted", npcKey)
        return
    end

    if self:IsNever() then
        Debug:Note("gossip", "never", "greetings not read: NPC Greetings is set to never")
        return
    end
    if toldUnreadable == npcKey and Spoken:IsUnreadable(text) then
        Debug:Note("gossip", npcKey .. ":told", "line from %s not read: already said that this character does not know the language", npcKey)
        return
    end
    -- The once-per settings hold back the greeting an NPC opens with, not the pages after it.
    if followsOption then
        return true
    end

    local frequency = self.db.profile.Audio.GossipFrequency
    local heard = self:HasHeardGreeting(guid, text)

    -- Asked again for the same NPC while its window stays open; the log says it once.
    if frequency == Enums.GossipFrequency.OncePerQuestNPC then
        if heard and OpenPageHasQuests() then
            Debug:Note("gossip", npcKey .. ":quest-npc", "greeting of %s not read: an NPC with quests, this greeting heard before (NPC Greetings: once for quest givers)", npcKey)
            return
        end
    elseif frequency == Enums.GossipFrequency.OncePerNPC then
        if heard then
            Debug:Note("gossip", npcKey .. ":once", "greeting of %s not read: this greeting heard before (NPC Greetings: once per greeting)", npcKey)
            return
        end
    elseif frequency == Enums.GossipFrequency.OncePerSession then
        if heard then
            Debug:Note("gossip", npcKey .. ":session", "greeting of %s not read: this greeting heard earlier this session (NPC Greetings: once per session)", npcKey)
            return
        end
    end

    return true
end

--- An NPC's own greeting starts the moment its dialog opens, and the line that replaces it
--- is read off the dialog a moment later -- 0.1s for gossip, 0.4s of stable globals for a
--- quest. The player muting the game's dialogue only once that line started is what cut the
--- greeting off mid-word, so for a dialog that is going to be read the mute is taken here,
--- in the frame the dialog opened, and the greeting is not heard at all. A dialog nothing
--- will be read for keeps its greeting: that is what the lookups below are for.
---@param event string
---@return boolean? muted
local function TakeGreetingMute(self, event)
    EndGreetingTextWait()
    if not Spoken.MuteGameDialogueAhead or not self:IsPageOn(event) or not self:ReadsItself(event)
        or self.dataModulesPending or not Player.source then
        return
    end
    local quest = QUEST_EVENTS[event]
    if not (SPEECH_EVENTS[event] or quest) then
        return
    end
    -- A quest read that waits for the accept leaves the NPC's greeting alone.
    if quest and self.db.profile.Audio.ReadAfterAccept then
        return
    end
    -- Game Greeting First: nothing is cut, and the line waits for the greeting instead.
    if GreetingFirst:IsOn() then
        GreetingFirst:Open()
        return
    end
    -- Silenced only where a pack reads the line; any other NPC keeps its greeting. A quest whose
    -- ID is not known yet is muted too: its greeting starts now, and with no line the mute lifts.
    local questID = quest and CurrentQuestID()
    -- A line heard on the account is not read, so muting would leave the page silent.
    if quest and self:SkipsQuestLine(quest.sound, questID) then
        return
    end
    if (quest and (not questID or questID == 0)) or self:ExpectedLine(event) then
        local muted = Spoken:MuteGameDialogueAhead(self:PartOfPage(event) == "gossip" and Player.gossipSource or Player.source)
        greetingMutedFor = muted and SPEECH_EVENTS[event] and event or nil
        return muted
    end
end

---@param event string
function Addon:MuteGreetingAhead(event)
    local muted = TakeGreetingMute(self, event)
    -- The click only guessed: a window with nothing to read keeps its greeting.
    if clickTookMute and not muted then
        Spoken:EndMuteGameDialogueAhead()
    end
    clickTookMute = nil
end

--- A greeting can start before any window event, and that gap is heard.
---@param button string
function Addon:MuteGreetingOnClick(button)
    if button ~= "RightButton" or not Spoken.MuteGameDialogueAhead or not self:IsPageOn("GOSSIP_SHOW")
        or not self:IsAutoplayOn() or self:IsNever() or self.dataModulesPending or not Player.gossipSource
        or GreetingFirst:IsOn() then
        return
    end
    local unit = "mouseover"
    local guid = NotSecret(UnitGUID(unit))
    if not guid or (UnitIsPlayer and NotSecret(UnitIsPlayer(unit)))
        or NotSecret(UnitCanAttack("player", unit)) or NotSecret(UnitIsDead(unit)) then
        return
    end
    if self:IsNPCMuted(guid) then
        return
    end
    if not self:ExpectsGreetingRead(guid) then
        return
    end
    if DataModules:HasGossipFor({ unitGUID = guid, name = NotSecret(UnitName(unit)), unitIsObjectOrItem = false }) then
        clickTookMute = Spoken:MuteGameDialogueAhead(Player.gossipSource)
    end
end

--- Whether the read of a greeting window found no text yet, with the mute its opening took
--- still held. On a first talk to an NPC the client has not shown before, the window's text can
--- arrive after the event, so the window is read again every GREETING_TEXT_WAIT seconds, up to
--- GREETING_TEXT_TRIES times while the mute holds: the count starts again with the next window,
--- and a close ends it. A read that finds text and no line is a real miss, and gives the NPC its
--- voice back at once.
---@param event string
---@param text string? what the window's text read as
---@param manual boolean?
---@return boolean waiting true when the read is to be tried again, so this one stops
function Addon:WaitsForGreetingText(event, text, manual)
    if manual or greetingMutedFor ~= event or (text and text:find("%S")) then
        return false
    end
    if greetingTextTries >= GREETING_TEXT_TRIES then
        return false
    end
    greetingTextTries = greetingTextTries + 1
    local wait = greetingWait
    self:ScheduleTimer(function()
        -- Past the mute's deadline the NPC's greeting is heard again, and a line read now would
        -- start over it.
        if wait == greetingWait and Spoken:IsMutingGameDialogueAhead() then
            self:DispatchDirectEvent(event, "text not there yet, read again")
        end
    end, GREETING_TEXT_WAIT)
    return true
end

--- The text autoplay will read for the dialog that just opened, or nil. Asked before the line is
--- queued; `textIsCurrent` when the page is drawn, to check its own line, not just the speaker.
---@param event string
---@param textIsCurrent boolean?
---@return string?
function Addon:ExpectedLine(event, textIsCurrent)
    if not self:IsPageOn(event) or not self:ReadsItself(event) or self.dataModulesPending or not Player.source
        or (Spoken.ReadsHere and not Spoken:ReadsHere()) then
        return nil
    end
    local speech, quest = SPEECH_EVENTS[event], QUEST_EVENTS[event]
    if speech then
        -- The page text is not to be trusted yet (see the deferred read), so this asks only
        -- whether any pack voices this speaker at all.
        local guid = Utils:GetNPCGUID()
        local speaker = { unitGUID = guid, name = Utils:GetNPCName(), unitIsObjectOrItem = Utils:IsNPCObjectOrItem() }
        if not guid and not speaker.name then
            return nil
        end
        local followsOption = event == "GOSSIP_SHOW" and gossipOptionPicked
        -- Whether the greeting was heard goes by its text, so the text on screen is the best
        -- guess there is. A stale one costs only the NPC's own greeting being cut or not.
        if not self:ShouldPlayGossip(guid, speech.text(), false, followsOption)
            or not DataModules:HasGossipFor(speaker) then
            return nil
        end
        if textIsCurrent and not self:GetVisibleLine(event) then
            return nil
        end
        return speech.text() or ""
    elseif quest then
        if self.db.profile.Audio.ReadAfterAccept then
            return nil
        end
        -- The quest ID can still be the previous quest's this early; the worst that costs is
        -- one greeting muted for nothing, or one cut off as it was before.
        local questID = CurrentQuestID()
        if not questID or questID == 0 then
            return nil
        end
        local text = quest.text() or ""
        local line = { event = quest.sound, questID = questID, text = text, unitGUID = Utils:GetNPCGUID() }
        if not DataModules:PrepareSound(line) then
            return nil
        end
        return text
    end
    return nil
end

function Addon:QUEST_GREETING(event, manual)
    local guid = Utils:GetNPCGUID()
    local targetName = Utils:GetNPCName()
    local greetingText = NotSecret(GetGreetingText())

    -- Can happen if the player interacted with an NPC while having main menu or options opened
    if not guid and not targetName then
        return
    end
    if self:WaitsForGreetingText(event, greetingText, manual) then
        return
    end
    if not greetingText then
        GiveVoiceBack(event)
        return
    end
    NoteRepeatingGreeting(self, guid, greetingText)

    if not self:ShouldPlayGossip(guid, greetingText, manual) then
        GiveVoiceBack(event)
        return
    end

    -- Play the gossip sound
    ---@type SoundData
    local soundData = {
        event = Enums.SoundEvent.QuestGreeting,
        name = targetName,
        text = greetingText,
        unitGUID = guid,
        unitIsObjectOrItem = Utils:IsNPCObjectOrItem(),
        addedCallback = GossipSoundDataAdded,
        startCallback = function()
            self:MarkGreetingHeard(guid, greetingText)
        end
    }
    Player:Enqueue(soundData, manual)
end

-- The option the player picked to reach the gossip on screen, as its clip's label. Kept past
-- the show that consumed selectedGossipOption, for a Play pressed on that same gossip later.
local shownGossipTitle
-- Which page that was. The direct event and the frame's OnShow can both deliver one page,
-- and the second must not overwrite the label the first took.
local shownGossipKey

--- A fresh gossip page: note which option led here and what the page offers next, whether or
--- not it is read. With autoplay off it is not, and the next page's label would otherwise be
--- looked up in this page's predecessor's options.
function NoteGossipPage()
    local npc = tostring(Utils:GetNPCGUID() or Utils:GetNPCName())
    local pageKey = npc .. ":" .. tostring(NotSecret(GetGossipText()) or "")
    if not selectedGossipOption and pageKey == shownGossipKey then
        return
    end
    -- The text of the page already noted arriving: its label stays, and only what it offers is read again.
    local textArrived = not selectedGossipOption and shownGossipKey == npc .. ":"
    shownGossipKey = pageKey
    if not textArrived then
        shownGossipTitle = selectedGossipOption and format([["%s"]], selectedGossipOption)
    end
    selectedGossipOption = nil
    lastGossipOptions = nil
    if C_GossipInfo and C_GossipInfo.GetOptions then
        lastGossipOptions = C_GossipInfo.GetOptions()
    elseif GetGossipOptions then
        lastGossipOptions = { GetGossipOptions() }
    end
end

function Addon:GOSSIP_SHOW(event, manual)
    local guid = Utils:GetNPCGUID()
    local targetName = Utils:GetNPCName()
    local gossipText = NotSecret(GetGossipText())

    -- Can happen if the player interacted with an NPC while having main menu or options opened
    if not guid and not targetName then
        return
    end
    if self:WaitsForGreetingText(event, gossipText, manual) then
        return
    end
    if not gossipText then
        GiveVoiceBack(event)
        return
    end
    NoteRepeatingGreeting(self, guid, gossipText)

    if not self:ShouldPlayGossip(guid, gossipText, manual, gossipOptionPicked) then
        GiveVoiceBack(event)
        return
    end

    -- Play the gossip sound
    ---@type SoundData
    local soundData = {
        event = Enums.SoundEvent.Gossip,
        name = targetName,
        title = shownGossipTitle,
        text = gossipText,
        unitGUID = guid,
        unitIsObjectOrItem = Utils:IsNPCObjectOrItem(),
        addedCallback = GossipSoundDataAdded,
        startCallback = function()
            self:MarkGreetingHeard(guid, gossipText)
        end
    }
    if Player:Enqueue(soundData, manual) and Spoken:IsUnreadable(gossipText) then
        toldUnreadable = guid or "unknown"
    end
end

--- Stops a gossip or greeting line whose window closed, unless the player is still with its NPC.
--- An option that opens the NPC's trainer or vendor closes the gossip or greeting window too; the
--- "npc" unit lasts while any of that NPC's windows is open, so it tells the two apart.
function Addon:StopGossipOnceNPCLeft(soundData)
    closingGossipLines[soundData] = true
    self:ScheduleTimer(function()
        closingGossipLines[soundData] = nil
        if not soundData.unitGUID or Utils:GetNPCGUID() ~= soundData.unitGUID then
            Player:Remove(soundData)
        end
        Player:RefreshConfig()
    end, QUEST_ACCEPT_GRACE)
end

function Addon:QUEST_FINISHED()
    local audio = Addon.db.profile.Audio
    local waitForAccept = audio.StopAudioOnDisengage and not audio.StopOnAccept
    local offer = self.openQuestOffer
    if offer and not offer.accepted and not offer.closeTimer then
        offer.stopOnClose = waitForAccept
        offer.closeTimer = self:ScheduleTimer(function()
            offer.closeTimer = nil
            if IsQuestDialogOpen(offer.questID, "QUEST_DETAIL") then
                return
            end
            if not offer.accepted and offer.stopOnClose and offer.soundData then
                Player:Remove(offer.soundData)
            end
            if self.openQuestOffer == offer then
                self.openQuestOffer = nil
            end
            Player:RefreshConfig()
        end, QUEST_ACCEPT_GRACE)
    end
    local turnIn = self.openQuestTurnIn
    -- If the client exposed the page to the handler before its event snapshot was captured,
    -- use the queued line as the turn-in record so closing the window does not remove it at once.
    if IsQuestTurnInSoundData(currentQuestSoundData) then
        local currentQuestID = tonumber(currentQuestSoundData.questID)
        local currentTurnIn = FindQuestTurnIn(currentQuestID, currentQuestSoundData.title, true)
        if not currentTurnIn then
            currentTurnIn = NewQuestTurnIn(currentQuestSoundData.questID, currentQuestSoundData.title)
            table.insert(currentTurnIn.soundData, currentQuestSoundData)
        else
            turnIn = currentTurnIn
            self.openQuestTurnIn = turnIn
        end
        turnIn = currentTurnIn
    end
    -- Every retained record belongs to a page that can still be waiting for its own
    -- QUEST_TURNED_IN. Schedule each one; only scheduling the current record leaves an earlier
    -- queued line without cleanup when the dialog closes.
    for _, retainedTurnIn in ipairs(QuestTurnInRecords()) do
        if not retainedTurnIn.turnedIn and not retainedTurnIn.closeTimer then
            -- A turn-in's QUEST_FINISHED can be the progress panel changing to the reward panel.
            -- Let the timer distinguish that transition from an actual exit or cancel.
            retainedTurnIn.stopOnClose = audio.StopAudioOnDisengage
            retainedTurnIn.closeTimer = self:ScheduleTimer(function()
                retainedTurnIn.closeTimer = nil
                if IsQuestDialogOpen(retainedTurnIn.questID, "QUEST_PROGRESS", "QUEST_COMPLETE") then
                    return
                end
                if not retainedTurnIn.turnedIn and retainedTurnIn.stopOnClose then
                    for _, soundData in ipairs(retainedTurnIn.soundData) do
                        Player:Remove(soundData)
                    end
                end
                if self.openQuestTurnIn == retainedTurnIn then
                    self.openQuestTurnIn = nil
                end
                for i = #QuestTurnInRecords(), 1, -1 do
                    if QuestTurnInRecords()[i] == retainedTurnIn then
                        table.remove(QuestTurnInRecords(), i)
                        break
                    end
                end
                Player:RefreshConfig()
            end, QUEST_ACCEPT_GRACE)
        end
    end
    if audio.StopAudioOnDisengage then
        -- Turn-in pages are removed by the close timer, or by MarkQuestTurnedIn when the player
        -- completes the quest. Removing one here would mistake progress-to-reward for a close.
        local defer = offer and currentQuestSoundData and currentQuestSoundData.event == Enums.SoundEvent.QuestAccept
            or turnIn and IsQuestTurnInSoundData(currentQuestSoundData)
        if currentQuestSoundData and not defer then
            Player:Remove(currentQuestSoundData)
        end
        if not waitForAccept then
            -- Accepting stops an offer as surely as closing does, so it need not wait to learn which.
            if offer and offer.soundData then
                Player:Remove(offer.soundData)
            end
        end
        -- A quest giver's greeting is read in the quest frame, so it ends with the frame.
        if currentGossipSoundData and currentGossipSoundData.event == Enums.SoundEvent.QuestGreeting then
            self:StopGossipOnceNPCLeft(currentGossipSoundData)
        end
    end
    currentQuestSoundData = nil
    currentGossipSoundData = nil
    EndGreetingTextWait()
    -- A line the close left playing no longer ends with the window: the narrator may show it.
    Player:RefreshConfig()
end

function Addon:GOSSIP_CLOSED()
    if Addon.db.profile.Audio.StopAudioOnDisengage and currentGossipSoundData then
        self:StopGossipOnceNPCLeft(currentGossipSoundData)
    end
    currentGossipSoundData = nil
    EndGreetingTextWait()
    Player:RefreshConfig()

    selectedGossipOption = nil
    gossipOptionPicked = nil
    shownGossipTitle = nil
    shownGossipKey = nil
    toldUnreadable = nil
end

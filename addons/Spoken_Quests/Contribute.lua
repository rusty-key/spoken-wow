setfenv(1, VoiceOver)

-- What this addon sends when it has no line for what is on screen.
--
-- The corpus is built from a 1.12 world database, so three kinds of gap cannot be closed from
-- our end: content that postdates vanilla, locales that database does not carry, and whatever
-- custom content a server has added. In all three the client in front of the player is holding the
-- only copy of the text, and a report that says "nothing played" is worth less than the same
-- report carrying it.
--
-- Read from the client, never from soundData, for the reason ReportButton.lua gives: when the
-- data module failed to load there is no soundData at all, and that is the case most worth
-- sending.


local EVENT_PATHS =
{
    [Enums.SoundEvent.QuestAccept] = "accept",
    [Enums.SoundEvent.QuestProgress] = "progress",
    [Enums.SoundEvent.QuestComplete] = "complete",
}

Contribute = {}

--- Whether the Spoken folder beside this addon has what contributing and the gathering call. An
--- older one does not, and a player on it has no contribute button rather than an error.
local function CoreIsCurrent()
    local contribute, gather = _G.Spoken and Spoken.Contribute, _G.Spoken and Spoken.Gather
    return contribute and contribute.NameWords and contribute.ReplaceWord and contribute.Parse
        and contribute.ReaderFields and contribute.Detemplate
        and (not gather or (gather.Lines and gather.Get and gather.Remove and gather.IsTidied))
        and true or false
end

local function GUIDType()
    local guid = Utils:GetNPCGUID()
    if not guid then
        return nil
    end
    local ok, guidType = pcall(Utils.GetGUIDType, Utils, guid)
    return ok and guidType or nil
end

--- The bag item that offered the quest on screen, as its id and name.
---
--- An item's GUID is a spawn, not an item id, so GetIDFromGUID refuses it and the speaker used
--- to go out as nothing at all. The bags still hold the item while its quest is offered, and
--- know which quest each one starts. A creature or gameobject is never asked about: it names
--- itself, and a quest it offers may also be one a carried item starts.
local function QuestItem()
    local guidType = GUIDType()
    if guidType ~= nil and guidType ~= Enums.GUID.Item then
        return nil
    end
    local questID = GetQuestID and NotSecret(GetQuestID()) or 0
    if not (questID and questID > 0 and Spoken and Spoken.QuestItem) then
        return nil
    end
    return Spoken:QuestItem(questID)
end

local function IDFromGUID(guid)
    if guid and Utils.GetIDFromGUID then
        local ok, read = pcall(Utils.GetIDFromGUID, Utils, guid)
        if ok and read then
            return read
        end
    end
end

local function NPCID()
    return IDFromGUID(Utils:GetNPCGUID()) or (QuestItem())
end

--- The npc field as the site reads it: "<id> <name>", or whichever half is known.
local function NPCLabel(id, name)
    if id and name then
        return format("%d %s", id, name)
    end
    return id and tostring(id) or name
end

--- Whether a GUID is a player's. A quest a party member shares opens the window with them as its
--- "npc", and a player's name never goes with a line.
local function IsPlayerGUID(guid)
    local ok, guidType = pcall(Utils.GetGUIDType, Utils, guid)
    return ok and guidType == Enums.GUID.Player
end

--- Whether the window's "npc" is another player, who shares the quest: nothing about them is a
--- quest giver's to send.
local function SharedByPlayer()
    return Utils:IsNPCPlayer() or IsPlayerGUID(Utils:GetNPCGUID())
end

local function NPCField()
    if SharedByPlayer() then
        return nil
    end
    local name = UnitName and NotSecret(UnitName("npc")) or nil
    if not name then
        name = select(2, QuestItem())
    end
    return NPCLabel(NPCID(), name)
end

--- Which id space the unit's GUID belongs to.
---
--- Creature and gameobject ids overlap -- creature 68 is a Stormwind City Guard, gameobject 68
--- is a Wanted Poster -- so the site cannot key on the number alone. Enums.GUID already knows
--- the difference and ReportButton reads it the same way.
local function NPCKind()
    local guidType = GUIDType()
    if guidType == Enums.GUID.GameObject then
        return "gameobject"
    end
    if guidType and Enums.GUID:IsCreature(guidType) then
        return "creature"
    end
    return QuestItem() and "item" or nil
end

-- Which appearances the NPC on screen can wear. No API names the one a unit is drawn with --
-- GetDisplayInfo on a model built with SetUnit answers 0 -- but SetCreature(npcId) builds the
-- creature from the client's cache and rolls one of its appearances (at most four) by spawn
-- probability, fresh on every call, and GetDisplayInfo answers in the same tick. Five rolls
-- missed one of a Bluffwatcher's four. A missed appearance matters: the site confirms a voice
-- when only one is left, so an appearance with a 10% chance and a voice of its own must turn
-- up -- twelve rolls miss it 28% of the time, thirty-two 3%, and a roll costs next to nothing.
-- The model file id above tells the site which body the player is actually looking at.
--
-- One frame, made once, with no parent and never shown: an unshown model draws nothing, and
-- this client has hung its GPU on model rendering before.
local DISPLAY_ROLLS = 32
-- nil until first asked for; false once this client turned out not to have what it takes,
-- so it is never asked again.
local displayRoller
-- npcId -> the appearance ids as the envelope carries them. Only ever set to a real answer: a
-- creature the client has not cached yet answers 0 to every roll, and the next capture, after
-- the client has asked its server, can still find them.
local displayCache = {}

local function DisplayRoller()
    if displayRoller == nil then
        displayRoller = false
        local ok, frame = false, nil
        if CreateFrame then
            ok, frame = pcall(CreateFrame, "DressUpModel")
        end
        if ok and frame and frame.SetCreature and frame.GetDisplayInfo then
            displayRoller = frame
        end
    end
    return displayRoller or nil
end

local function CachedDisplays()
    local npcID = NPCID()
    if not npcID then
        return nil
    end
    if displayCache[npcID] then
        return displayCache[npcID]
    end
    local roller = DisplayRoller()
    if not roller then
        return nil
    end
    local seen, ids = {}, {}
    for _ = 1, DISPLAY_ROLLS do
        pcall(roller.SetCreature, roller, npcID)
        local ok, id = pcall(roller.GetDisplayInfo, roller)
        if ok and type(id) == "number" and id > 0 and not seen[id] then
            seen[id] = true
            ids[#ids + 1] = id
        end
    end
    if roller.ClearModel then pcall(roller.ClearModel, roller) end
    if #ids == 0 then
        return nil
    end
    table.sort(ids)
    displayCache[npcID] = table.concat(ids, ",")
    return displayCache[npcID]
end

--- What the client can see about who is speaking. The site decides what it means. Nothing where
--- the one on screen is a player: their sex, kind and model are not a quest giver's. No displays
--- for a `reworded` line: the site already knows who speaks it, and rolling them is model work.
local function Observations(fields, reworded)
    if SharedByPlayer() then
        return
    end
    local function add(key, value)
        if value ~= nil and value ~= "" then
            fields[#fields + 1] = { key, value }
        end
    end
    local kind = NPCKind()
    add("kind", kind)
    add("model", NPCModel:Get(Utils:GetNPCGUID()))
    -- Creatures only: a gameobject id is a different id space, and SetCreature would roll the
    -- creature that happens to share its number.
    if kind == "creature" and not reworded then
        add("displays", CachedDisplays())
    end
    add("sex", UnitSex and NotSecret(UnitSex("npc")) or nil)
    add("creature", UnitCreatureType and NotSecret(UnitCreatureType("npc")) or nil)
end

--- `text` as the client shows it, or nil where there is nothing to read. An NPC with no greeting
--- opens its window with a single space for one, which is no line to send.
local function Words(text)
    text = NotSecret(text)
    return type(text) == "string" and string.find(text, "%S") and text or nil
end

local function QuestTitle()
    return GetTitleText and NotSecret(GetTitleText()) or ""
end

--- Which quest panel is open, as the event it would have played, and its words.
local function OpenPage()
    if QuestFrameRewardPanel and QuestFrameRewardPanel:IsShown() then
        return Enums.SoundEvent.QuestComplete, GetRewardText and Words(GetRewardText())
    elseif QuestFrameProgressPanel and QuestFrameProgressPanel:IsShown() then
        return Enums.SoundEvent.QuestProgress, GetProgressText and Words(GetProgressText())
    elseif QuestFrameDetailPanel and QuestFrameDetailPanel:IsShown() then
        return Enums.SoundEvent.QuestAccept, GetQuestText and Words(GetQuestText())
    end
    -- The quest API answers for the dialog whichever window draws it.
    local page = Utils:DialogueUIPage()
    if page == "QUEST_COMPLETE" then
        return Enums.SoundEvent.QuestComplete, GetRewardText and Words(GetRewardText())
    elseif page == "QUEST_PROGRESS" then
        return Enums.SoundEvent.QuestProgress, GetProgressText and Words(GetProgressText())
    elseif page == "QUEST_DETAIL" then
        return Enums.SoundEvent.QuestAccept, GetQuestText and Words(GetQuestText())
    end
    return nil, nil
end

-- Event -> the quest and the words its page was first seen with.
local openedWith = {}

if CreateFrame then
    local recorder = CreateFrame("Frame")
    for gameEvent in pairs(Enums.PageEvent) do
        pcall(recorder.RegisterEvent, recorder, gameEvent)
    end
    -- A page's own event opens it anew: two quests can share their words.
    recorder:SetScript("OnEvent", function(_, gameEvent)
        openedWith[Enums.PageEvent[gameEvent]] = nil
    end)
end

--- The quest page on screen: the event it would have played, its words and its quest's ID (0 when
--- unknown). Nil while the client already answers with the next quest's ID and title over the
--- last one's reward page, whose words would be sent as the next quest's.
local function EventOnScreen()
    local event, text = OpenPage()
    local questID = GetQuestID and NotSecret(GetQuestID()) or 0
    if not (event and text and questID > 0) then
        return event, text, questID
    end
    local opened = openedWith[event]
    if not opened or opened.text ~= text then
        -- Not on the page's event: the client may not have the ID by then.
        openedWith[event] = { questID = questID, text = text }
    elseif opened.questID ~= questID then
        return nil, nil, 0
    end
    return event, text, questID
end

--- The greeting a quest giver with several quests shows, in the game's window or DialogueUI's.
local function GreetingOnScreen(page)
    local panel = _G.QuestFrameGreetingPanel
    if page == "QUEST_GREETING" or (panel and panel.IsVisible and panel:IsVisible()) then
        return GetGreetingText and Words(GetGreetingText())
    end
end

--- The NPC's words on screen and the event they play as: a quest giver's greeting, else the
--- gossip text, or nil once both windows are gone. GetGossipText goes on answering with the last
--- words after the window closes -- walking away closes it with no event this addon hears -- so
--- the frame is what says whether they are still being spoken: the game's own, or DialogueUI's
--- in its place. A client without a GossipFrame to ask is taken at its word.
local function GossipOnScreen()
    local page = Utils:DialogueUIPage()
    local greeting = GreetingOnScreen(page)
    if greeting then
        return greeting, Enums.SoundEvent.QuestGreeting
    end
    local frame = _G.GossipFrame
    if page ~= "GOSSIP_SHOW" and frame and frame.IsVisible and not frame:IsVisible() then
        return nil
    end
    return GetGossipText and Words(GetGossipText()), Enums.SoundEvent.Gossip
end

--- Nil for scrambled words: they are not the NPC's, so there is nothing to send or look up.
local function ReadableGossip()
    local text, event = GossipOnScreen()
    if Spoken:IsUnreadable(text) then return nil end
    return text, event
end

function Contribute:CurrentText()
    local _, text = EventOnScreen()
    if text then return text end
    if Utils:DialogueUIPage() == "QUEST_GREETING"
        or (QuestFrameGreetingPanel and QuestFrameGreetingPanel:IsVisible()) then
        return GetGreetingText and Words(GetGreetingText())
    end
    return GossipOnScreen()
end

--- Who is reading, onto `fields`, beside a text sent as shown, and the classes `questID` is for
--- where the Compendium says: on a quest only the reader's class can take, the class is the
--- quest's own word and the site leaves it as written.
local function ReaderFields(fields, questID)
    local quests = _G.SpokenQuestsCompendium and _G.SpokenQuestsCompendium.quests
    local quest = questID and quests and quests[questID]
    if quest and quest.classes then
        fields[#fields + 1] = { "questClasses", quest.classes }
    end
    Spoken.Contribute:ReaderFields(fields)
end

--- The fields every quests envelope starts with: which addon, which client, which language.
local function BaseFields()
    return
    {
        -- VoiceOver.VERSION does not exist -- nothing in this addon ever assigns it. The
        -- addon's own .toc version, read the way DataModules.lua already reads every sound
        -- pack's (GetAddOnMetadata, compat-shimmed onto C_AddOns.GetAddOnMetadata in
        -- Compatibility.lua for clients that moved it there), is the real mechanism to reuse
        -- rather than inventing a second one; "dev" is what a source checkout with no .toc
        -- metadata at all reads back as.
        { "addon", format("SpokenQuests/%s", (GetAddOnMetadata and GetAddOnMetadata(AddonFolder, "Version")) or "dev") },
        { "build", format("%s/%s", (GetBuildInfo and select(1, GetBuildInfo())) or "?",
                                   (GetBuildInfo and select(2, GetBuildInfo())) or "?") },
        -- The client's, because the text is as the client shows it: a German client sends
        -- German, and it belongs with the German lines whatever the player is listening to.
        { "locale", (GetLocale and GetLocale()) or "enUS" },
        -- The language of the packs the player hears, said outright so triage can see that a
        -- German client listening to English packs is missing the line in both.
        { "pack", DataModules:GetPackLanguage() },
        { "packVersion", DataModules:GetPackVersion(DataModules:GetPackLanguage()) },
    }
end

--- The pack folder that holds a line, and that folder's .toc version, onto `fields`. A language's
--- quests ship as several folders and a release bumps only the ones it changed, so the folder's
--- own version is what tells the site whether the player has the line's newest recording.
---@param module table|nil the data module the line resolved to (soundData.module)
local function FolderFields(fields, module)
    local metadata = module and module.METADATA
    if not (metadata and metadata.AddonName) then
        return
    end
    fields[#fields + 1] = { "packFolder", metadata.AddonName }
    fields[#fields + 1] = { "packFolderVersion", metadata.ContentVersion or "none" }
    -- The team whose pack played, so the site files the report with them; none for a plain pack,
    -- which is the language's own team's.
    if metadata.Team then
        fields[#fields + 1] = { "packTeam", metadata.Team }
    end
end

--- The envelope for what is on screen, or nil when there is nothing to send. `reworded` for a
--- line that plays in other words, which leaves out the displays. `module` is the data module
--- the line plays from, for a report.
function Contribute:Capture(reworded, module)
    if not CoreIsCurrent() then
        return nil
    end
    local event, text, questID = EventOnScreen()
    local fields = BaseFields()
    FolderFields(fields, module)

    if text then
        if questID > 0 then
            fields[#fields + 1] = { "quest", questID }
        end
        fields[#fields + 1] = { "event", EVENT_PATHS[event] }
        fields[#fields + 1] = { "npc", NPCField() }
        Observations(fields, reworded)
        fields[#fields + 1] = { "title", QuestTitle() }
        ReaderFields(fields, questID)
        -- The second value is what Gather keys the line on: the quest, the moment and who said
        -- it. The text is left out on purpose -- the same panel read twice is one line. The
        -- third is the text the envelope carries.
        return Spoken.Contribute:Envelope("quests", fields, text),
            format("q:%s:%s:%s", tostring(questID), EVENT_PATHS[event], tostring(NPCID() or "")), text
    end

    -- Gossip: no quest and no event, but an NPC saying something this corpus has never heard.
    --
    -- The creature id is required rather than merely included. A gossip contribution is keyed on
    -- it and nothing else -- there is no quest id to fall back on -- so an envelope without one
    -- is refused on arrival, and offering a button that leads to a refusal is worse than
    -- offering none. The way to arrive here without an id is the frame closing under us, where
    -- the words are still readable and the unit is already gone.
    local gossip = ReadableGossip()
    if gossip and NPCID() then
        fields[#fields + 1] = { "npc", NPCField() }
        Observations(fields, reworded)
        ReaderFields(fields)
        -- An NPC can say several different things, so gossip is keyed on the words as well,
        -- detemplated so the same line gathered on two characters is one line rather than one
        -- per name. Keyed on the sex too, so a man and a woman saying the same words are two lines.
        local sex = UnitSex and NotSecret(UnitSex("npc"))
        return Spoken.Contribute:Envelope("quests", fields, gossip),
            format("g:%d:%d%s", NPCID(), Spoken.Contribute:Checksum(Spoken.Contribute:Detemplate(gossip)),
                sex == 3 and ":f" or "")
    end

    return nil
end

--- Whether the window on screen is still showing the line `clip` played.
local function ShowsClip(clip)
    if clip.questID and EVENT_PATHS[clip.event] then
        local event, _, questID = EventOnScreen()
        return event == clip.event and questID == clip.questID
    end
    return clip.unitGUID ~= nil and clip.unitGUID == Utils:GetNPCGUID() and GossipOnScreen() ~= nil
end

--- What a report carries beside its address: this client, and the line as the player met it.
---
--- The window on screen first, since only it can still be asked about the NPC's model and sex.
--- A clip the window no longer shows -- Report is offered after the window closes -- is sent
--- as the clip remembers it, with no observations rather than another NPC's.
---@param clip table|nil  the clip being reported, { fromLog, questID, title } for a quest in
---                        the log, or nil for the window on screen
---@return string|nil envelope
function Contribute:ReportContext(clip)
    if not CoreIsCurrent() then
        return nil
    end
    if clip and clip.fromLog then
        return self:CaptureFromLog(clip.questID, clip.title)
    end
    if not clip or ShowsClip(clip) then
        local envelope = self:Capture(nil, clip and clip.module or self:ModuleForCurrent())
        if envelope or not clip then
            return envelope
        end
    end

    local fields = BaseFields()
    FolderFields(fields, clip.module)
    local path = EVENT_PATHS[clip.event]
    if clip.questID and clip.questID > 0 and path then
        fields[#fields + 1] = { "quest", clip.questID }
        fields[#fields + 1] = { "event", path }
    end
    local npc = NPCLabel(IDFromGUID(clip.unitGUID), not IsPlayerGUID(clip.unitGUID) and clip.name or nil)
    if npc then
        fields[#fields + 1] = { "npc", npc }
    end
    if clip.title and clip.title ~= "" then
        fields[#fields + 1] = { "title", clip.title }
    end
    local text = type(clip.text) == "string" and clip.text ~= "" and clip.text or nil
    if Spoken:IsUnreadable(text) then text = nil end
    if text then
        ReaderFields(fields, clip.questID)
    end
    return Spoken.Contribute:Envelope("quests", fields, text)
end

--- A throwaway soundData for what is on screen, for DataModules:PrepareSound to resolve, or nil.
---
--- Neither VoiceOver.lua nor Player.lua expose a lookup by that name: what actually decides
--- there is nothing to enqueue is DataModules:PrepareSound, called from Player:Enqueue. Run
--- against a throwaway table rather than a soundData already headed for playback -- PrepareSound
--- mutates whatever it is given (fileName, filePath, length, module), and a table built only to
--- ask the question must not be mistaken afterwards for a clip that plays.
local function SoundDataForCurrent()
    local event, text, questID = EventOnScreen()
    if text then
        -- The text and giver too: a moment in several wordings is found by the words on screen.
        return { event = event, questID = questID,
            text = text, unitGUID = Utils:GetNPCGUID() }
    end

    local gossip, gossipEvent = ReadableGossip()
    local guid = Utils:GetNPCGUID()
    local name = Utils:GetNPCName()
    -- Both absent is the case Addon:GOSSIP_SHOW guards with the same test and the comment
    -- "the player interacted with an NPC while having main menu or options opened". It also
    -- happens on the way out: CloseGossip fires GOSSIP_CLOSED, which refreshes this button
    -- while GetGossipText still answers. DataModules keys gossip on the name when there is no
    -- GUID, and hands that name to string.gsub, so a nil one is an error thrown at a player
    -- who only walked away from a conversation.
    if gossip and (guid or name) then
        return {
            event = gossipEvent,
            unitGUID = guid,
            name = name,
            unitIsObjectOrItem = Utils:IsNPCObjectOrItem(),
            text = gossip,
        }
    end
end

--- The line on screen resolved by DataModules:PrepareSound, or nil when no pack has it.
local function PreparedForCurrent()
    local soundData = SoundDataForCurrent()
    return soundData and DataModules:PrepareSound(soundData) and soundData or nil
end

--- Whether this client's data module has a line for what is on screen.
local function HasSoundForCurrent()
    local soundData = PreparedForCurrent()
    -- Drawn as a body its voice is not, a line plays, and is still a line the site lacks.
    return soundData ~= nil
        and not (Enums.SoundEvent:IsGossipEvent(soundData.event) and DataModules:IsOtherBody(soundData))
end

--- The data module the line on screen plays from, or nil when no pack has it.
function Contribute:ModuleForCurrent()
    local soundData = PreparedForCurrent()
    return soundData and soundData.module
end

--- Whether Capture would build an envelope, without paying to build one.
---
--- The same two conditions Capture returns on, repeated rather than reused, because reuse
--- here would mean calling Capture and throwing the envelope away -- and Capture is where
--- Observations runs, which is exactly the model-probe cost HasGap must not pay on every
--- quest and gossip event just to answer a yes/no question.
local function HasSomethingToSend()
    local _, text = EventOnScreen()
    if text then
        return true
    end
    local gossip = ReadableGossip()
    if gossip and NPCID() then
        return true
    end
    return false
end

--- Off while the player listens in a language no client runs in. HasSoundForCurrent
--- asks the voice language, so every line its pack has not voiced yet would read as missing
--- text and send English the corpus already has. Its text comes from its translators, not
--- from the client, so there is nothing for a player to send for it.
local function IsMissing()
    if not Language:IsClientLanguage(Language:GetVoiceLanguage()) then
        return false
    end
    return HasSomethingToSend() and not HasSoundForCurrent()
end

--- Whether the line on screen is one the corpus has in other words (DataModules:IsTextKnown):
--- Blizzard changed it, or the corpus copy came from a client that wrote a player's name into
--- it. It may well play, so it offers no button; it is only gathered, for the site to correct.
local function IsChanged()
    local event, text, questID = EventOnScreen()
    if text then
        return DataModules:IsTextKnown({ event = event, questID = questID,
            text = text }) == false
    end
    local gossip, gossipEvent = ReadableGossip()
    if gossip and NPCID() then
        return DataModules:IsTextKnown({ event = gossipEvent, unitGUID = Utils:GetNPCGUID(),
            name = Utils:GetNPCName(), unitIsObjectOrItem = Utils:IsNPCObjectOrItem(), text = gossip }) == false
    end
    return false
end

-- A quest line is kept as "q:<quest>:<moment>:<speaker>". The speaker is empty when the window
-- closes under a capture (QUEST_FINISHED, the frame's OnHide): its text still reads, and the
-- unit is already gone. That copy is the line just kept with its speaker, less the speaker.
local function QuestMoment(key)
    return string.match(key, "^(q:[^:]*:[^:]*:)(.*)$")
end

local function TextOf(envelope)
    return (select(3, Spoken.Contribute:Parse(envelope)))
end

-- Line endings as Envelope writes them, which is how Parse reads a text back.
local function Unix(text)
    return text and (string.gsub(string.gsub(text, "\r\n", "\n"), "\r", "\n"))
end

-- Quest moment -> the words last kept for it with a speaker this session: the window's closing
-- copy of the same words has no speaker, and is not kept.
local keptWith = {}

--- The zone map (uiMapID) the player stands in: a town's or a district's map is walked up to its
--- zone's, and nil where none is above it, as in a dungeon the client files under no zone.
local ZONE_MAP = (Enum and Enum.UIMapType and Enum.UIMapType.Zone) or 3
local function ZoneHere()
    return SpokenCompendium and SpokenCompendium.PlayerZone(function(map)
        local info = C_Map.GetMapInfo and C_Map.GetMapInfo(map)
        return info ~= nil and info.mapType == ZONE_MAP
    end)
end

-- More zones than any NPC stands in: past this, an envelope's zones are a hand-built list.
local MAX_ZONES = 8

--- Keep the zone the NPC on screen was met in, beside the zones met before, and the name the client
--- shows, for gossip and quest givers alike, whether or not any of its lines is missing. A changed
--- name is kept again, so a giver a patch renamed reaches the site. Nothing for another player, or
--- an item, which stands nowhere.
local function SeeSpeaker()
    if SharedByPlayer() then
        return
    end
    local kind = NPCKind()
    if kind ~= "creature" and kind ~= "gameobject" then
        return
    end
    local id, zone = IDFromGUID(Utils:GetNPCGUID()), ZoneHere()
    if not (id and zone) then
        return
    end
    local npc = format("%s:%d", kind, id)
    local kept, keptZones, keptName = Spoken.Gather:GetSeen(npc)
    -- The same unit the id came from. A window that cannot read the name keeps the one it had.
    local name = Utils:GetNPCName()
    if not name or name == "" then
        name = keptName
    end
    local met = false
    for _, known in ipairs(keptZones or {}) do
        met = met or known == zone
    end
    -- The site types an NPC it has no row for by its body. The model is mostly read after the window
    -- opens, so a sighting kept without a body is kept again.
    local keptBody = kept and kept:match("\nbody=([^\n]+)\n")
    local body = kind == "creature" and Utils:GetBodyForGUID(Utils:GetNPCGUID()) or keptBody
    if met and keptName == name and keptBody == body then
        return
    end
    local zones = {}
    for _, known in ipairs(keptZones or {}) do
        zones[#zones + 1] = known
    end
    if not met then
        if #zones >= MAX_ZONES then
            table.remove(zones, 1)
        end
        zones[#zones + 1] = zone
    end
    local base = BaseFields()
    local fields = { base[1], base[2], base[3], { "npc", npc }, { "zones", table.concat(zones, ",") } }
    if name then
        fields[#fields + 1] = { "name", name }
    end
    if body then
        fields[#fields + 1] = { "body", body }
    end
    Spoken.Gather:See(npc, zones, Spoken.Contribute:Envelope("seen", fields), name)
end

function Contribute:SeeSpeaker()
    if Spoken and Spoken.Gather and Spoken.Gather.IsEnabled and Spoken.Gather:IsEnabled() then
        pcall(SeeSpeaker)
    end
end

--- Keep the line on screen for later. Only reached once a caller has established it is
--- missing or changed (HasGap, which passes `reworded`), or when its model has just arrived
--- (NPCModel.onLoaded) -- so that one re-checks that the line is still one of those.
local function GatherLine(reworded)
    if not (Spoken.Gather and Spoken.Gather:IsEnabled()) then
        return false
    end
    if reworded == nil then
        if IsMissing() then
            reworded = false
        elseif IsChanged() then
            reworded = true
        else
            return false
        end
    end
    local envelope, key, said = Contribute:Capture(reworded)
    if not envelope then
        return false
    end
    said = Unix(said)
    -- A quest no one on screen speaks is still kept, without a speaker, until a copy with one
    -- comes in to take its place.
    local stem, speaker = QuestMoment(key)
    if stem and speaker == "" and keptWith[stem] == said then
        return false
    end
    local stored = Spoken.Gather:Add(key, envelope)
    if stored and stem and speaker ~= "" then
        keptWith[stem] = said
        -- The copy kept before it, without its speaker, saying the same.
        local twin = Spoken.Gather:Get(stem)
        if twin and TextOf(twin) == said then
            Spoken.Gather:Remove(stem)
        end
    end
    return stored
end

--- The fields of a quest line kept before a shared quest stopped sending them: the sharing
--- player's model, sex and creature type as the speaker's. Their name, the npc, is blanked.
local PLAYER_FIELDS = { model = true, displays = true, sex = true, creature = true }

--- Whether a speakerless quest line's fields say a player shared it: an npc of one word, with no
--- id and no kind. An NPC is kept with its id or its kind, so this cannot tell a player from an
--- NPC that has neither and a one-word name; a player whose name has two words is not found.
local function SharedByAPlayer(fields)
    local npc, kind
    for _, field in ipairs(fields) do
        if field[1] == "npc" then npc = field[2] elseif field[1] == "kind" then kind = field[2] end
    end
    return npc ~= nil and npc ~= "" and kind == nil and not string.find(npc, "^%d") and not string.find(npc, "%s")
end

--- Tidy the quest lines kept by earlier versions, once, at login: drop a speakerless line where the
--- same moment is kept with a speaker saying the same words, and take a sharing player's name and
--- look out of the rest. This character's name stays: the file is the account's, and a line
--- another character kept is not this one's to read.
function Contribute:TidyGathered()
    local gather = _G.Spoken and Spoken.Gather
    if not (gather and CoreIsCurrent()) or gather:IsTidied() then
        return
    end
    local lines = gather:Lines()
    local said = {}
    for _, line in ipairs(lines) do
        local stem, speaker = QuestMoment(line.key)
        if stem and speaker ~= "" then
            said[stem] = said[stem] or {}
            local text = TextOf(line.envelope)
            if text then said[stem][text] = true end
        end
    end
    -- Backwards, so a removed line leaves the indices still to come where they were.
    for i = #lines, 1, -1 do
        local line = lines[i]
        local stem, speaker = QuestMoment(line.key)
        if stem and speaker == "" then
            local source, fields, text = Spoken.Contribute:Parse(line.envelope)
            if text and said[stem] and said[stem][text] then
                table.remove(lines, i)
            elseif source == "quests" and SharedByAPlayer(fields) then
                local kept = {}
                for _, field in ipairs(fields) do
                    if field[1] == "npc" then
                        kept[#kept + 1] = { "npc", "" }
                    elseif not PLAYER_FIELDS[field[1]] then
                        kept[#kept + 1] = field
                    end
                end
                line.envelope = Spoken.Contribute:Envelope(source, kept, text)
            end
        end
    end
    gather:SetTidied()
end

if CreateFrame then
    local tidier = CreateFrame("Frame")
    tidier:RegisterEvent("PLAYER_LOGIN")
    tidier:SetScript("OnEvent", function()
        pcall(Contribute.TidyGathered, Contribute)
    end)
end

-- What an NPC says in chat after a quest comes with the window gone and, on Forever, with no GUID. So
-- the window's NPC is noted while it is open, and recognised by name for a while after.

-- The quest windows last opened, newest first: { questID, moment, opened, settled }, with { npcID,
-- name, title, fields } where a creature's. `settled` once the quest ID is certain.
local questWindows = {}
local WINDOWS_KEPT = 10
-- Classic can open a window before GetQuestID changes, so the ID is read again after this long.
local SETTLE_SECONDS = 0.2
-- The quests just accepted or turned in, newest first: { questID, moment, npc, expires }.
local expected = {}

--- Remember the NPC whose quest window is open, for the "accept" or "complete" it leads to. Creatures
--- only: nothing else speaks in chat.
function Contribute:NoteQuestNPC(moment)
    if not CoreIsCurrent() then
        return
    end
    local function QuestID()
        return GetQuestID and NotSecret(GetQuestID()) or 0
    end
    local window = { questID = QuestID(), moment = moment, opened = GetTime() }
    local npcID, name = NPCID(), Utils:GetNPCName()
    if npcID and name and not SharedByPlayer() and NPCKind() == "creature" then
        window.npcID, window.name, window.title = npcID, name, QuestTitle()
        window.fields = { { "npc", NPCField() } }
        -- No displays: they cost model work, and the quest's own lines carry them.
        Observations(window.fields, true)
    end
    table.insert(questWindows, 1, window)
    questWindows[WINDOWS_KEPT + 1] = nil
    -- A reward page can answer with the next quest's ID, so its own waits for the turn-in.
    if moment == "complete" then
        return
    end
    Addon:ScheduleTimer(function()
        -- Not EventOnScreen, which holds a page to the first ID read, the one in doubt.
        local questID = QuestID()
        if questWindows[1] == window and not window.settled and OpenPage() and questID > 0 then
            window.questID, window.title, window.settled = questID, QuestTitle(), true
        end
    end, SETTLE_SECONDS)
end

--- The window `questID` was last seen in, or nil where that was not a creature's.
local function WindowOf(questID)
    for _, window in ipairs(questWindows) do
        if window.questID == questID then
            return window.npcID and window or nil
        end
    end
end

--- `questID`, named `title`, was accepted or turned in: the last window opened for that `moment` is its
--- own, where the ID read from it is in doubt. An addon that accepts at once closes it before it settles.
function Contribute:SettleQuestWindow(moment, questID, title)
    local known = WindowOf(questID)
    if not questID or known and known.settled and known.moment == moment then
        return
    end
    for _, window in ipairs(questWindows) do
        if window.moment == moment then
            if not window.settled and window.questID ~= questID then
                window.questID, window.title = questID, title or ""
            end
            window.settled = true
            return
        end
    end
end

function Contribute:QuestNPC(questID)
    local window = WindowOf(questID)
    return window and window.npcID
end

--- The player accepted or turned in `questID`: `moment` is "accept" or "complete", and `lasts` how
--- long the quest's known script runs, nil for none.
function Contribute:ExpectFollowup(moment, questID, lasts)
    questID = NotSecret(questID)
    local npc = questID and WindowOf(questID)
    if npc then
        table.insert(expected, 1, { questID = questID, moment = moment, npc = npc,
            expires = GetTime() + math.max(Followup.UNSCRIPTED_SECONDS, lasts or 0) })
    end
end

--- The quests whose NPC `sender` is, newest first.
local function ExpectedFrom(sender, guid, heard)
    for index = #expected, 1, -1 do
        if expected[index].expires < GetTime() then
            table.remove(expected, index)
        end
    end
    local npcID = guid and Utils:GetCreatureIDFromGUID(guid)
    local quests = {}
    for _, quest in ipairs(expected) do
        -- Said before this quest's window opened, a line is an earlier quest's.
        if heard >= quest.npc.opened and sender == quest.npc.name and (npcID or quest.npc.npcID) == quest.npc.npcID then
            table.insert(quests, quest)
        end
    end
    return quests
end

--- Whether the chat event names a listener who is not this player, by the whole name or a part of it,
--- with or without "-Realm".
local function SaidToAnother(target, sender)
    if not target or target == "" or target == sender then
        return false
    end
    for _, name in ipairs(Spoken.Contribute:NameWords(NotSecret(UnitName("player")))) do
        if target == name or string.match(target, "^[^%-]+") == name then
            return false
        end
    end
    return true
end

--- Keep what an NPC said in chat, where it follows the player's own quest and no export has it. The
--- event is not gated on the player's follow-up setting: that is about hearing lines.
---@param target string|nil who the chat event says it was said to
---@param heard number|nil when it was said, where that is not now
function Contribute:GatherFollowup(message, sender, guid, target, heard)
    if not expected[1] or not (Spoken.Gather and Spoken.Gather:IsEnabled()) then
        return
    end
    message, sender, guid = NotSecret(message), NotSecret(sender), NotSecret(guid)
    if not (message and sender) or message == "" or Spoken:IsUnreadable(message)
        or SaidToAnother(NotSecret(target), sender) then
        return
    end
    local quests = ExpectedFrom(sender, guid, heard or GetTime())
    local quest = quests[1]
    if not quest or Followup.IsKnown(quest.npc.npcID, message, sender) then
        return
    end
    local fields = BaseFields()
    fields[#fields + 1] = { "quest", quest.questID }
    fields[#fields + 1] = { "followup", quest.moment }
    -- Nothing tells which of them the line follows, so the reviewer gets them all.
    if quests[2] then
        local others = {}
        for index = 2, #quests do
            others[#others + 1] = quests[index].questID .. ":" .. quests[index].moment
        end
        fields[#fields + 1] = { "alsoAfter", table.concat(others, ",") }
    end
    for _, field in ipairs(quest.npc.fields) do
        fields[#fields + 1] = field
    end
    fields[#fields + 1] = { "title", quest.npc.title }
    ReaderFields(fields, quest.questID)
    Spoken.Gather:Add(format("f:%d:%d", quest.npc.npcID,
        Spoken.Contribute:Checksum(Spoken.Contribute:Detemplate(message))), Spoken.Contribute:Envelope("quests", fields, message))
    Debug:Record("followup-gathered", format("Kept what %s said after quest %d", sender, quest.questID))
end

-- Once a model is in, if the same NPC is still on screen: a line gathered while it was loading
-- was kept without it, so take it again (the same key replaces it); and the model can show the
-- line is a body its voice is not, so the button asks again.
table.insert(NPCModel.onLoaded, function(guid)
    if Utils:GetNPCGUID() ~= guid then
        return
    end
    GatherLine()
    if ContributeButton then
        ContributeButton:Refresh()
    end
end)

--- Whether the contribute button belongs on screen: something to send, and nothing to play.
---
--- Priming the model cache happens here, not in Capture, and only where a model can matter:
--- a gap, a creature whose bodies the packs list while its gap could be shown or gathered, or
--- a split creature, whose model picks the file it plays. Most NPCs are none of those, and no
--- model is ever loaded for them. Once per NPC, not once per event -- a player reads a quest
--- for seconds, which is ample for the load NPCModel:Prime started to finish before a click
--- ever reads it back.
function Contribute:HasGap()
    if not (CoreIsCurrent() and Spoken.ShowContribution) then
        return false
    end
    -- Hidden in the Spoken settings: no gap to show, and so no model to prime for one. The
    -- method is guarded because an older bundled player does not have it.
    local hidden = Spoken.AreContributeButtonsHidden and Spoken:AreContributeButtonsHidden()
    -- Gathering needs the model primed as much as a click does, and runs with the buttons
    -- hidden as readily as with them shown.
    local gathering = Spoken.Gather and Spoken.Gather:IsEnabled()
    -- A body the voice is not can only be seen in the model, so a creature whose bodies the
    -- packs list has it read whatever the gap, where a gap could be shown or gathered. A split
    -- creature has it read regardless, since the model picks the file it plays.
    local guid = Utils:GetNPCGUID()
    local id = guid and Utils:GetCreatureIDFromGUID(guid)
    local readBody = id and DataModules:HasBodies(id)
        and ((not hidden or gathering) or DataModules:IsSplit(id))
    if readBody then
        NPCModel:Prime(guid, "npc")
    end
    if gathering then
        -- Guarded: a sighting is a bonus, and must never cost the player the button.
        pcall(SeeSpeaker)
    end
    local missing = (not hidden or gathering) and IsMissing()
    local gap = not hidden and missing
    if missing then
        if not readBody and not SharedByPlayer() then
            NPCModel:Prime(guid, "npc")
        end
        -- Gathered here, on the one pass that already knows the line is missing, rather than
        -- by a second caller asking PrepareSound all over again. This runs on every quest and
        -- gossip event through ContributeButton's refresh, which is what drives gathering.
        if gathering then
            GatherLine(false)
        end
    elseif gathering and IsChanged() then
        -- A line that plays in other words, kept for the site to correct. No model is loaded
        -- for it: the site already knows who speaks a line it has, and a load is kept for gaps.
        GatherLine(true)
    end
    if not missing and NPCModel:IsLoading() and not readBody then
        -- No gap, but a load is still in flight for whatever NPC started it: the player closed
        -- the dialog, or a pack picked up the line, with no click and no retarget to trigger
        -- NPCModel:Prime's own guid-switch guard. Left alone, this is unbounded exposure --
        -- the PlayerModel keeps driving a 3D draw until the next gap NPC, which this session
        -- may never show, and this client has hung its GPU on model rendering before. Put the
        -- probe away without caching anything: this is not a resolution, just a stop.
        NPCModel:Abandon()
    end
    return gap
end

--- A quest's own text, as its quest log entry shows it: the description, which is what the
--- quest giver reads out on the accept panel. Nil when the log does not have the quest.
---
--- Two quest logs, two ways to ask. The classic one (Era, Anniversary) answers only for the
--- selected entry, so the entry is selected for the read and the player's own selection put
--- back straight after. The modern one (the Forever client) has no selection functions at all
--- and takes the entry's index instead -- asked second, because a classic client that also
--- carries C_QuestLog would ignore the index and answer for whatever is selected.
function Contribute:QuestLogDescription(questID)
    if GetQuestLogSelection and SelectQuestLogEntry and GetNumQuestLogEntries and GetQuestLogTitle then
        for index = 1, (GetNumQuestLogEntries()) do
            local id = select(8, GetQuestLogTitle(index))
            if id == questID then
                local previous = GetQuestLogSelection()
                SelectQuestLogEntry(index)
                local description = GetQuestLogQuestText and NotSecret(GetQuestLogQuestText())
                SelectQuestLogEntry(previous or 0)
                return description
            end
        end
        return nil
    end
    if C_QuestLog and C_QuestLog.GetLogIndexForQuestID and GetQuestLogQuestText then
        local index = C_QuestLog.GetLogIndexForQuestID(questID)
        if index then
            return (GetQuestLogQuestText(index))
        end
    end
    return nil
end

--- The envelope for a quest in the quest log, or nil when its text cannot be read.
---
--- The accept moment, since that is the text the log carries. No NPC: the log does not say who
--- gave the quest, so the site asks a moderator for the speaker, or takes it from a
--- contribution sent from the quest giver's own dialog. `from=log` says which of the two this
--- was.
function Contribute:CaptureFromLog(questID, title)
    local text = CoreIsCurrent() and questID and Words(self:QuestLogDescription(questID))
    if not text then
        return nil
    end
    local fields = BaseFields()
    fields[#fields + 1] = { "quest", questID }
    fields[#fields + 1] = { "event", "accept" }
    fields[#fields + 1] = { "title", title or "" }
    fields[#fields + 1] = { "from", "log" }
    ReaderFields(fields, questID)
    return Spoken.Contribute:Envelope("quests", fields, text)
end

--- Whether the quest log should offer Contribute in place of a Play it cannot give.
---
--- Only with at least one sound pack registered: without one, every quest in the log lacks
--- sound, and offering to contribute all of them would say the corpus is missing what is in
--- fact simply not installed.
function Contribute:CanOfferFromLog()
    if not (CoreIsCurrent() and Spoken.ShowContribution) then
        return false
    end
    if Spoken.AreContributeButtonsHidden and Spoken:AreContributeButtonsHidden() then
        return false
    end
    return DataModules:HasRegisteredModules()
end

--- The tooltip every Contribute button in this addon shows. `gossip` for an NPC's line rather
--- than a quest, which the first line then says instead. In `tooltip`, or the game's.
function Contribute:ShowTooltip(owner, gossip, tooltip)
    tooltip = tooltip or GameTooltip
    if not tooltip then
        return
    end
    tooltip:SetOwner(owner, "ANCHOR_RIGHT")
    tooltip:SetText(gossip and L.OPT_CONTRIBUTE_TIP_LINE or L.OPT_CONTRIBUTE_TIP_QUEST)
    tooltip:AddLine(L.OPT_CONTRIBUTE_TIP_SHARE, 1, 0.8, 0.2, true)
    tooltip:Show()
end

--- Right-click opens Spoken's debug log menu, as Report's does, where the Spoken Developer module
--- is installed: a Contribute button is up exactly when a line did not play, which is when the log
--- says why. Hooked on mouse-up rather than set as the click, so the button's own OnClick, set
--- again each time it stands for another quest, keeps the left button.
function Contribute:OfferLogMenu(button)
    if not button or button.offersLogMenu then
        return
    end
    button.offersLogMenu = true
    button:HookScript("OnMouseUp", function(self, mouse)
        if mouse ~= "RightButton" or not (Spoken and Spoken.ShowLogMenu) then
            return
        end
        if GameTooltip and GameTooltip:GetOwner() == self then
            GameTooltip:Hide()
        end
        Spoken:ShowLogMenu(self)
    end)
end

--- Hand the player an envelope: as one link where the bundled player can build one, and as the
--- raw text and the address otherwise.
local function Offer(envelope, key)
    local address = format("%s/contribute", Spoken.SITE_URL)
    -- What the first-click choice gathers if the player takes it. Only for a line with a key:
    -- a quest log entry has no NPC in front of it, so it is sent but never kept.
    local gather = key and { key = key, envelope = envelope } or nil
    -- Encode is absent on an older Spoken; Link
    -- returns nil for that or for an oversized result. Either way, the two-copy fallback still
    -- works, which is the whole point of shipping it alongside the link instead of replacing it.
    local link = Spoken.Contribute.Encode and Spoken.Contribute:Link(address, envelope)
    if link then
        Spoken:ShowContribution(link, address, true, gather)
    else
        Spoken:ShowContribution(envelope, address, nil, gather)
    end
end

--- Contribute a quest from the quest log. Compressed on the click, like Show.
function Contribute:ShowFromLog(questID, title)
    local envelope = self:CaptureFromLog(questID, title)
    if envelope then
        Offer(envelope)
    end
end

-- Compression happens here and nowhere upstream of a click: HasGap/Capture run on every quest
-- and gossip event to decide whether the button belongs on screen at all, and paying deflate's
-- cost on each of those would be work spent on every panel the player merely glances at, for a
-- result almost always thrown away unhandled. Show() runs once, when they have already decided
-- to send it.
function Contribute:Show()
    local envelope, key = self:Capture()
    if envelope then
        Offer(envelope, key)
    end
end

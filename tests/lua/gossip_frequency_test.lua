-- How often gossip plays (the Greetings setting): Once per Greeting holds back each of an NPC's
-- greetings after the first time, and nothing past it. A guard's directions are a page the player
-- picked an option to reach, and they went quiet along with the greeting (issue #166).
-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local print = stub.print
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local SPOKEN = here .. "/../../addons/Spoken/"

local world = stub.world
local Expect, Failures = require("queue_helpers").Expecter(print)

local GREETING = "Well met. How can I help?"
local BANK = "Where is the bank?"
local DIRECTIONS = "The bank is past the fountain."
local OTHER = "Keep your blade sharp, friend."
local LONG = "Our city has stood here for many an age, and I could tell you of every stone in it."
local SESSION = "This greeting lasts only for the session."
-- The option picked to reach the page of the clip that started last.
local lastTitle

local function Boot(client)
    stub.SetClient(client); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
    world.questID = 0
    stub.HidePanels()
    _G.SpokenQuestsSettings = nil
    local VO = stub.LoadQuests(QUESTS, SPOKEN)
    dofile(QUESTS .. "UI/DialogPlayButton.lua")
    VO.Addon:OnInitialize()
    local gossip = { [GREETING] = "greeting-hash", [DIRECTIONS] = "directions-hash", [OTHER] = "other-hash",
        [SESSION] = "session-hash", [LONG] = "long-hash" }
    VO.DataModules:Register("TestPack", {
        SoundLengthLookupByFileName = { ["greeting-hash"] = 1, ["directions-hash"] = 1, ["other-hash"] = 1,
            ["session-hash"] = 1, ["101-accept"] = 1,
            ["long-hash"] = 30, ["101-progress"] = 5, ["101-complete"] = 5 },
        GossipLookupByNPCID = { [12345] = gossip },
        GossipLookupByNPCName = { Guard = gossip },
        GetSoundPath = function(_, fileName) return fileName .. ".ogg" end,
    })
    world.npcName = "Guard"
    world.npcGUID = "Creature-0-0-0-0-12345-0"
    stub.Advance(2)   -- the deferred pack load

    local played = {}
    _G.Spoken:RegisterCallback("CLIP_STARTED", function(clip)
        table.insert(played, clip.fileName)
        lastTitle = clip.title
    end)
    return VO, played
end

local function Played(played)
    local text = table.concat(played, ", ")
    for i = #played, 1, -1 do played[i] = nil end
    return text ~= "" and text or "(nothing)"
end

local function Talk(text)
    stub.ShowGossip(text or GREETING, { BANK })
    stub.FireEvent("GOSSIP_SHOW")
    stub.Advance(1)
end

local function AskForTheBank(byIndex)
    -- The greeting is cut short, the way a player clicking through it leaves it.
    _G.Spoken:StopAll()
    stub.PickGossipOption(BANK, DIRECTIONS, byIndex)
    stub.Advance(1)
end

local function Leave()
    stub.HidePanels()
    stub.FireEvent("GOSSIP_CLOSED")
    stub.Advance(10)
    _G.Spoken:StopAll()
end

for _, client in ipairs({ "11509", "16001" }) do
    local VO, played = Boot(client)
    local Frequency = VO.Enums.GossipFrequency

    Expect(client .. ": Once for Quest Givers is the default", VO.Addon.db.profile.Audio.GossipFrequency,
        Frequency.OncePerQuestNPC)
    VO.Addon.db.profile.Audio.GossipFrequency = Frequency.OncePerNPC

    -- An NPC marked heard before greetings were told apart counts as never heard.
    VO.Addon.db.char.hasSeenGossipForNPC[12345] = true

    Talk()
    Expect(client .. ": the first greeting plays", Played(played), "greeting-hash")
    AskForTheBank()
    Expect(client .. ": ...and so do the directions after it", Played(played), "directions-hash")
    Leave()

    Talk()
    Expect(client .. ": the greeting does not play a second time", Played(played), "(nothing)")
    AskForTheBank()
    Expect(client .. ": ...but the directions asked for still do", Played(played), "directions-hash")
    Leave()

    -- Reopening the dialog is not picking an option: the greeting stays held back.
    Talk()
    Expect(client .. ": a pick on the last visit does not carry over", Played(played), "(nothing)")
    Leave()

    -- The same NPC greeting with another of its lines reads that one, once.
    Talk(OTHER)
    Expect(client .. ": another greeting from the same NPC plays", Played(played), "other-hash")
    Leave()
    Talk(OTHER)
    Expect(client .. ": ...but only the first time", Played(played), "(nothing)")
    Leave()
    Talk()
    Expect(client .. ": ...and the first greeting is still held back", Played(played), "(nothing)")
    Leave()

    local firstSpawn = world.npcGUID
    world.npcGUID = "Creature-0-0-0-0-12345-1"
    Talk()
    Expect(client .. ": the same NPC spawned again does not greet a second time", Played(played), "(nothing)")
    Leave()
    world.npcGUID = firstSpawn

    -- DialogueUI picks an option by its index, not its id.
    if _G.C_GossipInfo then
        Talk()
        AskForTheBank(true)
        Expect(client .. ": an option picked by index leads to its directions too", Played(played), "directions-hash")
        Expect(client .. ": ...labelled with the option", lastTitle, '"' .. BANK .. '"')
        Leave()
    end

    VO.Addon.db.profile.Audio.GossipFrequency = Frequency.Never
    Talk()
    AskForTheBank()
    Expect(client .. ": Never keeps the directions quiet too", Played(played), "(nothing)")
    Leave()

    -- At Never nothing reads itself and the NPC windows offer Listen instead.
    local button = VO.DialogPlayButton.button
    VO.Addon.db.profile.Audio.GossipFrequency = Frequency.Never
    Talk()
    Expect(client .. ": at Never, gossip reads nothing", Played(played), "(nothing)")
    Expect(client .. ": ...and the gossip window shows Listen", button:IsShown(), true)
    button:Click()
    stub.Advance(0.2)
    Expect(client .. ": Listen reads it", Played(played), "greeting-hash")
    Leave()
    Expect(client .. ": closing the window hides the button", button:IsShown(), false)
    -- Quest windows are not held back by Read Greetings.
    world.questID = 101
    stub.ShowPanel("QuestFrameDetailPanel")
    stub.FireEvent("QUEST_DETAIL")
    stub.Advance(0.3)
    Expect(client .. ": ...and a quest window shows no Listen at Never", button:IsShown(), false)
    stub.HidePanels()
    stub.FireEvent("QUEST_FINISHED")
    stub.Advance(10)
    Played(played)
    -- Picking a quest from the page moves to the quest's window, and Listen does not stay on it.
    Talk()
    Expect(client .. ": a gossip window at Never shows Listen again", button:IsShown(), true)
    stub.HidePanels()
    world.questID = 101
    stub.ShowPanel("QuestFrameDetailPanel")
    stub.FireEvent("QUEST_DETAIL")
    stub.Advance(0.3)
    Expect(client .. ": ...but not once a quest is picked from it", button:IsShown(), false)
    stub.HidePanels()
    stub.FireEvent("QUEST_FINISHED")
    stub.Advance(10)
    world.questID = 0
    Played(played)
    -- With the part off there is no button either.
    _G.Spoken:SetPartOn("gossip", false)
    Talk()
    Expect(client .. ": with Gossip off, no Listen at Never", button:IsShown(), false)
    Leave()
    _G.Spoken:SetPartOn("gossip", true)

    -- Stop When Window Closes stops gossip as its window closes, and a quest giver's greeting too,
    -- as its quest frame closes.
    VO.Addon.db.profile.Audio.GossipFrequency = Frequency.Always
    VO.Addon.db.profile.Audio.StopAudioOnDisengage = true
    stub.ShowGossip(GREETING, { BANK })
    stub.FireEvent("GOSSIP_SHOW")
    stub.Advance(0.3)
    Expect(client .. ": gossip is playing before its window closes", _G.Spoken:GetCurrent() ~= nil, true)
    stub.HidePanels()
    stub.FireEvent("GOSSIP_CLOSED")
    -- The stop waits out the grace period; DialogueUI's narrator must not show the line meanwhile.
    stub.Advance(0.1)
    Expect(client .. ": ...a closed gossip line still ends with its window during the wait",
        VO.Addon:EndsWithWindow(_G.Spoken:GetCurrent()), true)
    stub.Advance(0.5)
    Expect(client .. ": gossip stops as its window closes, under Stop When Window Closes",
        _G.Spoken:GetCurrent(), nil)
    stub.Advance(1)
    Played(played)

    -- An option that opens the NPC's trainer closes the gossip window too, but the player has
    -- not left the NPC.
    stub.ShowGossip(GREETING, { BANK })
    stub.FireEvent("GOSSIP_SHOW")
    stub.Advance(0.3)
    stub.ShowPanel("ClassTrainerFrame")
    stub.FireEvent("GOSSIP_CLOSED")
    stub.Advance(0.6)
    Expect(client .. ": gossip keeps playing into the NPC's trainer window",
        _G.Spoken:GetCurrent() ~= nil, true)
    Expect(client .. ": ...and no longer ends with a window", VO.Addon:EndsWithWindow(_G.Spoken:GetCurrent()), false)
    _G.Spoken:StopAll()
    stub.HidePanels()
    Played(played)

    world.questID = 0
    world.greetingText = GREETING
    stub.ShowPanel("QuestFrameGreetingPanel")
    stub.FireEvent("QUEST_GREETING")
    stub.Advance(0.3)
    Expect(client .. ": a greeting reads itself at Always", _G.Spoken:GetCurrent() ~= nil, true)
    stub.HidePanels()
    stub.FireEvent("QUEST_FINISHED")
    stub.Advance(0.6)
    Expect(client .. ": ...and a greeting stops as its quest frame closes",
        _G.Spoken:GetCurrent(), nil)
    stub.Advance(10)
    Played(played)

    -- A greeting is gossip to the player: it reads on while the player stays with its NPC.
    stub.ShowPanel("QuestFrameGreetingPanel")
    stub.FireEvent("QUEST_GREETING")
    stub.Advance(0.3)
    local greetingLine = _G.Spoken:GetCurrent()
    stub.ShowPanel("ClassTrainerFrame")
    stub.FireEvent("QUEST_FINISHED")
    stub.Advance(0.6)
    Expect(client .. ": a greeting keeps playing while its NPC's next window is open",
        greetingLine ~= nil and _G.Spoken:GetCurrent() == greetingLine, true)
    _G.Spoken:StopAll()
    stub.HidePanels()
    Played(played)

    -- A quest the player picks has words of its own, which must not wait behind a long greeting.
    for _, case in ipairs({
        { from = "GOSSIP_SHOW", events = { "GOSSIP_CLOSED", "page" } },
        { from = "GOSSIP_SHOW", events = { "page", "GOSSIP_CLOSED" } },
        { from = "QUEST_GREETING", events = { "QUEST_FINISHED", "page" } },
    }) do
        for _, page in ipairs({
            { panel = "QuestFrameDetailPanel", event = "QUEST_DETAIL", line = "101-accept" },
            { panel = "QuestFrameProgressPanel", event = "QUEST_PROGRESS", line = "101-progress" },
            { panel = "QuestFrameRewardPanel", event = "QUEST_COMPLETE", line = "101-complete" },
        }) do
            local tag = string.format("%s: %s to %s, %s first", client, case.from, page.event, case.events[1])
            world.questID = 0
            if case.from == "GOSSIP_SHOW" then
                stub.ShowGossip(LONG, { BANK })
            else
                world.greetingText = LONG
                stub.ShowPanel("QuestFrameGreetingPanel")
            end
            stub.FireEvent(case.from)
            stub.Advance(0.3)
            local current = _G.Spoken:GetCurrent()
            Expect(tag .. ": the greeting is playing", current and current.fileName, "long-hash")
            world.gossipText = nil
            world.questID = 101
            stub.ShowPanel(page.panel)
            for _, event in ipairs(case.events) do
                stub.FireEvent(event == "page" and page.event or event)
            end
            stub.Advance(1)
            current = _G.Spoken:GetCurrent()
            Expect(tag .. ": the quest is read instead", current and current.fileName, page.line)
            _G.Spoken:StopAll()
            stub.HidePanels()
            stub.FireEvent("QUEST_FINISHED")
            stub.Advance(10)
            Played(played)
        end
    end
    world.questID = 0

    -- The next gossip page replaces the text, so its line does not wait behind the last page's.
    local function CurrentFile()
        local current = _G.Spoken:GetCurrent()
        return current and current.fileName
    end
    local function TalkBriefly()
        stub.ShowGossip(LONG, { BANK })
        stub.FireEvent("GOSSIP_SHOW")
        stub.Advance(0.6)
    end
    TalkBriefly()
    Expect(client .. ": a long page is playing", CurrentFile(), "long-hash")
    stub.PickGossipOption(BANK, DIRECTIONS)
    stub.Advance(0.3)
    Expect(client .. ": the next gossip page is read instead of it", CurrentFile(), "directions-hash")
    Leave()
    -- Text that no pack reads replaces it all the same.
    TalkBriefly()
    stub.PickGossipOption(BANK, "No pack reads this.")
    stub.Advance(0.3)
    Expect(client .. ": a page with no line stops the last page's too", CurrentFile(), nil)
    Leave()
    Played(played)

    -- Back from the trainer the greeting is still playing, and its page is open again.
    for _, leave in ipairs({ "quest", "close" }) do
        TalkBriefly()
        stub.ShowPanel("ClassTrainerFrame")
        stub.FireEvent("GOSSIP_CLOSED")
        stub.Advance(1)
        TalkBriefly()
        Expect(client .. ": the greeting plays on through the trainer and back", CurrentFile(), "long-hash")
        Expect(client .. ": ...and is not started again", Played(played), "long-hash")
        if leave == "quest" then
            world.questID = 101
            stub.ShowPanel("QuestFrameDetailPanel")
            stub.FireEvent("GOSSIP_CLOSED")
            stub.FireEvent("QUEST_DETAIL")
            stub.Advance(1)
            Expect(client .. ": ...a quest picked then is read instead", CurrentFile(), "101-accept")
            world.questID = 0
            stub.HidePanels()
            stub.FireEvent("QUEST_FINISHED")
        else
            stub.HidePanels()
            stub.FireEvent("GOSSIP_CLOSED")
            stub.Advance(0.6)
            Expect(client .. ": ...and closing the window then stops it", CurrentFile(), nil)
        end
        Leave()
        Played(played)
    end
    VO.Addon.db.profile.Audio.StopAudioOnDisengage = false

    -- With the setting off, each page's line waits its turn.
    TalkBriefly()
    stub.PickGossipOption(BANK, DIRECTIONS)
    stub.Advance(0.3)
    Expect(client .. ": without Stop When Window Closes the first page plays on", CurrentFile(), "long-hash")
    Leave()
    Played(played)

    VO.Addon.db.profile.Audio.GossipFrequency = Frequency.Always
    Talk()
    Played(played)
    local mute = VO.DialogPlayButton.muteButton
    Expect(client .. ": the NPC dialog offers the mute toggle", mute:IsShown(), true)
    Expect(client .. ": the greeting offers no Mute in Spoken's window", #VO.Player:Current().present.actions, 2)
    Expect(client .. ": an audible NPC has no mute slash", mute.muteSlash:IsShown(), false)
    local popups = #stub.popups
    mute:Click()
    Expect(client .. ": Mute does not ask for confirmation", #stub.popups, popups)
    Expect(client .. ": muting removes the current greeting", VO.Player:Current(), nil)
    Expect(client .. ": the NPC is recorded as muted, by name", VO.Addon.db.char.ignoredGossipNPCs[12345], "Guard")
    Expect(client .. ": the muted NPC shows a slash", mute.muteSlash:IsShown(), true)
    Expect(client .. ": a muted NPC's line can still be asked for", VO.DialogPlayButton.button:IsShown(), true)
    Leave()
    Talk()
    Expect(client .. ": a muted NPC's automatic greeting stays quiet", Played(played), "(nothing)")
    VO.DialogPlayButton:OnClick()
    stub.Advance(1)
    Expect(client .. ": Listen plays a muted NPC's greeting", Played(played), "greeting-hash")
    mute:Click()
    Expect(client .. ": clicking the toggle again unmutes the NPC", VO.Addon:IsNPCMuted(world.npcGUID), false)
    Expect(client .. ": unmuting removes the slash", mute.muteSlash:IsShown(), false)
    Expect(client .. ": unmuting hands the line back to Read Automatically", VO.DialogPlayButton.button:IsShown(), false)
    Leave()
    Talk()
    Expect(client .. ": an unmuted NPC's automatic greeting plays again", Played(played), "greeting-hash")
    local greeted = VO.Player:Current()
    VO.Addon:ToggleLineMuted(greeted)
    Expect(client .. ": muting the greeting's line removes it", VO.Player:Current(), nil)
    Leave()
    Talk()
    Expect(client .. ": a muted greeting stays quiet", Played(played), "(nothing)")
    Expect(client .. ": ...its window offers Listen", VO.DialogPlayButton.button:IsShown(), true)
    Expect(client .. ": ...and its NPC is not muted", VO.Addon:IsNPCMuted(world.npcGUID), false)
    VO.Addon:ForgetMutes()
    Leave()

    -- No pack voices this NPC, so there is nothing for the toggle to mute.
    local voicedName, voicedGUID = world.npcName, world.npcGUID
    world.npcName, world.npcGUID = "Stranger", "Creature-0-0-0-0-99999-0"
    Talk()
    Expect(client .. ": an unvoiced NPC's dialog has no mute toggle", mute:IsShown(), false)
    Leave()
    world.npcName, world.npcGUID = voicedName, voicedGUID

    -- Once per Session keeps greetings per NPC like the saved settings, but in memory only.
    local sessionVO, sessionPlayed = Boot(client)
    sessionVO.Addon.db.profile.Audio.GossipFrequency = sessionVO.Enums.GossipFrequency.OncePerSession
    Talk(SESSION)
    Expect(client .. ": Once per Session plays a greeting the first time", Played(sessionPlayed), "session-hash")
    Leave()
    Talk(SESSION)
    Expect(client .. ": ...holds that greeting back for this session", Played(sessionPlayed), "(nothing)")
    Leave()
    sessionVO.Addon:ForgetGreetingsHeard()
    Talk(SESSION)
    Expect(client .. ": ...and Forget Greetings Heard lets it play again", Played(sessionPlayed), "session-hash")
    Leave()

    local reloadedVO, reloadedPlayed = Boot(client)
    reloadedVO.Addon.db.profile.Audio.GossipFrequency = reloadedVO.Enums.GossipFrequency.OncePerSession
    Talk(SESSION)
    Expect(client .. ": ...allows it again after a reload", Played(reloadedPlayed), "session-hash")
    Leave()
end

if Failures() > 0 then
    print(string.format("\n%d scenario(s) failed", Failures()))
    os.exit(1)
end
print("\nall scenarios passed")

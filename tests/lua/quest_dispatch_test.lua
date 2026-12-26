-- Which line the player reads for a quest interaction, across the three ways a client can
-- present one. Run with `make test-player`.
--
-- The interesting case is the third: DialogueUI calls QuestFrame:UnregisterAllEvents() and
-- draws its own dialog, so no Blizzard quest panel is ever shown. Classifying a quest
-- interaction by which panel is visible therefore has to have a fallback, and that fallback
-- used to assume "accept" - which read the offer text again at every turn-in.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local print = stub.print
stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers()
local VO = stub.LoadQuests(here .. "/../../addons/Spoken_Quests/", here .. "/../../addons/Spoken/")
local Spoken = _G.Spoken

local world = stub.world
local failures = 0

-- Observed through the player's public seam rather than by monkeypatching the queue: what
-- the client would hear is what CLIP_STARTED reports.
local played = {}
Spoken:RegisterCallback("CLIP_STARTED", function(clip)
    table.insert(played, clip.fileName)
end)

local function Expect(scenario, expected)
    local actual = table.concat(played, ", ")
    if actual == expected then
        print(string.format("ok   %s\n     played: %s", scenario, actual ~= "" and actual or "(nothing)"))
    else
        failures = failures + 1
        print(string.format("FAIL %s\n     expected: %s\n     actual:   %s", scenario,
            expected ~= "" and expected or "(nothing)", actual ~= "" and actual or "(nothing)"))
    end
end

local function ExpectCurrent(scenario, expected)
    local current = Spoken:GetCurrent()
    local actual = current and current.fileName or ""
    if actual == expected then
        print(string.format("ok   %s\n     current: %s", scenario, actual ~= "" and actual or "(nothing)"))
    else
        failures = failures + 1
        print(string.format("FAIL %s\n     expected: %s\n     actual:   %s", scenario,
            expected ~= "" and expected or "(nothing)", actual ~= "" and actual or "(nothing)"))
    end
end

local function StartScenario()
    Spoken:StopAll()
    world.questID = 0
    stub.ShowPanel(nil)
    stub.FireEvent("QUEST_FINISHED")
    stub.Advance(10)
    -- Cleared last, so a line the previous scenario left behind cannot pass for this one's.
    Spoken:StopAll()
    for i = #played, 1, -1 do played[i] = nil end
end

local quests = { 101, 102, 103 }
local lookup = {}
for _, quest in ipairs(quests) do
    lookup[string.format("%d-accept", quest)] = 1
    lookup[string.format("%d-complete", quest)] = 1
end

VO.Addon:OnInitialize()
local testPack = {
    SoundLengthLookupByFileName = lookup,
    GetSoundPath = function(_, fileName) return fileName .. ".ogg" end,
}
VO.DataModules:Register("TestPack", testPack)

world.title = "Test Quest"
world.questText = "Go and do the thing."
world.progressText = "Have you done the thing?"
world.rewardText = "You have done the thing."

-- Wait out the deferred data module load that OnInitialize schedules.
stub.Advance(2)

-- A quest hand-off as the default UI presents it: the reward panel is what is on screen.
local quest = quests[1]
StartScenario()
world.questID = quest
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(3)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(120)
world.questID = quest
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(3)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(3)
Expect("default UI: offer reads accept, turn-in reads complete",
    string.format("%d-accept, %d-complete", quest, quest))

-- The same hand-off on a client that keeps reporting the quest ID after its frame closes.
-- Nothing may be read once the dialog is gone.
quest = quests[2]
StartScenario()
world.questID = quest
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(3)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(120)
world.questID = quest
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(3)
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")   -- The quest ID is deliberately left set.
stub.Advance(3)
Expect("stale quest ID after the frame closes reads nothing more",
    string.format("%d-accept, %d-complete", quest, quest))

-- A replacement dialog addon: the client is in a quest dialog the whole time, but no
-- Blizzard panel is ever visible, so only the events say which interaction this is.
quest = quests[3]
StartScenario()
world.questID = quest
stub.FireEvent("QUEST_DETAIL")
stub.Advance(3)
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.Advance(120)
world.questID = quest
stub.FireEvent("QUEST_PROGRESS")
stub.Advance(1)
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(3)
Expect("replacement dialog UI: turn-in reads complete, not accept",
    string.format("%d-accept, %d-complete", quest, quest))

-- An auto-accept addon (Leatrix Plus, and the auto-turn-in addons besides it) calls
-- AcceptQuest from its own QUEST_DETAIL handler, so the quest dialog is gone in the same
-- frame the offer arrived in. The 10 Hz watcher never sees a quest ID to stabilize, so the
-- event snapshot is the only record that the interaction happened.
quest = quests[1]
StartScenario()
world.questID = quest
stub.FireEvent("QUEST_DETAIL")
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.Advance(3)
Expect("auto-accepted quest still reads accept", string.format("%d-accept", quest))

-- The turn-in half of the same addon: it answers QUEST_PROGRESS with CompleteQuest and
-- QUEST_COMPLETE with GetQuestReward, so both arrive and close within one frame.
quest = quests[2]
StartScenario()
world.questID = quest
stub.FireEvent("QUEST_PROGRESS")
stub.FireEvent("QUEST_COMPLETE")
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.Advance(3)
Expect("auto-turned-in quest still reads complete", string.format("%d-complete", quest))

-- The rest use quests with every line, progress included, and the events that say what became
-- of the quest: QUEST_ACCEPTED (questID) and QUEST_TURNED_IN (questID, xp, money).
local full, followUp = 104, 105
lookup[string.format("%d-accept", full)] = 1
lookup[string.format("%d-progress", full)] = 1
lookup[string.format("%d-complete", full)] = 1
lookup[string.format("%d-accept", followUp)] = 1

-- Read After Accepting: a quest's line waits until the quest is accepted or handed in, and a window
-- closed without either reads nothing. Manual reads do not wait.
local afterAccept = 106
local ACCEPT_LINE = string.format("%d-accept", afterAccept)
local COMPLETE_LINE = string.format("%d-complete", afterAccept)
lookup[ACCEPT_LINE] = 1
lookup[string.format("%d-progress", afterAccept)] = 1
lookup[COMPLETE_LINE] = 1
VO.Addon.db.profile.Audio.ReadAfterAccept = true

local function OpenPage(panel, event)
    world.questID = afterAccept
    stub.ShowPanel(panel or "QuestFrameDetailPanel")
    stub.FireEvent(event or "QUEST_DETAIL")
end

local function CloseWindow()
    world.questID = 0
    stub.ShowPanel(nil)
    stub.FireEvent("QUEST_FINISHED")
end

StartScenario()
OpenPage()
stub.Advance(3)
Expect("read-after-accept holds an offer while its window is open", "")
CloseWindow()
stub.Advance(3)
Expect("read-after-accept leaves a declined offer quiet", "")

StartScenario()
OpenPage()
stub.Advance(3)
CloseWindow()
stub.FireEvent("QUEST_ACCEPTED", afterAccept)
stub.Advance(3)
Expect("read-after-accept reads the offer once it is accepted", ACCEPT_LINE)

-- Mute Line pressed on an earlier read of the same offer, while this one waits for the accept.
StartScenario()
OpenPage()
stub.Advance(3)
local offerKey = string.format("q%d:accept", afterAccept)
VO.Addon:SetLineMutedKey(offerKey, "Test Quest", true)
CloseWindow()
stub.FireEvent("QUEST_ACCEPTED", afterAccept)
stub.Advance(3)
Expect("read-after-accept leaves an offer muted while it waited quiet", "")
VO.Addon:SetLineMutedKey(offerKey, nil, false)

-- The server's answer comes after the window has closed, and can be slow.
StartScenario()
OpenPage()
stub.Advance(3)
CloseWindow()
stub.Advance(2)
stub.FireEvent("QUEST_ACCEPTED", afterAccept)
stub.Advance(3)
Expect("read-after-accept reads an offer whose accept arrives late", ACCEPT_LINE)

-- An offer read slowly is still read when accepted.
StartScenario()
OpenPage()
stub.Advance(30)
CloseWindow()
stub.FireEvent("QUEST_ACCEPTED", afterAccept)
stub.Advance(3)
Expect("read-after-accept reads an offer left open a long time", ACCEPT_LINE)

-- Declined, then picked up much later another way (a party member's share): the old offer is not read.
StartScenario()
OpenPage()
stub.Advance(3)
CloseWindow()
stub.Advance(12)
stub.FireEvent("QUEST_ACCEPTED", afterAccept)
stub.Advance(3)
Expect("read-after-accept forgets a declined offer", "")

-- Auto-accept closes the window in the frame it opened: nothing reads at the close, the accept reads it.
StartScenario()
world.questID = afterAccept
stub.FireEvent("QUEST_DETAIL")
CloseWindow()
stub.Advance(0.3)
Expect("read-after-accept does not read an auto-accepted offer at the close", "")
stub.FireEvent("QUEST_ACCEPTED", afterAccept)
stub.Advance(3)
Expect("...and reads it once on the accept", ACCEPT_LINE)

-- A turn-in waits for the hand-in, and a progress page followed by its reward page reads the reward.
StartScenario()
OpenPage("QuestFrameProgressPanel", "QUEST_PROGRESS")
stub.Advance(3)
OpenPage("QuestFrameRewardPanel", "QUEST_COMPLETE")
stub.Advance(3)
Expect("read-after-accept holds a turn-in while its window is open", "")
CloseWindow()
stub.FireEvent("QUEST_TURNED_IN", afterAccept, 0, 0)
stub.Advance(3)
Expect("read-after-accept reads the reward page once the quest is handed in",
    COMPLETE_LINE)

StartScenario()
OpenPage("QuestFrameProgressPanel", "QUEST_PROGRESS")
stub.Advance(3)
CloseWindow()
stub.Advance(3)
Expect("read-after-accept leaves a turn-in walked away from quiet", "")

-- Complete Quest clicked before the reward page was read: the hand-in reads the reward page alone,
-- never the progress page's "have you got the items?".
StartScenario()
OpenPage("QuestFrameProgressPanel", "QUEST_PROGRESS")
stub.Advance(3)
OpenPage("QuestFrameRewardPanel", "QUEST_COMPLETE")
stub.Advance(0.2)
CloseWindow()
stub.FireEvent("QUEST_TURNED_IN", afterAccept, 0, 0)
stub.Advance(3)
Expect("read-after-accept reads only the reward page of a quick hand-in",
    COMPLETE_LINE)

-- The Forever client hides the quest ID in instances and combat: the accept or hand-in still
-- releases what the player just committed to.
StartScenario()
OpenPage()
stub.Advance(3)
CloseWindow()
stub.Secrets(afterAccept)
stub.FireEvent("QUEST_ACCEPTED", afterAccept)
stub.Secrets()
stub.Advance(3)
Expect("read-after-accept reads an offer whose accept hides its quest ID", ACCEPT_LINE)

StartScenario()
OpenPage("QuestFrameRewardPanel", "QUEST_COMPLETE")
stub.Advance(3)
CloseWindow()
stub.Secrets(afterAccept)
stub.FireEvent("QUEST_TURNED_IN", afterAccept, 0, 0)
stub.Secrets()
stub.Advance(3)
Expect("read-after-accept reads a hand-in that hides its quest ID", COMPLETE_LINE)

-- Stop When Window Closes does not cut a line that starts after its window: here the accept
-- arrives before the close, as some clients send it.
VO.Addon.db.profile.Audio.StopAudioOnDisengage = true
StartScenario()
OpenPage()
stub.Advance(3)
stub.FireEvent("QUEST_ACCEPTED", afterAccept)
CloseWindow()
stub.Advance(0.6)
VO.Addon.db.profile.Audio.StopAudioOnDisengage = false
ExpectCurrent("read-after-accept is not cut by Stop When Window Closes", ACCEPT_LINE)

-- A quest-log page has no NPC window behind it and is never accepted, so it reads as before.
StartScenario()
world.questID = afterAccept
stub.ShowPanel("QuestLogDetailFrame")
_G.QuestLogDetailFrame:Show()
stub.Advance(3)
Expect("read-after-accept still reads a quest-log page", ACCEPT_LINE)

StartScenario()
OpenPage()
stub.Advance(3)
VO.Addon:InvokeQuestHandler("QUEST_DETAIL", "Play button", true)
Expect("manual Play does not wait for the accept", ACCEPT_LINE)

StartScenario()
OpenPage()
stub.Advance(3)
VO.Addon:ReadVisibleQuest("/spq read")
Expect("/spq read does not wait for the accept", ACCEPT_LINE)
VO.Addon.db.profile.Audio.ReadAfterAccept = false

-- A page whose event arrives with neither a quest ID nor a title names no quest, and nothing that
-- comes later can tie it to one: a quest accepted within seconds, one nobody was shown (an escort a
-- party member starts), is not read as if that page had been its offer.
StartScenario()
world.questID = 0
world.title = ""
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.3)
world.title = "Test Quest"
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(3)
Expect("an accept after a page that names no quest reads nothing", "")

-- Auto-accept closing the window at once, followed by the server's accept event: one read.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_DETAIL")
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(3)
Expect("auto-accept closing the window at once reads accept once", string.format("%d-accept", full))

-- The same on a client that keeps reporting the quest ID after the window has closed: the ID
-- never drops to 0, so the accept event is what says the window closed on an accepted quest.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_DETAIL")
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(3)
Expect("auto-accept with a quest ID left set after the window closes reads accept once",
    string.format("%d-accept", full))

-- A player who reads the offer and accepts it: the watcher reads it, the accept event adds nothing.
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(3)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(3)
Expect("normal accept reads accept once", string.format("%d-accept", full))

-- Stop When Window Closes on its own stops a quest's line however its window closes, accepted,
-- turned in or walked away from.
VO.Addon.db.profile.Audio.StopAudioOnDisengage = true
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(0.6)
ExpectCurrent("Stop When Window Closes stops an accepted offer as its window closes", "")

StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
stub.Advance(0.6)
ExpectCurrent("Stop When Window Closes stops a turned-in quest as its window closes", "")

-- The reward page's text replaces the progress text, so its line gives way to the reward's.
for _, stops in ipairs({ false, true }) do
    VO.Addon.db.profile.Audio.StopProgressOnReward = stops
    StartScenario()
    world.questID = full
    stub.ShowPanel("QuestFrameProgressPanel")
    stub.FireEvent("QUEST_PROGRESS")
    stub.Advance(0.6)
    stub.ShowPanel(nil)
    stub.FireEvent("QUEST_FINISHED")
    stub.ShowPanel("QuestFrameRewardPanel")
    stub.FireEvent("QUEST_COMPLETE")
    stub.Advance(0.6)
    ExpectCurrent("the reward page with Stop Progress Text on Reward Page " .. (stops and "on" or "off"),
        stops and "104-complete" or "104-progress")
    world.questID = 0
    stub.ShowPanel(nil)
    stub.FireEvent("QUEST_FINISHED")
    stub.Advance(0.6)
    ExpectCurrent("Stop When Window Closes stops after the reward window closes", "")
end

-- Leaving a quest's progress page for another quest's window, or the NPC's quest list, within
-- the grace period is leaving that quest: only its own next page keeps it reading.
local unvoiced = 199
for _, next in ipairs({ { "QuestFrameDetailPanel", unvoiced }, { "QuestFrameGreetingPanel", 0 } }) do
    StartScenario()
    world.questID = full
    stub.ShowPanel("QuestFrameProgressPanel")
    stub.FireEvent("QUEST_PROGRESS")
    stub.Advance(0.6)
    stub.ShowPanel(nil)
    stub.FireEvent("QUEST_FINISHED")
    world.questID = next[2]
    stub.ShowPanel(next[1])
    stub.Advance(0.6)
    ExpectCurrent("Stop When Window Closes stops a quest's progress as " .. next[1] .. " replaces it", "")
end

-- An addon that moves straight from one quest's dialog to the next leaves the first quest's line
-- queued: closing stops it too, not just the line read last.
lookup[string.format("%d-complete", followUp)] = 1
StartScenario()
world.questID = full
VO.Addon:QUEST_PROGRESS()
world.questID = followUp
VO.Addon:QUEST_COMPLETE()
world.questID = 0
VO.Addon:QUEST_FINISHED()
stub.Advance(0.6)
ExpectCurrent("Stop When Window Closes stops an earlier dialog's line as the window closes", "")

-- With Stop Narration When Accepting off, closing an unaccepted offer stops it, while accepting
-- it in the close event's grace period leaves the line playing.
VO.Addon.db.profile.Audio.StopOnAccept = false
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.2)
ExpectCurrent("an unaccepted offer keeps playing during the acceptance grace period", "104-accept")
stub.Advance(0.6)
ExpectCurrent("closing an unaccepted offer stops its audio", "")

StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(0.2)
ExpectCurrent("accepting an offer leaves its audio playing when stopping is enabled", "104-accept")

-- Some clients report QUEST_ACCEPTED before QUEST_FINISHED. The accepted offer must still survive
-- the later close event when Stop When Window Closes is enabled.
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.6)
stub.FireEvent("QUEST_ACCEPTED", full)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.6)
ExpectCurrent("accepting before the window closes leaves its audio playing", "104-accept")

-- The snapshot can capture the previous quest while the dispatched page resolves to the current
-- one. The dispatched ID must own the offer's close tracking and stop its sound.
StartScenario()
VO.Addon.openQuestOffer = { questID = full, title = world.title }
world.questID = followUp
VO.Addon:QUEST_DETAIL()
VO.Addon:QUEST_FINISHED()
stub.Advance(0.6)
ExpectCurrent("a dispatched offer ID replaces a stale snapshot ID", "")

-- Closing a turn-in window without handing in the quest stops its pages, but the turn-in event
-- cancels that stop just as QUEST_ACCEPTED does for an offer. Test both event orders.
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameProgressPanel")
stub.FireEvent("QUEST_PROGRESS")
stub.Advance(0.1)
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.2)
ExpectCurrent("an unturned-in quest keeps its audio during the turn-in grace period", "104-complete")
stub.Advance(0.6)
ExpectCurrent("closing an unturned-in quest stops its completion audio", "")

StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
stub.Advance(0.6)
ExpectCurrent("turning in after the window closes leaves completion audio playing", "104-complete")

StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(0.6)
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.6)
ExpectCurrent("turning in before the window closes leaves completion audio playing", "104-complete")

-- A replacement dialog can dispatch the page before the recorder has a snapshot for it. The
-- currently queued turn-in line must still get the same close grace period.
StartScenario()
world.questID = full
VO.Addon:QUEST_COMPLETE()
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
VO.Addon:QUEST_FINISHED()
stub.Advance(0.2)
ExpectCurrent("a turn-in line without a snapshot keeps playing during close grace", "104-complete")
stub.Advance(0.6)
ExpectCurrent("a turn-in line without a snapshot stops after close grace", "")

-- A newer turn-in must not replace an earlier pending record: its queued line remains available
-- for the earlier quest's own QUEST_TURNED_IN event.
lookup[string.format("%d-complete", followUp)] = 1
StartScenario()
world.questID = full
VO.Addon:QUEST_PROGRESS()
world.questID = followUp
VO.Addon:QUEST_COMPLETE()
VO.Addon:QUEST_FINISHED()
local hasEarlierTurnIn = false
for _, turnIn in ipairs(VO.Addon.openQuestTurnIns or {}) do
    if turnIn.questID == full and #turnIn.soundData == 1 then
        hasEarlierTurnIn = true
    end
end
if hasEarlierTurnIn then
    print("ok   a newer turn-in preserves an earlier pending record")
else
    failures = failures + 1
    print("FAIL a newer turn-in preserves an earlier pending record")
end
stub.Advance(0.6)
ExpectCurrent("the earlier retained turn-in line is removed after close", "")

-- QUEST_FINISHED can also be reported while the NPC window is changing from its greeting to the
-- turn-in panel. That is not a close: the line must keep playing until the panel really goes away.
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameProgressPanel")
stub.FireEvent("QUEST_PROGRESS")
stub.Advance(0.6)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.6)
ExpectCurrent("a turn-in panel remains audible through a transition close event", "104-progress")
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.6)
ExpectCurrent("the turn-in panel stops only after it really closes", "")

VO.Addon.db.profile.Audio.StopOnAccept = true

-- With Stop When Window Closes off, declining an offer leaves its audio playing.
VO.Addon.db.profile.Audio.StopAudioOnDisengage = false
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.6)
ExpectCurrent("closing an unaccepted offer leaves its audio playing when stopping is disabled", "104-accept")

-- Reopening the same quest after closing it starts a new interaction instead of being suppressed
-- as a duplicate of the dialog that just ended.
VO.Addon.db.profile.Audio.StopAudioOnDisengage = true
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.6)
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.6)
ExpectCurrent("reopening a closed quest starts its offer audio again", "104-accept")

-- A player who declines: no accept event comes, and nothing is read beyond what the open window read.
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(3)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(15)
Expect("declined quest reads its offer once and nothing more", string.format("%d-accept", full))

-- Auto turn-in: CompleteQuest answers the progress page, the server sends the reward page a moment
-- later and GetQuestReward closes it. Each page is read, in order, as a player clicking through hears them.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_PROGRESS")
stub.Advance(0.1)
stub.FireEvent("QUEST_COMPLETE")
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.1)
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
stub.Advance(5)
Expect("auto turn-in reads progress then complete",
    string.format("%d-progress, %d-complete", full, full))

-- A turn-in where the reward page waits for the player to pick a reward. An auto turn-in shows the
-- progress page 0.24 s, too short for the watcher, which reads the reward page first.
local function TurnInPickingReward(progressSeconds)
    StartScenario()
    world.questID = full
    stub.ShowPanel("QuestFrameProgressPanel")
    stub.FireEvent("QUEST_PROGRESS")
    stub.Advance(progressSeconds)
    stub.FireEvent("QUEST_FINISHED")
    stub.ShowPanel("QuestFrameRewardPanel")
    stub.FireEvent("QUEST_COMPLETE")
    stub.Advance(3)
    world.questID = 0
    stub.ShowPanel(nil)
    stub.FireEvent("QUEST_FINISHED")
    stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
    stub.Advance(5)
end
TurnInPickingReward(0.24)
Expect("auto turn-in with a reward to pick reads complete alone under Stop When Window Closes",
    string.format("%d-complete", full))
VO.Addon.db.profile.Audio.StopProgressOnReward = false
TurnInPickingReward(0.24)
Expect("...and progress then complete with Stop Progress Text on Reward Page off",
    string.format("%d-progress, %d-complete", full, full))
VO.Addon.db.profile.Audio.StopProgressOnReward = true
VO.Addon.db.profile.Audio.StopAudioOnDisengage = false
TurnInPickingReward(0.24)
Expect("...and progress then complete without it", string.format("%d-progress, %d-complete", full, full))

VO.Addon.db.profile.Audio.ProgressText = false
TurnInPickingReward(0.24)
VO.Addon.db.profile.Audio.ProgressText = true
Expect("...and with Read Quest Progress Text off, complete alone", string.format("%d-complete", full))
VO.Addon.db.profile.Audio.StopAudioOnDisengage = true

TurnInPickingReward(1)
Expect("a progress page read in the window is read once",
    string.format("%d-progress, %d-complete", full, full))

-- A turn-in after a page that names no quest reads nothing either.
StartScenario()
world.questID = 0
world.title = ""
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(0.3)
world.title = "Test Quest"
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
stub.Advance(3)
Expect("a turn-in after a page that names no quest reads nothing", "")

-- Auto turn-in and the follow-up's auto-accept within one poll of the watcher: no page is lost to the next.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_PROGRESS")
stub.FireEvent("QUEST_COMPLETE")
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
world.questID = followUp
stub.FireEvent("QUEST_DETAIL")
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_ACCEPTED", followUp)
stub.Advance(5)
Expect("auto turn-in then the follow-up's auto-accept reads all three pages",
    string.format("%d-progress, %d-complete, %d-accept", full, full, followUp))

-- Classic's QUEST_DETAIL can fire before the globals change: the record holds the previous quest's
-- ID, and the page the player then reads in the open window is the new quest's. That page is the
-- newest record's, so the old quest's offer is not read after it.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_DETAIL")
world.questID = followUp
stub.ShowPanel("QuestFrameDetailPanel")
stub.Advance(3)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(5)
Expect("a record made from the previous quest's globals is not read once the new page was",
    string.format("%d-accept", followUp))

-- A page shown again after it was read keeps its mark: closing the window does not read it twice.
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(3)
stub.FireEvent("QUEST_DETAIL")
stub.Advance(6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(5)
Expect("a page shown again after it was read is not read again when the window closes",
    string.format("%d-accept", full))

-- A turn-in's pages wait for their turn-in event, even when the follow-up's offer is read first.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_PROGRESS")
stub.FireEvent("QUEST_COMPLETE")
world.questID = followUp
stub.FireEvent("QUEST_DETAIL")
stub.ShowPanel("QuestFrameDetailPanel")
stub.Advance(1)
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
stub.Advance(5)
Expect("the follow-up's page read in the window leaves the turn-in's pages for QUEST_TURNED_IN",
    string.format("%d-accept, %d-progress, %d-complete", followUp, full, full))

-- The follow-up's offer is recorded from the globals of the quest just turned in, and the player
-- reads it in the open window. That page is the follow-up's, so the turn-in's pages are not marked
-- read with it: they wait for QUEST_TURNED_IN.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_PROGRESS")
stub.FireEvent("QUEST_COMPLETE")
stub.FireEvent("QUEST_DETAIL")
world.questID = followUp
stub.ShowPanel("QuestFrameDetailPanel")
stub.Advance(3)
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
stub.Advance(5)
Expect("a follow-up recorded from the turn-in's globals, read in the window, leaves the turn-in's pages",
    string.format("%d-accept, %d-progress, %d-complete", followUp, full, full))

-- The same record, never read in a window: it holds the turn-in's text under the turn-in's quest
-- ID, so it is not read as that quest's offer once the quest is handed in.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_PROGRESS")
stub.FireEvent("QUEST_COMPLETE")
stub.FireEvent("QUEST_DETAIL")
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
stub.FireEvent("QUEST_ACCEPTED", followUp)
stub.Advance(5)
Expect("an offer recorded after its quest's own pages is not read as that quest's offer",
    string.format("%d-progress, %d-complete", full, full))

-- Offers opened and closed unread: the last is the one the player was left with.
StartScenario()
for _, id in ipairs(quests) do
    world.questID = id
    stub.FireEvent("QUEST_DETAIL")
    stub.ShowPanel("QuestFrameDetailPanel")
    stub.Advance(0.2)
end
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(5)
Expect("several offers closed unread read the newest only", string.format("%d-accept", quests[3]))

-- Two quests handed in one after the other: the window's close reads the newest page of each kind,
-- and the pages it passed over wait for their own turn-in.
lookup[string.format("%d-progress", followUp)] = 1
lookup[string.format("%d-complete", followUp)] = 1
StartScenario()
world.questID = full
stub.FireEvent("QUEST_PROGRESS")
stub.FireEvent("QUEST_COMPLETE")
world.questID = followUp
stub.FireEvent("QUEST_PROGRESS")
stub.FireEvent("QUEST_COMPLETE")
world.questID = 0
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.FireEvent("QUEST_TURNED_IN", full, 0, 0)
stub.FireEvent("QUEST_TURNED_IN", followUp, 0, 0)
stub.Advance(5)
Expect("a turn-in's pages passed over when the window closed are read by its own turn-in",
    string.format("%d-progress, %d-complete, %d-progress, %d-complete", followUp, followUp, full, full))

-- Classic's QUEST_ACCEPTED follows the quest log index with the quest ID.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_DETAIL")
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.FireEvent("QUEST_ACCEPTED", 3, full)
stub.Advance(3)
Expect("QUEST_ACCEPTED with the quest log index first reads the offer", string.format("%d-accept", full))

-- A quest ID the client hands over as a secret is no ID, and the quest log index beside it is not
-- taken for one: a record that happens to hold that number is not read.
lookup["3-accept"] = 1
StartScenario()
world.questID = 3
stub.FireEvent("QUEST_DETAIL")
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.Secrets(full)
stub.FireEvent("QUEST_ACCEPTED", 3, full)
stub.Secrets()
stub.Advance(3)
Expect("a secret quest ID in QUEST_ACCEPTED does not read the quest at its log index", "")

-- A page the player asked for by the Play button while the window was open is read: the watcher
-- finds it queued, and the window closing later does not read it again.
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
VO.Addon:InvokeQuestHandler("QUEST_DETAIL", "test", true)
stub.Advance(8)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(5)
Expect("a page already queued when the window closes is not read again",
    string.format("%d-accept", full))

-- A replay is not held back by DialogueUI's wait for its window: the window it waits for is not
-- the page's.
VO.DialogueUIBridge = { Defer = function() return true end, Read = function() end }
StartScenario()
world.questID = full
stub.FireEvent("QUEST_DETAIL")
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(3)
VO.DialogueUIBridge = nil
Expect("a replayed page does not wait for DialogueUI's window", string.format("%d-accept", full))

-- A page shown again after the first record is old enough to be dropped is a new page.
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(3)
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(12)
stub.FireEvent("QUEST_DETAIL")
stub.FireEvent("QUEST_FINISHED")
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(3)
Expect("a page shown again long after it was read is read again",
    string.format("%d-accept, %d-accept", full, full))

-- A replayed line has no window left to close: another window closing does not cut it.
StartScenario()
VO.Addon.db.profile.Audio.StopAudioOnDisengage = true
world.questID = full
stub.FireEvent("QUEST_DETAIL")
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.FireEvent("QUEST_ACCEPTED", full)
stub.Advance(0.1)
VO.Addon:QUEST_FINISHED()
VO.Addon.db.profile.Audio.StopAudioOnDisengage = false
local stillPlaying = Spoken:GetCurrent() ~= nil
Expect("a replayed offer is not stopped by another window closing",
    stillPlaying and string.format("%d-accept", full) or "")

-- Classic's brief quest ID 0 as the offer arrives, on a client that then keeps reporting the ID
-- after the window closes: the record is found by its title, so the accept event still reads it.
lookup["107-accept"] = 1
testPack.QuestIDLookup = { accept = { ["Unnumbered Quest"] = 107 }, progress = {}, complete = {} }
StartScenario()
world.title = "Unnumbered Quest"
world.questID = 0
stub.FireEvent("QUEST_DETAIL")
world.questID = 107
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.FireEvent("QUEST_ACCEPTED", 107)
stub.Advance(3)
world.title = "Test Quest"
testPack.QuestIDLookup = nil
Expect("an offer recorded under quest ID 0 is read by its accept event", "107-accept")

-- The DialogueUI narrator waits for the open page's line, which DialogueUI's window may show a
-- moment later, and for nothing played from the quest log.
local function ExpectPageLine(scenario, line, expected)
    local actual = VO.Addon:IsPageLine(line)
    if actual == expected then
        print("ok   " .. scenario)
    else
        failures = failures + 1
        print(string.format("FAIL %s\n     expected: %s\n     actual:   %s", scenario, tostring(expected), tostring(actual)))
    end
end
StartScenario()
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.6)
local pageLine = Spoken:GetCurrent()
ExpectPageLine("the open offer's line is the page's", pageLine, true)
ExpectPageLine("...a line played from the quest log is not", { fileName = "104-accept" }, false)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
ExpectPageLine("...nor the offer's once its window has closed", pageLine, false)
StartScenario()

-- Addon:EndsWithWindow answers ahead of time what QUEST_FINISHED and its accept grace then do, so
-- the DialogueUI narrator can keep out of the way. It must agree with them in every setting.
for _, stopOnClose in ipairs({ true, false }) do
    for _, stopOnAccept in ipairs({ true, false }) do
        for _, page in ipairs({ { "QuestFrameDetailPanel", "QUEST_DETAIL", "QUEST_ACCEPTED" },
            { "QuestFrameRewardPanel", "QUEST_COMPLETE", "QUEST_TURNED_IN" } }) do
            for _, done in ipairs({ false, true }) do
                local audio = VO.Addon.db.profile.Audio
                audio.StopAudioOnDisengage, audio.StopOnAccept = stopOnClose, stopOnAccept
                StartScenario()
                world.questID = full
                stub.ShowPanel(page[1])
                stub.FireEvent(page[2])
                stub.Advance(0.6)
                local line = Spoken:GetCurrent()
                local answers = { VO.Addon:EndsWithWindow(line) }
                world.questID = 0
                stub.ShowPanel(nil)
                stub.FireEvent("QUEST_FINISHED")
                table.insert(answers, VO.Addon:EndsWithWindow(line))
                if done then
                    stub.FireEvent(page[3], full, 0, 0)
                    -- Accepted, the answer changes: asked from here on, it must say what happens.
                    answers = { VO.Addon:EndsWithWindow(line) }
                end
                stub.Advance(0.6)
                local stopped = line ~= nil and Spoken:GetCurrent() ~= line
                local scenario = string.format("EndsWithWindow agrees with closing: %s%s, Stop When Window Closes %s, "
                    .. "Stop Narration When Accepting %s", page[2], done and " then " .. page[3] or "",
                    tostring(stopOnClose), tostring(stopOnAccept))
                local agree, said = line ~= nil, {}
                for i, answer in ipairs(answers) do
                    agree = agree and answer == stopped
                    said[i] = tostring(answer)
                end
                if agree then
                    print("ok   " .. scenario)
                else
                    failures = failures + 1
                    print(string.format("FAIL %s\n     line: %s, stopped: %s, answered: %s", scenario,
                        tostring(line and line.fileName), tostring(stopped), table.concat(said, ", ")))
                end
            end
        end
    end
end
VO.Addon.db.profile.Audio.StopAudioOnDisengage, VO.Addon.db.profile.Audio.StopOnAccept = false, true
StartScenario()

-- A quest giver drawn as a man or a woman under one id is read in the voice of the one on screen,
-- though the client reports a man for both: the read waits for its model.
do
    lookup["901-accept"], lookup["901-accept-human-female"] = 1, 1
    testPack.QuestFileLookupByNPCBody = { ["901-accept"] = { [4947] = {
        ["human-male"] = "901-accept", ["human-female"] = "901-accept-human-female" } } }
    testPack.QuestFileLookupByNPCSex = { ["901-accept"] = { [4947] = {
        [2] = "901-accept", [3] = "901-accept-human-female" } } }
    testPack.NPCBodiesByNPCID = { [4947] = { ["human-male"] = true, ["human-female"] = true } }
    testPack.BodyByModelFileID = { [119563] = "human-female" }
    local npc, sex, model = world.npcGUID, world.unitSex, world.modelFileID
    local function Open(guid)
        world.npcGUID, world.unitSex, world.modelFileID, world.modelStillLoading = guid, 2, 119563, true
        stub.FireEvent("PLAYER_TARGET_CHANGED")
        world.questID = 901
        stub.ShowPanel("QuestFrameDetailPanel")
        stub.FireEvent("QUEST_DETAIL")
    end
    local function Offer(guid)
        StartScenario()
        Open(guid)
    end
    local function ModelIn()
        world.modelStillLoading = false
        stub.FinishModelLoad()
    end
    Offer("Creature-0-0-0-0-4947-1")
    stub.Advance(0.9)
    Expect("a split giver whose model is loading is not read yet", "")
    ModelIn()
    stub.Advance(1)
    Expect("...and is read as the woman on screen once it is in", "901-accept-human-female")

    Offer("Creature-0-0-0-0-4947-2")
    stub.Advance(6)
    Expect("a model that never loads holds the line back only for a while", "901-accept")

    local function Close(event)
        if event then stub.FireEvent(event, 901) end
        CloseWindow()
        world.npcGUID = nil
        VO.Contribute:HasGap()
    end

    local GIVER = "Creature-0-0-0-0-4947-3"
    Offer(GIVER)
    stub.Advance(0.2)
    world.npcGUID = "Creature-0-0-0-0-4947-4"
    stub.FireEvent("UPDATE_MOUSEOVER_UNIT")
    world.npcGUID = GIVER
    stub.Advance(0.7)
    Expect("the cursor crossing another split creature does not end the wait", "")
    ModelIn()
    stub.Advance(0.5)
    Expect("...nor lose the giver's model", "901-accept-human-female")

    Offer("Creature-0-0-0-0-4947-5")
    for _ = 1, 5 do VO.NPCModel:Prime(world.npcGUID, "npc") end
    stub.Advance(0.9)
    Expect("the window refreshing over and over does not end the wait", "")
    ModelIn()
    stub.Advance(0.5)
    Expect("...nor lose the giver's model", "901-accept-human-female")

    for i, event in ipairs({ "QUEST_ACCEPTED", false }) do
        local how = event and "accepted" or "closed"
        Offer("Creature-0-0-0-0-4947-6" .. i)
        stub.Advance(0.6)
        Close(event)
        stub.Advance(0.2)
        Expect("a quest " .. how .. " while the model loads still waits for it", "")
        ModelIn()
        stub.Advance(0.5)
        Expect("...and is then read as the woman, once", "901-accept-human-female")

        Offer("Creature-0-0-0-0-4947-7" .. i)
        stub.Advance(0.6)
        Close(event)
        stub.Advance(3)
        Expect("a quest " .. how .. " whose model never comes is still read, once", "901-accept")
    end

    -- Her sex, where the client reports it right, is known only while her window is open.
    local audio = VO.Addon.db.profile.Audio
    for _, afterAccept in ipairs({ false, true }) do
        audio.ReadAfterAccept = afterAccept
        Offer("Creature-0-0-0-0-4947-20" .. tostring(afterAccept))
        world.unitSex = 3
        stub.FireEvent("QUEST_DETAIL")
        stub.Advance(afterAccept and 2 or 0.1)
        Close("QUEST_ACCEPTED")
        stub.Advance(3)
        Expect("a woman gone before her model came is read by the sex her window showed, Read After Accepting "
            .. tostring(afterAccept), "901-accept-human-female")
    end
    audio.ReadAfterAccept = false

    -- The last load allowed is under way when the dialog opens, and runs out before the wait does.
    GIVER = "Creature-0-0-0-0-4947-21"
    StartScenario()
    world.modelStillLoading = true
    VO.NPCModel:Prime(GIVER, "mouseover")
    VO.NPCModel:Prime("Creature-0-0-0-0-4947-22", "mouseover")
    VO.NPCModel:Prime(GIVER, "mouseover")
    stub.Advance(1.5)
    Open(GIVER)
    stub.Advance(0.9)
    Expect("a load that began before the dialog does not cut the wait short", "")
    ModelIn()
    stub.Advance(0.5)
    Expect("...and the giver is loaded once more", "901-accept-human-female")

    -- Without the wait the line would have begun, and the close or the accept would have ended it.
    for i, case in ipairs({
        { disengage = true, stopOnAccept = true, event = false, heard = "" },
        { disengage = true, stopOnAccept = true, event = "QUEST_ACCEPTED", heard = "" },
        { disengage = true, stopOnAccept = false, event = false, heard = "" },
        { disengage = true, stopOnAccept = false, event = "QUEST_ACCEPTED", heard = "901-accept" },
        { disengage = false, stopOnAccept = true, event = "QUEST_ACCEPTED", heard = "901-accept" },
    }) do
        audio.StopAudioOnDisengage, audio.StopOnAccept = case.disengage, case.stopOnAccept
        Offer("Creature-0-0-0-0-4947-3" .. i)
        stub.Advance(0.8)
        Close(case.event)
        stub.Advance(3)
        Expect(string.format("closed while waiting: Stop When Window Closes %s, Stop Narration When Accepting %s, %s",
            tostring(case.disengage), tostring(case.stopOnAccept), case.event or "declined"), case.heard)
    end
    -- The accept can arrive after the window has closed.
    audio.StopAudioOnDisengage, audio.StopOnAccept = true, false
    Offer("Creature-0-0-0-0-4947-40")
    stub.Advance(0.8)
    Close(false)
    stub.Advance(0.3)
    stub.FireEvent("QUEST_ACCEPTED", 901)
    stub.Advance(3)
    Expect("...and accepted just after it closed, it is read", "901-accept")
    audio.StopAudioOnDisengage, audio.StopOnAccept = false, true

    -- Spoken mutes the giver's own greeting for 1.5 s from the quest's event.
    Offer("Creature-0-0-0-0-4947-8")
    stub.Advance(1.4)
    Expect("the wait ends before the giver's own greeting is unmuted", "901-accept")

    GIVER = "Creature-0-0-0-0-4947-9"
    StartScenario()
    world.modelStillLoading = true
    for _ = 1, 3 do
        VO.NPCModel:Prime(GIVER, "mouseover")
        VO.NPCModel:Prime("Creature-0-0-0-0-4947-10", "mouseover")
    end
    Offer(GIVER)
    stub.Advance(0.5)
    ModelIn()
    stub.Advance(0.5)
    Expect("a giver the cursor swept over too often is loaded again for its dialog", "901-accept-human-female")

    world.npcGUID, world.unitSex, world.modelFileID, world.modelStillLoading = npc, sex, model, false
    StartScenario()
end

-- The 10 Hz quest watcher runs only while a quest dialog or unread snapshot is active.
local function ExpectBool(scenario, actual, expected)
    if actual == expected then
        print("ok   " .. scenario)
    else
        failures = failures + 1
        print(string.format("FAIL %s\n     expected: %s\n     actual:   %s", scenario, tostring(expected), tostring(actual)))
    end
end
ExpectBool("quest watcher stops when idle", VO.Addon.autoQuestTicker == nil, true)
world.questID = full
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
ExpectBool("...starts when a quest dialog opens", VO.Addon.autoQuestTicker ~= nil, true)
stub.Advance(0.6)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.2)
ExpectBool("...and stops again once the dialog closes", VO.Addon.autoQuestTicker == nil, true)

-- A client that keeps reporting the old quest ID for 0.3 s after QUEST_FINISHED: the watcher
-- stays active while unread snapshots remain, replays once the ID clears, and stops after.
StartScenario()
world.questID = full
stub.FireEvent("QUEST_DETAIL")
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.2)
ExpectBool("watcher stays active while unread snapshots wait for a stale quest ID to clear",
    VO.Addon.autoQuestTicker ~= nil, true)
stub.Advance(0.1)
world.questID = 0
stub.Advance(0.2)
Expect("a quest ID that clears 0.3 s after QUEST_FINISHED still replays the unread offer",
    string.format("%d-accept", full))
ExpectBool("...and the watcher stops once the unread snapshot has been replayed",
    VO.Addon.autoQuestTicker == nil, true)
StartScenario()

if failures > 0 then
    print(string.format("\n%d scenario(s) failed", failures))
    os.exit(1)
end
print("\nall scenarios passed")

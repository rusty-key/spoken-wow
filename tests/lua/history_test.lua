-- The playback history: every line that played this session, newest first, each row handing the
-- module's own report action the clip it was queued for. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

local env, source, History
local reported

local function Boot()
    env, source = H.Fresh(stub, SPOKEN)
    History = env.History
    History.entries = {}
    reported = {}
end

-- A clip whose module offers Report, as every module's own does.
---------------------------------------------------------------- what played, newest first
Boot()
local function Reported(head, label)
    local action = {
        id = "report",
        icon = [[Interface\HelpFrame\HelpIcon-Bug]],
        label = "Report a Problem",
        onClick = function(clip) table.insert(reported, clip) end,
    }
    local clip = H.Clip()
    clip.present.header, clip.present.label = head, label
    clip.present.actions = { action }
    return clip, action
end

local first = Reported("Innkeeper", "Wolves")
local second = Reported("Guard", "The Road North")
source:Enqueue(first)
stub.Advance(1.6)
source:Enqueue(second)
Expect("both lines are kept", #History.entries, 2)
Expect("...newest first", History.entries[1], second)
Expect("...and the one before it after", History.entries[2], first)

-- A pause and a resume announces the same clip twice; the list must not grow for it.
env.Callbacks:Fire("CLIP_STARTED", second)
Expect("the line already at the top is not kept twice", #History.entries, 2)

---------------------------------------------------------------- the row reports its own clip
History:Show()
Expect("the list is shown", History.frame:IsShown(), true)
local row = History.rows[1]
Expect("...with a row per line", row:IsShown(), true)
-- The row's words without their colour codes, as a player reads them.
local function Plain(text)
    return (text:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""))
end

Expect("...naming who says it and what it is", Plain(row.label:GetText()), "Guard  The Road North")
Expect("...in full colour, not greyed as an unreportable line", row.label:GetText():find("|cff707070", 1, true), nil)
row:GetScript("OnClick")(row)
Expect("clicking a row runs the module's own Report", #reported, 1)
Expect("...with the clip that was heard", reported[1], second)
Expect("...and no other line's", reported[1].present.label, "The Road North")

---------------------------------------------------------------- a line with no report page
Boot()
local plain = H.Clip()
env.Callbacks:Fire("CLIP_STARTED", plain)
History:Show()
row = History.rows[1]
Expect("a line no module reports on still lists", row:IsShown(), true)
Expect("...but says it cannot be reported", row.report, nil)
row:GetScript("OnClick")(row)
Expect("...and clicking it copies nothing", #reported, 0)

---------------------------------------------------------------- Hide Report Buttons does not reach it
Boot()
env.Callbacks:Fire("CLIP_STARTED", Reported("Guard", "A Line"))
env.Addon.db.profile.Frame.HiddenActions.report = true
History:Show()
Expect("hiding the Report button still leaves the history able to report", History.rows[1].report ~= nil, true)
row = History.rows[1]
row:GetScript("OnClick")(row)
Expect("...and a click reports too", #reported, 1)

---------------------------------------------------------------- the newest pushes the oldest out
Boot()
local played = {}
for i = 1, History.LIMIT + 5 do
    played[i] = Reported("Guard", "Line " .. i)
    env.Callbacks:Fire("CLIP_STARTED", played[i])
end
Expect("the list holds no more than its limit", #History.entries, History.LIMIT)
Expect("...the newest line on top", History.entries[1], played[History.LIMIT + 5])
Expect("...and the oldest five gone", History.entries[History.LIMIT], played[6])
for _, clip in ipairs(History.entries) do
    if clip == played[1] then Expect("the first line has been pushed out", true, false) end
end

---------------------------------------------------------------- a line heard again moves up
-- Previous Line and Replay start a line already listed; it is one line, not two.
Boot()
local a, b = Reported("Guard", "A"), Reported("Guard", "B")
env.Callbacks:Fire("CLIP_STARTED", a)
env.Callbacks:Fire("CLIP_STARTED", b)
env.Callbacks:Fire("CLIP_STARTED", a)
Expect("a line heard again is listed once", #History.entries, 2)
Expect("...on top", History.entries[1], a)

---------------------------------------------------------------- each source keeps its own lines
-- World Chatter in a city starts a line every few seconds; it must not push out the quest line.
Boot()
local quest = Reported("Marshal", "Wolves")
quest.source = "quests"
env.Callbacks:Fire("CLIP_STARTED", quest)
for i = 1, History.LIMIT + 5 do
    local chat = Reported("Guard", "Chat " .. i)
    chat.source = "chatter"
    env.Callbacks:Fire("CLIP_STARTED", chat)
end
local chats, kept = 0, false
for _, clip in ipairs(History.entries) do
    if clip == quest then kept = true else chats = chats + 1 end
end
Expect("a busy source keeps no more than its limit", chats, History.LIMIT)
Expect("...and leaves another source's line in the list", kept, true)

---------------------------------------------------------------- the list stays inside the border
Boot()
History:Show()
Expect("the list is not drawn on the window itself", History.scroller.outer ~= History.frame, true)

---------------------------------------------------------------- reaching it
Boot()
Expect("the minimap menu offers it", env.Minimap:FindEntry("History") ~= nil, true)
env.History.frame = nil
env.Minimap:FindEntry("History").onClick()
Expect("...and opens the list", env.History.frame ~= nil and env.History.frame:IsShown(), true)

---------------------------------------------------------------- a quest's three moments differ
-- The three are one title and three texts, so a list of titles names the same line three times.
Boot()
local VO = stub.LoadQuests(here .. "/../../addons/Spoken_Quests/", SPOKEN)
VO.Addon:OnInitialize()
VO.Player:Setup()
local titles, seen, row = {}, {}, nil
local Event = VO.Enums.SoundEvent
local MOMENTS = { ["quest-accept"] = Event.QuestAccept, ["quest-progress"] = Event.QuestProgress,
    ["quest-complete"] = Event.QuestComplete }
for _, moment in ipairs({ "quest-accept", "quest-progress", "quest-complete" }) do
    local clip = { event = MOMENTS[moment], name = "Marshal McBride", title = "Wolves Across the Border",
        questID = 1, fileName = moment .. ".ogg", filePath = moment .. ".ogg", length = 1 }
    VO.Player:Prepare(clip)
    env.Callbacks:Fire("CLIP_STARTED", clip)
    History:Show()
    row = History.rows[1]
    titles[#titles + 1] = row.label:GetText()
    seen[moment] = titles[#titles]
end
Expect("the offer, progress and hand-in are told apart", #titles, 3)
Expect("...the offer named", seen["quest-accept"]:find(VO.L.QUEST_PART_ACCEPT, 1, true) ~= nil, true)
Expect("...progress named", seen["quest-progress"]:find(VO.L.QUEST_PART_PROGRESS, 1, true) ~= nil, true)
Expect("...the hand-in named", seen["quest-complete"]:find(VO.L.QUEST_PART_COMPLETE, 1, true) ~= nil, true)
Expect("...each still saying the quest", seen["quest-complete"]:find("Wolves Across the Border", 1, true) ~= nil, true)
Expect("...and no two rows alike", titles[1] ~= titles[2] and titles[2] ~= titles[3] and titles[1] ~= titles[3], true)

---------------------------------------------------------------- a quest's line is muted alone
Expect("a quest line's row offers Mute Line", row.buttons[1]:GetText(), VO.L.HISTORY_MUTE_LINE)
Expect("...and no Mute NPC, which leaves quests read", #row.buttons, 1)

---------------------------------------------------------------- the way to what is muted
History.frame:Hide()
-- Built again, as the window of a client whose modules registered before it was first opened.
Boot()
VO = stub.LoadQuests(here .. "/../../addons/Spoken_Quests/", SPOKEN)
VO.Addon:OnInitialize()
env, History = _G.SpokenEnv, _G.SpokenEnv.History
local opened = 0
VO.ChatterSettingsPanel = { Open = function() opened = opened + 1; return true end }
History:Show()
local link = History.linkButton
Expect("the list links to what is muted", link and link:GetText(), VO.L.OPT_MUTED_NPCS)
local lockdown = _G.InCombatLockdown
_G.InCombatLockdown = function() return true end
link:GetScript("OnClick")(link)
Expect("in combat, where settings stay shut, the list stays", History.frame:IsShown(), true)
_G.InCombatLockdown = function() return false end
link:GetScript("OnClick")(link)
Expect("...and out of it makes way for the settings", History.frame:IsShown(), false)
Expect("...each click opening their page", opened, 2)
_G.InCombatLockdown = lockdown

---------------------------------------------------------------- an empty session
Boot()
History:Show()
Expect("nothing played: no row", History.rows[1] ~= nil and History.rows[1]:IsShown() or false, false)
Expect("...and the list says so", History.empty:GetText(), env.L.HISTORY_EMPTY)

if Failures() > 0 then print(Failures() .. " failure(s)"); os.exit(1) end
print("\nAll playback history tests passed")

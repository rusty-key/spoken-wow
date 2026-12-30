-- Open in Azeroth's Compendium on the quest giver's window under Forever's controller UI. The first
-- d-pad press there puts the cursor on the window's top left stop, and Open sits above every reward,
-- so it must not be a stop (#1213). Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local QUESTS = here .. "/../../addons/Spoken_Quests/"

stub.SetClient("16001"); stub.ResetFrames()
local VO = stub.LoadQuests(QUESTS, here .. "/../../addons/Spoken/")
-- Set only now: Spoken's own pages, built above, ask the controller UI for more than this.
local ignored = {}
_G.SMART_NAV_INPUT_DIRECTION = {}
_G.CreateAnchor = function() end
_G.SmartNavigation_MarkFrameIgnored = function(frame) ignored[frame] = true end

VO.QuestsTab = { Has = function(_, id) return id ~= nil end }
dofile(QUESTS .. "UI/OpenInCompendium.lua")
VO.QuestsTab:SetupOpenButtons()
local open = VO.QuestsTab.giverButton

Expect("the cursor skips Open", ignored[open], true)
Expect("...but not the quest window it is on", ignored[_G.QuestFrame], nil)
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
Expect("...and Open is still shown for the mouse", open:IsShown(), true)

os.exit(Failures() == 0 and 0 or 1)

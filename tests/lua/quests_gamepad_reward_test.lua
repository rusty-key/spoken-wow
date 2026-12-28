-- Open in Azeroth's Compendium on the quest giver's window under Forever's controller UI. The first
-- d-pad press there puts the cursor on the window's top left stop, and Open sits above every reward,
-- so it must not be a stop (#1213). Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"
local QUESTS = here .. "/../../addons/Spoken_Quests/"

-- The login, with combat holding addons back or not. Returns Open and what the game was told to skip.
local function LogIn(inCombat)
    stub.SetClient("16001"); stub.ResetFrames()
    _G.SmartNavigation_MarkFrameIgnored = nil
    local VO = stub.LoadQuests(QUESTS, SPOKEN)
    -- After Spoken's own pages are built, which ask the controller UI for more than this.
    local ignored, combat = {}, { on = inCombat }
    _G.SMART_NAV_INPUT_DIRECTION = {}
    _G.CreateAnchor = function() return {} end
    _G.SmartNavigation_MarkFrameIgnored = function(frame)
        assert(not combat.on, "the game refuses this in combat")
        ignored[frame] = true
    end
    _G.Enum = _G.Enum or {}
    _G.Enum.AddOnRestrictionType = { Combat = 1 }
    _G.C_RestrictedActions = { IsAddOnRestrictionActive = function() return combat.on end }
    VO.QuestsTab = { Has = function(_, id) return id ~= nil end }
    dofile(QUESTS .. "UI/OpenInCompendium.lua")
    VO.QuestsTab:SetupOpenButtons()
    return VO.QuestsTab.giverButton, ignored, combat
end

local open, ignored = LogIn(false)
Expect("the cursor skips Open", ignored[open], true)
Expect("...but not the quest window it is on", ignored[_G.QuestFrame], nil)
stub.ShowPanel("QuestFrameRewardPanel")
_G.QuestFrame:Show()
stub.world.questID = 7
stub.FireEvent("QUEST_COMPLETE")
Expect("...and Open is still shown for the mouse", open:IsShown(), true)

local combat
open, ignored, combat = LogIn(true)
Expect("after a login in combat, nothing is asked of the game yet", ignored[open], nil)
combat.on = false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...and the cursor skips Open once combat ends", ignored[open], true)

os.exit(Failures() == 0 and 0 or 1)

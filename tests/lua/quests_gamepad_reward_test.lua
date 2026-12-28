-- Open in Azeroth's Compendium on the quest giver's window under Forever's controller UI. The
-- first d-pad press on a window with rewards puts the cursor on the window's "top left" button
-- (QuestFrame_ActivateRewardsCursor), and Open sits above every reward. It must land on the first
-- reward, with Open still a stop (#1213). The stub has no controller UI, so this carries the
-- client's own search, from Blizzard_GamepadSmartNavigation (wow-ui-source, forever).
-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"
local QUESTS = here .. "/../../addons/Spoken_Quests/"

-- Where a frame is drawn, as the client answers it.
local function At(frame, left, bottom, width, height)
    function frame:GetLeft() return left end
    function frame:GetBottom() return bottom end
    function frame:GetSize() return width, height end
    return frame
end

---------------------------------------------------------------- the client's search
-- Utility.FindButtons: a window's buttons, those in a scroll frame kept apart, in child order.
local function FindButtons(window)
    local buttons, scrollFrames = {}, {}
    local function Find(frame, found)
        local kind = frame:GetObjectType()
        if frame ~= window and (kind == "Button" or kind == "EditBox") then table.insert(found, frame) end
        if kind == "ScrollFrame" then
            local info = { scrollFrame = frame, buttons = {} }
            table.insert(scrollFrames, info)
            found = info.buttons
        end
        for _, child in ipairs({ frame:GetChildren() }) do Find(child, found) end
    end
    Find(window, buttons)
    return buttons, scrollFrames
end

-- SmartNavigationMixin:IsButtonValid: on screen, and its middle inside its scroll frame.
local function IsButtonValid(button, scroll)
    local frame = button
    while frame do
        if frame.shown == false then return false end
        frame = frame:GetParent()
    end
    if not scroll then return true end
    local width, height = button:GetSize()
    local x, y = button:GetLeft() + width / 2, button:GetBottom() + height / 2
    -- A frame set over another has its place.
    local place = scroll.allPoints or scroll
    local scrollWidth, scrollHeight = place:GetSize()
    return x > place:GetLeft() and x < place:GetLeft() + scrollWidth
        and y > place:GetBottom() and y < place:GetBottom() + scrollHeight
end

-- SmartNavigationMixin:FindTopLeftButton.
local function FindTopLeftButton(window)
    local best, lowestX, highestY = nil, 1920, 0
    local function Search(buttons, scroll)
        for _, button in ipairs(buttons) do
            if IsButtonValid(button, scroll) and lowestX >= button:GetLeft() and highestY < button:GetBottom() then
                best, lowestX, highestY = button, button:GetLeft(), button:GetBottom()
            end
        end
    end
    local buttons, scrollFrames = FindButtons(window)
    Search(buttons)
    for _, info in ipairs(scrollFrames) do Search(info.buttons, info.scrollFrame) end
    return best
end

local function IsStop(window, wanted)
    local buttons, scrollFrames = FindButtons(window)
    for _, button in ipairs(buttons) do if button == wanted then return IsButtonValid(button) end end
    for _, info in ipairs(scrollFrames) do
        for _, button in ipairs(info.buttons) do
            if button == wanted then return IsButtonValid(button, info.scrollFrame) end
        end
    end
    return false
end

---------------------------------------------------------------- the quest giver's window
stub.SetClient("16001"); stub.ResetFrames()
local create = _G.CreateFrame
_G.CreateFrame = function(...)
    local frame = create(...)
    function frame:SetAllPoints(over) self.allPoints = over or self:GetParent() end
    return frame
end

-- QuestFrame.xml's sizes. The controller UI hides the window's own buttons, Close among them.
local window = At(_G.QuestFrame, 0, 0, 338, 496)
local scroll = At(CreateFrame("ScrollFrame", nil, window), 5, 28, 300, 403)
local rewards = {}
for index = 1, 2 do
    rewards[index] = At(CreateFrame("Button", nil, scroll), 20 + (index - 1) * 150, 200, 147, 41)
end

local VO = stub.LoadQuests(QUESTS, SPOKEN)
VO.QuestsTab = { Has = function(_, id) return id ~= nil end }
dofile(QUESTS .. "UI/OpenInCompendium.lua")

Expect("without Open, the first press lands on the first reward", FindTopLeftButton(window), rewards[1])

VO.QuestsTab:SetupOpenButtons()
local open = At(VO.QuestsTab.giverButton, 270, 430, 24, 24)
for event, panel in pairs({ QUEST_DETAIL = "QuestFrameDetailPanel", QUEST_PROGRESS = "QuestFrameProgressPanel",
    QUEST_COMPLETE = "QuestFrameRewardPanel" }) do
    stub.ShowPanel(panel)
    window:Show()
    stub.world.questID = 7
    stub.FireEvent(event)
    Expect(event .. ": Open is on the window", open:IsShown(), true)
    Expect("...the first press lands on the first reward, not on it", FindTopLeftButton(window), rewards[1])
    Expect("...and the cursor can still go to it", IsStop(window, open), true)
end

os.exit(Failures() == 0 and 0 or 1)

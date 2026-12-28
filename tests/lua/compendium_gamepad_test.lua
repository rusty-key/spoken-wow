-- Azeroth's Compendium under Forever's controller UI. The d-pad's cursor (SmartNavigation) moves
-- only in windows the frame controls manager knows of, and this window is no UI panel the game
-- tells it of: it registers itself on show and leaves on hide, outside combat only, where the
-- manager refuses addons. From there the game drives it: B is the window's CloseButton, the right
-- stick scrolls the page, A on the search box starts typing; the resize grip and the scroll bars'
-- thumbs are no stops; the list's rows are built with no parent, so the game's hook on
-- CreateFrame never looks for stops from inside Spoken's call. The stub has no controller UI, so
-- this test supplies the calls the window makes and records each. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"

stub.SetClient("16001"); stub.ResetTimers(); stub.ResetFrames()
_G.UISpecialFrames = _G.UISpecialFrames or {}

-- The portrait window's template, with the close button the game's has.
local createFrame = _G.CreateFrame
local made = {}
_G.CreateFrame = function(kind, name, parent, template)
    local frame = createFrame(kind, name, parent, template)
    table.insert(made, { frame = frame, parent = parent })
    if template == "PortraitFrameTemplate" then
        function frame:SetTitle(text) self.title = text end
        frame.CloseButton = createFrame("Button", nil, frame)
    elseif template == "MaximizeMinimizeButtonFrameTemplate" then
        frame.MaximizeButton = createFrame("Button", nil, frame)
        frame.MinimizeButton = createFrame("Button", nil, frame)
    end
    return frame
end

stub.LoadSpoken(SPOKEN)
-- Forever's menus (Blizzard_Menu): the filter is the game's dropdown button.
_G.MenuUtil = _G.MenuUtil or {}
local C = _G.SpokenCompendium

-- A tab as the parts lay theirs out: a list of a few rows, the first chosen, and a page beside it.
local chosen, onlyOn, unfoundOn, voicedOn = "first", false, false, false
local list, page
C:Register("quests", { label = "Quests", order = 1, build = function(panel)
    list = C.NewList(panel, {
        build = function()
            local items = {}
            for i = 1, 3 do table.insert(items, { key = i == 1 and "first" or ("row" .. i), label = "Row " .. i }) end
            return items
        end,
        isSelected = function(item) return item.key == chosen end,
        onClick = function(item) chosen = item.key end,
        only = "Started Only", onlyGet = function() return onlyOn end, onlySet = function(on) onlyOn = on end,
        unfound = "Unstarted Only", unfoundGet = function() return unfoundOn end, unfoundSet = function(on) unfoundOn = on end,
        checks = { { label = "Voiced Only", get = function() return voicedOn end, set = function(on) voicedOn = on end } },
        addScrollBar = function(scroll, child, inset) return SpokenTextView.AddScrollBar(scroll, child, inset) end,
    })
    page = C.NewPage(C.PageHolder(panel, list), "Spoken_Quests")
    function panel:Refresh() list:Render() end
end })
-- A second tab, for the shoulders to move between: its list's rows chosen by none.
local placesList
C:Register("places", { label = "Places", order = 2, build = function(panel)
    placesList = C.NewList(panel, {
        build = function() return { { key = "zone", label = "Zone" }, { key = "town", label = "Town" } } end,
        isSelected = function() return false end,
    })
    function panel:Refresh() placesList:Render() end
end })

-- The map's story panel builds its page with the same call, before the window's tabs, and can be
-- in sight beside the window.
local mapPanel = CreateFrame("Frame", nil, UIParent)
mapPanel:Show()
C.NewPage(mapPanel, "Spoken_Places")

-- Show and hide run the window's scripts as the client does.
local function Run(frame, script)
    local fn = frame:GetScript(script)
    if fn then fn(frame) end
    for _, hook in ipairs(frame.hooks[script] or {}) do hook(frame) end
end
local function Open()
    C:Open("quests")
    Run(C.window, "OnShow")
end
local function Close()
    C.window:Hide()
    Run(C.window, "OnHide")
end

-- What the controller UI records, as its manager and cursor would take it.
local gamepadUI, restricted = false, false
local calls = {}
local function Record(...) table.insert(calls, table.concat({ ... }, " ")) end
local function Called(text)
    for _, call in ipairs(calls) do if call == text then return true end end
    return false
end
_G.InputUtil = { IsGamepadUIEnabled = function() return gamepadUI end }
_G.Enum = _G.Enum or {}
_G.Enum.AddOnRestrictionType = { Combat = 1 }
_G.C_RestrictedActions = { IsAddOnRestrictionActive = function() return restricted end }
_G.GamepadMode = { FrameControlsManager = {
    FrameShown = function(_, frame) Record("shown", frame == C.window and "window" or "other") end,
    FrameHidden = function(_, frame) Record("hidden", frame == C.window and "window" or "other") end,
    -- The manager moves the controller to a popup and back (FrameControlsManager's FocusFrame):
    -- the window is unfocused first, the popup focused, and the other way round on hide.
    HandlePopupShown = function(_, frame)
        Record("popup shown", frame == _G.SpokenCompendiumWindowFilterPad and "filter" or "other")
        if rawget(C.window, "UnfocusGamepad") then C.window:UnfocusGamepad() end
        if rawget(frame, "FocusGamepad") then frame:FocusGamepad() end
    end,
    HandlePopupHide = function(_, frame)
        Record("popup hidden", frame == _G.SpokenCompendiumWindowFilterPad and "filter" or "other")
        if rawget(frame, "UnfocusGamepad") then frame:UnfocusGamepad() end
        if rawget(C.window, "FocusGamepad") then C.window:FocusGamepad() end
    end,
} }
_G.SmartNavigation = {
    RefreshButtonGroups = function(_, frame) Record("refresh", frame == C.window and "window" or "other") end,
    SetScrollFrameForFrame = function(_, frame, scroll)
        Record("stick", frame == C.window and "window" or "other", page and scroll == page.body.frame and "page" or tostring(scroll))
    end,
    SetTargetButtonForFrame = function(_, frame, button)
        local what = button and (button.row and button.row.key or button.label and button.label:GetText()) or "none"
        Record("target", frame == C.window and "window" or "other", what)
    end,
}
-- What Spoken's settings code checks for before it touches the cursor.
_G.SMART_NAV_INPUT_DIRECTION = _G.SMART_NAV_INPUT_DIRECTION or {}
_G.CreateAnchor = _G.CreateAnchor or function(...) return { ... } end
local ignored = {}
_G.SmartNavigation_MarkFrameIgnored = function(frame) ignored[frame] = true end
-- The window's own override bindings, as the client keeps them: key to button, by owner.
local lockdown = false
local overrides = {}
_G.InCombatLockdown = function() return lockdown end
_G.SetOverrideBindingClick = function(owner, priority, key, button)
    assert(not lockdown, "override bindings cannot change in combat")
    overrides[key] = { owner = owner, priority = priority, button = button }
end
_G.ClearOverrideBindings = function(owner)
    assert(not lockdown, "override bindings cannot change in combat")
    for key, binding in pairs(overrides) do if binding.owner == owner then overrides[key] = nil end end
end
local function Press(key)
    local binding = overrides[key]
    if not binding then return false end
    _G[binding.button]:Click()
    return true
end

---------------------------------------------------------------- the controller UI switched off
calls = {}
Open()
Close()
Expect("with the controller UI switched off the window tells the game nothing", #calls, 0)
gamepadUI = true

---------------------------------------------------------------- the window joins the controller
calls = {}
Open()
Expect("shown under the controller UI, the window tells the frame controls manager", Called("shown window"), true)
Close()
Expect("...and leaves it on hide", Called("hidden window"), true)

calls = {}
Close()
Expect("a window already hidden does not leave twice", Called("hidden window"), false)

calls = {}
gamepadUI = false
Open()
Expect("with the controller UI switched off since, nothing is told", Called("shown window"), false)
Close()
gamepadUI = true

---------------------------------------------------------------- B and the right stick
Expect("B has a close button to press", type(C.window.CloseButton), "table")
calls = {}
Open()
Expect("the window has its focus handler", type(rawget(C.window, "FocusGamepad")), "function")
C.window:FocusGamepad()
Expect("focused, the right stick scrolls the page's words", Called("stick window page"), true)
Expect("...and the cursor starts on the chosen row", Called("target window first"), true)
Close()

---------------------------------------------------------------- the shoulders and View
overrides = {}
Open()
Expect("shown but not yet focused, the window holds no keys", next(overrides), nil)
C.window:FocusGamepad()
Expect("focused, the right shoulder is the window's, over the game's own binding",
    overrides.PADRSHOULDER and overrides.PADRSHOULDER.owner == C.window and overrides.PADRSHOULDER.priority, true)
Expect("...the left shoulder too", overrides.PADLSHOULDER ~= nil, true)
Expect("...and View", overrides.PADBACK ~= nil, true)
calls = {}
local played = {}
_G.SOUNDKIT = { IG_CHARACTER_INFO_TAB = 841, IG_MAINMENU_OPTION_CHECKBOX_ON = 856, IG_MAINMENU_OPTION_CHECKBOX_OFF = 857 }
_G.PlaySound = function(kit) table.insert(played, kit) end
Press("PADRSHOULDER")
Expect("the right shoulder shows the next tab", C:Active(), "places")
Expect("...with the tab's sound", played[#played], 841)
Expect("...with the cursor on its first row, off the tab just hidden", Called("target window zone"), true)
Press("PADRSHOULDER")
Expect("...and from the last tab, round to the first", C:Active(), "quests")
Press("PADLSHOULDER")
Expect("the left shoulder goes back, round to the last", C:Active(), "places")
Press("PADLSHOULDER")
local box, hasFocus = list.searchBox, false
function box:HasFocus() return hasFocus end
function box:SetFocus() hasFocus = true end
function box:ClearFocus() hasFocus = false end
Press("PADBACK")
Expect("View starts typing in the shown tab's search", hasFocus, true)
Press("PADBACK")
Expect("...and again leaves it", hasFocus, false)
local filter, presses = list.filterButton, {}
Expect("the quests' list has its filter menu", filter ~= nil, true)
function filter:MouseDown() table.insert(presses, "down") end
function filter:MouseUp() table.insert(presses, "up") end
filter:Show()
calls = {}
Press("PADFORWARD")
local pad = _G.SpokenCompendiumWindowFilterPad
Expect("Menu opens the controller's own filter, not the game's menu, which never takes the cursor",
    #presses, 0)
Expect("...shown", pad ~= nil and pad:IsShown(), true)
Expect("...as a popup, so the cursor moves into it", Called("popup shown filter"), true)
local function Rows()
    local out = {}
    for _, row in ipairs(pad.rows) do
        if row.entry then table.insert(out, (row.tick:IsShown() and "*" or "") .. row.label:GetText()) end
    end
    return table.concat(out, "|")
end
Expect("...a row for each choice, All ticked with no filter on, then the switch", Rows(), "*All|Started Only|Unstarted Only|Voiced Only")
Expect("...a divider between the choice and the switch", #pad.dividers .. " " .. tostring(pad.dividers[1]:IsShown()), "1 true")
Expect("B closes it as it closes the game's menus", type(rawget(pad, "SmartNavigationCloseHandler")), "function")
calls = {}
pad:FocusGamepad()
Expect("the cursor starts on its first row", Called("target other All"), true)
pad.rows[2]:Click()
Expect("A on a row chooses it", onlyOn, true)
Expect("...with the checkbox's sound", played[#played], 856)
Expect("...and moves the tick to it", Rows(), "All|*Started Only|Unstarted Only|Voiced Only")
pad.rows[3]:Click()
pad.rows[4]:Click()
Expect("A on its opposite takes its place, the switch ticked apart from it", Rows() .. "|" .. tostring(onlyOn),
    "All|Started Only|*Unstarted Only|*Voiced Only|false")
pad.rows[4]:Click()
calls = {}
Expect("...saying it did", pad:SmartNavigationCloseHandler(), true)
Run(pad, "OnHide")
Expect("B closes it", pad:IsShown(), false)
Expect("...and the cursor goes back to the window", Called("popup hidden filter"), true)
calls = {}
filter:OnSmartNavClick()
Expect("A on the filter arrow opens it too", pad:IsShown() and Called("popup shown filter"), true)
Press("PADFORWARD")
Run(pad, "OnHide")
Expect("...and Menu again closes it", pad:IsShown(), false)
Press("PADFORWARD")
pad:GetScript("OnEvent")(pad, "GLOBAL_MOUSE_DOWN", "MiddleButton")
Expect("a middle click leaves it, as it leaves the game's menus", pad:IsShown(), true)
pad:GetScript("OnEvent")(pad, "GLOBAL_MOUSE_DOWN", "LeftButton")
Run(pad, "OnHide")
Expect("a click outside it closes it, as it closes the game's menus", pad:IsShown(), false)
onlyOn = false
gamepadUI = false
filter:OnSmartNavClick()
Expect("with the controller UI off, the game's menu opens as the mouse opens it", table.concat(presses, " "), "down up")
Expect("...and not the controller's", pad:IsShown(), false)
gamepadUI = true
presses = {}
Press("PADRSHOULDER")
Press("PADFORWARD")
Expect("...and on a tab without one does nothing", #presses + (pad:IsShown() and 1 or 0), 0)
Press("PADLSHOULDER")
C.window:UnfocusGamepad()
Expect("the controller on another window, the keys are the game's again", next(overrides), nil)
C.window:FocusGamepad()
Close()
Expect("closed, the keys are the game's again", next(overrides), nil)

-- Combat: the keys go as it starts, while the game still lets them, and come back after.
Open()
C.window:FocusGamepad()
stub.FireEvent("PLAYER_REGEN_DISABLED")
lockdown, restricted = true, true
Expect("as combat starts the keys are the game's again", next(overrides), nil)
lockdown, restricted = false, false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...and the window's once combat ends, still focused", overrides.PADRSHOULDER ~= nil, true)
stub.FireEvent("PLAYER_REGEN_DISABLED")
lockdown, restricted = true, true
C.window:UnfocusGamepad()
Close()
lockdown, restricted = false, false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("closed in combat, it takes no keys back after", next(overrides), nil)

---------------------------------------------------------------- what is no stop
local resizer
for _, entry in ipairs(made) do
    if entry.parent == C.window and entry.frame.frameType == "Button" and entry.frame ~= C.window.CloseButton
        and entry.frame.scripts.OnMouseDown then
        resizer = entry.frame
    end
end
Open()
Expect("the resize grip, a drag the cursor cannot make, is no stop", resizer ~= nil and ignored[resizer] == true, true)
Expect("the list's scroll bar is no stop: moving down the rows scrolls it", ignored[list.bar.bar] == true, true)
Expect("the page's scroll bar is no stop: the right stick scrolls it", ignored[page.body.bar] == true, true)
Close()

---------------------------------------------------------------- the search box
Expect("A on the search box starts typing in it", type(rawget(list.searchBox, "OnSmartNavClick")), "function")
local search, typing, caught = list.searchBox, false, false
function search:SetFocus() typing = true; Run(self, "OnEditFocusGained") end
function search:ClearFocus() if typing then typing = false; Run(self, "OnEditFocusLost") end end
function search:EnableGamePadButton(on)
    assert(not lockdown, "an edit box takes the controller's buttons only out of combat")
    caught = on
end
Open()
Expect("not typing, the box has no script for the controller's buttons, which would take them all",
    search.handlers and search.handlers.OnGamePadButtonDown, nil)
search:OnSmartNavClick()
Expect("...by focusing it", typing, true)
Expect("typing, the box takes the controller's buttons: the game's bindings are dead there", caught, true)
search.handlers.OnGamePadButtonDown(search, "PADDDOWN")
Expect("any of them leaves the box", typing, false)
Expect("...and gives the buttons back", caught, false)
Expect("...script and all", search.handlers.OnGamePadButtonDown, nil)
search:SetFocus()
stub.FireEvent("PLAYER_REGEN_DISABLED")
Expect("combat starting leaves the box while the buttons can still be given back", typing or caught, false)
lockdown = true
search:SetFocus()
Expect("typing in combat, the box takes no buttons", caught, false)
lockdown = false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...but takes them once combat ends, still typing, or nothing could leave it", caught, true)
search:ClearFocus()
gamepadUI = false
search:SetFocus()
Expect("with the controller UI off, the box takes no buttons", caught, false)
stub.FireEvent("PLAYER_REGEN_DISABLED")
Expect("...and combat starting leaves a keyboard player typing", typing, true)
search:ClearFocus()
stub.FireEvent("PLAYER_REGEN_ENABLED")
gamepadUI = true
Close()

---------------------------------------------------------------- rows built in sight of the cursor
Open()
local before = #made
calls = {}
list.opts.build = function()
    local items = {}
    for i = 1, 6 do table.insert(items, { key = "row" .. i, label = "Row " .. i }) end
    return items
end
list:Render()
local underParent = 0
for i = before + 1, #made do
    if made[i].parent ~= nil then underParent = underParent + 1 end
end
Expect("new rows are built with no parent, out of the game's hook on CreateFrame", underParent, 0)
Expect("...each put in the list after", list.rows[6]:GetParent(), list.child)
Expect("...and the cursor looks for its stops again", Called("refresh window"), true)
calls = {}
list:Render()
Expect("a redraw that adds no row asks nothing", Called("refresh window"), false)
Close()

---------------------------------------------------------------- combat
calls = {}
restricted = true
Open()
Expect("in combat the window waits: the manager refuses addons then", Called("shown window"), false)
restricted = false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...and joins once combat ends, still open", Called("shown window"), true)
calls = {}
restricted = true
Close()
Expect("closed in combat, it waits to leave", Called("hidden window"), false)
restricted = false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...and leaves once combat ends", Called("hidden window"), true)

calls = {}
restricted = true
Open()
Close()
restricted = false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("opened and closed within one fight, it never joins", Called("shown window") or Called("hidden window"), false)

Open()
C.window:FocusGamepad()
restricted = true
list.opts.build = function()
    local items = {}
    for i = 1, 9 do table.insert(items, { key = "row" .. i, label = "Row " .. i }) end
    return items
end
calls = {}
list:Render()
Expect("rows added in combat: the cursor looks for them only after, the setter refused then",
    Called("refresh window"), false)
restricted = false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...and does once combat ends, with no tab change", Called("refresh window"), true)
Close()

-- The filter closed in combat stays with the manager until it can be told.
Open()
C.window:FocusGamepad()
filter:Show()
Press("PADFORWARD")
Expect("the filter is open before the fight", pad:IsShown(), true)
Expect("...holding Menu, which closes it", overrides.PADFORWARD and overrides.PADFORWARD.owner == pad, true)
stub.FireEvent("PLAYER_REGEN_DISABLED")
Expect("as combat starts it lets go of Menu, while the game still allows it", overrides.PADFORWARD, nil)
lockdown, restricted = true, true
calls = {}
pad:Hide()
Run(pad, "OnHide")
Expect("closed in combat, the manager is not told then", Called("popup hidden filter"), false)
lockdown, restricted = false, false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...but once combat ends, so the cursor leaves it", Called("popup hidden filter"), true)
calls = {}
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...and only once", Called("popup hidden filter"), false)
Close()

-- The filter shows under UIParent, beside the window rather than in it.
Open()
C.window:FocusGamepad()
filter:Show()
Press("PADFORWARD")
Expect("the filter is open", pad:IsShown(), true)
Close()
Expect("closing the window closes its filter too", pad:IsShown(), false)
Run(pad, "OnHide")

---------------------------------------------------------------- the filter arrow with the mouse
-- The game's menu, opened from an addon's arrow under the controller UI, taints the manager.
Open()
C.window:FocusGamepad()
presses = {}
filter:GetScript("OnMouseDown")(filter, "LeftButton")
Expect("a mouse click on the filter arrow opens the controller's own filter", pad:IsShown(), true)
Expect("...not the game's menu", #presses, 0)
filter:GetScript("OnMouseDown")(filter, "LeftButton")
Run(pad, "OnHide")
Expect("...and a second click closes it", pad:IsShown(), false)
-- In combat the manager refuses addons, but the game's menu still joins it.
restricted, calls = true, {}
filter:GetScript("OnMouseDown")(filter, "LeftButton")
Expect("in combat a click still opens the controller's own filter", pad:IsShown(), true)
Expect("...not the game's menu", #presses, 0)
Expect("...leaving the manager alone", Called("popup shown filter"), false)
pad:Hide()
Run(pad, "OnHide")
restricted = false
Close()

---------------------------------------------------------------- faces
Expect("a page makes its speaker's face with the page, not when first shown in a fight",
    page.headFace ~= nil, true)

---------------------------------------------------------------- the right stick
Open()
calls = {}
C.window:FocusGamepad()
Expect("with the map's story page in sight, the right stick still scrolls the window's page",
    Called("stick window page"), true)
-- A tab changed in combat: the stick's setter is refused then.
restricted = true
calls = {}
Press("PADRSHOULDER")
Expect("a tab changed in combat moves no stick then", Called("stick window nil"), false)
restricted = false
-- The stub's IsVisible ignores parents; the client's hides the page with its tab.
page.frame:Hide()
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...but once combat ends, off the page of the tab just hidden", Called("stick window nil"), true)
page.frame:Show()
Press("PADLSHOULDER")
Close()

---------------------------------------------------------------- tabs not yet opened
-- A tab's frames built in sight of the cursor make the game look for stops from inside Spoken's
-- call, which combat refuses: a tab first opened in a fight would show "action blocked".
C:Register("bosses", { label = "Bosses", order = 3, build = function() Record("built bosses") end })
C:Register("off", { label = "Off", order = 4, enabled = function() return false end,
    build = function() Record("built off") end })
calls = {}
Open()
local builtAt, joinedAt
for i, call in ipairs(calls) do
    if call == "built bosses" then builtAt = builtAt or i end
    if call == "shown window" then joinedAt = joinedAt or i end
end
Expect("a tab never opened is built before the window joins the controller",
    builtAt ~= nil and joinedAt ~= nil and builtAt < joinedAt, true)
Expect("...but not the tab of a part switched off", Called("built off"), false)
local lateOn = false
C:Register("late", { label = "Late", order = 5, enabled = function() return lateOn end,
    build = function() Record("built late") end })
lateOn = true
C:Relayout()
Expect("a part switched on while the window is open has its tab built then", Called("built late"), true)
local fightOn = false
C:Register("fight", { label = "Fight", order = 6, enabled = function() return fightOn end,
    build = function() Record("built fight") end })
restricted, fightOn = true, true
C:Relayout()
Expect("a part switched on in combat waits to have its tab built", Called("built fight"), false)
restricted = false
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...and has it built once combat ends", Called("built fight"), true)
Close()

local failures = Failures()
if failures > 0 then
    error(string.format("%d compendium gamepad test(s) failed", failures))
end
stub.print("compendium gamepad tests passed")

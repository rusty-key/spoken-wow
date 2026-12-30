-- The small window ("minimal" narrator style): its header, words and progress line, its
-- background, and the bronze. How it looks is checked in game.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"

local function Boot(client)
    stub.SetClient(client or "16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
    stub.settingsCategories = {}; stub.ldbObjects = {}; stub.dbIcons = {}
    _G.UISpecialFrames = _G.UISpecialFrames or {}
    local env = stub.LoadSpoken(SPOKEN)
    -- LoadSpoken picks the large window for the other suites.
    env.Addon.db.profile.Frame.Style = "minimal"
    env.Addon.db.profile.Transcript.SubtitleProgress = true
    env.Addon:Enable()
    local quests = env.Sources:Register("quests", { title = "Quests", addon = "Spoken_Quests", order = 1 })
    return env, quests
end

local REPORT = { id = "report", icon = "Interface/HelpFrame/HelpIcon-Bug", anchor = "topright",
    label = "Report a problem" }
local function Line(label, header, actions)
    return H.Clip({ length = 30, present = { header = header or "Grull", label = label,
        transcript = "The kobolds dig deeper into the mine every night.", portrait = { kind = "none" },
        actions = actions } })
end

---------------------------------------------------------------- its header, as the DialogueUI window's
-- What `fn` reads, or the error reading it: a window without these parts fails each check.
local function Try(fn)
    local ok, value = pcall(fn)
    if ok then return value end
    return "error: " .. tostring(value)
end
local env, quests = Boot()
local M, T, L = env.MinimalPlayer, env.Transcript, env.L
quests:Enqueue(Line("One", "Grull", { REPORT }))
quests:Enqueue(Line("Two"))
Expect("the small window shows the line", M.wanted and M.clip ~= nil, true)
Expect("it has the round controls, Previous, Stop or Replay, Skip then Eject", Try(function()
    return M.controls ~= nil and M.play:GetParent() == M.controls and M.skip:GetParent() == M.controls
        and M.previous:GetParent() == M.controls and M.skip.bar ~= nil
        and M.row[1] == M.previous and M.row[2] == M.play and M.row[3] == M.skip
        and M.row[4] == M.eject and M.eject:GetParent() == M.controls end), true)
Expect("...in its header, at the right", Try(function() return M.controls.anchor.point == "RIGHT"
    and M.controls.anchor.relativeTo == M.content and M.controls.anchor.relativePoint == "TOPRIGHT" end), true)
Expect("...Report after Eject, in the header and as large", Try(function()
    local report = M.row[5]
    return report:GetParent() == M.controls and report:GetWidth() == M.play:GetWidth() end), true)
Expect("...the name and the title stopping short of them", Try(function() return M.controls ~= nil
    and M.name.anchor.relativeTo == M.controls and M.title.anchor.relativeTo == M.controls end), true)
Expect("no Stop on the face: the header's is the one", M.pause, nil)
Expect("no fold and no list of the lines waiting", tostring(M.fold) .. " " .. tostring(M.drawer) .. " " .. tostring(M.rows),
    "nil nil nil")
Expect("...nor a queue entry in its menu", M.menuQueue, nil)
Expect("the line's title is a name, nothing to click", M.title:GetObjectType(), "Frame")
Expect("the title counts the lines waiting, after it", Try(function() return M.title.text:GetText() .. "|"
    .. tostring(M.count:IsShown()) .. "|" .. M.count:GetText() end), "One|true|• +1")
Expect("...fading in as the line is added", Try(function() return M.count:GetAlpha() < 1 end), true)
Expect("...with no swell while lines play", Try(function() return M.tail.pulse:Active() end), false)
M:Tick(0.3)
Expect("...all the way", Try(function() return M.count:GetAlpha() end), 1)
_G.GameTooltip.AddDoubleLine = function(self, left, right) self:AddLine(left .. "|" .. right) end
Expect("the count lists the lines waiting under the pointer, who says each beside it", Try(function()
    local hover = M.tail.hover
    hover.scripts.OnEnter(hover)
    return tostring(hover:IsShown()) .. " " .. table.concat(_G.GameTooltip.lines, ", ")
end), "true " .. L.WAITING_TITLE .. ", Two|Grull")
Expect("...and does nothing when clicked", Try(function()
    local scripts = M.tail.hover.scripts
    return tostring(scripts.OnMouseUp) .. " " .. tostring(scripts.OnMouseDown) .. " " .. tostring(scripts.OnClick)
end), "nil nil nil")

pcall(function() M.play.scripts.OnClick(M.play) end)
Expect("Stop stops the line, its glyph turning to Replay", Try(function() return tostring(env.SoundQueue:IsPaused())
    .. " " .. tostring(M.play.state) end), "true replay")
Expect("...and the title says it is stopped, after the line's name", Try(function()
    return tostring(M.stopped:IsShown()) .. "|" .. M.stopped:GetText() end), "true|• (" .. L.SUBTITLE_STOPPED .. ")")
Expect("...fading in", Try(function() return M.stopped:GetAlpha() < 1 end), true)
M:Tick(0.3)
Expect("...all the way", Try(function() return M.stopped:GetAlpha() end), 1)
quests:Enqueue(Line("Three"))
Expect("a line added while stopped waits, the queue still stopped", Try(function()
    return tostring(env.SoundQueue:IsPaused()) .. "|" .. M.count:GetText() end), "true|• +2")
local burst = M.tail.pulse.burst
local SetText = burst.SetText
-- The client rejects SetText until a newly created FontString has a font.
burst.SetText = function(self, text)
    assert(self.fontFile, "FontString:SetText(): Font not set")
    return SetText(self, text)
end
M:Tick(0.15)
Expect("...the count swelling, lit, over the count itself", Try(function()
    local pulse = M.tail.pulse
    local size = pulse.burst.fontSize
    return tostring(pulse.burst:IsShown()) .. " " .. tostring(pulse.glow:IsShown()) .. " " .. pulse.burst:GetText()
        .. " " .. tostring(size > 12) .. " " .. M.count:GetAlpha()
end), "true true • +2 true 0")
M:Tick(0.6)
Expect("...and settling back", Try(function()
    return tostring(M.tail.pulse.burst:IsShown()) .. " " .. tostring(M.tail.pulse.glow:IsShown()) .. " " .. M.count:GetAlpha()
end), "false false 1")
env.SoundQueue:RemoveSoundFromQueue(env.SoundQueue.sounds[3])
pcall(function() M.play.scripts.OnClick(M.play) end)
M:Tick(0.4)
Expect("Replay plays it again, Stopped fading out", Try(function()
    return tostring(M.play.state) .. " " .. tostring(M.stopped:IsShown()) end), "stop false")

Expect("the words sit under the name and the title", Try(function() return T.frame:GetParent() == M.frame
    and T.frame.anchor.relativeTo == M.content and T.frame.anchor.y <= -(M.name:GetHeight() + M.title:GetHeight()) end), true)
Expect("the progress line is the subtitle's, along the foot of the words", Try(function()
    return M.progress.track:GetParent() == M.content and M.progress.track.anchor.y < T.frame.anchor.y - T.frame:GetHeight() end),
    true)
Expect("...as wide as they are", Try(function() return M.progress.track:GetWidth() end), T.frame:GetWidth())
do
    local tall = M.frame:GetHeight()
    env.Addon.db.profile.Transcript.SubtitleProgress = false
    env.PlayerFrame:RefreshConfig()
    Expect("Show Progress off, the line goes and the window closes up, as on the DialogueUI window", Try(function()
        return tostring(M.progress.track:IsShown()) .. " " .. tostring(M.frame:GetHeight() < tall) end), "false true")
    env.Addon.db.profile.Transcript.SubtitleProgress = true
    env.PlayerFrame:RefreshConfig()
end

local first = env.SoundQueue:GetCurrentSound()
pcall(function() M.skip.scripts.OnClick(M.skip) end)
Expect("Skip goes on to the next line", env.SoundQueue:GetCurrentSound() ~= nil and env.SoundQueue:GetCurrentSound() ~= first, true)
Expect("...the count gone with no line waiting", Try(function() return M.count:IsShown() end), false)
env.SoundQueue:RemoveAllSoundsFromQueue()
-- Quest 4722 is started by an object of its own name.
quests:Enqueue(Line("Beached Sea Turtle", "Beached Sea Turtle"))
Expect("a giver named as its quest is still named over the title", M.name:GetText() .. "|" .. M.title.text:GetText(),
    "Beached Sea Turtle|Beached Sea Turtle")
env.SoundQueue:RemoveAllSoundsFromQueue()

---------------------------------------------------------------- its background
-- What each part was last painted: the stub keeps no colours of its own.
local function Colour(r, g, b) return string.format("%.2f %.2f %.2f", r, g, b) end
local function Record(widget)
    widget.SetTextColor = function(self, r, g, b) self.colour = Colour(r, g, b) end
    widget.SetVertexColor = function(self, r, g, b) self.colour = Colour(r, g, b) end
    widget.SetAtlas = function(self, atlas) self.atlas, self.texture, self.colour = atlas, nil, nil end
    widget.SetTexture = function(self, texture) self.texture, self.atlas, self.colour = texture, nil, nil end
    widget.SetColorTexture = function(self, r, g, b) self.colour, self.atlas, self.texture = Colour(r, g, b), nil, nil end
    return widget
end
local INK, RED = "0.19 0.17 0.13", "|cff9c1a1a"
env, quests = Boot()
M, T, L = env.MinimalPlayer, env.Transcript, env.L
local frame = env.Addon.db.profile.Frame
Expect("the small window is on parchment unless the player chooses otherwise", frame.MinimalBackground, "parchment")
for _, part in ipairs({ M.paper, M.name, M.title.text, M.count, M.ring }) do Record(part) end
quests:Enqueue(Line("One", "Grull"))
env.PlayerFrame:RefreshConfig()
Expect("...Spoken's own parchment, which every client draws: the retail atlases are listed without their art",
    tostring(M.paper.atlas) .. " " .. tostring(M.paper.texture), [[nil Interface\AddOns\Spoken\Textures\MinimalParchment]])
Expect("...the name and the title in the DialogueUI window's parchment ink", tostring(M.name.colour) .. "|"
    .. tostring(M.title.text.colour), INK .. "|" .. INK)
Expect("...the words too, unshadowed, the word being read in its red", tostring(T.style and Colour(T.style.color[1], T.style.color[2],
    T.style.color[3])) .. " " .. tostring(T.style and T.style.shadow) .. " " .. tostring(T.style and T.style.highlight),
    INK .. " false " .. RED)
frame.MinimalBackground = "dark"
env.PlayerFrame:RefreshConfig()
Expect("Dark is the rock it always had", M.paper.texture, [[Interface\AddOns\Spoken\Textures\MinimalBackground]])
Expect("...with the gold name and the light words", tostring(M.name.colour) .. "|" .. tostring(M.title.text.colour) .. "|"
    .. tostring(T.style),
    "1.00 0.82 0.00|0.88 0.84 0.76|nil")
frame.MinimalBackground = "parchment"

env.PlayerFrame:RefreshConfig()
Expect("...back on its parchment from the rock, whole, not tiled", tostring(M.paper.texture) .. " " .. tostring(M.paper.horizTile),
    [[Interface\AddOns\Spoken\Textures\MinimalParchment nil]])
env.SoundQueue:RemoveAllSoundsFromQueue()

-- The setting, on Spoken's page, for the small window only.
env.Options:UpdateRows()
local main = _G.SpokenOptionsPanel.layout
local function Row(label)
    for _, entry in ipairs(main.entries) do if entry.label == label then return entry.frame end end
end
main:Refresh()
-- Theme, the row the DialogueUI window's Theme shares its name with: the first of the two.
local row = Row(L.OPT_DUI_THEME)
Expect("Theme is on Spoken's page with the small window chosen", row ~= nil and row:IsShown(), true)
Expect("...offering Parchment and Dark", row and row.layoutValues and table.concat(row.layoutValues, ","), "parchment,dark")
pcall(function() row.layoutChoose("dark") end)
Expect("...choosing Dark there draws the rock", tostring(frame.MinimalBackground) .. " " .. tostring(M.paper.texture),
    [[dark Interface\AddOns\Spoken\Textures\MinimalBackground]])
pcall(function() row.layoutChoose("parchment") end)
env.Addon:SetPlayerStyle("classic")
main:Refresh()
Expect("...and not with another style", row ~= nil and row:IsShown(), false)
env.Addon:SetPlayerStyle("minimal")
main:Refresh()
Expect("Show Progress is offered for the small window, which has the progress line",
    Row(L.OPT_SUBTITLE_PROGRESS) ~= nil and Row(L.OPT_SUBTITLE_PROGRESS):IsShown(), true)

---------------------------------------------------------------- held
-- A line held at the head says why after its title, or it looks like narration that failed.
env, quests = Boot()
M = env.MinimalPlayer
quests:AddGate(function() return "in combat" end)
quests:Enqueue(Line("One"))
Expect("a held line says why after its title", Try(function()
    return tostring(M.held:IsShown()) .. " " .. M.held:GetText()
end), "true • (in combat)")
env.SoundQueue:RemoveAllSoundsFromQueue()
Expect("a reason too long for the row leaves the title its room", Try(function()
    M.tail:SetHeld(string.rep("Waiting ", 30))
    M.title.text:SetText("One")
    M.tail:SetCount(0)
    M.tail:Fit(M.title.text, 200)
    return tostring(M.held.anchor.x == 3 * 7 + 6) .. " " .. tostring(M.held.anchor.x + M.held.width <= 200)
end), "true true")
-- A client that measures a text only as it is set, within the edges it has then.
Expect("a long title after a short one is measured whole, not in the short one's room", Try(function()
    local text = M.title.text
    local ClearAllPoints, SetPoint, SetText = text.ClearAllPoints, text.SetPoint, text.SetText
    local right, measured
    function text:ClearAllPoints() right = nil; ClearAllPoints(self) end
    function text:SetPoint(point, x, ...) if point == "BOTTOMRIGHT" then right = x end; SetPoint(self, point, x, ...) end
    function text:SetText(value) SetText(self, value); measured = math.min(#value * 7, right and 200 + right or math.huge) end
    function text:GetStringWidth() return measured end
    text:SetText("One")
    M.tail:Fit(text, 200)
    text:SetText("Wolves Across the Border")
    M.tail:Fit(text, 200)
    return M.held.width - (#"• ..." * 7 + 1)
end), 0)
M.tail:SetHeld(nil)

---------------------------------------------------------------- bronze
-- Bronze Border on Forever: the small window's border, progress line and portrait ring.
local BRONZE, WHITE = "0.95 0.68 0.35", "1.00 1.00 1.00"
local function Tints()
    return Try(function()
        return Colour(unpack(M.panel.backdropBorderColor)) .. "|" .. Colour(unpack(M.progress.tint))
            .. "|" .. tostring(M.ring.colour)
    end)
end
env, quests = Boot("16001")
M = env.MinimalPlayer
frame = env.Addon.db.profile.Frame
Record(M.ring)
quests:Enqueue(Line("One"))
frame.BronzeTint = true
env.PlayerFrame:RefreshConfig()
Expect("on Forever, with Bronze Border on, the border, progress line and portrait ring are bronze", Tints(),
    BRONZE .. "|" .. BRONZE .. "|" .. BRONZE)
frame.BronzeTint = false
env.PlayerFrame:RefreshConfig()
Expect("...each its own colour with it off", Tints(), WHITE .. "|" .. WHITE .. "|" .. WHITE)
env.SoundQueue:RemoveAllSoundsFromQueue()

---------------------------------------------------------------- Ctrl and the wheel, as the DialogueUI window
env, quests = Boot()
M = env.MinimalPlayer
frame = env.Addon.db.profile.Frame
local words = env.Addon.db.profile.Transcript
quests:Enqueue(Line("One"))
env.PlayerFrame:RefreshConfig()
local ctrl, shift = false, false
local hadCtrl, hadShift = _G.IsControlKeyDown, _G.IsShiftKeyDown
_G.IsControlKeyDown = function() return ctrl end
_G.IsShiftKeyDown = function() return shift end
local T = env.Transcript
T.manualScroll = false
T.frame:GetScript("OnMouseWheel")(T.frame, -1)
Expect("the wheel alone scrolls the words", T.manualScroll, true)
Expect("...the size untouched", frame.FrameScale, 0.7)
ctrl = true
T.frame:GetScript("OnMouseWheel")(T.frame, 1)
Expect("Ctrl and the wheel over the words grow Window Size", math.abs(frame.FrameScale - 0.75) < 1e-9, true)
Expect("...drawing it larger", math.abs((M.frame.scale or 0) - 0.75) < 1e-9, true)
Expect("...and saying so", _G.GameTooltip.text, env.L.OPT_SCALE .. ": 75%")
M.frame:GetScript("OnMouseWheel")(M.frame, -1)
Expect("...over the window too, and back", math.abs(frame.FrameScale - 0.7) < 1e-9, true)
shift = true
M.frame:GetScript("OnMouseWheel")(M.frame, 1)
Expect("Ctrl, Shift and the wheel grow Text Size", words.FontSize, 17)
Expect("...saying so", _G.GameTooltip.text, env.L.TRANSCRIPT_SIZE .. ": 17")
words.FontSize = 16
shift = false
frame.LockFrame = true
env.PlayerFrame:RefreshConfig()
T.manualScroll = false
T.frame:GetScript("OnMouseWheel")(T.frame, 1)
Expect("locked, Ctrl and the wheel leave Window Size alone", math.abs(frame.FrameScale - 0.7) < 1e-9, true)
Expect("...and scroll the words instead", T.manualScroll, true)
frame.LockFrame = false
-- The window takes the wheel only while Ctrl is held over it, unlocked: the camera zooms otherwise.
do
    local wheelOn
    local window = M.frame
    window.IsMouseOver = function() return true end
    window.EnableMouseWheel = function(_, on) wheelOn = on end
    window.spokenWheelOn = nil
    local function Poll() window:GetScript("OnUpdate")(window, 0) end
    ctrl = false
    Poll()
    Expect("the small window leaves the wheel to the camera without Ctrl", wheelOn, nil)
    ctrl = true
    Poll()
    Expect("...takes it while Ctrl is held over it", wheelOn, true)
    frame.LockFrame = true
    Poll()
    Expect("...gives it back while locked", wheelOn, false)
    frame.LockFrame = false
    Poll()
    Expect("...takes it again unlocked", wheelOn, true)
    window:Hide()
    window:GetScript("OnHide")(window)
    Expect("...and gives it back once it hides, Ctrl still held", wheelOn, false)
    window:Show()
    ctrl = false
    window.IsMouseOver, window.EnableMouseWheel, window.spokenWheelOn = nil, nil, nil
end
ctrl = false
_G.IsControlKeyDown, _G.IsShiftKeyDown = hadCtrl, hadShift
env.SoundQueue:RemoveAllSoundsFromQueue()

---------------------------------------------------------------- Reset Positions
-- The settings' button: every window's saved place goes, whichever style is shown, and the
-- subtitles' with them.
env, quests = Boot()
local places = env.Addon:Layout()
for _, key in ipairs({ "Player", "Minimal", "DialogueUI", "Subtitle" }) do places[key] = { left = 10, top = 500, width = 400 } end
local reset
-- On the Contribute & Report page, in Fix a Problem.
for _, entry in ipairs(_G.SpokenContributeOptionsPanel.layout.entries) do
    if entry.label == env.L.OPT_RESET then reset = entry.frame end
end
reset:GetScript("OnClick")(reset)
Expect("Reset Positions forgets every saved place, not only the window in use",
    tostring(places.Player) .. " " .. tostring(places.Minimal) .. " " .. tostring(places.DialogueUI)
    .. " " .. tostring(places.Subtitle), "nil nil nil nil")
env.SoundQueue:RemoveAllSoundsFromQueue()

-- Classic Era: no bronze frames to match, so its own colours whatever the setting.
env, quests = Boot("11509")
M = env.MinimalPlayer
frame = env.Addon.db.profile.Frame
Record(M.ring)
quests:Enqueue(Line("One"))
frame.BronzeTint = true
env.PlayerFrame:RefreshConfig()
Expect("on Classic Era, its own colours with Bronze Border on", Tints(), WHITE .. "|" .. WHITE .. "|" .. WHITE)
env.SoundQueue:RemoveAllSoundsFromQueue()

---------------------------------------------------------------- Pause, where a line is kept as pieces
env, quests = Boot()
M, L = env.MinimalPlayer, env.L
-- A row's place in the menu: its offset down from the top, 23 to a row.
local function RowAt(button) return button.anchor and (-8 - button.anchor.y) / 23 + 1 end
local whole = Line("Whole")
quests:Enqueue(whole)
M:ToggleMenu()
Expect("a line kept whole: no Pause in the header", Try(function()
    return tostring(M.row[1] == M.previous and M.row[2] == M.play) .. " " .. tostring(M.pauseButton:IsShown()) end), "true false")
Expect("...nor in the menu, whose rows close up over it", Try(function()
    return tostring(M.menuPause:IsShown()) .. " " .. RowAt(M.menuPlay) .. " " .. RowAt(M.menuPrevious) end), "false 1 2")
local closedUp = Try(function() return M.menu:GetHeight() end)
M:ToggleMenu()
env.SoundQueue:RemoveAllSoundsFromQueue()
quests:Enqueue(H.Clip({ length = 30, pieces = "10 10 10", present = { header = "Grull", label = "Kept",
    transcript = "The kobolds dig. They dig deeper. Every night.", portrait = { kind = "none" } } }))
M:ToggleMenu()
Expect("a line kept as pieces: Pause just before Stop in the header", Try(function()
    return tostring(M.row[2] == M.pauseButton and M.row[3] == M.play) .. " " .. tostring(M.pauseButton:IsShown()) end), "true true")
Expect("...and first in the menu, Stop after it", Try(function()
    return tostring(M.menuPause:IsShown()) .. " " .. RowAt(M.menuPause) .. " " .. RowAt(M.menuPlay) .. " "
        .. M.menuPause.text:GetText() end), "true 1 2 " .. L.PAUSE)
Expect("...the menu a row taller", Try(function() return M.menu:GetHeight() - closedUp end), 23)
env.SoundQueue:TogglePauseQueue()
Expect("...paused, the menu's Pause says Resume and Stop stays Stop", Try(function()
    return M.menuPause.text:GetText() .. "|" .. M.menuPlay.text:GetText() end), L.RESUME .. "|" .. L.STOP)
env.SoundQueue:StopQueue()
Expect("...stopped, Stop says Replay", Try(function() return M.menuPlay.text:GetText() end), L.REPLAY)
M:ToggleMenu()
env.SoundQueue:RemoveAllSoundsFromQueue()

---------------------------------------------------------------- another addon: a button in the row, where the windows are
local Spoken = _G.Spoken
quests:Enqueue(Line("Buttons", "Grull", { REPORT }))
local setups, clicked = 0, nil
local function Spec(change)
    local spec = { addon = "Shelf", label = "Reading Queue", icon = "Interface/Icons/INV_Misc_Book_09",
        setup = function(b) setups = setups + 1; b.mine = true end, onClick = function(b) clicked = b end }
    for key, value in pairs(change or {}) do spec[key] = value end
    return spec
end
Expect("AddPlayerButton raises for what is not an id and a table", pcall(Spoken.AddPlayerButton, Spoken, Spec()), false)
for _, key in ipairs({ "addon", "label", "icon", "onClick" }) do
    Expect("...for a button with a wrong " .. key, pcall(Spoken.AddPlayerButton, Spoken, "queue", Spec({ [key] = false })), false)
end
Expect("...for a setup that is no function", pcall(Spoken.AddPlayerButton, Spoken, "queue", Spec({ setup = 7 })), false)
for name, coords in pairs({ ["no numbers"] = {}, ["named edges"] = { left = 0, right = 1, top = 0, bottom = 1 },
    ["three numbers"] = { 0, 1, 0 }, ["a word among them"] = { 0, 1, 0, "one" } }) do
    Expect("...for iconCoords with " .. name, pcall(Spoken.AddPlayerButton, Spoken, "queue", Spec({ iconCoords = coords })), false)
end
Expect("...and adds none of them", #env.Actions.addonButtons, 0)
local bare = M.controls:GetWidth()
Spoken:AddPlayerButton("queue", Spec())
Spoken:AddPlayerButton("queue", Spec())
Expect("AddPlayerButton: the same id twice is one button", #env.Actions.addonButtons, 1)
local mine
for _, child in ipairs({ M.controls:GetChildren() }) do if child.mine then mine = child end end
Expect("...made in the window's row, set up once", mine ~= nil and setups, 1)
Expect("...first in the row, before Spoken's own", Try(function()
    local p, _, _, x = mine:GetPoint(1); return p .. " " .. x end), "LEFT 0")
Expect("...shown, the row wider for it", Try(function() return tostring(mine:IsShown()) .. " " .. tostring(M.controls:GetWidth() > bare) end), "true true")
mine:GetScript("OnClick")(mine, "LeftButton")
Expect("...a click is yours", clicked, mine)
M:RefreshConfig(env.PlayerFrame)
Expect("...laid out again, the same button", setups, 1)
local row = Spoken:CreateActions(CreateFrame("Frame"))
row:SetClip(env.PlayerFrame:Current())
Expect("...and not in another addon's own row of actions", setups, 1)

local box
for _, entry in ipairs(_G.SpokenOptionsPanel.layout.entries) do if entry.label == "Reading Queue" then box = entry.frame end end
Expect("the player has a checkbox for it on Spoken's page, on", box ~= nil and box.layoutRead(), true)
box:SetChecked(false); box.scripts.OnClick(box)
Expect("...off, the button goes and the row closes up", tostring(mine:IsShown()) .. " " .. tostring(M.controls:GetWidth() == bare), "false true")
box:SetChecked(true); box.scripts.OnClick(box)
Expect("...on, the same button is back", tostring(mine:IsShown()) .. " " .. setups, "true 1")
Expect("...its glyph brightens under the pointer, as Spoken's own do", Try(function()
    local before = mine.glyph:GetAlpha()
    for _, fn in ipairs(mine.hooks.OnEnter or {}) do fn(mine) end
    return mine.glyph:GetAlpha() > before end), true)

-- The same id again, from an addon that changed its mind or another that took the name.
local logged, second = nil, nil
local Log = env.Developer.Log
env.Developer.Log = function(self, area, text, ...) if text:find("player button") then logged = text:format(...) end return Log(self, area, text, ...) end
Spoken:AddPlayerButton("queue", Spec({ label = "Shelf Queue", icon = "Interface/Icons/New", onClick = function(b) second = b end }))
env.Developer.Log = Log
Expect("an id added again: the button already made has the new picture", mine.glyph:GetTexture(), "Interface/Icons/New")
clicked = nil
mine:GetScript("OnClick")(mine, "LeftButton")
Expect("...and the new click, set up only once", tostring(second == mine) .. " " .. tostring(clicked) .. " " .. setups, "true nil 1")
Expect("...the log says it was replaced", logged, 'player button "queue" added again; the new one replaces it')
local kept = Spec({ label = "Shelf Queue", icon = "Interface/Icons/First", iconCoords = { 0, 1, 0, 1 } })
Spoken:AddPlayerButton("queue", kept)
kept.icon = "Interface/Icons/Second"
Spoken:AddPlayerButton("queue", kept)
Expect("...and the same table added again after a change to it, the changed picture", mine.glyph:GetTexture(), "Interface/Icons/Second")
local names = {}
for _, entry in ipairs(_G.SpokenOptionsPanel.layout.entries) do
    if entry.label == "Reading Queue" or entry.label == "Shelf Queue" then
        names[entry.label] = entry.frame.layoutRow.shown
        if entry.label == "Shelf Queue" then box = entry.frame end
    end
end
Expect("...its checkbox has the new name", tostring(names["Reading Queue"]) .. " " .. tostring(names["Shelf Queue"]), "false true")
Expect("RemovePlayerButton takes it away", tostring(Spoken:RemovePlayerButton("queue")) .. " " .. tostring(mine:IsShown())
    .. " " .. tostring(M.controls:GetWidth() == bare), "true false true")
Expect("...its checkbox too", box.layoutRow.shown, false)
Expect("...and answers false once it is gone", Spoken:RemovePlayerButton("queue"), false)

local at = Spoken:GetPlayerWindows()
Expect("GetPlayerWindows: the window in use, its size in UIParent's units", Try(function()
    return string.format("%.1f", at.window.width) end), string.format("%.1f", M.frame:GetWidth() * M.frame:GetEffectiveScale() / UIParent:GetEffectiveScale()))
Expect("...a table of its own, not the frame", at.window ~= M.frame and at.window.GetWidth, nil)
Expect("...new on every call", Spoken:GetPlayerWindows() ~= at and Spoken:GetPlayerWindows().window ~= at.window, true)
Expect("...the menu nil while it is hidden", at.menu, nil)
UIParent.IsVisible, UIParent.wasVisible = function() return false end, UIParent.IsVisible
local isVisible = M.frame.IsVisible
M.frame.IsVisible = function(self) return self.shown and UIParent:IsVisible() end
M.frame.IsShown = function(self) return self.shown end
Expect("...and nil while the player hides the whole interface", Spoken:GetPlayerWindows().window, nil)
UIParent.IsVisible, UIParent.wasVisible = UIParent.wasVisible, nil
M.frame.IsVisible = isVisible
M.frame.IsShown = nil
-- What the lines above showed is told first.
stub.Advance(0.05)
local told = 0
local fh = Spoken:RegisterCallback("PLAYER_FRAMES_CHANGED", function() told = told + 1 end)
-- The stub's Hide runs a frame's own OnHide and not the hooks on it, which the client runs too.
M.frame:Hide()
for _, fn in ipairs(M.frame.hooks.OnHide or {}) do fn(M.frame) end
stub.Advance(0.05)
Expect("PLAYER_FRAMES_CHANGED when the window hides, once", told, 1)
Expect("...and it is gone from GetPlayerWindows", Spoken:GetPlayerWindows().window, nil)
M.frame:Show()
stub.Advance(0.05)
Expect("...and when it shows", told, 2)
Spoken:UnregisterCallback(fh)
env.SoundQueue:RemoveAllSoundsFromQueue()

---------------------------------------------------------------- another addon reads the options and places the window
local Spoken = _G.Spoken
local opts = Spoken:GetPlayerOptions()
Expect("GetPlayerOptions: the style shown and Window Size", opts.style .. " " .. opts.scale, "minimal 0.7")
Expect("...the caption lines, the portrait, the lock", opts.lines .. " " .. tostring(opts.hidePortrait) .. " " .. tostring(opts.locked), "2 false false")
opts.lines = 99
Expect("...a new table on every call, ours to change", Spoken:GetPlayerOptions().lines, 2)
local told = 0
local optHandle = Spoken:RegisterCallback("PLAYER_OPTIONS_CHANGED", function() told = told + 1 end)
env.Addon:OptionsWritten()
Expect("PLAYER_OPTIONS_CHANGED: not fired when a write changes nothing", told, 0)
env.Addon.db.profile.Frame.HidePortrait = true
env.Subtitle:Update(); env.PlayerFrame:RefreshConfig(); env.Transcript:RefreshConfig(); env.Transcript:Update()
Expect("...nor looked for as the windows and captions are drawn", told, 0)
env.Addon:OptionsWritten()
Expect("...fired once where the option is written", told .. " " .. tostring(Spoken:GetPlayerOptions().hidePortrait), "1 true")
env.Addon.db.profile.Frame.HidePortrait = false
env.Addon:OptionsWritten()
local ctrl = _G.IsControlKeyDown
_G.IsControlKeyDown = function() return true end
env.Actions.WheelSize(1, "FrameScale")
Expect("...Ctrl and the wheel, Window Size", told .. " " .. Spoken:GetPlayerOptions().scale, "3 0.75")
env.Actions.WheelSize(-1, "FrameScale")
_G.IsControlKeyDown = ctrl
local shownThen, linesThen
local appliedHandle = Spoken:RegisterCallback("PLAYER_OPTIONS_CHANGED", function()
    shownThen, linesThen = Spoken:GetPlayerFrame(), M.frame:GetHeight()
end)
SlashCmdList.SPOKEN("style large")
Expect("...another narrator style", told .. " " .. Spoken:GetPlayerOptions().style, "5 classic")
Expect("...once its window is the player's", shownThen, env.PlayerFrame.frame)
SlashCmdList.SPOKEN("style small")
quests:Enqueue(Line("Rows"))
SlashCmdList.SPOKEN("rows 1")
Expect("...and once the window has its new lines", linesThen, M.frame:GetHeight())
SlashCmdList.SPOKEN("rows 2")
env.SoundQueue:RemoveAllSoundsFromQueue()
Spoken:UnregisterCallback(appliedHandle)
Spoken:UnregisterCallback(optHandle)

Expect("SetPlayerDefaultPlace refuses a window Spoken does not have", Spoken:SetPlayerDefaultPlace("map", "TOP", 0, 0), false)
Expect("...and a point that is none", Spoken:SetPlayerDefaultPlace("minimal", "MIDDLE", 0, 0), false)
env.Addon:Layout().Minimal = nil
Expect("IsPlayerPlaced: not placed", Spoken:IsPlayerPlaced("minimal"), false)
Expect("SetPlayerDefaultPlace takes the small window", Spoken:SetPlayerDefaultPlace("minimal", "BOTTOM", 0, 140), true)
local function At(frame) local p, to, rp, x, y = frame:GetPoint(1); return string.format("%s %s %s %.0f", p, rp, tostring(to == UIParent), y) end
-- In UIParent's units: at Window Size 0.7, 140 is 200 in the window's own.
Expect("...rests there now, in UIParent's units at its Window Size", At(M.frame), "BOTTOM BOTTOM true 200")
env.Addon.db.profile.Frame.FrameScale = 1
env.PlayerFrame:RefreshConfig()
Expect("...and stays there at another Window Size", At(M.frame), "BOTTOM BOTTOM true 140")
env.Addon.db.profile.Frame.FrameScale = 0.7
env.PlayerFrame:RefreshConfig()
env.Addon:Layout().Minimal = { left = 300, top = 500, width = 320 }
env.Addon:RestoreLayout("Minimal", M.frame)
env.PlayerFrame:RefreshConfig()
Expect("a window the player placed keeps its place", At(M.frame), "TOPLEFT BOTTOMLEFT true 500")
Expect("IsPlayerPlaced: placed", Spoken:IsPlayerPlaced("minimal"), true)
Spoken:SetPlayerDefaultPlace("minimal", "TOP", 0, -100)
Expect("...even when an addon gives another default", At(M.frame), "TOPLEFT BOTTOMLEFT true 500")
env.PlayerFrame:Reset()
Expect("the player's Reset Positions forgets it: the addon's default", tostring(Spoken:IsPlayerPlaced("minimal")) .. " " .. At(M.frame), "false TOP TOP true -143")
M.clip = nil
M:Layout()
Spoken:SetPlayerDefaultPlace("minimal", "BOTTOM", 0, 140)
local before = M.frame:GetHeight()
quests:Enqueue(Line("Tall"))
Expect("a line with words makes it taller", M.frame:GetHeight() > before, true)
Expect("...still at the addon's place", At(M.frame), "BOTTOM BOTTOM true 200")
env.PlayerFrame:RefreshConfig()
Expect("...a setting changed moves nothing", At(M.frame), "BOTTOM BOTTOM true 200")
M.frame:ClearAllPoints()
M.frame:SetPoint("TOPLEFT", UIParent, "BOTTOMLEFT", 5, 5)
M:Layout()
Expect("...nor does a layout pull it from under the player dragging it", select(1, M.frame:GetPoint(1)), "TOPLEFT")
env.SoundQueue:RemoveAllSoundsFromQueue()
Spoken:SetPlayerDefaultPlace("minimal", "BOTTOM", 0, 150)
_G.IsControlKeyDown = function() return true end
M:Wheel(1)
Expect("Ctrl and the wheel leave it at the addon's default, at its new size", At(M.frame), "BOTTOM BOTTOM true 200")
M:Wheel(-1)
Spoken:SetPlayerDefaultPlace("minimal", nil)
Expect("...nil gives Spoken's default back", At(M.frame), "BOTTOM BOTTOM true 200")
M:Wheel(1)
Expect("...where the wheel keeps its top left corner put", select(1, M.frame:GetPoint(1)), "TOPLEFT")
M:Wheel(-1)
_G.IsControlKeyDown = ctrl
M:Reset()

local host = CreateFrame("Frame")
host:SetScale(0.5)
env.Addon:SetPlayerStyle("classic")
env.Addon:SetPlayerHost(host)
Spoken:SetPlayerDefaultPlace("classic", "BOTTOM", 0, 140)
Expect("the large window given a default while on a host of another scale", At(env.PlayerFrame.frame), "BOTTOM BOTTOM true 200")
env.Addon:SetPlayerHost(nil)
Spoken:SetPlayerDefaultPlace("classic", nil)

stub.ResetFrames()
env = stub.LoadSpoken(SPOKEN)
env.Addon.db.profile.Frame.Style = "minimal"
_G.Spoken:SetPlayerDefaultPlace("classic", "TOP", 0, -100)
env.Addon:Enable()
Expect("a default for the large window leaves the small one at its own", At(env.MinimalPlayer.frame), "BOTTOM BOTTOM true 200")

---------------------------------------------------------------- the window built mid-session, by a change of style
do
    stub.ResetTimers(); stub.ResetFrames()
    local env = stub.LoadSpoken(SPOKEN)
    env.Addon.db.profile.Frame.Style = "classic"
    env.Addon:Enable()
    local M, Spoken = env.MinimalPlayer, _G.Spoken
    env.Sources:Register("quests", { title = "Quests", addon = "Spoken_Quests", order = 1 }):Enqueue(Line("One"))
    stub.Advance(0.05)
    Expect("no small window is built while the large one is the style", M.frame, nil)
    local told, height = 0, nil
    Spoken:RegisterCallback("PLAYER_FRAMES_CHANGED", function()
        told = told + 1
        local window = Spoken:GetPlayerWindows().window
        height = window and window.height
    end)
    SlashCmdList.SPOKEN("player small")
    Expect("changed to, it shows the line", M.frame:IsShown(), true)
    Expect("...its shows and hides and its menu's watched from the first", tostring(#(M.frame.hooks.OnShow or {}) > 0)
        .. " " .. tostring(#(M.menu.hooks.OnShow or {}) > 0), "true true")
    stub.Advance(0.05)
    Expect("...other addons told once", told, 1)
    Expect("...when it has the size its words give it", height, Spoken:GetPlayerWindows().window.height)
    M:ToggleMenu()
    stub.Advance(0.05)
    Expect("...and told of its menu", told, 2)
end

if Failures() > 0 then stub.print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
stub.print("\nAll small window tests passed")

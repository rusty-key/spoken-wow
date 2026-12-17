-- Voice Only's round playback controls: when they show, which buttons, their look, and moving
-- them. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
stub.settingsCategories = {}; stub.ldbObjects = {}; stub.dbIcons = {}
_G.UISpecialFrames = {}
local env = stub.LoadSpoken(SPOKEN)
local Addon, Controls = env.Addon, env.PlaybackControl
local frame = Addon.db.profile.Frame
local source = env.Sources:Register("test", { title = "Test" })

Addon:SetPlayerStyle("none")
Addon:Enable()
Expect("the controls start hidden with nothing queued", Controls.frame:IsShown(), false)

local report = { id = "report", anchor = "topright", icon = "bug", onClick = function() end }
local function Clip(key, actions)
    return H.Clip({ key = key, path = key, length = 30,
        present = { header = "Speaker", label = "Line", actions = actions or {} } })
end

source:Enqueue(Clip("control-line"))
Expect("they show while Voice Only has a line", Controls.frame:IsShown(), true)
Expect("Previous sits on the left", Controls.previous.anchor.x, -44)
Expect("Next sits on the right", Controls.skip.anchor.x, 44)
Expect("Stop sits in the middle", Controls.stop.anchor.x .. "," .. Controls.stop.anchor.y, "0,0")
Expect("Stop All sits above it", Controls.stopall.anchor.y, 44)
Expect("Report sits below it", Controls.report.anchor.y, -44)
Expect("Report is hidden for a line without one", Controls.report:IsShown(), false)

-- Every other style has its own buttons, and Voice Only's are gone with them.
Addon:SetPlayerStyle("minimal")
Expect("they hide when a narrator window is chosen", Controls.frame:IsShown(), false)
Addon:SetPlayerStyle("none")
Expect("...and come back with Voice Only", Controls.frame:IsShown(), true)
env.Options:Preview("minimal")
Expect("previewing another style hides them", Controls.frame:IsShown(), false)
env.Options:Preview(nil)
Expect("...until the preview ends", Controls.frame:IsShown(), true)

frame.PlaybackControl.Enabled = false
Controls:RefreshConfig()
Expect("Show Playback Controls off hides them", Controls.frame:IsShown(), false)
frame.PlaybackControl.Enabled = true
frame.PlaybackControl.Buttons.previous = false
Controls:RefreshConfig()
Expect("a button switched off is hidden", Controls.previous:IsShown(), false)
Expect("...and the others stay", Controls.skip:IsShown(), true)
frame.PlaybackControl.Buttons.previous = true

env.SoundQueue:RemoveAllSoundsFromQueue()
source:Enqueue(Clip("reported", { report }))
Expect("Report shows for a line that has it", Controls.report:IsShown(), true)
Expect("...with the action's icon", Controls.report.glyph.texture, "bug")
frame.HiddenActions.report = true
env.Callbacks:Fire("REPORT_SETTINGS_CHANGED")
Expect("Hide Report Buttons hides it here too", Controls.report:IsShown(), false)
frame.HiddenActions.report = nil
env.Callbacks:Fire("REPORT_SETTINGS_CHANGED")

-- The look: the theme, and the rim in Bronze Border's colour at the ring's own brightness.
frame.MinimalBackground = "dark"
Controls:RefreshConfig()
Expect("the dark theme paints the stone", Controls.background.texture,
    [[Interface\AddOns\Spoken\Textures\MinimalBackground]])
frame.MinimalBackground = "parchment"
frame.BronzeTint = true
Controls:RefreshConfig()
local function Rim()
    local c = Controls.rim.vertexColor
    return string.format("%.2f %.2f %.2f", c[1], c[2], c[3])
end
Expect("the rim follows Bronze Border", Rim(), "0.68 0.49 0.25")
env.PlayerFrame:RefreshConfig()
Expect("...and keeps its brightness when the round buttons are retinted", Rim(), "0.68 0.49 0.25")
frame.BronzeTint = false
Controls:RefreshConfig()
Expect("without Bronze Border it is silver", Rim(), "0.72 0.72 0.72")

Addon.db.profile.Transcript.SubtitleProgress = true
Controls:SetProgress(.5)
local lit = 0
for _, segment in ipairs(Controls.progressSegments) do
    if segment:IsShown() then lit = lit + 1 end
end
Expect("half a line lights half the ring", lit, 24)
Addon.db.profile.Transcript.SubtitleProgress = false
Controls:UpdateProgress()
Expect("Show Progress Bar off clears the ring", Controls.progressCount, 0)

-- Dragging it, and Lock Position holding it.
local control = Controls.frame
function control:GetLeft() return 600 end
function control:GetTop() return 400 end
_G.GetCursorPosition = function() return 0, 0 end
control.scripts.OnDragStart(control)
Expect("dragging it moves it", env.Snap.Active(), control)
control.scripts.OnDragStop(control)
Expect("...and letting go saves where it is", Addon:Layout().PlaybackControl.left, 600)
frame.LockFrame = true
control.scripts.OnDragStart(control)
Expect("Lock Position keeps it still", env.Snap.Active(), nil)
frame.LockFrame = false
env.Options:ResetPositions()
Expect("Reset Positions forgets its place", Addon:Layout().PlaybackControl, nil)
Expect("...and puts it back in the corner", control.anchor.point, "BOTTOMRIGHT")

-- Whether the head can be stopped changes without AUDIO_CHANGED; the buttons follow it anyway.
local canBePaused, pausable = env.SoundQueue.CanBePaused, false
env.SoundQueue.CanBePaused = function() return pausable end
control.scripts.OnUpdate(control, .25)
Expect("buttons grey out when the line can no longer be stopped", Controls.stop:IsEnabled(), false)
pausable = true
control.scripts.OnUpdate(control, .25)
Expect("...and come back when it can", Controls.stop:IsEnabled(), true)
env.SoundQueue.CanBePaused = canBePaused

-- Immersion keeps the interface, so the controls would sit beside its box.
_G.ImmersionFrame = CreateFrame("Frame")
_G.ImmersionFrame:Show()
Controls:Update()
Expect("Immersion's window hides them", Controls.frame:IsShown(), false)
_G.ImmersionFrame:Hide()
Controls:Update()
Expect("...until it closes", Controls.frame:IsShown(), true)
_G.ImmersionFrame = nil

-- Show Spoken Over DialogueUI puts the windows on DialogueUI's dialog while it hides the interface.
local host = CreateFrame("Frame")
function Controls.frame:SetFrameStrata(strata) self.strata = strata end
Addon:SetPlayerHost(host)
Expect("a host takes the controls with the windows", Controls.frame:GetParent(), host)
Controls:RefreshConfig()
Expect("...above the dialog they sit over", Controls.frame.strata, "FULLSCREEN")
Addon:SetPlayerHost(nil)
Expect("...and gives them back", Controls.frame:GetParent(), UIParent)
Expect("...at their own size", Controls.frame:GetEffectiveScale(), 1)

env.SoundQueue:RemoveAllSoundsFromQueue()
Expect("they hide when the queue is empty", Controls.frame:IsShown(), false)

-- The chat reminder about a stopped queue is for Voice Only with nothing on screen.
stub.FireEvent("PLAYER_LOGIN")
local said = {}
local realPrint = _G.print
_G.print = function(text) table.insert(said, text) end
env.SoundQueue:PauseQueue()
source:Enqueue(Clip("behind-stop"))
Expect("the controls show the stop, so chat says nothing", #said, 0)
env.SoundQueue:RemoveAllSoundsFromQueue()
frame.PlaybackControl.Enabled = false
env.SoundQueue:PauseQueue()
source:Enqueue(Clip("behind-stop-again"))
_G.print = realPrint
Expect("...and with them off it reminds", #said, 1)
frame.PlaybackControl.Enabled = true

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll playback control tests passed")

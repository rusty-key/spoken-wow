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
-- Shown once its fade has run: in as a line starts, out once the queue is done.
local function Settled()
    local scripts = Controls.frame.scripts
    if scripts.OnUpdate and Controls.frame:IsShown() then scripts.OnUpdate(Controls.frame, 1) end
    return Controls.frame:IsShown()
end
Expect("the controls start hidden with nothing queued", Settled(), false)

local report = { id = "report", anchor = "topright", icon = "bug", onClick = function() end }
local function Clip(key, actions)
    return H.Clip({ key = key, path = key, length = 30,
        present = { header = "Speaker", label = "Line", actions = actions or {} } })
end

source:Enqueue(Clip("control-line"))
Expect("they show while Voice Only has a line", Settled(), true)
Expect("...faded all the way in", Controls.frame:GetAlpha(), 1)
Expect("the grabber leads the row", Controls.mover.anchor.point, "TOPLEFT")
Expect("...then Previous", Controls.previous.anchor.relativeTo, Controls.mover)
Expect("...then Stop", Controls.stop.anchor.relativeTo, Controls.previous)
Expect("...then Next", Controls.skip.anchor.relativeTo, Controls.stop)
Expect("...then Stop All", Controls.stopall.anchor.relativeTo, Controls.skip)
Expect("Report is hidden for a line without one", Controls.report:IsShown(), false)
local narrow = Controls.frame:GetWidth()

-- Every other style has its own buttons, and Voice Only's are gone with them.
Addon:SetPlayerStyle("minimal")
Expect("they hide when a narrator window is chosen", Settled(), false)
Addon:SetPlayerStyle("none")
Expect("...and come back with Voice Only", Settled(), true)
env.Options:Preview("minimal")
Expect("previewing another style hides them", Settled(), false)
env.Options:Preview(nil)
Expect("...until the preview ends", Settled(), true)

frame.PlaybackControl.Enabled = false
Controls:RefreshConfig()
Expect("Show Playback Controls off hides them", Settled(), false)
frame.PlaybackControl.Enabled = true

env.SoundQueue:RemoveAllSoundsFromQueue()
source:Enqueue(Clip("reported", { report }))
Expect("Report shows for a line that has it", Controls.report:IsShown(), true)
Expect("...at the end of the row", Controls.report.anchor.relativeTo, Controls.stopall)
Expect("...and the row widens for it", Controls.frame:GetWidth() - narrow, 28)
Expect("...with the action's icon", Controls.report.glyph.texture, "bug")
frame.HiddenActions.report = true
env.Callbacks:Fire("REPORT_SETTINGS_CHANGED")
Expect("Hide Report Buttons hides it here too", Controls.report:IsShown(), false)
frame.HiddenActions.report = nil
env.Callbacks:Fire("REPORT_SETTINGS_CHANGED")

-- The subtitles' band behind them, as dark as Shadow Behind Words.
Expect("they sit on the subtitles' band", Controls.band.texture,
    [[Interface\AddOns\Spoken\Textures\SubtitleBand]])
Addon.db.profile.Transcript.SubtitleShadow = .3
Controls:RefreshConfig()
Expect("...as dark as Shadow Behind Words", Controls.band.alpha, .3)
Addon.db.profile.Transcript.SubtitleShadow = .6
Controls:RefreshConfig()

local short = Controls.frame:GetHeight()
Addon.db.profile.Transcript.SubtitleProgress = true
Controls:RefreshConfig()
Expect("Show Progress Bar adds a progress line", Controls.progress.track:IsShown(), true)
Expect("...under the buttons, the row taller for it", Controls.frame:GetHeight() > short, true)
Addon.db.profile.Transcript.SubtitleProgress = false
Controls:RefreshConfig()
Expect("...and takes it away", Controls.progress.track:IsShown(), false)

-- Dragging it by its grabber, and Lock Position holding it.
local control, mover = Controls.frame, Controls.mover
function control:GetLeft() return 600 end
function control:GetTop() return 400 end
_G.GetCursorPosition = function() return 0, 0 end
mover.scripts.OnDragStart(mover)
Expect("dragging the grabber moves it", env.Snap.Active(), control)
mover.scripts.OnDragStop(mover)
Expect("...and letting go saves where it is", Addon:Layout().PlaybackControl.left, 600)
frame.LockFrame = true
mover.scripts.OnDragStart(mover)
Expect("Lock Position keeps it still", env.Snap.Active(), nil)
control.scripts.OnUpdate(control, .25)
Expect("...and puts the grabber away", mover:IsShown(), false)
frame.LockFrame = false
control.scripts.OnUpdate(control, .25)
env.Options:ResetPositions()
Expect("Reset Positions forgets its place", Addon:Layout().PlaybackControl, nil)
Expect("...and puts it back above the action bars", control.anchor.point, "BOTTOM")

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
Expect("Immersion's window hides them", Settled(), false)
_G.ImmersionFrame:Hide()
Controls:Update()
Expect("...until it closes", Settled(), true)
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
Expect("they hide when the queue is empty", Settled(), false)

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

-- Voice Only's compact circular playback controls: visibility, placement and per-button settings.
-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
stub.settingsCategories = {}; stub.ldbObjects = {}; stub.dbIcons = {}
_G.C_Texture = { GetAtlasInfo = function(name)
    return name == "TalkingHeads-Alliance-PortraitFrame" and { width = 143, height = 143 } or nil
end }
local env = stub.LoadSpoken(SPOKEN)
local Addon, Controls = env.Addon, env.PlaybackControl
local frame = Addon.db.profile.Frame
local source = env.Sources:Register("test", { title = "Test" })

Addon:SetPlayerStyle("none")
Addon:Enable()
Expect("the Voice Only control frame is created", Controls.frame ~= nil, true)
Expect("it starts hidden without a queued line", Controls.frame:IsShown(), false)

local function Clip(key)
    return H.Clip({ key = key, path = key, length = 30,
        present = { header = "Speaker", label = "Line", actions = {} } })
end

source:Enqueue(Clip("control-line"))
Expect("it appears while Voice Only has a line", Controls.frame:IsShown(), true)
Expect("it follows the parchment theme", Controls.background.texture,
    [[Interface\AddOns\Spoken\Textures\MinimalParchment]])
Expect("it uses the narrator portrait border asset", Controls.rim.atlas,
    "TalkingHeads-Alliance-PortraitFrame")
frame.BronzeTint = true
Controls:RefreshConfig()
Expect("the perimeter follows Bronze Border when enabled",
    string.format("%.2f %.2f %.2f", Controls.rim.vertexColor[1], Controls.rim.vertexColor[2], Controls.rim.vertexColor[3]),
    "0.95 0.68 0.35")
frame.BronzeTint = false
Controls:RefreshConfig()
Expect("the perimeter returns to silver when Bronze Border is disabled",
    string.format("%.2f %.2f %.2f", Controls.rim.vertexColor[1], Controls.rim.vertexColor[2], Controls.rim.vertexColor[3]),
    "1.00 1.00 1.00")
frame.BronzeTint = true
frame.MinimalBackground = "dark"
Controls:RefreshConfig()
Expect("it follows the dark stone theme", Controls.background.texture,
    [[Interface\AddOns\Spoken\Textures\MinimalBackground]])
frame.PlaybackControl.Enabled = false
Controls:RefreshConfig()
Expect("the Playback Edit Mode option can hide the entire controller", Controls.frame:IsShown(), false)
frame.PlaybackControl.Enabled = true
Controls:RefreshConfig()
Expect("the controller returns when enabled", Controls.frame:IsShown(), true)
Expect("the previous button sits on the left", Controls.previous.anchor.x, -44)
Expect("the next button sits on the right", Controls.skip.anchor.x, 44)
Expect("Stop stays in the middle", Controls.stop.anchor.x .. "," .. Controls.stop.anchor.y, "0,0")
Expect("the Stop glyph is visible", Controls.stop.glyph.texture, [[Interface\AddOns\Spoken\Textures\GlyphStop]])
Expect("Stop All sits above the middle", Controls.stopall.anchor.y, 44)
Expect("Report sits below the middle", Controls.report.anchor.y, -44)
Expect("Report is hidden without a report action", Controls.report:IsShown(), false)

env.Addon.db.profile.Transcript.SubtitleProgress = true
Controls:RefreshConfig()
Expect("the circular progress uses a high-resolution arc without a square backing",
    Controls.progressSegments[1].texture,
    [[Interface\AddOns\Spoken\Textures\PlaybackControlProgressSegment]])
Expect("the active circular progress uses the narrator gold",
    string.format("%.2f %.2f %.2f", Controls.progressSegments[1].vertexColor[1],
        Controls.progressSegments[1].vertexColor[2], Controls.progressSegments[1].vertexColor[3]),
    "1.00 0.82 0.00")
Expect("the perimeter is not using the square fallback texture", Controls.rim.texture == nil, true)
Expect("the perimeter uses the narrator's circular portrait border atlas",
    Controls.rim.atlas, "TalkingHeads-Alliance-PortraitFrame")
Expect("the perimeter remains fully visible as the bronze progress track", Controls.rim.alpha, 1)
Controls:SetProgress(.5)
local progressShown = 0
for _, segment in ipairs(Controls.progressSegments) do
    if segment:IsShown() then progressShown = progressShown + 1 end
end
Expect("half progress lights half the circular track", progressShown, 24)
env.Addon.db.profile.Transcript.SubtitleProgress = false
Controls:RefreshConfig()
Expect("turning off the shared progress option clears the circular progress", Controls.progressSegments[1]:IsShown(), false)

frame.PlaybackControl.Buttons.previous = false
Controls:RefreshConfig()
Expect("Edit Mode settings can hide the previous button", Controls.previous:IsShown(), false)

Addon:SetPlayerStyle("minimal")
Expect("the controls hide when a narrator window is selected", Controls.frame:IsShown(), false)
Addon:SetPlayerStyle("none")
Expect("they return when Voice Only is selected", Controls.frame:IsShown(), true)
env.Options:UpdateRows()
local themeRow, progressRow
for _, entry in ipairs(_G.SpokenOptionsPanel.layout.entries or {}) do
    if entry.label == env.L.OPT_DUI_THEME and (not themeRow or entry.frame:IsShown()) then
        themeRow = entry.frame
    end
    if entry.label == env.L.OPT_SUBTITLE_PROGRESS then progressRow = entry.frame end
end
Expect("the theme dropdown is available for Voice Only", themeRow and themeRow:IsShown(), true)
Expect("the progress option is available for Voice Only", progressRow and progressRow:IsShown(), true)

env.SoundQueue:RemoveAllSoundsFromQueue()
Expect("they hide when the queue is empty", Controls.frame:IsShown(), false)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll playback control tests passed")

setfenv(1, SpokenEnv)

-- Voice Only draws no window; without these the queue has only keybinds.
PlaybackControl = {}

local ART = [[Interface\AddOns\Spoken\Textures\]]
local FRAME_SIZE = 144
local CENTRE_SIZE = 40
local BUTTON_SIZE = 34
local RADIUS = 44
local SURFACE_INSET = 8
local PROGRESS_SEGMENTS = 48
local PROGRESS_TEXTURE = ART .. "PlaybackControlProgressSegment"
local BORDER_TEXTURE = ART .. "PlaybackControlRing"
-- At full colour the ring outshines the buttons' rims.
local BORDER_TINT = .72

-- The buttons a player can hide, in the order Spoken's settings list them. Report has no switch
-- here: Hide Report Buttons already covers it on every style.
PlaybackControl.BUTTONS = {
    { key = "previous", label = function() return L.BIND_SKIP_BACKWARD end, offset = { -RADIUS, 0 } },
    { key = "stop", label = function() return L.BIND_STOP_REPLAY end, offset = { 0, 0 } },
    { key = "skip", label = function() return L.BIND_SKIP_FORWARD end, offset = { RADIUS, 0 } },
    { key = "stopall", label = function() return L.BIND_EJECT end, offset = { 0, RADIUS } },
}
local REPORT_OFFSET = { 0, -RADIUS }

--- The player's settings, or the defaults: AceDB strips a subtable holding only defaults at
--- PLAYER_LOGOUT, and the frame goes on updating while the UI is torn down after that.
local function Settings()
    return Addon:Profile("Frame").PlaybackControl or Defaults.profile.Frame.PlaybackControl
end

local function ButtonShown(key)
    local buttons = Settings().Buttons or Defaults.profile.Frame.PlaybackControl.Buttons
    return buttons[key] ~= false
end

local function Locked() return Addon:IsFrameLocked() end

local function Place(button, offset, size)
    button:SetSize(size, size)
    button:SetFrameLevel(button:GetParent():GetFrameLevel() + 2)
    button:ClearAllPoints()
    button:SetPoint("CENTER", button:GetParent(), "CENTER", offset[1], offset[2])
end

local function PaintTheme(texture, dark, size)
    if dark then
        texture:SetTexture(ART .. "MinimalBackground", "REPEAT", "REPEAT")
        texture:SetTexCoord(0, size / 256, 0, size / 256)
    else
        texture:SetTexture(ART .. "MinimalParchment")
        -- The parchment is a wide strip: its square middle, or the round surface is stretched.
        texture:SetTexCoord(.375, .625, 0, 1)
    end
end

function PlaybackControl:IsOn()
    return Settings().Enabled ~= false
end

--- Whether the player chose Voice Only with these controls on, whatever is queued or previewed.
function PlaybackControl:Chosen()
    return Addon:PlayerStyle() == "none" and self:IsOn()
end

function PlaybackControl:RefreshBackground()
    local dark = Addon:Profile("Frame").MinimalBackground == "dark"
    if self.backgroundMask then
        PaintTheme(self.background, dark, FRAME_SIZE - SURFACE_INSET * 2)
    else
        self.background:SetTexture(ART .. "RoundVignette")
        self.background:SetTexCoord(0, 1, 0, 1)
    end
end

function PlaybackControl:SetProgress(share)
    local on = Addon:Profile("Transcript").SubtitleProgress ~= false and self.frame:IsShown()
    local count = on and math.ceil(math.max(0, math.min(1, tonumber(share) or 0)) * PROGRESS_SEGMENTS) or 0
    if count == (self.progressCount or 0) then return end
    self.progressCount = count
    for index, segment in ipairs(self.progressSegments) do segment:SetShown(index <= count) end
end

function PlaybackControl:UpdateProgress()
    local clip = SoundQueue:GetCurrentSound()
    if clip ~= self.progressClip then
        self.progressClip = clip
        self.progressSeconds = 0
    end
    self.progressSeconds = clip and Actions.Elapsed(clip, self.progressSeconds) or 0
    self:SetProgress(clip and SoundQueue:Share(clip, self.progressSeconds) or 0)
end

function PlaybackControl:RefreshTint()
    for _, segment in ipairs(self.progressSegments) do segment:SetVertexColor(1, .82, 0) end
    local bronze = Actions.Bronze() or { 1, 1, 1 }
    self.rim:SetVertexColor(bronze[1] * BORDER_TINT, bronze[2] * BORDER_TINT, bronze[3] * BORDER_TINT)
end

function PlaybackControl:Update()
    if not self.frame then return end
    local clip = SoundQueue:GetCurrentSound()
    local shown = Addon.db ~= nil and Addon:DisplayStyle() == "none" and self:IsOn() and clip ~= nil
        and not Actions.DialogCovers()
    if not shown and Snap.Active() == self.frame then self:StopDrag() end
    self.frame:SetShown(shown)
    if not shown then
        self:SetProgress(0)
        return
    end

    local action = Actions:CornerAction(clip)
    local report = self.report
    report.action, report.clip = action, clip
    if action then report.glyph:SetTexture(action.icon) end
    report:SetShown(action ~= nil)

    for _, entry in ipairs(self.BUTTONS) do self[entry.key]:SetShown(ButtonShown(entry.key)) end
    self:UpdateControls()
    self:UpdateProgress()
end

-- Polled as well as called on AUDIO_CHANGED: whether the head can be stopped, and whether it is
-- stopped, change without that callback (a line's next piece, a handle that ends).
function PlaybackControl:UpdateControls()
    Actions.SetPlayGlyph(self.stop, Actions.HeadState())
    Actions.SetPausable(self.buttons)
end

function PlaybackControl:StartDrag()
    if not Locked() then Snap.Start(self.frame, { locked = Locked }) end
end

function PlaybackControl:StopDrag()
    Snap.Stop()
    if not Locked() then Addon:SaveLayout("PlaybackControl", self.frame) end
end

function PlaybackControl:Reset()
    Addon:Layout().PlaybackControl = nil
    if not self.frame then return end
    self.frame:ClearAllPoints()
    self.frame:SetPoint("BOTTOMRIGHT", UIParent, "BOTTOMRIGHT", -140, 220)
end

function PlaybackControl:Initialize()
    if self.frame then return end

    local frame = CreateFrame("Frame", "SpokenPlaybackControlFrame", UIParent)
    self.frame = frame
    frame.spokenRound = true
    -- Its size is its own, not the windows' Window Size, also when moved onto a host.
    frame.spokenBaseScale = 1
    frame:SetSize(FRAME_SIZE, FRAME_SIZE)
    if not Addon:RestoreLayout("PlaybackControl", frame) then self:Reset() end
    frame:SetClampedToScreen(true)
    frame:EnableMouse(true)
    -- Only the circle is drawn: the square's corners would swallow clicks on the world. The buttons
    -- take their own clicks, so only the drag margin shrinks.
    frame:SetHitRectInsets(21, 21, 21, 21)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", function() self:StartDrag() end)
    frame:SetScript("OnDragStop", function() self:StopDrag() end)
    frame:Hide()

    local background = frame:CreateTexture(nil, "ARTWORK")
    background:SetPoint("TOPLEFT", frame, "TOPLEFT", SURFACE_INSET, -SURFACE_INSET)
    background:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", -SURFACE_INSET, SURFACE_INSET)
    self.background = background
    if frame.CreateMaskTexture and background.AddMaskTexture then
        local mask = frame:CreateMaskTexture()
        mask:SetAllPoints(background)
        mask:SetTexture(ART .. "MinimalPortraitMask", "CLAMPTOBLACKADDITIVE", "CLAMPTOBLACKADDITIVE")
        background:AddMaskTexture(mask)
        self.backgroundMask = mask
    end
    local rim = frame:CreateTexture(nil, "BORDER")
    rim:SetTexture(BORDER_TEXTURE)
    rim:SetAllPoints()
    self.rim = rim

    self.progressSegments = {}
    for index = 1, PROGRESS_SEGMENTS do
        local segment = frame:CreateTexture(nil, "OVERLAY", nil, -1)
        -- A status-bar atlas is not masked round on this client and shows a square backing.
        segment:SetTexture(PROGRESS_TEXTURE)
        segment:SetAllPoints()
        segment:SetRotation(-(index - 1) * (2 * math.pi / PROGRESS_SEGMENTS))
        segment:Hide()
        self.progressSegments[index] = segment
    end

    self.previous = Actions.PreviousButton(frame)
    self.stop = Actions.StopButton(frame, function() return SoundQueue:GetCurrentSound() ~= nil end)
    self.skip = Actions.SkipButton(frame)
    self.stopall = Actions.EjectButton(frame)
    self.buttons = {}
    for _, entry in ipairs(self.BUTTONS) do
        Place(self[entry.key], entry.offset, entry.key == "stop" and CENTRE_SIZE or BUTTON_SIZE)
        table.insert(self.buttons, self[entry.key])
    end

    local report = Actions.NewRound(frame, "report")
    report:SetScript("OnClick", function()
        if report.action and report.action.onClick then report.action.onClick(report.clip) end
    end)
    report:SetScript("OnEnter", function()
        report.glyph:SetAlpha(1)
        if report.action and report.action.tooltip then
            GameTooltip:SetOwner(report, "ANCHOR_TOP")
            report.action.tooltip(GameTooltip)
            GameTooltip:Show()
        end
    end)
    Place(report, REPORT_OFFSET, BUTTON_SIZE)
    self.report = report

    Callbacks:Register("AUDIO_CHANGED", function() self:Update() end)
    Callbacks:Register("REPORT_SETTINGS_CHANGED", function() self:Update() end)
    Actions.WatchDialogs(function() self:Update() end)
    local progressPoll, controlsPoll = 0, 0
    frame:SetScript("OnUpdate", function(_, elapsed)
        progressPoll, controlsPoll = progressPoll + elapsed, controlsPoll + elapsed
        if progressPoll >= .05 then
            progressPoll = 0
            self:UpdateProgress()
        end
        if controlsPoll >= .2 then
            controlsPoll = 0
            self:UpdateControls()
        end
    end)
    self:RefreshConfig()
end

function PlaybackControl:RefreshConfig()
    if not self.frame then return end
    self.frame:SetFrameStrata(Addon:Profile("Frame").FrameStrata)
    Addon:ApplyHost(self.frame)
    self:RefreshBackground()
    self:RefreshTint()
    self:Update()
end

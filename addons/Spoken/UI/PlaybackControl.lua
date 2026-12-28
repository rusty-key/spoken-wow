setfenv(1, SpokenEnv)

-- Voice Only draws no window; without these the queue has only keybinds.
PlaybackControl = {}

-- The subtitles' buttons, band and fades, so the two styles that show no window look alike.
local BAND = [[Interface\AddOns\Spoken\Textures\SubtitleBand]]
local BUTTON_SIZE, GAP = 24, 4
local BAND_PAD_X, BAND_PAD_Y = 28, 14
local PROGRESS_GAP = 6
local FADE_IN, FADE_OUT = .6, .5

--- The player's settings, or the defaults: AceDB strips a subtable holding only defaults at
--- PLAYER_LOGOUT, and the frame goes on updating while the UI is torn down after that.
local function Settings()
    return Addon:Profile("Frame").PlaybackControl or Defaults.profile.Frame.PlaybackControl
end

local function ProgressOn()
    return Addon:Profile("Transcript").SubtitleProgress ~= false
end

-- A host owns its position, as it owns the subtitles'.
local function Locked() return Addon:IsFrameLocked() or Addon.playerHost ~= nil end

function PlaybackControl:IsOn()
    return Settings().Enabled ~= false
end

--- Whether the player chose Voice Only with these controls on, whatever is queued or previewed.
function PlaybackControl:Chosen()
    return Addon:PlayerStyle() == "none" and self:IsOn()
end

function PlaybackControl:Layout()
    local row = {}
    local function Add(button, shown)
        button:SetShown(shown)
        if shown then row[#row + 1] = button end
    end
    Add(self.mover, not Locked())
    Add(self.previous, true)
    Add(self.pause, SoundQueue:Resumes(self.clip))
    Add(self.stop, true)
    Add(self.skip, true)
    Add(self.stopall, true)
    Add(self.report, self.report.action ~= nil)
    Actions.LayOutRow(self.row, row, GAP)
    local width, height = self.row:GetWidth(), self.row:GetHeight()
    local progress = ProgressOn()
    self.progress.track:SetShown(progress)
    if progress then height = height + PROGRESS_GAP + self.progress.height end
    self.frame:SetSize(width, height)
    self.band:SetSize(width + 2 * BAND_PAD_X, height + 2 * BAND_PAD_Y)
end

function PlaybackControl:UpdateProgress()
    if not ProgressOn() then return end
    if self.clip ~= self.timed then self.timed, self.seconds = self.clip, 0 end
    Actions.FollowProgress(self)
end

function PlaybackControl:Update()
    if not self.frame then return end
    local clip = SoundQueue:GetCurrentSound()
    local wanted = Addon:DisplayStyle() == "none" and self:IsOn() and clip ~= nil and not Actions.DialogCovers()
    if not wanted then self:StopDrag() end
    self.wanted = wanted
    if wanted then self.frame:Show() end
    if not self.frame:IsShown() then return end

    -- Kept while it fades out: the row does not change under the pointer as it goes.
    if wanted then
        local action = Actions:CornerAction(clip)
        local report = self.report
        self.clip = clip
        report.action = action
        if action then report.glyph:SetTexture(action.icon) end
        self:Layout()
    end
    self:UpdateControls()
    self:UpdateProgress()
end

-- Polled as well as called on AUDIO_CHANGED: whether the head can be stopped, and whether it is
-- stopped, change without that callback (a line's next piece, a handle that ends).
function PlaybackControl:UpdateControls()
    Actions.SetPlayGlyph(self.stop, Actions.HeadState())
    Actions.SetPauseGlyph(self.pause)
    Actions.SetPausable(self.buttons)
    -- Lock Position and whether the line resumes change the row without a callback.
    if self.wanted and (self.mover:IsShown() == Locked()
        or self.pause:IsShown() ~= SoundQueue:Resumes(self.clip)) then
        self:Layout()
    end
end

function PlaybackControl:Fade(elapsed)
    local target = self.wanted and 1 or 0
    local alpha = self.alpha
    if alpha ~= target then
        if alpha < target then alpha = math.min(target, alpha + elapsed / FADE_IN)
        else alpha = math.max(target, alpha - elapsed / FADE_OUT) end
        self.alpha = alpha
        self.frame:SetAlpha(alpha * alpha * (3 - 2 * alpha))
    end
    -- Also when it never faded in: shown and unwanted before its first frame.
    if alpha == 0 and not self.wanted then self.frame:Hide() end
end

function PlaybackControl:StartDrag()
    if Locked() then return end
    Actions.HideTipFor(self.mover)
    Snap.Start(self.frame, { locked = Locked })
end

function PlaybackControl:StopDrag()
    if Snap.Active() ~= self.frame then return end
    Snap.Stop()
    SetCursor(nil)
    if not Locked() then Addon:SaveLayout("PlaybackControl", self.frame) end
end

function PlaybackControl:Reset()
    Addon:Layout().PlaybackControl = nil
    if not self.frame then return end
    self.frame:ClearAllPoints()
    self.frame:SetPoint("BOTTOM", UIParent, "BOTTOM", 0, 200)
end

function PlaybackControl:Initialize()
    if self.frame then return end

    local frame = CreateFrame("Frame", "SpokenPlaybackControlFrame", UIParent)
    self.frame = frame
    -- Its buttons stay round in EllesmereUI's look, as the subtitles' do.
    frame.spokenRound = true
    -- Its size is its own, not the windows' Window Size, also when moved onto a host.
    frame.spokenBaseScale = 1
    if not Addon:RestoreLayout("PlaybackControl", frame) then self:Reset() end
    frame:SetClampedToScreen(true)
    -- The band too, not only the buttons, or its shadow is cut off at an edge.
    frame:SetClampRectInsets(-BAND_PAD_X, BAND_PAD_X, BAND_PAD_Y, -BAND_PAD_Y)
    frame:SetAlpha(0)
    self.alpha = 0
    frame:Hide()
    frame:SetScript("OnHide", function() self:StopDrag() end)

    local band = frame:CreateTexture(nil, "BACKGROUND")
    band:SetTexture(BAND)
    band:SetPoint("CENTER")
    self.band = band

    -- Moved by its grabber, as the subtitles are: the row is all buttons, with no edge to hold.
    local row = CreateFrame("Frame", nil, frame)
    row:SetPoint("TOPLEFT")
    self.row = row
    local mover = Actions.RoundButton(row, 16)
    Actions.Glyph(mover.glyph, "move")
    mover:RegisterForDrag("LeftButton")
    mover:SetScript("OnDragStart", function() self:StartDrag() end)
    mover:SetScript("OnDragStop", function() self:StopDrag() end)
    mover:HookScript("OnEnter", function()
        SetCursor([[Interface\Cursor\UI-Cursor-Move]])
        GameTooltip:SetOwner(mover, "ANCHOR_TOP")
        GameTooltip:SetText(L.SUBTITLE_MOVE)
        GameTooltip:Show()
    end)
    mover:HookScript("OnLeave", function() SetCursor(nil) end)
    self.mover = mover

    self.previous = Actions.PreviousButton(row)
    self.pause = Actions.PauseButton(row, nil, function() self:UpdateControls() end)
    self.stop = Actions.StopButton(row, function() return SoundQueue:GetCurrentSound() ~= nil end,
        function() self:UpdateControls() end)
    self.skip = Actions.SkipButton(row)
    self.stopall = Actions.EjectButton(row)
    self.buttons = { self.previous, self.pause, self.stop, self.skip, self.stopall }

    local report = Actions.NewRound(row, "report")
    report:SetScript("OnClick", function()
        if report.action and report.action.onClick then report.action.onClick(self.clip) end
    end)
    report:SetScript("OnEnter", function()
        report.glyph:SetAlpha(1)
        if report.action and report.action.tooltip then
            GameTooltip:SetOwner(report, "ANCHOR_TOP")
            report.action.tooltip(GameTooltip)
            GameTooltip:Show()
        end
    end)
    report:Hide()
    self.report = report
    mover:SetSize(BUTTON_SIZE, BUTTON_SIZE)
    report:SetSize(BUTTON_SIZE, BUTTON_SIZE)
    for _, button in ipairs(self.buttons) do button:SetSize(BUTTON_SIZE, BUTTON_SIZE) end

    local progress = Actions.ProgressBar(frame)
    progress.track:SetPoint("BOTTOMLEFT", frame, "BOTTOMLEFT", 0, 0)
    progress.track:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", 0, 0)
    self.progress = progress

    Callbacks:Register("AUDIO_CHANGED", function() self:Update() end)
    Callbacks:Register("REPORT_SETTINGS_CHANGED", function() self:Update() end)
    Actions.WatchDialogs(function() self:Update() end)
    local controlsPoll = 0
    frame:SetScript("OnUpdate", function(_, elapsed)
        self:Fade(elapsed)
        self:UpdateProgress()
        controlsPoll = controlsPoll + elapsed
        if controlsPoll >= .2 then
            controlsPoll = 0
            self:UpdateControls()
        end
    end)
    Addon:WatchPlayerFrames()
    self:RefreshConfig()
end

function PlaybackControl:RefreshConfig()
    if not self.frame then return end
    local frame = self.frame
    frame:SetFrameStrata(Addon:Profile("Frame").FrameStrata)
    Addon:ApplyHost(frame)
    self.band:SetAlpha(Addon:Profile("Transcript").SubtitleShadow)
    local bronze = Actions.Bronze() or { 1, 1, 1 }
    Actions.TintProgress(self.progress, bronze[1], bronze[2], bronze[3])
    self:Update()
end

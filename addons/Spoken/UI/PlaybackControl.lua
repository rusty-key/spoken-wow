setfenv(1, SpokenEnv)

-- Voice Only draws no window; without these the queue has only keybinds.
PlaybackControl = {}

local ART = [[Interface\AddOns\Spoken\Textures\]]
-- Shipped with Spoken: the Classic clients list the retail parchment atlases without their art.
local PARCHMENT = ART .. "MinimalParchment"
local BUTTON_SIZE = 28
local GAP = 6
-- Inside the dialog border's 7 px inset, with room for its corners.
local PAD_X, PAD_Y = 14, 12
local PROGRESS_GAP = 5

--- The player's settings, or the defaults: AceDB strips a subtable holding only defaults at
--- PLAYER_LOGOUT, and the frame goes on updating while the UI is torn down after that.
local function Settings()
    return Addon:Profile("Frame").PlaybackControl or Defaults.profile.Frame.PlaybackControl
end

local function ProgressOn()
    return Addon:Profile("Transcript").SubtitleProgress ~= false
end

local function Locked() return Addon:IsFrameLocked() end

function PlaybackControl:IsOn()
    return Settings().Enabled ~= false
end

--- Whether the player chose Voice Only with these controls on, whatever is queued or previewed.
function PlaybackControl:Chosen()
    return Addon:PlayerStyle() == "none" and self:IsOn()
end

--- The buttons in a row, Report only when the line has it, and the panel sized round them.
function PlaybackControl:Layout()
    local row = { self.previous, self.stop, self.skip, self.stopall }
    if self.report:IsShown() then table.insert(row, self.report) end
    local previous
    for _, button in ipairs(row) do
        button:ClearAllPoints()
        if previous then
            button:SetPoint("LEFT", previous, "RIGHT", GAP, 0)
        else
            button:SetPoint("TOPLEFT", self.frame, "TOPLEFT", PAD_X, -PAD_Y)
        end
        previous = button
    end
    local width = #row * BUTTON_SIZE + (#row - 1) * GAP + 2 * PAD_X
    local progress = ProgressOn()
    self.progress.track:SetShown(progress)
    local height = BUTTON_SIZE + 2 * PAD_Y
    if progress then height = height + PROGRESS_GAP + self.progress.height end
    self.frame:SetSize(width, height)
end

function PlaybackControl:UpdateProgress()
    local clip = SoundQueue:GetCurrentSound()
    if clip ~= self.progressClip then
        self.progressClip = clip
        self.progressSeconds = 0
    end
    if not clip or not ProgressOn() then return end
    self.progressSeconds = Actions.Elapsed(clip, self.progressSeconds)
    Actions.SetProgress(self.progress, SoundQueue:Share(clip, self.progressSeconds))
end

function PlaybackControl:Update()
    if not self.frame then return end
    local clip = SoundQueue:GetCurrentSound()
    local shown = Addon.db ~= nil and Addon:DisplayStyle() == "none" and self:IsOn() and clip ~= nil
        and not Actions.DialogCovers()
    if not shown and Snap.Active() == self.frame then self:StopDrag() end
    self.frame:SetShown(shown)
    if not shown then return end

    local action = Actions:CornerAction(clip)
    local report = self.report
    report.action, report.clip = action, clip
    if action then report.glyph:SetTexture(action.icon) end
    report:SetShown(action ~= nil)

    self:Layout()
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
    self.frame:SetPoint("BOTTOM", UIParent, "BOTTOM", 0, 200)
end

--- The Small Window's paper: parchment, or the rock tiled once per 256 units.
function PlaybackControl:Dress()
    local paper = self.paper
    if Addon:Profile("Frame").MinimalBackground == "dark" then
        paper:SetTexture(ART .. "MinimalBackground", "REPEAT", "REPEAT")
        local width, height = self.frame:GetWidth() or 0, self.frame:GetHeight() or 0
        paper:SetTexCoord(0, math.max(0, width - 14) / 256, 0, math.max(0, height - 14) / 256)
    else
        paper:SetTexture(PARCHMENT)
        paper:SetTexCoord(0, 1, 0, 1)
    end
end

function PlaybackControl:Initialize()
    if self.frame then return end

    local frame = CreateFrame("Frame", "SpokenPlaybackControlFrame", UIParent, "BackdropTemplate")
    self.frame = frame
    -- Its buttons stay round in EllesmereUI's look, as the panel keeps Spoken's own.
    frame.spokenRound = true
    -- Its size is its own, not the windows' Window Size, also when moved onto a host.
    frame.spokenBaseScale = 1
    if not Addon:RestoreLayout("PlaybackControl", frame) then self:Reset() end
    frame:SetClampedToScreen(true)
    frame:EnableMouse(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", function() self:StartDrag() end)
    frame:SetScript("OnDragStop", function() self:StopDrag() end)
    frame:Hide()

    frame:SetBackdrop({
        edgeFile = [[Interface\DialogFrame\UI-DialogBox-Border]], edgeSize = 24,
        insets = { left = 7, right = 7, top = 7, bottom = 7 },
    })
    -- Tiled by hand: the backdrop's own tiling stretches the rock when the panel changes size.
    local paper = frame:CreateTexture(nil, "BACKGROUND")
    paper:SetPoint("TOPLEFT", 7, -7)
    paper:SetPoint("BOTTOMRIGHT", -7, 7)
    self.paper = paper
    frame:SetScript("OnSizeChanged", function() self:Dress() end)

    self.previous = Actions.PreviousButton(frame)
    self.stop = Actions.StopButton(frame, function() return SoundQueue:GetCurrentSound() ~= nil end)
    self.skip = Actions.SkipButton(frame)
    self.stopall = Actions.EjectButton(frame)
    self.buttons = { self.previous, self.stop, self.skip, self.stopall }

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
    report:Hide()
    self.report = report
    for _, button in ipairs({ self.previous, self.stop, self.skip, self.stopall, report }) do
        button:SetSize(BUTTON_SIZE, BUTTON_SIZE)
        button:SetFrameLevel(frame:GetFrameLevel() + 2)
    end

    local progress = Actions.ProgressBar(frame)
    progress.track:SetPoint("BOTTOMLEFT", frame, "BOTTOMLEFT", PAD_X, PAD_Y)
    progress.track:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", -PAD_X, PAD_Y)
    progress.track:SetFrameLevel(frame:GetFrameLevel() + 2)
    self.progress = progress

    Callbacks:Register("AUDIO_CHANGED", function() self:Update() end)
    Callbacks:Register("REPORT_SETTINGS_CHANGED", function() self:Update() end)
    Actions.WatchDialogs(function() self:Update() end)
    local controlsPoll = 0
    frame:SetScript("OnUpdate", function(_, elapsed)
        self:UpdateProgress()
        controlsPoll = controlsPoll + elapsed
        if controlsPoll >= .2 then
            controlsPoll = 0
            self:UpdateControls()
        end
    end)
    self:RefreshConfig()
end

function PlaybackControl:RefreshConfig()
    if not self.frame then return end
    local frame = self.frame
    frame:SetFrameStrata(Addon:Profile("Frame").FrameStrata)
    Addon:ApplyHost(frame)
    local bronze = Actions.Bronze() or { 1, 1, 1 }
    frame:SetBackdropBorderColor(bronze[1], bronze[2], bronze[3])
    Actions.TintProgress(self.progress, bronze[1], bronze[2], bronze[3])
    self:Dress()
    self:Update()
end

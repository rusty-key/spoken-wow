setfenv(1, SpokenEnv)

-- The compact player for Voice Only: the queue still needs a small, discoverable home for the
-- controls when the narrator window is deliberately gone. It uses the same round buttons as the
-- narrator windows, but gives them a compass-like arrangement rather than another horizontal row.
PlaybackControl = {}

local ART = [[Interface\AddOns\Spoken\Textures\]]
local FRAME_SIZE = 144
local CENTRE_SIZE = 40
local BUTTON_SIZE = 34
local RADIUS = 44
local SURFACE_INSET = 8
local SURFACE_SIZE = FRAME_SIZE - SURFACE_INSET * 2
local PROGRESS_SEGMENTS = 48
local PROGRESS_TEXTURE = ART .. "PlaybackControlProgressSegment"
local BORDER_ATLAS = "TalkingHeads-Alliance-PortraitFrame"
local BORDER_TEXTURE = ART .. "PortraitFrameAtlas"
local BORDER_SEGMENTS = 64
local BORDER_RADIUS = 66
local BORDER_TILE_SIZE = 12
local BORDER_U0, BORDER_U1 = 160 / 512, 208 / 512
local BORDER_V0, BORDER_V1 = 0, 64 / 512

-- The client looks up Vector2DMixin while resolving atlas info, so this call must run in the
-- global environment rather than SpokenEnv. Actions uses the same boundary for its atlas helper.
local GetNativeAtlasInfo = setfenv(function(name)
    return C_Texture and C_Texture.GetAtlasInfo and C_Texture.GetAtlasInfo(name) or nil
end, _G)

local BUTTONS = {
    { key = "previous", label = function() return L.BIND_SKIP_BACKWARD end },
    { key = "stop", label = function() return L.BIND_STOP_REPLAY end },
    { key = "skip", label = function() return L.BIND_SKIP_FORWARD end },
    { key = "stopall", label = function() return L.BIND_EJECT end },
    { key = "report", label = function() return L.DIALOGUE_REPORT_PROBLEM end },
}

local EDIT_OPTIONS = {
    { key = "enabled", label = function() return L.OPT_PLAYBACK_TITLE end },
}
for _, entry in ipairs(BUTTONS) do EDIT_OPTIONS[#EDIT_OPTIONS + 1] = entry end

local OFFSETS = {
    previous = { -RADIUS, 0 },
    stop = { 0, 0 },
    skip = { RADIUS, 0 },
    stopall = { 0, RADIUS },
    report = { 0, -RADIUS },
}

local function FrameConfig()
    return Addon:Profile("Frame")
end

local function ButtonsConfig()
    local frame = FrameConfig()
    local playback = type(frame.PlaybackControl) == "table" and frame.PlaybackControl or nil
    return playback and type(playback.Buttons) == "table" and playback.Buttons or Defaults.profile.Frame.PlaybackControl.Buttons
end

local function PlaybackConfig()
    local frame = FrameConfig()
    return type(frame.PlaybackControl) == "table" and frame.PlaybackControl
        or Defaults.profile.Frame.PlaybackControl
end

local function SavedPlaybackConfig()
    local frame = Addon.db.profile.Frame
    if type(frame.PlaybackControl) ~= "table" then frame.PlaybackControl = {} end
    return frame.PlaybackControl
end

local function SavedButtons()
    local frame = Addon.db.profile.Frame
    if type(frame.PlaybackControl) ~= "table" then frame.PlaybackControl = {} end
    if type(frame.PlaybackControl.Buttons) ~= "table" then frame.PlaybackControl.Buttons = {} end
    local buttons = frame.PlaybackControl.Buttons
    for _, entry in ipairs(BUTTONS) do
        if buttons[entry.key] == nil then buttons[entry.key] = true end
    end
    return buttons
end

local function VoiceOnly()
    return Addon.db and Addon:DisplayStyle() == "none"
end

local function FrameEnabled()
    return PlaybackConfig().Enabled ~= false
end

local function ProgressEnabled()
    return Addon:Profile("Transcript").SubtitleProgress ~= false
end

local function NativeBorderInfo()
    local info = GetNativeAtlasInfo(BORDER_ATLAS)
    if type(info) ~= "table" or not info.file or not info.leftTexCoord or not info.rightTexCoord
        or not info.topTexCoord or not info.bottomTexCoord then return nil end
    return info
end

local function ReportAction(clip)
    local list = clip and clip.present and clip.present.actions or {}
    local hidden = FrameConfig().HiddenActions or {}
    for _, action in ipairs(list) do
        if action.id == "report" and not hidden[action.id]
            and (not action.visible or action.visible()) then
            return action
        end
    end
end

local function SetButtonSize(button, size)
    button:SetSize(size, size)
    button:SetFrameLevel(button:GetParent():GetFrameLevel() + 2)
end

local function Place(button, key)
    local offset = OFFSETS[key]
    button:ClearAllPoints()
    button:SetPoint("CENTER", button:GetParent(), "CENTER", offset[1], offset[2])
end

local function HasEditMode()
    return _G.EditModeManagerFrame and _G.EventRegistry and CreateFrame
end

local function PaintTheme(texture, dark, size)
    if dark then
        texture:SetTexture(ART .. "MinimalBackground", "REPEAT", "REPEAT")
        texture:SetTexCoord(0, size / 256, 0, size / 256)
    else
        texture:SetTexture(ART .. "MinimalParchment")
        -- The parchment is a wide strip. Use its square middle so the round surface is not
        -- stretched vertically when it is put behind the controls.
        texture:SetTexCoord(.375, .625, 0, 1)
    end
end

function PlaybackControl:IsEnabled()
    return VoiceOnly() and FrameEnabled() and self.frame ~= nil
end

function PlaybackControl:HasQueue()
    return SoundQueue:GetCurrentSound() ~= nil
end

function PlaybackControl:RefreshBackground()
    if not self.background then return end
    local dark = FrameConfig().MinimalBackground == "dark"
    if self.backgroundMask then
        PaintTheme(self.background, dark, SURFACE_SIZE)
        self.background:Show()
    else
        self.background:SetTexture(ART .. "RoundVignette")
        self.background:SetTexCoord(0, 1, 0, 1)
    end
end

function PlaybackControl:SetProgress(share)
    if not self.progressSegments then return end
    local count = math.ceil(math.max(0, math.min(1, tonumber(share) or 0)) * PROGRESS_SEGMENTS)
    local shown = ProgressEnabled() and self.frame:IsShown()
    for index, segment in ipairs(self.progressSegments) do
        segment:SetShown(shown and index <= count)
    end
end

function PlaybackControl:UpdateProgress()
    if not self.frame or not self.progressSegments then return end
    local clip = SoundQueue:GetCurrentSound()
    if clip ~= self.progressClip then
        self.progressClip = clip
        self.progressSeconds = 0
    end
    if clip then
        self.progressSeconds = Actions.Elapsed(clip, self.progressSeconds)
    else
        self.progressSeconds = 0
    end
    self.progressShare = clip and SoundQueue:Share(clip, self.progressSeconds) or 0
    self:SetProgress(self.progressShare)
end

function PlaybackControl:RefreshProgress()
    if not self.progressSegments then return end
    -- The perimeter is the progress track: its inactive portion stays in the same bronze as the
    -- other narrator styles, while the active portion is the narrator gold used by Spoken's bars.
    for _, segment in ipairs(self.progressSegments) do segment:SetVertexColor(1, .82, 0) end
    self.rim:SetAlpha(1)
    self:UpdateProgress()
end

function PlaybackControl:RefreshReport(clip)
    self.clip = clip
    self.reportAction = ReportAction(clip)
    local action = self.reportAction
    self.report:SetScript("OnClick", function()
        if action and action.onClick then action.onClick(self.clip) end
    end)
    self.report:SetScript("OnEnter", function(button)
        button.glyph:SetAlpha(1)
        GameTooltip:SetOwner(button, "ANCHOR_TOP")
        if action and action.tooltip then action.tooltip(GameTooltip)
        else GameTooltip:SetText(L.DIALOGUE_REPORT_PROBLEM) end
        GameTooltip:Show()
    end)
    self.report:SetAlpha(action and 1 or .45)
end

function PlaybackControl:ApplyButtons()
    local enabled = ButtonsConfig()
    for _, entry in ipairs(BUTTONS) do
        local button = self[entry.key]
        local shown = enabled[entry.key] ~= false
        if entry.key == "report" and not self.editing then
            shown = shown and self.reportAction ~= nil
        end
        button:SetShown(shown)
        if self.editing then
            button:Enable()
            if entry.key == "report" then button:SetAlpha(1) end
        end
    end

    if not self.editing then
        Actions.SetPlayGlyph(self.stop, Actions.HeadState())
        Actions.SetPausable({ self.previous, self.stop, self.skip, self.stopall })
        if self.reportAction then self.report:Enable() else self.report:Disable() end
    end
end

function PlaybackControl:Update()
    if not self.frame then return end
    self:RefreshReport(SoundQueue:GetCurrentSound())
    local shown = FrameEnabled() and (self.editing or (self:IsEnabled() and self:HasQueue()))
    self.frame:SetShown(shown)
    self:UpdateProgress()
    if self.selection then self.selection:SetShown(self.editing and FrameEnabled()) end
    self:ApplyButtons()
end

function PlaybackControl:SaveLayout()
    Addon:SaveLayout("PlaybackControl", self.frame)
end

function PlaybackControl:ResetLayout()
    Addon:Layout().PlaybackControl = nil
    self.frame:ClearAllPoints()
    self.frame:SetPoint("BOTTOMRIGHT", UIParent, "BOTTOMRIGHT", -140, 220)
end

local function ClearSelectedSystem()
    local manager = _G.EditModeManagerFrame
    if manager and manager.ClearSelectedSystem then
        pcall(manager.ClearSelectedSystem, manager)
    end
end

function PlaybackControl:SelectInEditMode()
    if not FrameEnabled() then return end
    ClearSelectedSystem()
    if self.selection.ShowSelected then self.selection:ShowSelected(true) end
end

function PlaybackControl:EnterEditMode()
    self.editing = true
    self.frame:Show()
    self:Update()
    self:SelectInEditMode()
    if self.managerPanel then self.managerPanel:Show() end
    local buttons = self.savedChecks
    for _, entry in ipairs(EDIT_OPTIONS) do
        if buttons and buttons[entry.key] then
            local checked = entry.key == "enabled" and FrameEnabled() or ButtonsConfig()[entry.key] ~= false
            buttons[entry.key]:SetControlChecked(checked)
        end
    end
    if self.selection.ShowHighlighted then self.selection:ShowHighlighted() end
end

function PlaybackControl:LeaveEditMode()
    self.editing = false
    if self.selection then self.selection:Hide() end
    if self.managerPanel then self.managerPanel:Hide() end
    self:Update()
end

local function DockPanel(panel)
    local manager = _G.EditModeManagerFrame
    if not manager then return end
    -- WIM's Edit Mode panel is a fixed two-column, three-row panel. Reserve its height when
    -- WIM is present rather than walking UIParent's protected children to discover it.
    local gap, wimPanelHeight = 4, _G.WIM and 84 or 0
    local bottom, screenBottom = manager:GetBottom(), UIParent:GetBottom()
    local height = panel:GetHeight()
    local belowFits = not bottom or not screenBottom
        or bottom - gap - wimPanelHeight - height >= screenBottom
    panel:ClearAllPoints()
    if belowFits then
        panel:SetPoint("TOP", manager, "BOTTOM", 0, -gap - wimPanelHeight)
    else
        panel:SetPoint("BOTTOM", manager, "TOP", 0, gap)
    end
end

function PlaybackControl:BuildEditMode()
    if not HasEditMode() or self.editModeBuilt then return end
    self.editModeBuilt = true

    local ok, selection = pcall(CreateFrame, "Frame", nil, self.frame,
        "EditModeSystemSelectionTemplate")
    if not ok or not selection or not selection.ShowHighlighted then
        self.editModeBuilt = false
        return
    end
    self.selection = selection
    selection:SetAllPoints(self.frame)
    selection:SetFrameLevel(self.frame:GetFrameLevel() + 20)
    selection.system = { GetSystemName = function() return L.OPT_STYLE_NONE end }
    selection:RegisterForDrag("LeftButton")
    selection:SetScript("OnMouseDown", function()
        self:SelectInEditMode()
    end)
    selection:SetScript("OnDragStart", function()
        if InCombatLockdown and InCombatLockdown() then return end
        self.frame:StartMoving()
    end)
    selection:SetScript("OnDragStop", function()
        self.frame:StopMovingOrSizing()
        self:SaveLayout()
    end)
    selection:Hide()

    local manager = _G.EditModeManagerFrame
    local panel = CreateFrame("Frame", nil, UIParent)
    panel:SetFrameStrata("DIALOG")
    panel:SetFrameLevel(100)
    panel:SetSize(500, 2 * 10 + 3 * 32)
    panel:EnableMouse(true)
    panel:Hide()
    pcall(CreateFrame, "Frame", nil, panel, "DialogBorderTranslucentTemplate")
    self.managerPanel = panel
    self.savedChecks = {}

    for index, entry in ipairs(EDIT_OPTIONS) do
        local made, check = pcall(CreateFrame, "Frame", nil, panel,
            "EditModeManagerSettingCheckButtonTemplate")
        if made and check and check.SetCallback and check.SetControlChecked then
            local column = (index - 1) % 2
            local row = math.floor((index - 1) / 2)
            check:SetPoint("TOPLEFT", panel, "TOPLEFT", 20 + column * 240, -(10 + row * 32))
            if check.SetLabelText then check:SetLabelText(entry.label()) end
            check:SetCallback(function(isChecked, isUserInput)
                if not isUserInput then return end
                if entry.key == "enabled" then
                    SavedPlaybackConfig().Enabled = isChecked and true or false
                else
                    SavedButtons()[entry.key] = isChecked and true or false
                end
                self:Update()
            end)
            self.savedChecks[entry.key] = check
        end
    end

    manager:HookScript("OnShow", function() self:EnterEditMode() end)
    manager:HookScript("OnHide", function() self:LeaveEditMode() end)
    panel:SetScript("OnUpdate", function() DockPanel(panel) end)
end

function PlaybackControl:Initialize()
    if self.frame then return end

    local frame = CreateFrame("Frame", "SpokenPlaybackControlFrame", UIParent)
    self.frame = frame
    frame.spokenRound = true
    frame:SetSize(FRAME_SIZE, FRAME_SIZE)
    if not Addon:RestoreLayout("PlaybackControl", frame) then self:ResetLayout() end
    frame:SetMovable(true)
    frame:SetClampedToScreen(true)
    frame:SetUserPlaced(false)
    frame:SetFrameStrata(FrameConfig().FrameStrata or "HIGH")
    frame:EnableMouse(false)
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
    -- The narrator border artwork is a square atlas cell. Sample its top edge into small tiles
    -- and rotate those tiles around the controller; that keeps the same texture while making the
    -- border genuinely circular instead of displaying the atlas cell's four corners.
    self.rimSegments = {}
    local nativeBorder = NativeBorderInfo()
    local borderFile = nativeBorder and nativeBorder.file or BORDER_TEXTURE
    local u0, u1, v0, v1
    if nativeBorder then
        local width = nativeBorder.rightTexCoord - nativeBorder.leftTexCoord
        local height = nativeBorder.bottomTexCoord - nativeBorder.topTexCoord
        u0, u1 = nativeBorder.leftTexCoord + width * (160 / 416),
            nativeBorder.leftTexCoord + width * (208 / 416)
        v0, v1 = nativeBorder.topTexCoord, nativeBorder.topTexCoord + height * (64 / 416)
    else
        u0, u1, v0, v1 = BORDER_U0, BORDER_U1, BORDER_V0, BORDER_V1
    end
    for index = 1, BORDER_SEGMENTS do
        local rim = frame:CreateTexture(nil, "BORDER", nil, 0)
        rim:SetTexture(borderFile)
        rim:SetTexCoord(u0, u1, v0, v1)
        rim:SetSize(BORDER_TILE_SIZE, BORDER_TILE_SIZE)
        local angle = (index - 1) * (2 * math.pi / BORDER_SEGMENTS)
        rim:SetPoint("CENTER", frame, "CENTER", math.sin(angle) * BORDER_RADIUS,
            math.cos(angle) * BORDER_RADIUS)
        rim:SetRotation(-angle)
        Actions.TintWithRings(rim)
        rim:SetAlpha(1)
        self.rimSegments[index] = rim
    end
    self.rim = self.rimSegments[1]
    self:RefreshBackground()

    self.progressSegments = {}
    for index = 1, PROGRESS_SEGMENTS do
        local segment = frame:CreateTexture(nil, "OVERLAY", nil, -1)
        -- A status-bar atlas is rectangular and this client does not apply a radial mask to it;
        -- using it directly leaves its square backing visible. The high-resolution arc is the
        -- same narrator gold, without that artifact.
        segment:SetTexture(PROGRESS_TEXTURE)
        segment:SetAllPoints()
        local rotation = -(index - 1) * (2 * math.pi / PROGRESS_SEGMENTS)
        segment:SetRotation(rotation)
        segment:Hide()
        self.progressSegments[index] = segment
    end

    local function Current() return SoundQueue:GetCurrentSound() ~= nil end
    self.previous = Actions.PreviousButton(frame)
    self.stop = Actions.StopButton(frame, Current)
    Actions.SetPlayGlyph(self.stop, Actions.HeadState())
    self.skip = Actions.SkipButton(frame)
    self.stopall = Actions.EjectButton(frame)
    self.report = Actions.NewRound(frame, "report")
    self.report:SetSize(BUTTON_SIZE, BUTTON_SIZE)
    self.buttons = { self.previous, self.stop, self.skip, self.stopall, self.report }

    SetButtonSize(self.previous, BUTTON_SIZE)
    SetButtonSize(self.stop, CENTRE_SIZE)
    SetButtonSize(self.skip, BUTTON_SIZE)
    SetButtonSize(self.stopall, BUTTON_SIZE)
    Place(self.previous, "previous")
    Place(self.stop, "stop")
    Place(self.skip, "skip")
    Place(self.stopall, "stopall")
    Place(self.report, "report")

    self:RefreshReport(nil)
    self:BuildEditMode()
    Callbacks:Register("AUDIO_CHANGED", function() self:Update() end)
    Callbacks:Register("REPORT_SETTINGS_CHANGED", function() self:Update() end)
    frame:SetScript("OnUpdate", function(_, elapsed)
        self.progressPoll = (self.progressPoll or 0) + elapsed
        if self.progressPoll >= .05 then
            self.progressPoll = 0
            self:UpdateProgress()
        end
    end)
    self:RefreshConfig()
end

function PlaybackControl:RefreshConfig()
    if not self.frame then return end
    self.frame:SetFrameStrata(FrameConfig().FrameStrata or "HIGH")
    Actions.RefreshRings()
    self:RefreshBackground()
    self:RefreshProgress()
    self:Update()
end

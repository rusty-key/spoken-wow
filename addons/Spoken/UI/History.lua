setfenv(1, SpokenEnv)

-- A row runs the clip's own report action, so a module added later needs no change here.
-- Kept in memory only: saved clips would grow the saved variables by kilobytes a session.
-- LIMIT is per source: World Chatter in a city would otherwise push out the quest line.
History = { LIMIT = 20, entries = {} }
Spoken.History = History

local WIDTH, HEIGHT, ROW = 640, 420, 26
-- The title bar the portrait frame brings, and the hint under it where the frame has none.
local TOP = 62
local FALLBACK_TOP = 50
local BADGE = 16
local PAD = 10
-- Where the list starts across: clear of the portrait the portrait frame draws top left.
local PORTRAIT_CLEAR = 62
local ICON = [[Interface\AddOns\Spoken\Textures\MinimapButton]]

local frame, scroller, empty
local rows = {}

local GOLD, GREY, INK = "|cffffd100", "|cff8c8c8c", "|cffffffff"
local DIMMED = "|cff707070"

local function ReportAction(clip)
    for _, action in ipairs(clip.present and clip.present.actions or {}) do
        if action.id == "report" then return action end
    end
end

-- `dim` greys each part on its own: an inner colour code resets an outer one.
local function WordsFor(clip, dim)
    local speaker = Actions.Speaker(clip)
    local moment = clip.present and clip.present.moment
    local label = Actions.Label(clip)
    local parts = {}
    if speaker ~= "" then parts[#parts + 1] = (dim and DIMMED or GOLD) .. speaker .. "|r" end
    if moment then parts[#parts + 1] = GREY .. moment .. "|r" end
    if label ~= "" then parts[#parts + 1] = (dim and DIMMED or INK) .. label .. "|r" end
    if #parts == 0 then return GREY .. tostring(clip.key) .. "|r" end
    return table.concat(parts, "  ")
end

-- The buttons a clip's module offers here (present.historyActions), from the row's right edge
-- inwards. Returns the leftmost, which the words stop short of.
local function LayOutButtons(row, clip)
    local shown, leftmost = 0, nil
    local actions = clip.present and clip.present.historyActions or {}
    for index = #actions, 1, -1 do
        local action = actions[index]
        if not action.visible or action.visible(clip) then
            shown = shown + 1
            local button = row.buttons[shown]
            if not button then
                button = SpokenLayout.NewButton(row, "")
                Ellesmere:When(function(skin) skin.Button(button) end)
                button:SetScript("OnClick", function(self) self.action.onClick(self.clip) end)
                row.buttons[shown] = button
            end
            button.action, button.clip = action, clip
            button:SetText(action.label(clip))
            SpokenLayout.FitButton(button)
            button:ClearAllPoints()
            button:SetPoint("RIGHT", leftmost or row, leftmost and "LEFT" or "RIGHT", leftmost and -4 or -PAD, 0)
            button:Show()
            leftmost = button
        end
    end
    for index = shown + 1, #row.buttons do row.buttons[index]:Hide() end
    return leftmost
end

local function BadgeFor(clip)
    local bullet = clip.present and clip.present.bullet
    return bullet and Face.BadgeFor(bullet) or nil
end

local function Row(index)
    local row = rows[index]
    if row then return row end
    row = CreateFrame("Button", nil, scroller.child)
    row:SetHeight(ROW)
    row:SetPoint("TOPLEFT", scroller.child, "TOPLEFT", 0, -(index - 1) * ROW)
    row:SetPoint("TOPRIGHT", scroller.child, "TOPRIGHT", 0, -(index - 1) * ROW)
    local glow = row:CreateTexture(nil, "BACKGROUND")
    glow:SetTexture([[Interface\QuestFrame\UI-QuestTitleHighlight]])
    glow:SetBlendMode("ADD")
    glow:SetAllPoints(row)
    glow:Hide()
    row.glow = glow

    row.buttons = {}
    row.badge = row:CreateTexture(nil, "ARTWORK")
    row.badge:SetPoint("LEFT", row, "LEFT", PAD, 0)
    row.badge:SetSize(BADGE, BADGE)
    row.badge:Hide()

    row.label = row:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
    row.label:SetJustifyH("LEFT")
    if row.label.SetWordWrap then row.label:SetWordWrap(false) end

    row:SetScript("OnClick", function(self)
        if self.report and self.report.onClick then self.report.onClick(self.clip) end
    end)
    row:SetScript("OnEnter", function(self)
        if not self.report then return end
        self.glow:Show()
        if GameTooltip then
            GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
            GameTooltip:SetText(L.HISTORY_HINT)
            GameTooltip:Show()
        end
    end)
    row:SetScript("OnLeave", function(self)
        self.glow:Hide()
        if GameTooltip and GameTooltip:GetOwner() == self then GameTooltip_Hide() end
    end)
    rows[index] = row
    return row
end

local function Fill()
    local entries = History.entries
    for index, clip in ipairs(entries) do
        local row = Row(index)
        row.clip, row.report = clip, ReportAction(clip)
        local badge = BadgeFor(clip)
        row.badge:SetTexture(badge)
        row.badge:SetShown(badge ~= nil)
        row.label:ClearAllPoints()
        row.label:SetPoint("LEFT", row, "LEFT", PAD + (badge and BADGE + 8 or 0), 0)
        local button = LayOutButtons(row, clip)
        row.label:SetPoint("RIGHT", button or row, button and "LEFT" or "RIGHT", -PAD, 0)
        row.label:SetText(WordsFor(clip, not row.report))
        row:Show()
    end
    for index = #entries + 1, #rows do rows[index]:Hide() end
    empty:SetShown(#entries == 0)
    scroller:SetContentHeight(math.max(1, #entries * ROW))
end

-- A plain dialog box on clients without PortraitFrameTemplate.
local function NewWindow()
    local made, frame_ = pcall(CreateFrame, "Frame", "SpokenHistoryFrame", UIParent, "PortraitFrameTemplate")
    local templated = made and frame_ and frame_.SetTitle
    if templated then
        frame_.SetTitle(frame_, L.OPT_HISTORY)
        if frame_.SetPortraitToAsset then frame_:SetPortraitToAsset(ICON) end
        return frame_, true
    end
    frame_ = CreateFrame("Frame", "SpokenHistoryFrame", UIParent, "BackdropTemplate")
    if frame_.SetBackdrop then
        frame_:SetBackdrop({
            bgFile = "Interface\\DialogFrame\\UI-DialogBox-Background-Dark",
            edgeFile = "Interface\\DialogFrame\\UI-DialogBox-Border",
            tile = true, tileSize = 32, edgeSize = 32,
            insets = { left = 11, right = 12, top = 12, bottom = 11 },
        })
    end
    local title = frame_:CreateFontString(nil, "ARTWORK", "GameFontNormal")
    title:SetPoint("TOP", frame_, "TOP", 0, -16)
    title:SetText(L.OPT_HISTORY)
    return frame_, false
end

local function Build()
    local templated
    frame, templated = NewWindow()
    frame:SetSize(WIDTH, HEIGHT)
    frame:SetPoint("CENTER")
    frame:SetFrameStrata("DIALOG")
    frame:SetToplevel(true)
    frame:EnableMouse(true)
    frame:SetMovable(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    frame:SetClampedToScreen(true)
    if UISpecialFrames then table.insert(UISpecialFrames, "SpokenHistoryFrame") end

    -- The portrait frame brings its close button; the plain box has none.
    local close = frame.CloseButton
    if type(close) ~= "table" then
        close = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
        close:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -8, -8)
    end
    close:SetScript("OnClick", function() frame:Hide() end)
    SpokenLayout.FollowController(frame, close)
    Ellesmere:When(function(skin)
        if not templated then skin.Shell(frame, { noTopBar = true }) end
        skin.CloseButton(close)
    end)

    local top = templated and TOP or FALLBACK_TOP
    local left = templated and PORTRAIT_CLEAR or 20
    local hint = frame:CreateFontString(nil, "ARTWORK", "GameFontDisableSmall")
    hint:SetPoint("LEFT", frame, "TOPLEFT", left, -(top - 23))
    hint:SetText(L.HISTORY_HINT)

    local link = History.link
    if link then
        local button = SpokenLayout.NewButton(frame, link.label)
        SpokenLayout.FitButton(button)
        -- Clear of the plain box's close button, which reaches down to this row.
        button:SetPoint("TOPRIGHT", frame, "TOPRIGHT", templated and -14 or -44, -(top - 34))
        button:SetScript("OnClick", function()
            link.onClick()
            -- This window would cover the settings. In combat they stay shut, so it stays.
            if not (InCombatLockdown and InCombatLockdown()) then frame:Hide() end
        end)
        Ellesmere:When(function(skin) skin.Button(button) end)
        hint:SetPoint("RIGHT", button, "LEFT", -PAD, 0)
        hint:SetJustifyH("LEFT")
        if hint.SetWordWrap then hint:SetWordWrap(false) end
        History.linkButton = button
    end

    local divider = frame:CreateTexture(nil, "ARTWORK")
    divider:SetTexture([[Interface\Common\UI-TooltipDivider-Transparent]])
    divider:SetHeight(8)
    divider:SetPoint("TOPLEFT", frame, "TOPLEFT", left - 6, -(top - 8))
    divider:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -18, -(top - 8))

    -- The scroller fills its parent to the edge, so on the window itself its rows and bar draw
    -- over the border.
    local body = CreateFrame("Frame", nil, frame)
    body:SetPoint("TOPLEFT", frame, "TOPLEFT", 12, -top)
    body:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", -12, 12)
    scroller = SpokenLayout.Scroll(body)

    empty = frame:CreateFontString(nil, "ARTWORK", "GameFontDisable")
    empty:SetPoint("TOP", scroller.frame, "TOP", 0, -24)
    empty:SetText(L.HISTORY_EMPTY)
    empty:Hide()

    frame:Hide()
    History.frame, History.rows, History.empty, History.scroller = frame, rows, empty, scroller
end

function History:Show()
    if not frame then Build() end
    Fill()
    frame:Show()
end

function History:Refresh()
    if frame and frame:IsShown() then Fill() end
end

-- Resume, Previous Line and Replay start a listed line again; it moves up rather than repeating.
Callbacks:Register("CLIP_STARTED", function(clip)
    if type(clip) ~= "table" then return end
    local entries = History.entries
    local kept = 0
    for index = #entries, 1, -1 do
        local other = entries[index]
        if other == clip then
            table.remove(entries, index)
        elseif other.source == clip.source then
            kept = kept + 1
        end
    end
    table.insert(entries, 1, clip)
    for index = #entries, 2, -1 do
        if kept < History.LIMIT then break end
        if entries[index].source == clip.source then
            table.remove(entries, index)
            kept = kept - 1
        end
    end
    History:Refresh()
end)

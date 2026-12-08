setfenv(1, SpokenEnv)

-- The lines this session has played, newest first, each one ready to report. A player who hears
-- a bad line opens this and clicks it, and the module that queued the line copies its own report
-- address -- the same address its Report button copies, with the same context. Nothing here knows
-- what a quest, a place, a book or a boss is: the clip's own report action does the work, so a
-- module added later needs no change here.
--
-- Kept in memory only. A clip carries its portrait, its timings and its path, so saving them
-- would grow the saved variables file by kilobytes a session to answer a question about a line
-- the player heard minutes ago.
-- LIMIT is per source: in a city World Chatter starts a line every few seconds, and one shared
-- limit would push out the quest line the player opened this to report.
History = { LIMIT = 20, entries = {} }
Spoken.History = History

local WIDTH, HEIGHT, ROW = 480, 420, 26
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

-- The game's gold for a name, the grey a moment is said in, and the ink a title is.
local GOLD, GREY, INK = "|cffffd100", "|cff8c8c8c", "|cffffffff"
local DIMMED = "|cff707070"

--- The report action the line's module put beside it, or nil for one with no report page.
local function ReportAction(clip)
    local actions = clip and clip.present and clip.present.actions
    for _, action in ipairs(actions or {}) do
        if action.id == "report" then return action end
    end
end

-- Where a moment's own words live: the module registers them beside the line's bullet, which is
-- the one thing its clips already carry that says which moment they are. A quest is offered,
-- turned in and asked about in three different texts under one title, and a list of titles would
-- show the same line three times.
local function MomentName(clip)
    local present = clip and clip.present
    local bullet = present and present.bullet
    local entry = bullet and Spoken.GetBullet and Spoken:GetBullet(bullet)
    return entry and entry.moment
end

--- What a row says, in one line of coloured words: who speaks, which moment it is, and what it is.
--- A line with none of the three says its key rather than nothing at all. `dim`, for a line with
--- no report page, greys every part rather than the line: an inner colour code resets an outer one.
local function WordsFor(clip, dim)
    local speaker = Actions.Speaker(clip)
    local moment = MomentName(clip)
    local label = Actions.Label(clip) or ""
    local parts = {}
    if speaker ~= "" then parts[#parts + 1] = (dim or GOLD) .. speaker .. "|r" end
    if moment then parts[#parts + 1] = GREY .. moment .. "|r" end
    if label ~= "" then parts[#parts + 1] = (dim or INK) .. label .. "|r" end
    if #parts == 0 then return GREY .. tostring(clip.key) .. "|r" end
    return table.concat(parts, "  ")
end

--- The badge a line is drawn with, where its module gave it one: the quest moment's own, a book's
--- or a place's, and nothing for a line with no bullet.
local function BadgeFor(clip)
    local bullet = clip and clip.present and clip.present.bullet
    return bullet and Face.BadgeFor(bullet) or nil
end

local function Row(index)
    local row = rows[index]
    if row then return row end
    row = CreateFrame("Button", nil, scroller.child)
    row:SetHeight(ROW)
    -- The game's own row highlight, under the words as the quest log draws it.
    local glow = row:CreateTexture(nil, "BACKGROUND")
    glow:SetTexture([[Interface\QuestFrame\UI-QuestTitleHighlight]])
    glow:SetBlendMode("ADD")
    glow:SetAllPoints(row)
    glow:Hide()
    row.glow = glow

    row.badge = row:CreateTexture(nil, "ARTWORK")
    row.badge:SetPoint("LEFT", row, "LEFT", PAD, 0)
    row.badge:SetSize(BADGE, BADGE)
    row.badge:Hide()

    row.label = row:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
    row.label:SetPoint("LEFT", row, "LEFT", PAD + BADGE + 8, 0)
    row.label:SetPoint("RIGHT", row, "RIGHT", -PAD, 0)
    row.label:SetJustifyH("LEFT")
    if row.label.SetWordWrap then row.label:SetWordWrap(false) end

    row:SetScript("OnClick", function(self)
        local entry = self.entry
        local action = self.canReport and entry and ReportAction(entry.clip)
        if action and action.onClick then action.onClick(entry.clip) end
    end)
    row:SetScript("OnEnter", function(self)
        if not self.canReport then return end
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

--- Draw the list: one row a line, newest first, the rest hidden.
local function Fill()
    if not frame then return end
    local entries = History.entries
    local y = 0
    for index, entry in ipairs(entries) do
        local clip = entry.clip
        local row = Row(index)
        row.entry = entry
        row.canReport = ReportAction(clip) ~= nil
        local badge = BadgeFor(clip)
        row.badge:SetTexture(badge)
        row.badge:SetShown(badge ~= nil)
        row.label:ClearAllPoints()
        row.label:SetPoint("LEFT", row, "LEFT", PAD + (badge and BADGE + 8 or 0), 0)
        row.label:SetPoint("RIGHT", row, "RIGHT", -PAD, 0)
        row.label:SetText(WordsFor(clip, row.canReport and nil or DIMMED))
        row:ClearAllPoints()
        row:SetPoint("TOPLEFT", scroller.child, "TOPLEFT", 0, -y)
        row:SetPoint("TOPRIGHT", scroller.child, "TOPRIGHT", 0, -y)
        row:Show()
        y = y + ROW
    end
    for index = #entries + 1, #rows do rows[index]:Hide() end
    empty:SetShown(#entries == 0)
    scroller:SetContentHeight(math.max(1, y))
end

-- The game's portrait frame where the client has it -- the border, title bar and close button
-- Azeroth's Compendium and the Small Window wear -- and a plain dialog box where it has not.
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

    -- Under the title bar the portrait frame brings, or under the dialog box's own title.
    local top = templated and TOP or FALLBACK_TOP
    local left = templated and PORTRAIT_CLEAR or 20
    local hint = frame:CreateFontString(nil, "ARTWORK", "GameFontDisableSmall")
    hint:SetPoint("TOPLEFT", frame, "TOPLEFT", left, -(top - 18))
    hint:SetText(L.HISTORY_HINT)

    -- The rule between the hint and the lines, as a page's title has one.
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

--- Open the list, drawn as it stands now.
function History:Show()
    if not frame then Build() end
    Fill()
    frame:Show()
end

--- A line started speaking: kept as the newest. A line heard again, by a resume, Previous Line or
--- Replay, moves to the top rather than being listed twice.
Callbacks:Register("CLIP_STARTED", function(clip)
    if type(clip) ~= "table" then return end
    local entries = History.entries
    local kept = 0
    for index = #entries, 1, -1 do
        local other = entries[index].clip
        if other == clip then
            table.remove(entries, index)
        elseif other.source == clip.source then
            kept = kept + 1
        end
    end
    table.insert(entries, 1, { clip = clip })
    for index = #entries, 2, -1 do
        if kept < History.LIMIT then break end
        if entries[index].clip.source == clip.source then
            table.remove(entries, index)
            kept = kept - 1
        end
    end
    if frame and frame:IsShown() then Fill() end
end)

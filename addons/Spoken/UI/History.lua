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
History = { LIMIT = 20, entries = {} }
Spoken.History = History

local WIDTH, HEIGHT, ROW = 440, 400, 24
local TOP = 56

local frame, scroller, empty
local rows = {}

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

--- What a row says: who speaks the line, what it is, and which moment of it where the module
--- names one.
local function TextFor(clip)
    local label = Actions.Label(clip) or ""
    local moment = MomentName(clip)
    if moment then
        label = moment .. (label ~= "" and (": " .. label) or "")
    end
    local speaker = Actions.Speaker(clip)
    return speaker ~= "" and format("%s · %s", speaker, label) or label
end

local function Row(index)
    local row = rows[index]
    if row then return row end
    row = CreateFrame("Button", nil, scroller.child)
    row:SetHeight(ROW)
    row.label = row:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
    row.label:SetPoint("LEFT", row, "LEFT", 8, 0)
    row.label:SetPoint("RIGHT", row, "RIGHT", -8, 0)
    row.label:SetJustifyH("LEFT")
    if row.label.SetWordWrap then row.label:SetWordWrap(false) end
    row:SetScript("OnClick", function(self)
        local entry = self.entry
        local action = self.canReport and entry and ReportAction(entry.clip)
        if action and action.onClick then action.onClick(entry.clip) end
    end)
    row:SetScript("OnEnter", function(self)
        if self.canReport then self.label:SetTextColor(1, 1, 1) end
    end)
    row:SetScript("OnLeave", function(self)
        self.label:SetTextColor(self.canReport and 0.9 or 0.4, self.canReport and 0.82 or 0.4,
            self.canReport and 0.6 or 0.4)
    end)
    rows[index] = row
    return row
end

--- Draw the list: one row a line, newest first, the rest hidden. A row reports whatever the
--- line's module put a Report on, whatever Hide Report Buttons says: this window is the player
--- asking for report addresses, not a button on a line they are reading.
local function Fill()
    if not frame then return end
    local entries = History.entries
    local y = 0
    for index, entry in ipairs(entries) do
        local clip = entry.clip
        local row = Row(index)
        row.entry = entry
        row.canReport = ReportAction(clip) ~= nil
        row.label:SetText(TextFor(clip))
        row.label:SetTextColor(row.canReport and 0.9 or 0.4, row.canReport and 0.82 or 0.4,
            row.canReport and 0.6 or 0.4)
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

local function Build()
    frame = CreateFrame("Frame", "SpokenHistoryFrame", UIParent, "BackdropTemplate")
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
    -- The dialog art the copy box and the Places lore window wear, so the three read as one addon.
    if frame.SetBackdrop then
        frame:SetBackdrop({
            bgFile = "Interface\\DialogFrame\\UI-DialogBox-Background-Dark",
            edgeFile = "Interface\\DialogFrame\\UI-DialogBox-Border",
            tile = true, tileSize = 32, edgeSize = 32,
            insets = { left = 11, right = 12, top = 12, bottom = 11 },
        })
    end

    local title = frame:CreateFontString(nil, "ARTWORK", "GameFontNormal")
    title:SetPoint("TOP", frame, "TOP", 0, -16)
    title:SetText(L.OPT_HISTORY)

    local hint = frame:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
    hint:SetPoint("TOPLEFT", frame, "TOPLEFT", 20, -34)
    hint:SetText(L.HISTORY_HINT)

    local close = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
    close:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -8, -8)
    close:SetScript("OnClick", function() frame:Hide() end)
    SpokenLayout.FollowController(frame, close)

    scroller = SpokenLayout.Scroll(frame)
    scroller:SetTop(TOP)

    empty = frame:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
    empty:SetPoint("LEFT", scroller.frame, "LEFT", 8, 0)
    empty:SetText(L.HISTORY_EMPTY)
    empty:Hide()

    frame:Hide()
    History.frame, History.rows, History.empty = frame, rows, empty
end

--- Open the list, drawn as it stands now.
function History:Show()
    if not frame then Build() end
    Fill()
    frame:Show()
end

--- A line started speaking: kept as the newest, unless it is the line already at the top, which
--- a pause and resume announces again.
Callbacks:Register("CLIP_STARTED", function(clip)
    if type(clip) ~= "table" then return end
    local entries = History.entries
    if entries[1] and entries[1].clip == clip then return end
    table.insert(entries, 1, { clip = clip, at = GetTime() })
    while #entries > History.LIMIT do table.remove(entries) end
    if frame and frame:IsShown() then Fill() end
end)

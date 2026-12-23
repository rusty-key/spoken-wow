setfenv(1, VoiceOver)

-- The Muted NPCs and Lines section, on both the Gossip and the World Chatter page: one mute covers
-- both parts, and a muted NPC never plays on its own again, so this is where it is unmuted.

MutedList = {}

local ROW = 26

local function Entries()
    local entries = {}
    local function Collect(list, unmute, done)
        local first = #entries + 1
        for key, name in pairs(list) do
            table.insert(entries, { key = key, name = name, unmute = unmute, done = done, group = first })
        end
    end
    Collect(Addon:MutedNPCs(), Addon.SetNPCMutedKey, L.UNMUTE_NPC_DONE)
    Collect(Addon:MutedLines(), Addon.SetLineMutedKey, L.UNMUTE_LINE_DONE)
    table.sort(entries, function(a, b)
        if a.group ~= b.group then return a.group < b.group end
        return a.name < b.name
    end)
    return entries
end

local function AnyMuted()
    return next(Addon:MutedNPCs()) ~= nil or next(Addon:MutedLines()) ~= nil
end

--- Adds the section to a page. Returns what redraws the page and fits its scrolling to the list.
function MutedList:Add(layout, content, scroller)
    local function Redraw()
        layout:Refresh()
        scroller:SetContentHeight(layout:Height() + 40)
    end

    layout:Section(L.OPT_MUTED_NPCS)
    layout:Dropdown(L.OPT_MUTES_APPLY, nil, { "character", "account" },
        function() return Addon:SharesMutes() and "account" or "character" end,
        function(value) Addon:SetSharesMutes(value == "account") end,
        Redraw,
        function(value) return value == "account" and L.OPT_MUTES_ACCOUNT or L.OPT_MUTES_CHARACTER end)
    layout:ShowWhen(layout:Note(L.OPT_NO_MUTED_NPCS, nil, 34), function() return not AnyMuted() end)

    local list = CreateFrame("Frame", nil, content)
    local rows = {}
    local function Fill()
        local muted = Entries()
        for i, entry in ipairs(muted) do
            local row = rows[i]
            if not row then
                row = CreateFrame("Frame", nil, list)
                row:SetHeight(ROW)
                -- TOPRIGHT, not RIGHT: RIGHT with a top and a height leaves no rect to draw.
                local y = -(i - 1) * ROW
                row:SetPoint("TOPLEFT", list, "TOPLEFT", SpokenLayout.LABEL_X, y)
                row:SetPoint("TOPRIGHT", list, "TOPRIGHT", 0, y)
                row.unmute = SpokenLayout.NewButton(row, L.OPT_UNMUTE_NPC)
                SpokenLayout.FitButton(row.unmute)
                row.unmute:SetPoint("RIGHT", row, "RIGHT", 0, 0)
                row.label = row:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
                row.label:SetPoint("LEFT", row, "LEFT", 0, 0)
                row.label:SetPoint("RIGHT", row.unmute, "LEFT", -8, 0)
                row.label:SetJustifyH("LEFT")
                if row.label.SetWordWrap then row.label:SetWordWrap(false) end
                if row.label.SetMaxLines then row.label:SetMaxLines(1) end
                row.unmute:SetScript("OnClick", function(self)
                    local chosen = self.entry
                    chosen.unmute(Addon, chosen.key, nil, false)
                    Addon:MuteSay(format(chosen.done, chosen.name))
                    Redraw()
                end)
                rows[i] = row
            end
            row.label:SetText(entry.name)
            row.unmute.entry = entry
            row:Show()
        end
        for i = #muted + 1, #rows do rows[i]:Hide() end
        list.count = #muted
    end
    layout:Custom(list, ROW, function(width) list:SetWidth(width - 40) end)
    list.layoutRow.measure = function() return math.max(1, list.count or 0) * ROW end
    layout:ShowWhen(list, AnyMuted)
    layout:OnRefresh(Fill)

    layout:ShowWhen(layout:Button(L.OPT_FORGET_MUTED_NPCS, 200, function()
        Addon:ForgetMutes()
        Addon:MuteSay(L.OPT_FORGET_MUTED_NPCS_DONE)
        Redraw()
    end), AnyMuted)
    return Redraw
end

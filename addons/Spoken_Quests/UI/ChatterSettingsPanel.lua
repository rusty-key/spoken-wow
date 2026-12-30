setfenv(1, VoiceOver)

-- World Chatter's settings page: its switch, a note, how often a line plays, and what the player muted.

ChatterSettingsPanel = {}

-- The game's settings list sets its rows 25 in from the canvas's left.
local INDENT = 25
local ICON = [[Interface\Icons\UI_Chat]]
local panel

function ChatterSettingsPanel:Setup()
    if panel then
        return
    end
    panel = CreateFrame("Frame", "SpokenChatterOptionsPanel", UIParent)
    panel.name = "Spoken World Chatter"
    local W = Spoken:Words()

    local scroller = SpokenLayout.Scroll(panel)
    local content = scroller.child

    local layout = SpokenLayout.New(content, INDENT, -16)
    panel.layout = layout
    local refresh = function() layout:Refresh() end

    layout:Intro(ICON, L.OPT_CHATTER_PAGE_TITLE)
    layout:Checkbox(W.MODULE_SWITCH, nil, function() return Addon:IsPartOn("chatter") end,
        function(value) Spoken:SetPartOn("chatter", value) end, refresh)
    layout:Note(L.OPT_CHATTER_NOTE)
    local once = layout:Checkbox(L.OPT_CHATTER_ONCE_SESSION, nil,
        function() return Addon.db.profile.Audio.ChatterOncePerSession end,
        function(value) Addon.db.profile.Audio.ChatterOncePerSession = value end)
    layout:Requires(once, function() return Addon:IsPartOn("chatter") end, W.REASON_PART_OFF)
    local Redraw = MutedList:Add(layout, content, scroller)

    content:SetScript("OnShow", Redraw)
    -- Switched on or off from Spoken's page while this one was hidden: drawn again for it.
    Spoken:RegisterCallback("PART_SWITCHED", function(part) if part == "chatter" then layout:Refresh() end end)

    panel.content = content

    Redraw()
    self.page = Spoken:AddSettingsPage(panel, L.OPT_CHATTER_PAGE_TITLE, 5.5, layout, scroller)
    self.panel = panel
end

function ChatterSettingsPanel:Open()
    -- Nested under Spoken's entry: Spoken opens this page.
    return self.page ~= nil and self.page.Open() and true or false
end

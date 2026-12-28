-- The settings layout Spoken's page and every module's build with: the global SpokenLayout.
--
-- Deliberately idiom-free: no setfenv, no addon table, no localisation. Every label and
-- every accessor is passed in, so the same file suits an addon that runs in a private
-- environment and one that does not.
--
-- A page is a list of items -- its header, its sections, and the rows in them -- recorded as
-- they are built and placed by Reflow, top to bottom. Placing them all in one pass is what lets
-- a row be hidden (ShowWhen) and everything under it close up, rather than leaving a hole.

local format = string.format

local function Count(list)
    local n = 0
    for _ in ipairs(list) do
        n = n + 1
    end
    return n
end

-- One rhythm, kept here rather than at the call sites: the game's own settings list's, read from
-- its code (Blizzard_Settings_Shared: SettingsListTemplate, SettingsListSectionHeaderTemplate,
-- SettingsListElementTemplate and SettingsListElementMixin, the control mixins; wow-ui-source,
-- forever branch). A row is 26 tall and 9 from the next; its label starts 37 in, in the game's
-- gold; its control starts just left of the row's middle, the label stopping 85 short of it.
local ROW_HEIGHT = 26         -- SettingsListElementTemplate: 280 x 26
local ROW_GAP = 9             -- SettingsListMixin: the list view's spacing
local BUTTON_ROW = 26
local SECTION_HEIGHT = 45     -- SettingsListSectionHeaderTemplate
local SECTION_TITLE_X = 7     -- ...its title, GameFontHighlightLarge, at 7, -16
local SECTION_TITLE_Y = 16
local HEADER_HEIGHT = 50      -- SettingsListTemplate's Header: title at 7, -22, divider at -50
local HEADER_PAD = 10         -- the list's verticalPad under it
local LABEL_X = 37            -- SettingsListElementMixin: Text at indent + 37...
local LABEL_END = 85          -- ...to 85 short of the row's middle
local INDENT_STEP = 15        -- indentSize, and a child option's label is GameFontNormalSmall
local CONTROL_X = -80         -- a checkbox or a slider starts 80 left of the middle
local DROPDOWN_X = -48        -- a dropdown with its steppers, 48
local CHECKBOX_W, CHECKBOX_H = 30, 29   -- SettingsCheckboxTemplate
local SLIDER_WIDTH = 250      -- SettingsSliderControlMixin
local DROPDOWN_WIDTH = 220    -- SettingsDropdownControlMixin
local BUTTON_WIDTH = 200      -- SettingButtonControlTemplate
local BUTTON_HEIGHT = 22      -- UIPanelButtonTemplate
local BUTTON_GAP = 10         -- between buttons set side by side on one row
local DEFAULTS_WIDTH = 96     -- the header's Defaults button: 96 x 22, at -36, -16
local DIMMED = 0.5            -- how far a control that does nothing right now is faded
local PAGE_WIDTH = 420        -- the narrowest a page lays out at
local MAX_WIDTH = 2000
local RIGHT_MARGIN = 10       -- room for the scroll bar
local LABEL_PADDING = 24      -- room a button's end caps take either side of its label
local BOX_MARGIN = 0          -- the rows' own edges: frames a page draws itself line up with them
-- Every box on a page -- a list -- spans the same: from where a section's title starts to
-- BOX_RIGHT short of the rows' right edge. A layout can set its own (`boxLeft`, `boxRight`): the
-- welcome window's lists span its width.
local BOX_LEFT = SECTION_TITLE_X
local BOX_RIGHT = 14
local DIVIDER_GAP = 16        -- either side of a divider between a group's sections
local DIVIDER_COLOR = { 0.55, 0.40, 0.24 }  -- ...a thin line in the bronze of the lists' frame,
local DIVIDER_ALPHA = 0.5     -- ...faint
local SUBTITLE_HEIGHT = 14    -- a group's section title: GameFontHighlight, at the rows' labels,
local SUBTITLE_GAP = 8        -- ...the divider 8 after it, through its middle,
local SUBTITLE_BELOW = 10     -- ...and its rows 10 under it
local GOLD = { 1, 0.82, 0 }      -- NORMAL_FONT_COLOR: a setting's name
local WHITE = { 1, 1, 1 }        -- HIGHLIGHT_FONT_COLOR: a page's and a section's title
local GREY = { 0.5, 0.5, 0.5 }   -- GameFontDisable: a setting greyed out

local Layout = {}
Layout.__index = Layout

--- Widen a button to its label, never below `width`. The widths the panels ask for were
--- sized to the English labels, and a translation can run half as long again; a button
--- only ever grows rightward from its row's left edge, into the panel's empty side.
local function FitToLabel(button, width)
    local textWidth = button:GetTextWidth() or 0
    button:SetWidth(math.max(width, textWidth + LABEL_PADDING))
end

--- Render a slider's value. Passed to Slider; the default reads it as a percentage.
function Layout.Percent(value) return format("%d%%", value * 100) end
function Layout.Seconds(value) return format("%.1fs", value) end
function Layout.Number(value) return format("%d", math.floor(value + 0.5)) end

-- The tooltip a row shows anywhere along it: what it is, what it does, and -- greyed out --
-- why, under that. A control that does nothing, with no word on what would make it work,
-- reads as broken. A row with nothing to say beyond its label shows only the band: a tooltip
-- that repeats the label is noise.
local function ShowTip(frame, title, body)
    local band = frame.layoutBand or (frame.layoutHit and frame.layoutHit.layoutBand)
    if band then band:Show() end
    local reason = frame.layoutReason or (frame.layoutControl and frame.layoutControl.layoutReason)
    if not body and not reason and not frame.layoutHint then return end
    GameTooltip:SetOwner(frame, "ANCHOR_RIGHT")
    if title then
        GameTooltip:SetText(title)
    elseif body then
        GameTooltip:SetText(body, 1, 1, 1, 1, true)
    end
    if title and body then
        GameTooltip:AddLine(body, 1, 1, 1, true)
    end
    if reason then
        GameTooltip:AddLine(reason, 1, 0.5, 0.25, true)
    end
    -- What a click on it will do, for an option with no control of its own to say so.
    if frame.layoutHint then
        GameTooltip:AddLine(frame.layoutHint, 0.6, 0.6, 0.6, true)
    end
    GameTooltip:Show()
end

local function HideTip(frame)
    local band = frame.layoutBand or (frame.layoutHit and frame.layoutHit.layoutBand)
    if band then band:Hide() end
    GameTooltip:Hide()
end

local function Script(frame, script, fn)
    frame:SetScript(script, fn)
end

local function Hook(frame, script, fn)
    frame:HookScript(script, fn)
end

-- Run `fn` after whatever `frame` already does on `script`, so a button's own hover face and a
-- row's tooltip can share one OnEnter.
local function Chain(frame, script, fn)
    local before = frame.GetScript and frame:GetScript(script)
    if before then
        Script(frame, script, function(...) before(...); fn(...) end)
    else
        Script(frame, script, fn)
    end
end

local function Tooltip(frame, title, body)
    -- A disabled button fires no OnEnter unless told to, and the reason is for exactly then.
    if frame.SetMotionScriptsWhileDisabled then
        frame:SetMotionScriptsWhileDisabled(true)
    end
    Chain(frame, "OnEnter", function(self) ShowTip(self, title, body) end)
    Chain(frame, "OnLeave", function(self) HideTip(self) end)
end

-- A flat rectangle in the page's own layers: a colour, not a texture file.
local function Flat(parent, layer, r, g, b, a)
    local texture = parent:CreateTexture(nil, layer)
    if texture.SetColorTexture then
        texture:SetColorTexture(r, g, b, a)
    else
        texture:SetTexture(r, g, b, a)
    end
    return texture
end

--------------------------------------------------------------------------------
-- The game's own art
--------------------------------------------------------------------------------
--
-- Every control is the game's own, as its settings draw them: the minimal checkbox, the slider
-- with steppers, the dropdown with steppers, the red panel button. A client without one of them
-- gets the classic template in its place.

local function HasAtlas(name)
    return C_Texture and C_Texture.GetAtlasInfo and C_Texture.GetAtlasInfo(name) ~= nil or false
end

-- A texture on `frame` painted with `atlas` at its own size, or nil where the client has not got it.
local function AtlasTexture(frame, layer, atlas, useAtlasSize)
    if not HasAtlas(atlas) then return nil end
    local texture = frame:CreateTexture(nil, layer)
    texture:SetAtlas(atlas, useAtlasSize)
    texture.layoutAtlas = atlas
    return texture
end

Layout.AtlasTexture = AtlasTexture

--- `size` in whole screen pixels, as `frame` is drawn: the interface scale cuts a plain 1 into a pixel
--- and a bit, which draws a line one pixel wide here and two there, and an icon with a ragged edge.
--- `least` is the fewest pixels it may be (1 for a size, 0 for a place).
function Layout.Pixels(frame, size, least)
    if PixelUtil and PixelUtil.GetNearestPixelSize then
        return PixelUtil.GetNearestPixelSize(size, frame:GetEffectiveScale(), least or 1)
    end
    return size
end
Layout.HEADER_HEIGHT = HEADER_HEIGHT

-- The settings' own sounds: the checkbox's on and off, as the game's settings play them.
local function Sound(name)
    local kit = SOUNDKIT and SOUNDKIT[name]
    if kit and PlaySound then PlaySound(kit) end
end
local CLICK, ON, OFF, TICK = "IG_MAINMENU_OPTION_CHECKBOX_ON", "IG_MAINMENU_OPTION_CHECKBOX_ON",
    "IG_MAINMENU_OPTION_CHECKBOX_OFF", "U_CHAT_SCROLL_BUTTON"
Layout.Sound = Sound

Layout.BOX_MARGIN, Layout.RIGHT_MARGIN = BOX_MARGIN, RIGHT_MARGIN

-- Put a region at x, y from the page's top left, whatever it was anchored to before.
local function Put(region, parent, x, y)
    region:ClearAllPoints()
    region:SetPoint("TOPLEFT", parent, "TOPLEFT", x, y)
end

--- A panel's rows, top-anchored and running downward from `top`.
function Layout.New(parent, x, top)
    local layout = setmetatable({ parent = parent, x = x, left = x, top = top, y = top, empty = true,
        entries = {}, dependent = {}, items = {}, lines = 0 }, Layout)
    -- The settings canvas has no width until the window lays it out, and a player can make
    -- the window wider: lay the page out again whenever its width changes.
    if parent.HookScript then
        Hook(parent, "OnSizeChanged", function()
            if layout.flowedWidth and layout.flowedWidth ~= layout:Width() then
                layout:Reflow()
                if layout.onResize then layout.onResize(layout.top - layout.y) end
            end
        end)
    end
    return layout
end

--- Where a box's edges are, left and right, on this page: every box spans the same.
function Layout:BoxSpan()
    local left = self.left - BOX_MARGIN + (self.boxLeft or BOX_LEFT)
    local right = self.left + self:Width() + BOX_MARGIN - (self.boxRight or BOX_RIGHT)
    return left, right
end

--- How wide the page's rows run: the canvas's width less its margins, never narrower than
--- the page was designed at, nor so wide that a row is hard to read across.
function Layout:Width()
    local available = self.parent.GetWidth and self.parent:GetWidth() or 0
    -- The page's width, kept between its narrowest and widest; inside a group's box, less its
    -- padding on both sides (self.left has moved in by one of them).
    local inset = self.inset or 0
    local width = (available or 0) - (self.left - inset) - RIGHT_MARGIN
    if width < PAGE_WIDTH then width = PAGE_WIDTH end
    if width > MAX_WIDTH then width = MAX_WIDTH end
    return math.floor(width) - inset * 2
end

--- Remember a row for search: what it is called, what its tooltip says, and where it sits.
--- Every control below indexes itself, so a page is searchable by being built.
function Layout:Index(frame, label, tooltip)
    table.insert(self.entries, { frame = frame, label = label, tooltip = tooltip,
        section = self.section })
    return frame
end

-- The middle of a row, which the game's settings place every control against.
function Layout:Middle()
    return self.left + math.floor(self:Width() / 2)
end

-- Where a control starts, whatever the indent of its label: 80 left of the row's middle, as the
-- game's checkboxes and sliders do, so every control on a page starts in one column.
function Layout:Column()
    return self:Middle() + CONTROL_X
end

--- Step the following rows in, for options that qualify the one above them, and back out.
--- Only the label moves: the control stays in the column every other control is in.
function Layout:Indent()
    self.x = self.x + INDENT_STEP
    return self
end

function Layout:Outdent()
    self.x = self.x - INDENT_STEP
    return self
end

--- Set the buttons that follow side by side, `count` to a line; Columns() goes back to one.
--- Anything else ends them itself, and so does the next section.
function Layout:Columns(count)
    if count and count > 1 then
        self.columns, self.slot = count, 0
    else
        self.columns, self.slot = nil, nil
    end
    return self
end

-- An item onto the page: at the end, or, while Fill runs, where its Keep stands.
local function AddItem(layout, item)
    local keep = layout.filling
    if keep then
        for index, other in ipairs(layout.items) do
            if other == keep then
                table.insert(layout.items, index, item)
                return
            end
        end
    end
    table.insert(layout.items, item)
end

-- A row, recorded: how tall it is, what it holds, and `place(top, x)`, which puts it there.
-- `control` is the frame its layoutY is kept on. Rows on one line of columns share `line`.
function Layout:AddRow(height, control, regions, place)
    self.empty = false
    local line
    if self.columns then
        self.slot = (self.slot or 0) + 1
        if self.slot > self.columns or self.slot == 1 then
            self.slot = 1
            self.lines = self.lines + 1
        end
        line = self.lines
    else
        self.lines = self.lines + 1
        line = self.lines
    end
    local row = { kind = "row", height = height, control = control, regions = regions, place = place,
        x = self.x, line = line, columns = self.columns }
    if self.current then
        table.insert(self.current.rows, row)
    else
        AddItem(self, row)
    end
    control.layoutRow = row
    -- A Keep shown only `when` shows each row filled in at it only then.
    if self.filling and self.filling.when then self:ShowWhen(control, self.filling.when) end
    self.dirty = true
    return row
end

--- Show `row` -- the control a builder returned -- only while `applies()` is true. Hidden, it
--- takes no space, and a section left with nothing showing hides with it.
function Layout:ShowWhen(control, applies)
    local row = control.layoutRow
    if row then
        row.conditions = row.conditions or {}
        table.insert(row.conditions, applies)
    end
    self.dirty = true
    return control
end

local function Visible(row)
    for _, applies in ipairs(row.conditions or {}) do
        if not applies() then return false end
    end
    return true
end

local function ShowRegions(row, shown)
    for _, region in ipairs(row.regions) do
        if shown then region:Show() else region:Hide() end
    end
end

-- Lay a run of rows out from `y`, lines of columns side by side, and hand back where the run
-- ended: the bottom of its last row.
local function PlaceRows(layout, rows, y)
    local bottom = y
    local currentLine, slot, lineTop, lineHeight
    for _, row in ipairs(rows) do
        local shown = Visible(row)
        row.shown = shown
        ShowRegions(row, shown)
        if shown then
            if row.measure then row.height = row.measure() end
            if row.columns and row.line == currentLine and slot < row.columns then
                slot = slot + 1
                if row.height > lineHeight then lineHeight = row.height end
            else
                currentLine, slot, lineTop, lineHeight = row.line, 1, bottom, row.height
                if lineTop ~= y then lineTop = lineTop - ROW_GAP end
            end
            local line = {}
            if row.columns then
                for _, other in ipairs(rows) do
                    if other.line == row.line and Visible(other) then table.insert(line, other) end
                end
            end
            -- row.x is where the row was made; inside a group's box, in by its padding too.
            row.place(lineTop, row.x + (layout.inset or 0) + (slot - 1) * math.floor(layout:Width() / 2), slot,
                row.columns and line or nil)
            row.control.layoutY, row.control.layoutHeight = lineTop, row.height
            -- A row of cards is one row holding several frames, and search lands on any of them.
            for _, member in ipairs(row.members or {}) do
                member.layoutY, member.layoutHeight = lineTop, row.height
            end
            bottom = lineTop - lineHeight
        end
    end
    return bottom
end

--- Place every item, top to bottom, closing up whatever is hidden. Called by Height and by
--- Refresh; nothing needs to call it after building.
function Layout:Reflow()
    self.flowedWidth = self:Width()
    local y = self.top
    local started = false
    local loose
    local underDivider = false
    local function EndLoose(rows, top)
        local bottom = PlaceRows(self, rows, top)
        for _, row in ipairs(rows) do
            if row.shown then
                started = true
                return bottom
            end
        end
        return top
    end
    for _, item in ipairs(self.items) do
        local first = underDivider
        underDivider = false
        if item.kind == "intro" then
            for _, region in ipairs(item.regions) do region:Show() end
            item.place(y)
            -- The game's header is its own frame at the canvas's top, the list 10 under it. Fixed
            -- over a scrolling page, the list's own top is already 2 under the divider.
            y = self.intro.fixed and -(HEADER_PAD - 2) or -(HEADER_HEIGHT + HEADER_PAD)
            if item.body then y = item.body(y) end
            underDivider = self.intro.fixed and not item.body
            started = false
        elseif item.kind == "row" then
            -- Rows outside any section -- a page's search box, its status, its main switch --
            -- placed as one run, so they space like the rows in a box. Right under the divider,
            -- they stand as far under it as the section's title after them stands under them.
            if first and not loose then y = y - (ROW_GAP + SECTION_TITLE_Y - HEADER_PAD) end
            loose = loose or {}
            table.insert(loose, item)
        elseif item.kind == "group" then
            if loose then
                y = EndLoose(loose, y)
                loose = nil
            end
            local any = false
            for _, section in ipairs(item.sections) do
                for _, row in ipairs(section.rows) do
                    if Visible(row) then any = true end
                end
            end
            item.shown = any
            if not any then
                item.heading:Hide()
            else
                -- Its title as a section's, its first section's rows under it.
                if started then y = y - ROW_GAP end
                item.heading:Show()
                Put(item.heading, self.parent, self.left + SECTION_TITLE_X, y - SECTION_TITLE_Y)
                item.heading.layoutY = y
                y = y - SECTION_HEIGHT - ROW_GAP
                item.top = y
                -- Its first section follows its title, with no divider of its own.
                started = false
            end
        elseif item.kind == "groupEnd" then
            local group = item.group
            if group.shown then
                group.bottom = y
                started = true
            end
        elseif item.kind == "keep" then
            -- Where Fill puts later sections; it takes no room itself.
        else
            if loose then
                y = EndLoose(loose, y)
                loose = nil
            end
            local any = false
            for _, row in ipairs(item.rows) do
                if Visible(row) then any = true end
            end
            item.shown = any
            if not any then
                item.hide()
                for _, row in ipairs(item.rows) do ShowRegions(row, false); row.shown = false end
            else
                -- Each a list element, 9 from the one before: the section's title in its own 45,
                -- and its rows under it. In a group, a divider where its title would be, from
                -- where its rows' labels start to where the boxes end, DIVIDER_GAP from the rows
                -- either side.
                local divider, small = item.divider, item.small
                if divider and (started or small) then
                    -- Its small title where the rows' labels start, the line on from it; an
                    -- untitled one, the line alone. DIVIDER_GAP under the rows above.
                    if started then y = y - DIVIDER_GAP end
                    local _, right = self:BoxSpan()
                    local left = self.left + LABEL_X
                    local height, from = divider:GetHeight(), left
                    if small then
                        Put(small, self.parent, left, y)
                        small:Show()
                        small.layoutY = y
                        height = SUBTITLE_HEIGHT
                        from = left + math.ceil(small:GetStringWidth() or 0) + SUBTITLE_GAP
                    end
                    Put(divider, self.parent, from, y - math.floor((height - divider:GetHeight()) / 2))
                    divider:SetWidth(math.max(1, right - from))
                    divider:Show()
                    y = y - height - (small and SUBTITLE_BELOW or DIVIDER_GAP)
                elseif started then
                    y = y - ROW_GAP
                elseif divider then
                    divider:Hide()
                end
                item.place(y)
                local rowsTop = y - item.band - (item.band > 0 and ROW_GAP or 0)
                local bottom = PlaceRows(self, item.rows, rowsTop)
                item.frame(rowsTop, bottom)
                y = bottom
                started = true
            end
        end
    end
    if loose then y = EndLoose(loose, y) end
    self.y = y
    self.dirty = false
    return y
end

--- How tall the panel has grown. For a scrolling host that must size its content.
function Layout:Height()
    self:Reflow()
    return self.top - self.y
end

-- The game's own settings divider (SettingsListSectionHeader), faded at both ends, where the
-- client has it; a faint gold line where it does not.
local DIVIDER_ATLAS = "Options_HorizontalDivider"
local function Rule(parent)
    local rule = parent:CreateTexture(nil, "ARTWORK")
    local info = C_Texture and C_Texture.GetAtlasInfo and C_Texture.GetAtlasInfo(DIVIDER_ATLAS)
    if info and rule.SetAtlas then
        -- At its own size, as the game's header draws it (useAtlasSize).
        rule:SetAtlas(DIVIDER_ATLAS, true)
        rule:SetHeight(Layout.Pixels(parent, info.height or 2))
        rule.layoutAtlas = DIVIDER_ATLAS
    else
        if rule.SetColorTexture then rule:SetColorTexture(GOLD[1], GOLD[2], GOLD[3], 0.3) end
        rule:SetHeight(Layout.Pixels(parent, 1))
    end
    return rule
end
-- The welcome window draws its footer's divider with the header's.
Layout.Rule = Rule

-- A divider between a group's sections: one thin line in one colour. The header's divider is
-- for under a title.
local function Divider(parent)
    local line = Flat(parent, "ARTWORK", 1, 1, 1, 1)
    line:SetVertexColor(DIVIDER_COLOR[1], DIVIDER_COLOR[2], DIVIDER_COLOR[3])
    line:SetAlpha(DIVIDER_ALPHA)
    line:SetHeight(Layout.Pixels(parent, 1))
    line.layoutColor = DIVIDER_COLOR
    return line
end

--- A new section: its title in the game's section header -- GameFontHighlightLarge, white, 7 in
--- and 16 down in a 45-tall element -- and its rows under it, as the game's settings lay a page
--- out. `plain` is a section of cards, laid out the same way.
function Layout:Section(text, plain)
    self:Columns(nil)
    self.section = text
    local parent, left = self.parent, self.left
    local fs
    -- Inside a group a section has no title: a divider stands where it would, and its name is
    -- still what search says its rows are under.
    if text and not self.group then
        fs = parent:CreateFontString(nil, "ARTWORK", "GameFontHighlightLarge")
        fs:SetJustifyH("LEFT")
        fs:SetJustifyV("TOP")
        fs:SetTextColor(WHITE[1], WHITE[2], WHITE[3])
        fs:SetText(text)
        fs.layoutHeading, fs.layoutHeight = true, SECTION_HEIGHT
    end
    -- In a group, a small title instead, where its rows' labels start, the divider running on
    -- from it to where the boxes end (Reflow).
    local small
    if text and self.group then
        small = parent:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
        small:SetJustifyH("LEFT")
        small:SetText(text)
        small:Hide()
    end
    local layout = self
    local section = { kind = "section", text = text, rows = {}, heading = fs, small = small,
        band = fs and SECTION_HEIGHT or 0, plain = plain, divider = self.group and Divider(parent) or nil }
    section.place = function(top)
        if fs then
            fs:Show()
            local here = layout.left
            if layout.centred and not layout.leftTitles then
                -- Across the rows' middle, in a window that centres its titles.
                fs:SetJustifyH("CENTER")
                fs:ClearAllPoints()
                fs:SetPoint("TOP", parent, "TOPLEFT", math.floor(here + layout:Width() / 2), top - SECTION_TITLE_Y)
            else
                Put(fs, parent, here + SECTION_TITLE_X, top - SECTION_TITLE_Y)
            end
            fs.layoutY = top
        end
    end
    section.frame = function(top, bottom)
        -- Where its rows start and end, read back as a box's would be, and how wide.
        section.top, section.bottom = top, bottom
        section.left, section.width = layout.left, layout:Width()
    end
    section.hide = function()
        if fs then fs:Hide() end
        if small then small:Hide() end
        if section.divider then section.divider:Hide() end
    end
    AddItem(self, section)
    if self.group then table.insert(self.group.sections, section) end
    self.current = section
    self.empty = false
    self.dirty = true
    -- Kept, so a test or a preview can ask where each section's rows ended up.
    self.boxes = self.boxes or {}
    if not plain then
        local record = { section = section }
        setmetatable(record, { __index = function(_, key)
            if key == "left" then return section.left or left end
            if key == "top" then return section.top end
            if key == "bottom" then return section.bottom end
            if key == "width" then return section.width or layout:Width() end
            if key == "shown" then return section.shown end
        end })
        table.insert(self.boxes, record)
    end
    return fs
end

--- A title over the sections that follow, up to EndGroup: settings that belong together, a
--- narrator style's. The title is a section's; the sections under it have none of their own, a
--- divider between each where its title would be. It goes with them when none is showing.
function Layout:Group(title)
    self:Columns(nil)
    local parent = self.parent
    local fs = parent:CreateFontString(nil, "ARTWORK", "GameFontHighlightLarge")
    fs:SetJustifyH("LEFT")
    fs:SetJustifyV("TOP")
    fs:SetTextColor(WHITE[1], WHITE[2], WHITE[3])
    fs:SetText(title)
    fs.layoutHeading, fs.layoutHeight = true, SECTION_HEIGHT
    fs:Hide()
    local group = { kind = "group", text = title, heading = fs, sections = {} }
    AddItem(self, group)
    self.group, self.current = group, nil
    self.dirty = true
    return fs
end

--- The end of the sections Group opened.
function Layout:EndGroup()
    self:Columns(nil)
    if self.group then
        AddItem(self, { kind = "groupEnd", group = self.group })
    end
    self.group, self.current = nil, nil
    self.dirty = true
end

--- A place on the page for sections added later, by another addon after the page was built:
--- Fill puts them there, in the order they come, inside the group this stands in.
function Layout:Keep(when)
    self:Columns(nil)
    local keep = { kind = "keep", group = self.group, x = self.x, when = when }
    table.insert(self.items, keep)
    self.current = nil
    return keep
end

--- Run build(layout) with the sections and rows it adds going in at `keep`, then carry on where
--- the page was. Hands back what build did; an error in it is raised again once the page is back.
function Layout:Fill(keep, build)
    local group, current, section, x, filling = self.group, self.current, self.section, self.x, self.filling
    self:Columns(nil)
    self.group, self.current, self.x, self.filling = keep.group, nil, keep.x, keep
    local ok, result = pcall(build, self)
    self:Columns(nil)
    self.group, self.current, self.section, self.x, self.filling = group, current, section, x, filling
    self.dirty = true
    if not ok then error(result, 0) end
    return result
end

-- A row's hover: the game's HoverBackground, white at a tenth, from 10 left of the row to 5 short
-- of its right, shown while the pointer is on the row -- and the frame that shows the row's
-- tooltip there. Clicking it does what clicking the control would, when there is one thing to
-- click.
local function Band(parent, height)
    local hit = CreateFrame("Button", nil, parent)
    hit:SetHeight(height)
    local band = Flat(hit, "BACKGROUND", 1, 1, 1, 0.1)
    band:SetPoint("TOPLEFT", hit, "TOPLEFT", -10, 0)
    band:SetPoint("BOTTOMRIGHT", hit, "BOTTOMRIGHT", -5, 0)
    band:Hide()
    hit.layoutBand = band
    local level = parent.GetFrameLevel and parent:GetFrameLevel() or 1
    if hit.SetFrameLevel then hit:SetFrameLevel(level + 1) end
    return hit
end

-- Put a row's band across the row.
local function PlaceBand(layout, hit, top)
    hit:SetWidth(layout:Width())
    Put(hit, layout.parent, layout.left, top)
end

-- The game refuses an addon's SmartNavigation calls while combat holds addons back
-- (SecureHelper.lua), showing its "action blocked" error once for each.
local function CombatRestricted()
    return C_RestrictedActions and C_RestrictedActions.IsAddOnRestrictionActive and Enum
        and Enum.AddOnRestrictionType
        and C_RestrictedActions.IsAddOnRestrictionActive(Enum.AddOnRestrictionType.Combat) or false
end
Layout.CombatRestricted = CombatRestricted

--- Put the controller UI's cursor on `button` when `frame` next has the controller.
local function Target(frame, button)
    if button and SmartNavigation and SmartNavigation.SetTargetButtonForFrame and not CombatRestricted() then
        SmartNavigation:SetTargetButtonForFrame(frame, button)
    end
end
Layout.Target = Target

local lastStops = setmetatable({}, { __mode = "k" })

--- The parent for a button of Spoken's on the game's `window`. The first d-pad press there puts the
--- controller UI's cursor on the top left button, and one parented to the window, up in its title
--- strip, would win over the quest rewards below. The game looks through scroll frames last, in
--- child order (SmartNavigation.lua, FindTopLeftButton), so in one of its own the button stays a
--- stop and the rewards come first.
function Layout.LastStops(window)
    local holder = lastStops[window]
    if not holder then
        holder = CreateFrame("ScrollFrame", nil, window)
        holder:SetAllPoints(window)
        lastStops[window] = holder
    end
    return holder
end

-- What combat refused, run once it ends. A page is built once, so a row skipped in combat
-- would keep the game's stops for the session.
local afterCombat, afterCombatFrame = {}, nil

local function AfterCombat(run)
    if not afterCombatFrame then
        afterCombatFrame = CreateFrame("Frame")
        afterCombatFrame:SetScript("OnEvent", function(self)
            self:UnregisterEvent("PLAYER_REGEN_ENABLED")
            local waiting = afterCombat
            afterCombat = {}
            for _, each in ipairs(waiting) do each() end
        end)
    end
    table.insert(afterCombat, run)
    afterCombatFrame:RegisterEvent("PLAYER_REGEN_ENABLED")
end
Layout.AfterCombat = AfterCombat

-- Run `set` on the controller UI's cursor now, or once combat ends.
local function Navigate(set)
    if not (SmartNavigation_MarkFrameIgnored and SMART_NAV_INPUT_DIRECTION and CreateAnchor) then return end
    if CombatRestricted() then
        AfterCombat(function() Navigate(set) end)
        return
    end
    set()
end

local function NoStop(frame)
    Navigate(function() SmartNavigation_MarkFrameIgnored(frame) end)
end
Layout.NoStop = NoStop

-- Where the cursor counts a stop and draws itself: just left of `at`. It goes up or down only to
-- a stop within 45 degrees of straight, nearest first, counting each where its anchor points
-- (SmartNavigation.lua, GetButtonInfoInDirection). So every stop in a page's column is counted
-- by the column's left, its label's or its own, or the rows and the buttons under them are two
-- columns and up and down skip between them.
local function CountAt(frame, at)
    SmartNavigation_SetCustomCursorAnchorPointForFrame(frame, CreateAnchor("RIGHT", at, "LEFT", -7))
end

-- A stop in the page's column with no label, a button or a link: counted at its own left.
local function ColumnStop(frame)
    frame.layoutStop = true
    Navigate(function() CountAt(frame, frame) end)
end

-- Make a row one stop for the controller UI's cursor, as the game's own settings rows are
-- (Blizzard_SettingControls.lua): its band, with the cursor just left of its label, and nothing
-- on the frames in `controls`. `step(forward)` is what left and right do, and the cursor stays;
-- a row with none keeps right from leaving it, as the game's checkbox does. `open` is what A
-- does, for a band whose click does nothing. The game reads a function override inside a secure
-- call and only while combat does not hold addons back (SmartNavigation.lua,
-- HandleNavigationInput).
local function OneStop(hit, controls, caption, step, open)
    Navigate(function()
        local dir = SMART_NAV_INPUT_DIRECTION
        for _, frame in ipairs(controls) do SmartNavigation_MarkFrameIgnored(frame) end
        CountAt(hit, caption)
        if step then
            SmartNavigation_AddJumpNavigationOverride(hit, dir.LEFT, function() step(false); return true end)
            SmartNavigation_AddJumpNavigationOverride(hit, dir.RIGHT, function() step(true); return true end)
        else
            SmartNavigation_AddIgnoreInputNavigationOverride(hit, dir.RIGHT)
        end
        if open then hit.OnSmartNavClick = open end
    end)
end

-- A checkbox: the game's settings checkbox (SettingsCheckboxTemplate), 30 by 29 -- the minimal
-- box and its tick, and the greyed tick for one switched off -- or the classic template where
-- the client has not got the atlases. `size` is the classic one's.
local function NewCheck(parent, size)
    if not HasAtlas("checkbox-minimal") then
        local box = CreateFrame("CheckButton", nil, parent, "UICheckButtonTemplate")
        box:SetSize(size or 26, size or 26)
        box.layoutSize = size or 26
        return box
    end
    local box = CreateFrame("CheckButton", nil, parent)
    box:SetSize(CHECKBOX_W, CHECKBOX_H)
    box.layoutSize = CHECKBOX_W
    box:SetNormalTexture(AtlasTexture(box, "ARTWORK", "checkbox-minimal", true))
    box:SetPushedTexture(AtlasTexture(box, "ARTWORK", "checkbox-minimal", true))
    box:SetCheckedTexture(AtlasTexture(box, "OVERLAY", "checkmark-minimal", true))
    local greyed = AtlasTexture(box, "OVERLAY", "checkmark-minimal-disabled", true)
    if greyed then box:SetDisabledCheckedTexture(greyed) end
    return box
end

Layout.NewCheck = NewCheck

-- A control's level: above its row's band, so the band never takes its clicks.
local function Above(frame, parent)
    local level = parent.GetFrameLevel and parent:GetFrameLevel() or 1
    if frame.SetFrameLevel then frame:SetFrameLevel(level + 2) end
end

--- A button: the game's red panel button (UIPanelButtonTemplate).
local function NewButton(parent, label)
    local button = CreateFrame("Button", nil, parent, "UIPanelButtonTemplate")
    button:SetHeight(BUTTON_HEIGHT)
    button:SetText(label)
    return button
end
Layout.NewButton = NewButton
-- Where a row's label or button starts, for a page that draws a row of its own (Custom).
Layout.LABEL_X = LABEL_X

--- A setting's name: the game's gold, GameFontNormal, or GameFontNormalSmall for an option
--- under another (SettingsListElementMixin).
local function Caption(parent, text)
    local fs = parent:CreateFontString(nil, "ARTWORK", "GameFontNormal")
    fs:SetHeight(ROW_HEIGHT)
    fs:SetJustifyH("LEFT")
    fs:SetJustifyV("MIDDLE")
    if fs.SetWordWrap then fs:SetWordWrap(false) end
    fs:SetText(text)
    fs.layoutColor = GOLD
    return fs
end

-- Put a row's label where the game's settings put it: 37 in, 15 more for each indent, running to
-- 85 short of the row's middle; small for an option under another.
local function PlaceLabel(layout, caption, x, top)
    local start = x + LABEL_X
    caption:SetFontObject(x > layout.left and "GameFontNormalSmall" or "GameFontNormal")
    caption:SetWidth(math.max(40, layout:Middle() - LABEL_END - start))
    Put(caption, layout.parent, start, top)
end

--- Grey `row` out whenever `applies()` is false, and add `reason` to its tooltip, so a
--- player can see what to change first. A row may carry several; the first that fails is
--- the one it explains. Refresh re-tests them all.
function Layout:Requires(row, applies, reason)
    if not row.layoutConditions then
        row.layoutConditions = {}
        table.insert(self.dependent, row)
    end
    table.insert(row.layoutConditions, { applies = applies, reason = reason })
    return row
end

--- Grey out every row on the page but `except` -- a module's own switch -- while `applies()`
--- is false: settings, buttons, notes, voice packs, all of it. A module switched off is off.
-- Every row on the page, in or out of a section, handed to `fn`.
local function EachRow(layout, fn)
    for _, item in ipairs(layout.items) do
        if item.kind == "row" then
            fn(item)
        elseif item.rows then
            for _, row in ipairs(item.rows) do fn(row) end
        end
    end
end

function Layout:RequiresAll(applies, reason, ...)
    local except = {}
    for i = 1, select("#", ...) do except[(select(i, ...))] = true end
    EachRow(self, function(row)
        local control = row.control
        if control and not except[control] and not control.layoutCard then
            self:Requires(control, applies, reason)
        end
    end)
    -- The header's Defaults too: there is nothing on the page to put back.
    if self.defaults then self:Requires(self.defaults, applies, reason) end
end

local function Fade(row, alpha)
    -- A note keeps its own half strength, and greys from there.
    row:SetAlpha(alpha * (row.layoutBaseAlpha or 1))
    -- A setting's name in the game's grey while it does nothing, as the game's settings do.
    local label = row.layoutLabel
    if label then
        local color = alpha < 1 and GREY or label.layoutColor or GOLD
        label:SetTextColor(color[1], color[2], color[3])
        label.layoutGreyed = alpha < 1
    end
    if row.layoutValue then row.layoutValue:SetAlpha(alpha) end
    -- A voice pack's Download button, while it is the one showing.
    if row.layoutButton and row.layoutGet then row.layoutButton:SetAlpha(alpha) end
end

function Layout:Refresh()
    -- Cards, tiles and status lines redraw themselves from their settings first.
    for _, update in ipairs(self.updaters or {}) do update() end
    -- Then every control reads its setting again. Each does on OnShow too, but the client fires
    -- no OnShow for a page already showing, so after the page's Defaults, or a profile switched
    -- or copied on Spoken's page, the controls would go on showing the values from before.
    EachRow(self, function(row)
        local sync = row.control and row.control.layoutSync
        if sync then sync() end
    end)
    for _, row in ipairs(self.dependent) do
        local reason
        for _, condition in ipairs(row.layoutConditions) do
            if not condition.applies() then
                reason = condition.reason or ""
                break
            end
        end
        row.layoutReason = reason ~= "" and reason or nil
        Fade(row, reason and DIMMED or 1)
        if row.layoutButton then
            if reason then row.layoutButton:Disable() else row.layoutButton:Enable() end
        end
        if row.layoutSetEnabled then
            row.layoutSetEnabled(not reason)
        elseif row.layoutDropdown then
            if reason and UIDropDownMenu_DisableDropDown then
                UIDropDownMenu_DisableDropDown(row)
            elseif not reason and UIDropDownMenu_EnableDropDown then
                UIDropDownMenu_EnableDropDown(row)
            end
        elseif reason and row.Disable then
            row:Disable()
        elseif not reason and row.Enable then
            row:Enable()
        end
    end
    -- A group whose every setting is greyed out -- a module switched off -- greys its title too.
    for _, item in ipairs(self.items) do
        if item.kind == "section" and (item.heading or item.small) then
            local any, live = false, false
            for _, row in ipairs(item.rows) do
                local control = row.control
                if control and control.layoutConditions then
                    any = true
                    if not control.layoutReason then live = true end
                end
            end
            local grey = any and not live
            local color = grey and GREY or WHITE
            local title = item.heading or item.small
            title:SetTextColor(color[1], color[2], color[3])
            item.greyed = grey
        end
    end
    -- What is shown may have changed with the settings: lay the page out again, and let the
    -- page resize its scroller to what is left.
    self:Reflow()
    if self.onResize then self.onResize(self.top - self.y) end
end

--- Draw the eye to one row, after a search lands on it: a gold wash behind the whole row
--- that fades over two seconds.
function Layout:Highlight(row)
    local glow = self.glow
    if not glow then
        glow = CreateFrame("Frame", nil, self.parent)
        glow.texture = glow:CreateTexture(nil, "BACKGROUND")
        glow.texture:SetAllPoints()
        if glow.texture.SetColorTexture then glow.texture:SetColorTexture(1, 0.82, 0, 1) end
        Script(glow, "OnUpdate", function(frame, elapsed)
            frame.left = frame.left - elapsed
            if frame.left <= 0 then
                frame:Hide()
                return
            end
            frame:SetAlpha(0.35 * frame.left / 2)
        end)
        self.glow = glow
    end
    glow:ClearAllPoints()
    glow:SetPoint("TOPLEFT", self.parent, "TOPLEFT", self.left - 10, (row.layoutY or 0) + 4)
    glow:SetWidth(self:Width() + 15)
    glow:SetHeight((row.layoutHeight or ROW_HEIGHT) + 8)
    glow.left = 2
    glow:SetAlpha(0.35)
    glow:Show()
end

-- Under the controller UI an addon showing a StaticPopup taints the game's gamepad popup
-- handling: once the popup closes, the d-pad no longer moves on the settings page. There the
-- question goes to a dialog of Spoken's own instead.
local function GamepadUI()
    if InputUtil and InputUtil.IsGamepadUIEnabled then return InputUtil.IsGamepadUIEnabled() and true or false end
    return GetCVar and GetCVar("InputDeviceInterfaceStyle") == "1" or false
end
--- Whether Forever's controller UI is on: the one check Spoken and its modules share.
Layout.IsGamepadUI = GamepadUI

--- Let the controller drive `frame` while it is shown, with B pressing `close`. The controller
--- moves only between windows the frame controls manager knows of, so the frame registers as a
--- popup, as Blizzard's own (GuildInviteFrame, ReadyCheck) do: focus moves to it on show and back
--- to the window under it on hide. The manager refuses addons in combat: a frame closed then is
--- handed back once combat ends, or the manager keeps it listed as shown and does not move the
--- focus to it when it opens again.
local function Manager()
    return GamepadUI() and GamepadMode and GamepadMode.FrameControlsManager or nil
end

local function HandBack(frame)
    local manager = Manager()
    if not manager then frame.followed = nil; return end
    if CombatRestricted() then
        AfterCombat(function()
            if frame.followed and not frame:IsShown() then HandBack(frame) end
        end)
        return
    end
    frame.followed = nil
    manager:HandlePopupHide(frame)
end

function Layout.FollowController(frame, close)
    frame.CloseButton = close
    frame:HookScript("OnShow", function(self)
        if self.followed then return end
        local manager = Manager()
        if manager and not CombatRestricted() then
            self.followed = true
            manager:HandlePopupShown(self)
        end
    end)
    frame:HookScript("OnHide", function(self)
        if self.followed then HandBack(self) end
    end)
end

local prompt

local function BuildPrompt()
    -- Drawn as the game's own popup is (GameDialogBaseMixin:OnLoad, StaticPopupTemplate): the
    -- dark dialog background under the diamond-cornered border, a tooltip-edged box to type in,
    -- and the controller's glyphs on the buttons.
    local frame = CreateFrame("Frame", "SpokenLayoutPrompt", UIParent)
    frame:SetSize(320, 110)
    frame:SetPoint("TOP", UIParent, "TOP", 0, -135)
    frame:SetFrameStrata("FULLSCREEN_DIALOG")
    frame:SetToplevel(true)
    frame:EnableMouse(true)
    local back = frame:CreateTexture(nil, "BACKGROUND", nil, -7)
    back:SetAtlas("UI-DialogBox-Background-Dark")
    back:SetPoint("TOPLEFT", 7, -7)
    back:SetPoint("BOTTOMRIGHT", -7, 7)
    local border = frame:CreateTexture(nil, "BACKGROUND", nil, -4)
    border:SetAtlas("UI-DiamondDialogBox-Border")
    border:SetAllPoints(frame)
    frame:Hide()
    if UISpecialFrames then table.insert(UISpecialFrames, "SpokenLayoutPrompt") end

    local text = frame:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
    text:SetPoint("TOP", frame, "TOP", 0, -18)
    text:SetWidth(290)

    local input = CreateFrame("EditBox", nil, frame, "TooltipBackdropTemplate")
    -- It asks only for a profile's name, and AceDB raises an error on a longer one.
    input:SetMaxLetters(50)
    input:SetFontObject(ChatFontNormal)
    input:SetTextInsets(6, 6, 0, 0)
    input:SetSize(150, 24)
    input:SetPoint("TOP", text, "BOTTOM", 0, -10)
    input:SetAutoFocus(false)

    local accept = CreateFrame("Button", nil, frame, "UIPanelButtonTemplate")
    accept:SetSize(128, 21)
    accept:SetPoint("BOTTOMRIGHT", frame, "BOTTOM", -6, 16)
    local cancel = CreateFrame("Button", nil, frame, "UIPanelButtonTemplate")
    cancel:SetSize(128, 21)
    cancel:SetPoint("BOTTOMLEFT", frame, "BOTTOM", 6, 16)
    Layout.FollowController(frame, cancel)
    -- A presses whichever button the cursor is on, and it starts on Accept unless there is a
    -- name to type first; B always cancels.
    local glyph
    if GamepadMode and GamepadMode.AddGamepadIconToButton then
        glyph = GamepadMode.AddGamepadIconToButton(accept, GAMEPAD_FACE_BOTTOM)
        GamepadMode.AddGamepadIconToButton(cancel, GAMEPAD_FACE_RIGHT)
    end

    prompt = { frame = frame, text = text, input = input, accept = accept, cancel = cancel, glyph = glyph }
    accept:SetScript("OnClick", function()
        local run, typed = prompt.run, prompt.asking and input:GetText() or nil
        frame:Hide()
        if run then run(typed) end
    end)
    cancel:SetScript("OnClick", function() frame:Hide() end)
    input:SetScript("OnEnterPressed", function() accept:Click() end)
    input:SetScript("OnEscapePressed", function() frame:Hide() end)
    frame:HookScript("OnHide", function() prompt.run = nil end)
end

local function ShowPrompt(question, acceptLabel, cancelLabel, run, asking)
    if not prompt then BuildPrompt() end
    prompt.text:SetText(question)
    prompt.accept:SetText(acceptLabel)
    prompt.cancel:SetText(cancelLabel)
    prompt.asking = asking
    prompt.input:SetText("")
    prompt.input:SetShown(asking)
    if prompt.glyph then prompt.glyph:SetShown(not asking) end
    prompt.frame:SetHeight((prompt.text.GetStringHeight and prompt.text:GetStringHeight() or 14)
        + (asking and 92 or 60))
    prompt.run = run
    prompt.frame:Show()
end

--- Ask for a line of text: under the controller UI only, in Spoken's own dialog, where it runs
--- `accept(text)` on the first button and returns true. Elsewhere it returns false and the
--- caller asks as before.
function Layout.Ask(question, acceptLabel, cancelLabel, accept)
    if not GamepadUI() then return false end
    ShowPrompt(question, acceptLabel, cancelLabel, accept, true)
    return true
end

-- One popup each for every panel that loads this file, so the names are the file's own.
-- The callback lives here rather than on the dialog: how a dialog hands its data back to
-- OnAccept differs across the clients this file loads on.
local pendingAccept

local function JustifyPopup(dialog, justify)
    local body = dialog.text or dialog.Text or (dialog.GetName and _G[dialog:GetName() .. "Text"])
    if body and body.SetJustifyH then body:SetJustifyH(justify) end
end

--- Left-align a StaticPopupDialogs entry's text, for one that holds a list. Every addon shares the
--- popup frames, centred by default, so the alignment goes back as it closes.
function Layout.LeftAlignPopup(info)
    info.OnShow = function(dialog) JustifyPopup(dialog, "LEFT") end
    info.OnHide = function(dialog) JustifyPopup(dialog, "CENTER") end
end

--- Ask before doing something that cannot be undone. `accept` runs on the first button.
--- `leftAlign` is for a question that holds a list; the controller UI's own dialog ignores it.
function Layout.Confirm(question, acceptLabel, cancelLabel, accept, leftAlign)
    if GamepadUI() then
        ShowPrompt(question, acceptLabel, cancelLabel, accept, false)
        return
    end
    if not (StaticPopupDialogs and StaticPopup_Show) then
        accept()
        return
    end
    StaticPopupDialogs.SPOKEN_LAYOUT_CONFIRM = {
        text = "%s", button1 = acceptLabel, button2 = cancelLabel,
        OnAccept = function()
            local run = pendingAccept
            pendingAccept = nil
            if run then run() end
        end,
        OnCancel = function() pendingAccept = nil end,
        timeout = 0, whileDead = 1, hideOnEscape = 1,
    }
    if leftAlign then Layout.LeftAlignPopup(StaticPopupDialogs.SPOKEN_LAYOUT_CONFIRM) end
    pendingAccept = accept
    StaticPopup_Show("SPOKEN_LAYOUT_CONFIRM", question)
end

--- A change that takes effect only after a reload: say so, and offer to do it now.
function Layout.AskReload(message, reloadLabel, laterLabel)
    Layout.Confirm(message, reloadLabel, laterLabel, function() ReloadUI() end)
end

--- Open the settings window at a page. OpenToCategory takes the category's ID in some builds
--- and the category object in others, so try the ID first and fall back rather than erroring.
--- `combatMessage` is what the player reads when combat keeps it shut; the client's own words
--- when there is none. True when the window opened or the player was told why not, so a caller
--- can tell the player the way there when neither happened.
function Layout.OpenCategory(category, combatMessage)
    if not (category and Settings and Settings.OpenToCategory) then return false end
    -- The client will not open it for an addon in combat, and a click that does nothing reads as
    -- a broken button.
    if InCombatLockdown and InCombatLockdown() then
        local message = combatMessage or ERR_NOT_IN_COMBAT
        if UIErrorsFrame and message then UIErrorsFrame:AddMessage(message, 1, 0.1, 0.1) end
        return true
    end
    local id = category.GetID and category:GetID() or nil
    if id and pcall(Settings.OpenToCategory, id) then return true end
    return pcall(Settings.OpenToCategory, category) and true or false
end

--- Prose, not a setting: wraps to `width`, and occupies a row like anything else.
function Layout:Note(text, width, height)
    height = height or 28
    self:Columns(nil)
    local parent = self.parent
    local fs = parent:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
    fs:SetJustifyH("LEFT")
    fs:SetJustifyV("TOP")
    fs:SetAlpha(0.7)
    fs.layoutBaseAlpha = 0.7
    fs:SetText(text)
    self:AddRow(height, fs, { fs }, function(top, x)
        local room = self.left + self:Width() - (x + LABEL_X)
        fs:SetWidth(math.min(width or room, room))
        Put(fs, parent, x + LABEL_X, top - 4)
    end)
    return fs
end

function Layout:Checkbox(label, tooltip, read, write, apply)
    self:Columns(nil)
    local parent = self.parent
    local hit = Band(parent, ROW_HEIGHT)
    local box = NewCheck(parent)
    Above(box, parent)
    box.text = Caption(parent, label)
    -- Greyed with the box when the box is (Fade), as every control's label is.
    box.layoutLabel = box.text
    Script(box, "OnShow", function(self) self:SetChecked(read() and true or false) end)
    Script(box, "OnClick", function(self)
        Sound(self:GetChecked() and ON or OFF)
        write(self:GetChecked() and true or false)
        if apply then apply() end
    end)
    box:SetChecked(read() and true or false)
    box.layoutRead = read
    box.layoutSync = function() box:SetChecked(read() and true or false) end
    -- Anywhere on the row ticks it, not just the box.
    Script(hit, "OnClick", function()
        if box:IsEnabled() and box.Click then box:Click() end
    end)
    hit.layoutControl, box.layoutHit = box, hit
    OneStop(hit, { box }, box.text)
    Tooltip(box, label, tooltip)
    Tooltip(hit, label, tooltip)
    self:Index(box, label, tooltip)
    self:AddRow(ROW_HEIGHT, box, { hit, box, box.text }, function(top, x)
        PlaceBand(self, hit, top)
        PlaceLabel(self, box.text, x, top)
        local column = self:Column()
        Put(box, parent, column, top - math.floor((ROW_HEIGHT - box:GetHeight()) / 2))
        box.layoutColumn = column
    end)
    return box
end

--- A slider: the game's slider with steppers (MinimalSliderWithSteppersTemplate), 250 wide and
--- 80 left of the row's middle, its value on its right, as the game's settings have it. The
--- classic slider where the client has not got it.
function Layout:Slider(label, minValue, maxValue, step, read, write, apply, show, tooltip)
    show = show or Layout.Percent
    self:Columns(nil)
    local parent = self.parent
    local hit = Band(parent, ROW_HEIGHT)
    local caption = Caption(parent, label)
    local function Take(current)
        current = math.floor(current / step + 0.5) * step
        if math.abs(current - read()) >= step / 2 then
            write(current)
            if apply then apply() end
        end
        return current
    end

    local frame, slider, value, setEnabled, sync
    local ok, made = pcall(CreateFrame, "Frame", nil, parent, "MinimalSliderWithSteppersTemplate")
    if ok and made and made.Init and MinimalSliderWithSteppersMixin and made.RegisterCallback then
        frame = made
        frame:SetWidth(SLIDER_WIDTH)
        local formatters = {}
        local labels = MinimalSliderWithSteppersMixin.Label
        if labels then formatters[labels.Right] = function(current) return show(current) end end
        frame:Init(read(), minValue, maxValue, math.floor((maxValue - minValue) / step + 0.5), formatters)
        frame:RegisterCallback(MinimalSliderWithSteppersMixin.Event.OnValueChanged,
            function(_, current) Take(current) end, frame)
        sync = function() frame:SetValue(read()) end
        Hook(frame, "OnShow", sync)
        slider = frame.Slider
        setEnabled = function(on) frame:SetEnabled(on) end
    else
        frame = CreateFrame("Frame", nil, parent)
        frame:SetWidth(SLIDER_WIDTH)
        frame:SetHeight(20)
        slider = CreateFrame("Slider", nil, frame, "UISliderTemplate")
        -- Both load-bearing: a slider given neither draws nothing at all.
        slider:SetHeight(16)
        slider:SetWidth(SLIDER_WIDTH - 50)
        slider:SetOrientation("HORIZONTAL")
        slider:SetPoint("LEFT", frame, "LEFT", 0, 0)
        slider:SetMinMaxValues(minValue, maxValue)
        slider:SetValueStep(step)
        if slider.SetObeyStepOnDrag then slider:SetObeyStepOnDrag(true) end
        value = frame:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
        value:SetPoint("LEFT", slider, "RIGHT", 10, 0)
        value:SetText(show(read()))
        Script(slider, "OnValueChanged", function(_, current) value:SetText(show(Take(current))) end)
        slider:SetValue(read())
        sync = function()
            slider:SetValue(read())
            value:SetText(show(read()))
        end
        Script(frame, "OnShow", sync)
        -- Refresh calls this for every slider with a Requires: Enable and Disable where it has
        -- no SetEnabled, and where it has neither, it at least stops taking the mouse.
        setEnabled = function(on)
            if slider.SetEnabled then
                slider:SetEnabled(on)
            elseif slider.Enable and slider.Disable then
                if on then slider:Enable() else slider:Disable() end
            elseif slider.EnableMouse then
                slider:EnableMouse(on and true or false)
            end
        end
    end
    frame.layoutSync = sync
    Above(frame, parent)
    -- Its range and its setting, for a test to drive it as a player would.
    frame.layoutSlider, frame.layoutRange, frame.layoutRead = slider, { minValue, maxValue, step }, read
    frame.layoutSetEnabled = setEnabled
    frame.layoutLabel, frame.layoutValue = caption, value
    hit.layoutControl, frame.layoutHit, slider.layoutHit = frame, hit, hit
    OneStop(hit, { frame }, caption, function(forward)
        if slider.IsEnabled and not slider:IsEnabled() then return end
        local current = slider:GetValue() + (forward and step or -step)
        slider:SetValue(math.max(minValue, math.min(maxValue, current)))
        Sound(ON)
    end)
    Tooltip(hit, label, tooltip)
    Tooltip(frame, label, tooltip)
    Tooltip(slider, label, tooltip)
    self:Index(frame, label, tooltip)
    self:AddRow(ROW_HEIGHT, frame, { hit, frame, caption }, function(top, x)
        PlaceBand(self, hit, top)
        PlaceLabel(self, caption, x, top)
        local column = self:Column()
        Put(frame, parent, column, top - math.floor((ROW_HEIGHT - (frame:GetHeight() or 20)) / 2) + 3)
        frame.layoutColumn = column
    end)
    return frame
end

local function Resolve(values)
    if type(values) == "function" then
        return values()
    end
    return values
end

--- A button that cycles through `values`, for a client with no dropdown to offer. What it
--- shows and what it compares are both `describe(value)`, so it can always find where in
--- the list it currently is; comparing a label against a value is how a cycle sticks.
function Layout:Cycle(label, tooltip, values, read, write, apply, describe)
    describe = describe or tostring
    self:Columns(nil)
    local parent = self.parent
    local button = CreateFrame("Button", nil, parent, "UIPanelButtonTemplate")
    button:SetSize(240, BUTTON_HEIGHT)
    local function Sync()
        button:SetText(format(label, describe(read())))
        FitToLabel(button, math.max(240, BUTTON_WIDTH))
    end
    Script(button, "OnClick", function()
        local list = Resolve(values)
        local count = Count(list)
        if count == 0 then
            return
        end
        local index = 1
        for i = 1, count do
            if list[i] == read() then
                index = i
                break
            end
        end
        local following = index + 1
        if following > count then
            following = 1
        end
        write(list[following])
        if apply then apply() end
        Sync()
    end)
    Script(button, "OnShow", Sync)
    button.layoutSync = Sync
    ColumnStop(button)
    Tooltip(button, nil, tooltip)
    self:Index(button, label, tooltip)
    Sync()
    self:AddRow(BUTTON_ROW, button, { button }, function(top, x)
        Put(button, parent, x + LABEL_X, top - (BUTTON_ROW - BUTTON_HEIGHT) / 2)
    end)
    return button
end

local dropdowns = 0

-- One font object per file, size and flags: the classic menu takes an object and not a path, and
-- the game's menu forbids SetFont on its entries' text while it allows SetFontObject.
local faces, faceCount = {}, 0
local function FaceObject(path, size, flags)
    size, flags = size or 12, flags or ""
    local key = path .. "\0" .. size .. "\0" .. flags
    if not faces[key] then
        faceCount = faceCount + 1
        faces[key] = CreateFont("SpokenLayoutFace" .. faceCount)
        faces[key]:SetFont(path, size, flags)
    end
    return faces[key]
end

-- Draw a text in `path`, or back in the font it had where `path` is nil. Through font objects
-- only, never SetFont, which the game's menu refuses on the text of its entries.
local function Refont(fontString, path)
    if not (fontString and fontString.GetFont and fontString.SetFontObject) then return end
    if not fontString.layoutOwnFont then
        fontString.layoutOwnFont = { fontString:GetFont() }
        fontString.layoutOwnObject = fontString.GetFontObject and fontString:GetFontObject() or false
    end
    local file, size, flags = unpack(fontString.layoutOwnFont)
    if path then
        fontString:SetFontObject(FaceObject(path, size, flags))
    elseif fontString.layoutOwnObject then
        fontString:SetFontObject(fontString.layoutOwnObject)
    elseif file then
        fontString:SetFontObject(FaceObject(file, size, flags))
    end
end

-- Draw an entry of the game's menu in `face`. Menu buttons are pooled, also with other addons' and
-- the game's menus, so an entry with no face puts back the font a previous entry's face replaced,
-- and each entry puts it back when its button goes back to the pool.
local function FaceEntry(element, face)
    if not (element and element.AddInitializer) then return end
    element:AddInitializer(function(button) Refont(button.fontString, face) end)
    if element.AddResetter then
        element:AddResetter(function(button) Refont(button.fontString, nil) end)
    end
end

-- Draw an entry of the classic menu in `face`, where it is given one.
local function FaceInfo(info, face)
    if face then info.fontObject = FaceObject(face) end
end

local MENU_ROW, MENU_MIN_WIDTH, MENU_INSET, MENU_BG = 20, 120, 8, 10
local ownMenu

local function BuildMenu()
    local frame = CreateFrame("Frame", "SpokenLayoutMenu", UIParent)
    frame:SetFrameStrata("FULLSCREEN_DIALOG")
    frame:SetToplevel(true)
    frame:EnableMouse(true)
    frame:SetClampedToScreen(true)
    local back = AtlasTexture(frame, "BACKGROUND", "common-dropdown-bg", false)
    if back then
        back:SetAlpha(0.925)
    else
        back = Flat(frame, "BACKGROUND", 0, 0, 0, 0.85)
    end
    back:SetPoint("TOPLEFT", -MENU_BG, 3)
    back:SetPoint("BOTTOMRIGHT", MENU_BG, -3)
    frame.rows = {}
    frame:Hide()
    if UISpecialFrames then table.insert(UISpecialFrames, "SpokenLayoutMenu") end
    Layout.FollowController(frame)
    -- B, as the game's own menus take it (FrameControlsManager's MenuProxy.OnShow).
    frame.SmartNavigationCloseHandler = function()
        frame:Hide()
        return true
    end
    -- The cursor starts on the chosen entry, as in the game's dropdowns.
    frame.FocusGamepad = function(self) Target(self, self.start) end
    -- A click anywhere else closes it, as it closes the game's menus. The anchor's own click
    -- toggles it, so that one is left to the anchor.
    frame:HookScript("OnShow", function(self) self:RegisterEvent("GLOBAL_MOUSE_DOWN") end)
    frame:HookScript("OnHide", function(self)
        self:UnregisterEvent("GLOBAL_MOUSE_DOWN")
        self.anchor = nil
    end)
    frame:SetScript("OnEvent", function(self, _, mouseButton)
        if mouseButton ~= "LeftButton" and mouseButton ~= "RightButton" then return end
        if not (self:IsMouseOver() or (self.anchor and self.anchor:IsMouseOver())) then self:Hide() end
    end)
    ownMenu = frame
    return frame
end

local function MenuRow(frame, index)
    local row = frame.rows[index]
    if row then return row end
    row = CreateFrame("Button", nil, frame)
    row:SetHeight(MENU_ROW)
    row:SetHighlightTexture([[Interface\QuestFrame\UI-QuestTitleHighlight]], "ADD")
    row.tick = AtlasTexture(row, "ARTWORK", "common-dropdown-icon-radialtick-yellow", true)
    if not row.tick then
        row.tick = row:CreateTexture(nil, "ARTWORK")
        row.tick:SetTexture([[Interface\Buttons\UI-CheckBox-Check]])
        row.tick:SetSize(16, 16)
    end
    row.tick:SetPoint("LEFT", row, "LEFT", 0, 0)
    row.label = row:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
    row.label:SetJustifyH("LEFT")
    row.label:SetPoint("LEFT", row, "LEFT", 20, 0)
    row:SetScript("OnClick", function(self)
        Sound(CLICK)
        frame:Hide()
        self.entry.func()
    end)
    frame.rows[index] = row
    return row
end

--- Open a menu of `entries()` under `anchor`, or close it when it is already open there. With the
--- mouse UI it is the game's menu, opened by `gameMenu()`. Under the controller UI the game's menus
--- join the frame controls manager, and one an addon opens taints it: once it closes, the game
--- blocks the controller's interact target until a /reload. There it is Spoken's own. An entry is
--- `{ text, func, checked = function or nil, font = file or nil }`.
function Layout.OpenMenu(anchor, entries, gameMenu)
    if not GamepadUI() then
        gameMenu()
        return
    end
    local frame = ownMenu or BuildMenu()
    if frame:IsShown() then
        local same = frame.anchor == anchor
        frame:Hide()
        if same then return end
    end
    local list = entries()
    local y, widest = -MENU_INSET, MENU_MIN_WIDTH
    frame.start = nil
    for i, entry in ipairs(list) do
        local row = MenuRow(frame, i)
        row.entry = entry
        row.label:SetText(entry.text)
        Refont(row.label, entry.font)
        local on = entry.checked and entry.checked() and true or false
        row.tick:SetShown(on)
        if on or not frame.start then frame.start = row end
        row:ClearAllPoints()
        row:SetPoint("TOPLEFT", frame, "TOPLEFT", MENU_INSET, y)
        row:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -MENU_INSET, y)
        row:Show()
        local width = 20 + (row.label:GetStringWidth() or 0) + 20
        if width > widest then widest = width end
        y = y - MENU_ROW
    end
    for i = #list + 1, #frame.rows do frame.rows[i]:Hide() end
    frame:SetSize(widest + MENU_INSET * 2, -y + MENU_INSET)
    frame:ClearAllPoints()
    frame:SetPoint("TOPLEFT", anchor, "BOTTOMLEFT", 0, -2)
    frame.anchor = anchor
    frame:Show()
end

-- Shown under UIParent, the menu would outlive a page closed by a keybind or a loading screen and
-- keep the controller there.
local function CloseMenuWith(anchor)
    anchor:HookScript("OnHide", function(self)
        if ownMenu and ownMenu.anchor == self then ownMenu:Hide() end
    end)
end

-- `values` as Layout.OpenMenu's entries, each running `pick(value)`; ticked where `isChosen(value)`.
local function MenuEntries(values, describe, fontOf, pick, isChosen)
    local entries = {}
    for _, value in ipairs(values) do
        table.insert(entries, { text = describe(value), func = function() pick(value) end,
            checked = isChosen and function() return isChosen(value) end, font = fontOf and fontOf(value) })
    end
    return entries
end

--- A dropdown: the game's settings dropdown, with steppers either side (SettingsDropdownWithButtons
--- Template, the dropdown 220 wide, 48 left of the row's middle), its list the game's own menu.
--- The plain dropdown where the steppers are missing, the classic one where the menu is, and a
--- cycle button where there is no dropdown at all. The list may be a function, for a choice
--- whose options depend on what is installed. `fontOf(value)` may give the font file an entry's
--- text is drawn in, for a name the game's font has no glyphs for; nil keeps the game's font.
function Layout:Dropdown(label, tooltip, values, read, write, apply, describe, fontOf)
    describe = describe or tostring
    local modern = CreateFrame and MenuUtil ~= nil
    if not modern and not (UIDropDownMenu_Initialize and UIDropDownMenu_AddButton and CreateFrame) then
        return self:Cycle(label .. ": %s", tooltip, values, read, write, apply, describe)
    end
    self:Columns(nil)
    local parent = self.parent
    local hit = Band(parent, ROW_HEIGHT)
    local caption = Caption(parent, label)

    local control, dropdown, Sync, setEnabled, offset, openList
    -- Tables by label, since a list built afresh hands back equal entries, not the same tables;
    -- anything else by value, so two entries with one label are told apart.
    local function Chosen(value, current)
        if type(value) == "table" then return describe(value) == describe(current) end
        return value == current
    end
    local function Choose(value)
        write(value)
        if apply then apply() end
        Sync()
    end
    if modern then
        local ok, made = pcall(CreateFrame, "Frame", nil, parent, "SettingsDropdownWithButtonsTemplate")
        if ok and made and made.Dropdown and made.Dropdown.SetupMenu then
            control, dropdown, offset = made, made.Dropdown, DROPDOWN_X
        else
            ok, made = pcall(CreateFrame, "DropdownButton", nil, parent, "WowStyle1DropdownTemplate")
            if ok and made and made.SetupMenu then control, dropdown, offset = made, made, CONTROL_X end
        end
    end
    if dropdown then
        dropdown:SetWidth(DROPDOWN_WIDTH)
        dropdown:SetupMenu(function(_, root)
            for _, value in ipairs(Resolve(values)) do
                local element = root:CreateRadio(describe(value), function() return Chosen(value, read()) end,
                    function() Choose(value) end, value)
                if fontOf then FaceEntry(element, fontOf(value)) end
            end
        end)
        Sync = function()
            if dropdown.GenerateMenu then dropdown:GenerateMenu() end
            if fontOf then Refont(dropdown.Text, fontOf(read())) end
        end
        setEnabled = function(on)
            if control.SetEnabled then control:SetEnabled(on) else dropdown:SetEnabled(on) end
        end
        local function Entries()
            return MenuEntries(Resolve(values), describe, fontOf, Choose,
                function(value) return Chosen(value, read()) end)
        end
        openList = function(gameMenu)
            if dropdown:IsEnabled() then Layout.OpenMenu(dropdown, Entries, gameMenu) end
        end
        CloseMenuWith(dropdown)
        local down = dropdown:GetScript("OnMouseDown")
        Script(dropdown, "OnMouseDown", function(self, button)
            openList(function() if down then down(self, button) end end)
        end)
    else
        dropdowns = dropdowns + 1
        control = CreateFrame("Frame", "SpokenLayoutDropdown" .. dropdowns, parent, "UIDropDownMenuTemplate")
        offset = CONTROL_X - 16
        Sync = function()
            UIDropDownMenu_SetText(control, describe(read()))
            if fontOf then
                local name = control.GetName and control:GetName()
                Refont(name and _G[name .. "Text"], fontOf(read()))
            end
        end
        UIDropDownMenu_Initialize(control, function(_, level)
            local current = read()
            for _, value in ipairs(Resolve(values)) do
                local info = UIDropDownMenu_CreateInfo()
                info.text = describe(value)
                info.checked = Chosen(value, current)
                FaceInfo(info, fontOf and fontOf(value))
                info.func = function()
                    Choose(value)
                    if CloseDropDownMenus then CloseDropDownMenus() end
                end
                UIDropDownMenu_AddButton(info, level)
            end
        end)
        if UIDropDownMenu_SetWidth then UIDropDownMenu_SetWidth(control, DROPDOWN_WIDTH - 40) end
        control.layoutDropdown = true
    end
    Above(control, parent)
    -- The game's dropdowns have an OnShow of their own to keep; the classic one has none.
    if dropdown then Hook(control, "OnShow", function() Sync() end) else Script(control, "OnShow", Sync) end
    -- What a choice in its list does, and what it offers, for a test to drive it as a player would.
    control.layoutChoose, control.layoutValues, control.layoutRead = Choose, values, read
    control.layoutSync = Sync
    control.layoutSetEnabled = setEnabled
    control.layoutLabel = caption
    hit.layoutControl, control.layoutHit = control, hit
    -- The game's settings dropdown takes the same keys (SettingsDropdownControlMixin).
    if dropdown then
        OneStop(hit, { control }, caption, function(forward)
            local arrow = forward and control.IncrementButton or control.DecrementButton
            if arrow then arrow:Click() end
        end, function()
            openList(function()
                dropdown:MouseDown()
                dropdown:MouseUp()
            end)
        end)
    end
    Tooltip(hit, label, tooltip)
    self:Index(control, label, tooltip)
    Sync()
    self:AddRow(ROW_HEIGHT, control, { hit, control, caption }, function(top, x)
        PlaceBand(self, hit, top)
        PlaceLabel(self, caption, x, top)
        local start = self:Middle() + offset
        Put(control, parent, start, top - math.floor((ROW_HEIGHT - (control:GetHeight() or 26)) / 2) + 3)
        control.layoutColumn = self:Column()
    end)
    return control
end

--- A button that belongs to the section just begun rather than to a row: as wide as its label,
--- at the end of the section's title line, as the game's header has its Defaults button, in a
--- centred window too, where the title sits across the middle. Its text may change:
--- Layout.FitButton sizes it again.
local HEADING_LINE = 17      -- GameFontHighlightLarge's line

-- A control's stop for the controller UI's cursor: its row's band, or the control where that is
-- a button or a ColumnStop (a link, a status). Nil for a note or a control out of sight.
local function StopOf(control)
    local stop = control.layoutHit or control
    if not (stop.IsVisible and stop:IsVisible()) then return nil end
    local kind = stop.GetObjectType and stop:GetObjectType()
    if stop == control.layoutHit or stop.layoutStop or kind == "Button" or kind == "CheckButton" then
        return stop
    end
end

local function RowStop(row)
    if not (row.shown and row.control) then return nil end
    return StopOf(row.control)
end

--- The page's first row on screen with a stop for the controller's cursor: a row in the page's
--- column, not a button beside a section's title, and not one scrolled above the view.
function Layout:FirstRow()
    local view = self.parent.layoutScroller
    local scrolled = view and view.frame:GetVerticalScroll() or 0
    for _, entry in ipairs(self.entries) do
        local frame = entry.frame
        local stop = frame.layoutY and -frame.layoutY >= scrolled and StopOf(frame)
        if stop then return stop end
    end
end

-- Down from a button at the page's right, Defaults or a section's, is the first of `rows()` with
-- a stop: the rows are counted by their labels at the left, too far aside for straight down.
local function DownToFirstRow(button, rows)
    Navigate(function()
        SmartNavigation_AddJumpNavigationOverride(button, SMART_NAV_INPUT_DIRECTION.DOWN, function()
            for _, row in ipairs(rows()) do
                local stop = RowStop(row)
                if stop then return stop end
            end
        end)
    end)
end

function Layout:HeadingButton(label, onClick, tooltip)
    local section = self.current
    local parent, layout = self.parent, self
    local button = NewButton(parent, label)
    FitToLabel(button, 0)
    Script(button, "OnClick", onClick)
    Above(button, parent)
    Tooltip(button, label, tooltip)
    self:Index(button, label, tooltip)
    local place, hide = section.place, section.hide
    section.place = function(top)
        place(top)
        button:Show()
        button:ClearAllPoints()
        -- Its middle on the title's, its right where the boxes' is.
        local _, right = layout:BoxSpan()
        button:SetPoint("TOPRIGHT", parent, "TOPLEFT", right,
            top - SECTION_TITLE_Y - math.floor((HEADING_LINE - BUTTON_HEIGHT) / 2))
    end
    section.hide = function()
        hide()
        button:Hide()
    end
    section.button = button
    DownToFirstRow(button, function() return section.rows end)
    return button
end

function Layout.FitButton(button)
    FitToLabel(button, 0)
end

--- A button, as the game's settings place one that names its own action: at the label's start,
--- 200 wide (SettingButtonControlMixin), the red panel button. Several set side by side with
--- Columns run on from there, 10 apart.
function Layout:Button(label, width, onClick, tooltip)
    local parent = self.parent
    local button = NewButton(parent, label)
    FitToLabel(button, math.max(width or 0, BUTTON_WIDTH))
    button.layoutNatural = button:GetWidth()
    Script(button, "OnClick", onClick)
    Above(button, parent)
    ColumnStop(button)
    Tooltip(button, label, tooltip)
    self:Index(button, label, tooltip)
    local section = self.current
    self:AddRow(BUTTON_ROW, button, { button }, function(top, x, slot, line)
        local start = self.left + LABEL_X
        local width = button.layoutNatural
        -- Under cards, from the cards' edge rather than the labels' column; centred in a centred page.
        if section and section.plain and not line then start = self.left end
        if self.centred and not line then start = math.floor(self.left + (self:Width() - width) / 2) end
        if line then
            local widths = self:LineWidths(line)
            width = widths[slot or 1]
            for index = 1, (slot or 1) - 1 do start = start + widths[index] + BUTTON_GAP end
        end
        button:SetWidth(width)
        Put(button, parent, start, top - math.floor((BUTTON_ROW - BUTTON_HEIGHT) / 2))
    end)
    return button
end

--- The widths of a line of buttons side by side: each its own, but never so wide together that
--- the line runs past the row.
function Layout:LineWidths(line)
    local count = Count(line)
    local room = self.left + self:Width() - (self.left + LABEL_X) - BUTTON_GAP * (count - 1)
    local widths, total = {}, 0
    for index, row in ipairs(line) do
        widths[index] = row.control.layoutNatural or BUTTON_WIDTH
        total = total + widths[index]
    end
    if total > room then
        local each = math.floor(room / count)
        for index = 1, count do widths[index] = each end
    end
    return widths
end

--- A control this file does not build: placed in a row of its own, at `height`. `fit(width)`,
--- when given, sizes it to the page each time it is placed; `frame.layoutReach` lets it reach
--- out past the rows to the boxes' edges, as the search box does.
function Layout:Custom(frame, height, fit)
    self:Columns(nil)
    local parent = self.parent
    self:AddRow(height, frame, { frame }, function(top, x)
        local reach = frame.layoutReach or 0
        if fit then fit(self:Width() + reach * 2) end
        -- A frame with no height has no rect, and the client draws nothing anchored inside it.
        frame:SetHeight(frame.layoutRow.height)
        Put(frame, parent, x - reach, top)
    end)
    return frame
end

-- An ordered list's buttons: the chat frame's scroll arrows and the panel's close cross, which
-- every client has, as the game's fonts draw no arrow or cross of their own.
local ORDER_BUTTON = 24
local ORDER_ART = {
    up = [[Interface\ChatFrame\UI-ChatIcon-ScrollUp-]],
    down = [[Interface\ChatFrame\UI-ChatIcon-ScrollDown-]],
    remove = [[Interface\Buttons\UI-Panel-MinimizeButton-]],
}
local ORDER_ROW = 26        -- a voice's line, a row's height
local ORDER_ADD_GAP = 4     -- between the last line and the add button
local ORDER_WIDTH = 360     -- the most the names and their buttons take
local orderedMenus = 0

local function OrderButton(parent, art, tip)
    local button = CreateFrame("Button", nil, parent)
    button:SetSize(ORDER_BUTTON, ORDER_BUTTON)
    button:SetNormalTexture(ORDER_ART[art] .. "Up")
    button:SetPushedTexture(ORDER_ART[art] .. "Down")
    button:SetDisabledTexture(ORDER_ART[art] .. "Disabled")
    button:SetHighlightTexture([[Interface\Buttons\UI-Common-MouseHilight]], "ADD")
    Above(button, parent)
    Tooltip(button, nil, tip)
    return button
end

--- A list the player orders: a line for each of `read()`'s values, named by `describe(value)` (in
--- `fontOf(value)`'s font where it gives one), with buttons to move it earlier or later and to
--- remove it, and under the last an add button offering `choices()` not in the list. `write(list)`
--- is given a new array after every change. The list keeps at least one value. `words` holds the
--- buttons' words (`add`, `earlier`, `later`, `remove`) and `available(value)`, false greying a
--- value out: one kept in the list that cannot be had now.
function Layout:OrderedList(label, tooltip, read, write, choices, describe, fontOf, words)
    self:Columns(nil)
    local parent, layout = self.parent, self
    describe = describe or tostring
    local hit = Band(parent, ORDER_ROW)
    local caption = Caption(parent, label)
    local add = NewButton(parent, words.add)
    FitToLabel(add, 0)
    Above(add, parent)
    local regions = { hit, caption, add }
    local lines, list = {}, {}

    local function Change(changed)
        write(changed)
        layout:Refresh()
    end
    local function Moved(i, by)
        local changed = {}
        for index, value in ipairs(list) do changed[index] = value end
        changed[i], changed[i + by] = changed[i + by], changed[i]
        Change(changed)
    end
    local function Removed(i)
        if #list < 2 then return end
        local changed = {}
        for index, value in ipairs(list) do
            if index ~= i then table.insert(changed, value) end
        end
        Change(changed)
    end
    local function Line(i)
        if lines[i] then return lines[i] end
        local line = {}
        line.name = parent:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
        line.name:SetHeight(ORDER_ROW)
        line.name:SetJustifyH("LEFT")
        line.name:SetJustifyV("MIDDLE")
        if line.name.SetWordWrap then line.name:SetWordWrap(false) end
        line.up = OrderButton(parent, "up", words.earlier)
        line.down = OrderButton(parent, "down", words.later)
        line.remove = OrderButton(parent, "remove", words.remove)
        Script(line.up, "OnClick", function() Sound(CLICK); Moved(i, -1) end)
        Script(line.down, "OnClick", function() Sound(CLICK); Moved(i, 1) end)
        Script(line.remove, "OnClick", function() Sound(CLICK); Removed(i) end)
        for _, region in ipairs({ line.name, line.up, line.down, line.remove }) do table.insert(regions, region) end
        lines[i] = line
        return line
    end
    -- What the add button offers: every choice the list has not got.
    local function Offered()
        local have, offered = {}, {}
        for _, value in ipairs(list) do have[value] = true end
        for _, value in ipairs(Resolve(choices)) do
            if not have[value] then table.insert(offered, value) end
        end
        return offered
    end
    local function Added(value)
        local changed = {}
        for index, each in ipairs(list) do changed[index] = each end
        table.insert(changed, value)
        Change(changed)
    end

    local menu
    local function OpenGameMenu()
        if MenuUtil and MenuUtil.CreateContextMenu then
            MenuUtil.CreateContextMenu(add, function(_, root)
                for _, value in ipairs(Offered()) do
                    local element = root:CreateButton(describe(value), function() Added(value) end)
                    if fontOf then FaceEntry(element, fontOf(value)) end
                end
            end)
            return
        end
        if not (UIDropDownMenu_Initialize and ToggleDropDownMenu) then
            -- No menu at all: each click adds the next voice the list has not got.
            local offered = Offered()
            if offered[1] then Added(offered[1]) end
            return
        end
        if not menu then
            orderedMenus = orderedMenus + 1
            menu = CreateFrame("Frame", "SpokenLayoutOrderedMenu" .. orderedMenus, parent, "UIDropDownMenuTemplate")
            UIDropDownMenu_Initialize(menu, function(_, level)
                for _, value in ipairs(Offered()) do
                    local info = UIDropDownMenu_CreateInfo()
                    info.text = describe(value)
                    info.notCheckable = true
                    FaceInfo(info, fontOf and fontOf(value))
                    info.func = function()
                        Added(value)
                        if CloseDropDownMenus then CloseDropDownMenus() end
                    end
                    UIDropDownMenu_AddButton(info, level)
                end
            end, "MENU")
        end
        ToggleDropDownMenu(1, nil, menu, add, 0, 0)
    end
    local function Offers() return MenuEntries(Offered(), describe, fontOf, Added) end
    CloseMenuWith(add)
    Script(add, "OnClick", function() Sound(CLICK); Layout.OpenMenu(add, Offers, OpenGameMenu) end)

    local function Sync()
        list = {}
        for index, value in ipairs(read() or {}) do list[index] = value end
        for i, value in ipairs(list) do
            local line = Line(i)
            line.name:SetText(describe(value))
            Refont(line.name, fontOf and fontOf(value) or nil)
            local grey = words.available and not words.available(value)
            local color = grey and GREY or WHITE
            line.name:SetTextColor(color[1], color[2], color[3])
            if i > 1 then line.up:Enable() else line.up:Disable() end
            if i < #list then line.down:Enable() else line.down:Disable() end
            if #list > 1 then line.remove:Enable() else line.remove:Disable() end
        end
        if #Offered() > 0 then add:Enable() else add:Disable() end
    end
    -- The control is the whole list, lines and add button, which is the row's height.
    local control = CreateFrame("Frame", nil, parent)
    table.insert(regions, control)
    -- A pack installed since the page was last shown is offered: the client fires no refresh.
    Script(control, "OnShow", function() Sync() end)
    hit.layoutControl, control.layoutHit = control, hit
    control.layoutSync, control.layoutLabel, control.layoutLines, control.layoutAdd = Sync, caption, lines, add
    control.layoutList = function() return list end
    control.layoutOffered = Offered
    Tooltip(hit, label, tooltip)
    self:Index(control, label, tooltip)
    Sync()
    local function Height() return math.max(1, #list) * ORDER_ROW + ORDER_ADD_GAP + BUTTON_HEIGHT end
    local row = self:AddRow(ORDER_ROW, control, regions, function(top, x)
        PlaceBand(self, hit, top)
        PlaceLabel(self, caption, x, top)
        local start = self:Middle() + DROPDOWN_X
        local width = math.min(ORDER_WIDTH, self.left + self:Width() - start)
        local nameWidth = width - ORDER_BUTTON * 3
        for i, line in ipairs(lines) do
            local y = top - (i - 1) * ORDER_ROW
            local buttonY = y - math.floor((ORDER_ROW - ORDER_BUTTON) / 2)
            line.name:SetWidth(nameWidth)
            Put(line.name, parent, start, y)
            Put(line.up, parent, start + nameWidth, buttonY)
            Put(line.down, parent, start + nameWidth + ORDER_BUTTON, buttonY)
            Put(line.remove, parent, start + nameWidth + ORDER_BUTTON * 2, buttonY)
            local shown = i <= #list
            for _, region in ipairs({ line.name, line.up, line.down, line.remove }) do
                if shown then region:Show() else region:Hide() end
            end
        end
        Put(add, parent, start, top - math.max(1, #list) * ORDER_ROW - ORDER_ADD_GAP)
        control:SetSize(width, Height())
        Put(control, parent, start, top)
    end)
    row.measure = Height
    return control
end

--------------------------------------------------------------------------------
-- Cards, tiles and status lines
--------------------------------------------------------------------------------
--
-- For the choices a page is really about, where a column of switches would bury them: the
-- modules and the narrator's style, a row each in a list, or a card each, side by side, where a
-- list is too tall. A list sits in the bronze frame across the box's span, a card in the game's
-- tooltip border. What is chosen or enabled stands at full strength in gold; the rest stand back
-- at lower opacity and come forward under the pointer.
-- Everything is drawn with what the rest of the page uses: the game's checkbox and red button, a
-- dark screen round a picture.

local CARD_GAP = 10           -- between cards
local CARD_PAD = 12            -- inside a card, in whole pixels so its edges line up
local DIM = 0.55              -- a card neither chosen nor enabled
local DIM_OVER = 0.85         -- ...under the pointer
local DIM_OFF = 0.4           -- one that cannot be had: a module not installed
local SKETCH_WIDTH = 110      -- a narrator style's sketch, drawn at this size, scaled to its screen
local SKETCH_HEIGHT = 58
local SCREEN_HEIGHT = 66      -- the small dark screen a style's sketch is shown in
local TITLE_GAP = 6           -- between a card's name and its words
local STATUS_HEIGHT = 32

--- A value where a setting's control would be: its words, and `value` after them, in the game's
--- white -- as "Voice Pack 2/4" on a card, or a voice pack's version. `Set(kind, text, value)`;
--- "muted" greys it, a nil kind leaves it empty. `clickable` makes it a button the game draws for
--- a key binding (UIMenuButtonStretchTemplate), as a key is set by clicking it.
local FIELD_HEIGHT = 22
local FIELD_WIDTH = BUTTON_WIDTH
local TAG_ALIASES = { ok = "good", warn = "bad", off = "muted", key = "neutral" }

local function NewBadge(parent, clickable)
    local badge
    if clickable then
        local ok, made = pcall(CreateFrame, "Button", nil, parent, "UIMenuButtonStretchTemplate")
        badge = ok and made or CreateFrame("Button", nil, parent)
    else
        badge = CreateFrame("Frame", nil, parent)
    end
    badge:SetWidth(FIELD_WIDTH)
    badge:SetHeight(FIELD_HEIGHT)
    local text = badge:CreateFontString(nil, "ARTWORK", clickable and "GameFontHighlightSmall" or "GameFontHighlight")
    text:SetJustifyH(clickable and "CENTER" or "LEFT")
    if text.SetWordWrap then text:SetWordWrap(false) end
    local count = badge:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
    count:SetJustifyH("LEFT")
    if count.SetWordWrap then count:SetWordWrap(false) end
    function badge:Set(kind, message, value)
        kind = TAG_ALIASES[kind] or kind
        self.state, self.message, self.value = kind, message, value
        if not kind then
            self:SetAlpha(0)
            return
        end
        self:SetAlpha(1)
        -- The game's white, its grey for what is not there.
        local grey = kind == "muted" and 0.5 or 1
        text:SetTextColor(grey, grey, grey)
        text:SetText(message or "")
        count:SetTextColor(grey, grey, grey)
        count:SetText(value or "")
        text:ClearAllPoints()
        count:ClearAllPoints()
        if clickable then
            text:SetPoint("LEFT", badge, "LEFT", 8, 0)
            text:SetPoint("RIGHT", badge, "RIGHT", -8, 0)
        else
            text:SetPoint("LEFT", badge, "LEFT", 0, 0)
            count:SetPoint("LEFT", text, "RIGHT", 6, 0)
        end
    end
    badge.text, badge.count = text, count
    -- Read by the tests and the preview, as the status line it replaced.
    badge.layoutStatusLine = badge
    return badge
end
Layout.NewBadge = NewBadge

local function Updater(self, fn)
    self.updaters = self.updaters or {}
    table.insert(self.updaters, fn)
end

--- Run `fn` whenever the page refreshes: a button whose label follows what is on screen.
function Layout:OnRefresh(fn)
    Updater(self, fn)
end

-- Under the pointer, `frame.layoutOver` is set and `frame:Look()` asked to draw it. Still over
-- the frame while over its checkbox or its button, which take the pointer from it: the hover ends
-- when the pointer leaves the frame's bounds, not when it reaches a child.
local function Hover(frame)
    local function Inside() return frame.IsMouseOver and frame:IsMouseOver() end
    local function Leave()
        frame.layoutOver = false
        Script(frame, "OnUpdate", nil)
        frame:Look()
    end
    Chain(frame, "OnEnter", function()
        frame.layoutOver = true
        frame:Look()
        Script(frame, "OnUpdate", function() if not Inside() then Leave() end end)
    end)
    Chain(frame, "OnLeave", function() if not Inside() then Leave() end end)
end

-- The game's tooltip border and background, as the game's own cards and lists are drawn.
local function TooltipBackdrop(frame)
    frame:SetBackdrop({ bgFile = [[Interface\Tooltips\UI-Tooltip-Background]],
        edgeFile = [[Interface\Tooltips\UI-Tooltip-Border]], tile = true, tileSize = 16, edgeSize = 14,
        insets = { left = 4, right = 4, top = 4, bottom = 4 } })
    frame:SetBackdropColor(0.06, 0.06, 0.06, 0.9)
end

-- A card: the game's tooltip border round it, the same whatever its state. Chosen or enabled
-- (`layoutFaceOn`), it stands at full strength under the chosen tab's faint wash; otherwise it
-- stands back, and comes forward under the pointer. `layoutFaceOff` marks an option that cannot
-- be had (a module not installed), which stays furthest back and does not answer the pointer.
local function Card(parent)
    local card = CreateFrame("Button", nil, parent, "BackdropTemplate")
    -- The wash is a faint light inside the border.
    if card.SetBackdrop then TooltipBackdrop(card) end
    local wash = Flat(card, "BORDER", 1, 1, 1, 0.05)
    wash:SetPoint("TOPLEFT", card, "TOPLEFT", 4, -4)
    wash:SetPoint("BOTTOMRIGHT", card, "BOTTOMRIGHT", -4, 4)
    -- Under the pointer, every card's wash comes up: a chosen one's from half strength to full,
    -- another's from nothing to half, as it comes forward.
    function card:Look()
        local off, over = self.layoutFaceOff, self.layoutOver
        if self.layoutFaceOn and not off then
            wash:Show()
            wash:SetAlpha(over and 1 or 0.5)
            self:SetAlpha(1)
        else
            if over and not off then wash:Show() else wash:Hide() end
            wash:SetAlpha(0.5)
            self:SetAlpha((off and DIM_OFF) or (over and DIM_OVER) or DIM)
        end
        -- In the tooltip border: gold round what is chosen, lighter under the pointer.
        if self.SetBackdropBorderColor then
            if self.layoutFaceOn and not off then
                self:SetBackdropBorderColor(GOLD[1], GOLD[2], GOLD[3], 1)
            elseif over and not off then
                self:SetBackdropBorderColor(0.75, 0.75, 0.75, 1)
            else
                self:SetBackdropBorderColor(0.45, 0.45, 0.45, 1)
            end
        end
    end
    Hover(card)
    card.layoutWash = wash
    return card
end

-- A dark screen round a picture: a module's icon, a narrator style's sketch. Rimmed in the
-- game's tooltip edge, as the card round it is, thinner and in grey so the card's stays the
-- one that says what is chosen.
local function InputFrame(parent)
    local frame = CreateFrame("Frame", nil, parent, "BackdropTemplate")
    local backing = Flat(frame, "BACKGROUND", 0, 0, 0, 0.55)
    backing:SetPoint("TOPLEFT", frame, "TOPLEFT", 2, -2)
    backing:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", -2, 2)
    if frame.SetBackdrop then
        frame:SetBackdrop({ edgeFile = [[Interface\Tooltips\UI-Tooltip-Border]], edgeSize = 10,
            insets = { left = 2, right = 2, top = 2, bottom = 2 } })
        frame:SetBackdropBorderColor(0.5, 0.5, 0.5, 1)
    end
    return frame
end

-- A card's name and the line about it.
local function Words(card, item)
    local title = card:CreateFontString(nil, "ARTWORK", "GameFontNormalLarge")
    title:SetJustifyH("LEFT")
    if title.SetWordWrap then title:SetWordWrap(false) end
    title:SetText(item.title)
    local text = card:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
    text:SetJustifyH("LEFT")
    text:SetJustifyV("TOP")
    text:SetTextColor(0.82, 0.82, 0.82)
    text:SetText(item.text)
    return title, text
end

-- Cards span the boxes' width, CARD_GAP apart.
local function CardWidth(layout, columns)
    return math.floor((layout:Width() + BOX_MARGIN * 2 - CARD_GAP * (columns - 1)) / columns)
end

-- How tall a font string is at the width it now has, or `fallback` where that is not known.
local function TextHeight(fs, fallback)
    local height = fs.GetStringHeight and fs:GetStringHeight()
    if not height or height <= 0 then return fallback end
    return height
end

-- Lay a line of cards out: each as wide as its share, and as tall as `head` (all above a card's
-- words), the tallest's words and `foot` (all under them) need.
local function PlaceCards(layout, cards, top, head, foot, fallback)
    local count = Count(cards)
    local width = CardWidth(layout, count)
    local tallest = 0
    for _, card in ipairs(cards) do
        card.text:SetWidth(width - CARD_PAD * 2)
        local height = TextHeight(card.text, fallback)
        if height > tallest then tallest = height end
    end
    local height = math.floor(CARD_PAD + head + tallest + foot + CARD_PAD + 0.5)
    if not top then return height end
    local left = layout.left - BOX_MARGIN
    -- The last takes what the others' whole pixels left over, so the row ends where the rows do.
    local last = layout:Width() + BOX_MARGIN * 2 - (count - 1) * (width + CARD_GAP)
    for index, card in ipairs(cards) do
        card:SetWidth(index == count and last or width)
        card:SetHeight(height)
        card.text:SetWidth(width - CARD_PAD * 2)
        card.text:SetHeight(tallest)
        Put(card, layout.parent, left + (index - 1) * (width + CARD_GAP), top)
    end
    return height, width
end

-- A list: rows in one panel, the bronze frame round the lot (the tooltip border where the client
-- lacks it) and a faint line between them. Each row has a picture at its left (a module's icon, a style's sketch), its name over a
-- line about it, and its controls at its right; a click anywhere else on it does what its
-- checkbox does. What is on or chosen stands at full strength, a gold light fading across it
-- from the left; the rest stand back, as a card does, and come forward under the pointer.
local LIST_INSET = 4          -- the tooltip border's inset
local LIST_PAD = 12           -- inside a row, either side...
local LIST_PAD_Y = 8          -- ...and above and below
local LIST_ICON = 40          -- a module's icon frame...
local LIST_SCREEN_WIDTH = 72  -- ...and a style's sketch in its dark screen, as tall, so the two
local LIST_SCREEN_HEIGHT = LIST_ICON  -- lists' rows are too
-- A layout can make its module list compact (`compactList`), as the welcome window does to fit a
-- small screen: a smaller icon, less room above and below.
local LIST_ICON_COMPACT = 32
local LIST_PAD_Y_COMPACT = 6
local LIST_GAP = 14           -- between the picture, the words and each control
local LIST_LIGHT = 0.16       -- the gold light behind a row that is on, at its left
local LIST_OVER = 0.06        -- the white under the pointer
local LIST_LINE = 0.08        -- the line between rows
local LIST_COUNT = 64         -- the voice packs' column, at its narrowest
local LIST_BUTTON = 96        -- the Settings button, at its narrowest
local LIST_NAME_GAP = 3       -- between a row's name and its line

-- A light that fades from `a` at its left to nothing at its right. Each client has its own way of
-- drawing one, and the oldest none: there it is flat, at a third.
local function FadeRight(texture, r, g, b, a)
    if texture.SetGradient and CreateColor then
        local ok = pcall(texture.SetGradient, texture, "HORIZONTAL", CreateColor(r, g, b, a), CreateColor(r, g, b, 0))
        if ok then return end
    end
    if texture.SetGradientAlpha then
        texture:SetGradientAlpha("HORIZONTAL", r, g, b, a, r, g, b, 0)
        return
    end
    texture:SetVertexColor(r, g, b)
    texture:SetAlpha(a / 3)
end

-- A list's panel: the bronze frame the game's nameplate preview sits in (Nameplates.xml,
-- options_frame_child), or the tooltip border where the client has not got it.
local BRONZE = "options_frame_child"
local function ListPanel(parent)
    local panel = CreateFrame("Frame", nil, parent, "BackdropTemplate")
    if HasAtlas(BRONZE) then
        local frame = panel:CreateTexture(nil, "BACKGROUND")
        frame:SetAtlas(BRONZE)
        frame:SetAllPoints(panel)
        panel.layoutFrame = frame
    elseif panel.SetBackdrop then
        TooltipBackdrop(panel)
        panel:SetBackdropBorderColor(0.45, 0.45, 0.45, 1)
    end
    panel.lines = {}
    panel.layoutRows = {}
    return panel
end

-- A row of `panel`, for `item`. Its look follows `layoutFaceOn` (on or chosen), `layoutFaceOff`
-- (cannot be had) and the pointer.
local function ListRow(panel, item)
    local row = CreateFrame("Button", nil, panel)
    local light = Flat(row, "BACKGROUND", 1, 1, 1, 1)
    light:SetAllPoints(row)
    FadeRight(light, GOLD[1], GOLD[2], GOLD[3], LIST_LIGHT)
    local over = Flat(row, "BACKGROUND", 1, 1, 1, LIST_OVER)
    over:SetAllPoints(row)
    over:Hide()
    row.layoutLight, row.layoutWash = light, over
    if panel.layoutRows[1] then
        local line = Flat(panel, "ARTWORK", 1, 1, 1, LIST_LINE)
        line:SetHeight(Layout.Pixels(panel, 1))
        line:SetPoint("BOTTOMLEFT", row, "TOPLEFT", LIST_PAD, 0)
        line:SetPoint("BOTTOMRIGHT", row, "TOPRIGHT", -LIST_PAD, 0)
        table.insert(panel.lines, line)
    end
    function row:Look()
        local off = self.layoutFaceOff
        local live = self.layoutFaceOn and not off
        local pointed = self.layoutOver and not off
        if live then light:Show() else light:Hide() end
        if pointed then over:Show() else over:Hide() end
        self:SetAlpha((live and 1) or (off and DIM_OFF) or (pointed and DIM_OVER) or DIM)
    end
    Hover(row)
    Tooltip(row, item.title, item.tooltip)
    table.insert(panel.layoutRows, row)
    return row
end

-- A row's name over its line, between `picture` and `edge`, the two centred on the row whatever
-- the line wraps to.
local function ListWords(row, item, picture, edge)
    local words = CreateFrame("Frame", nil, row)
    words:SetPoint("LEFT", picture, "RIGHT", LIST_GAP, 0)
    words:SetPoint("RIGHT", edge, "LEFT", -LIST_GAP, 0)
    local title, text = Words(row, item)
    title:SetPoint("TOPLEFT", words, "TOPLEFT", 0, 0)
    title:SetPoint("RIGHT", words, "RIGHT", 0, 0)
    text:SetPoint("TOPLEFT", title, "BOTTOMLEFT", 0, -LIST_NAME_GAP)
    row.words, row.name, row.text = words, title, text
end

-- Add `panel` as one row of the page. Every list row is as tall as the tallest needs, its words
-- given what `Right()` leaves them: Right hands back how wide the controls on the right are,
-- with their gaps, and `size(row)` to set each row's controls to it.
local function AddList(layout, panel, pictureWidth, pictureHeight, Right, padY)
    local rows = panel.layoutRows
    local function Measure()
        local left, right = layout:BoxSpan()
        local width = right - left
        local right, size = Right()
        local words = width - LIST_INSET * 2 - (LIST_PAD + pictureWidth + LIST_GAP) - right
        local tallest = pictureHeight
        for _, row in ipairs(rows) do
            row.text:SetWidth(words)
            local height = TextHeight(row.name, 16) + LIST_NAME_GAP + TextHeight(row.text, 12)
            row.words:SetHeight(height)
            -- The voice packs' figure as tall as the words, so the two line up beside them.
            if row.status then row.status:SetHeight(height) end
            if height > tallest then tallest = height end
        end
        local rowHeight = math.floor(tallest + (padY or LIST_PAD_Y) * 2 + 0.5)
        return LIST_INSET * 2 + Count(rows) * rowHeight, width, rowHeight, words, size
    end
    local function Place(top)
        local height, width, rowHeight, words, size = Measure()
        panel:SetWidth(width)
        panel:SetHeight(height)
        Put(panel, layout.parent, (layout:BoxSpan()), top)
        for index, row in ipairs(rows) do
            row:SetWidth(width - LIST_INSET * 2)
            row:SetHeight(rowHeight)
            Put(row, panel, LIST_INSET, -(LIST_INSET + (index - 1) * rowHeight))
            row.text:SetWidth(words)
            if size then size(row) end
            -- Search lands on the row's own place, not the whole panel's.
            row.layoutY = top - LIST_INSET - (index - 1) * rowHeight
            row.layoutHeight = rowHeight
        end
    end
    local row = layout:AddRow(Measure(), panel, { panel }, Place)
    row.measure = function() return (Measure()) end
    for _, each in ipairs(rows) do each.layoutRow = row end
    return rows
end

-- A row's or card's name in gold while it is on or chosen, else in the grey `rest`.
local function NameColor(title, lit, rest)
    if lit then
        title:SetTextColor(GOLD[1], GOLD[2], GOLD[3])
    else
        title:SetTextColor(rest, rest, rest)
    end
end

--- The modules, a row each in a list. An item is { icon, title, text, tooltip, read(), write(on),
--- apply(), disabled() -> reason or nil, status() -> kind, text, value, hint(on) -> text, button,
--- onButton(), buttonEnabled() }. Left to right: its icon in the input field's frame, its name
--- over a line about it, its voice packs (the number level with its name, what it counts level
--- with its line), the button to its page, and its checkbox.
function Layout:List(items)
    self:Columns(nil)
    local iconSize = self.compactList and LIST_ICON_COMPACT or LIST_ICON
    local panel = ListPanel(self.parent)
    local hasStatus = false
    for _, item in ipairs(items) do
        if item.status then hasStatus = true end
    end
    for _, item in ipairs(items) do
        local row = ListRow(panel, item)
        row.layoutCard = item

        local frame = InputFrame(row)
        frame:SetWidth(iconSize)
        frame:SetHeight(iconSize)
        frame:SetPoint("LEFT", row, "LEFT", LIST_PAD, 0)
        local icon = frame:CreateTexture(nil, "ARTWORK")
        icon:SetWidth(iconSize - 6)
        icon:SetHeight(iconSize - 6)
        icon:SetPoint("CENTER", frame, "CENTER", 0, 0)
        icon:SetTexture(item.icon)
        icon:SetTexCoord(0.08, 0.92, 0.08, 0.92)

        -- From the right edge in: the checkbox, the button, the count.
        local check = NewCheck(row, 26)
        check:SetPoint("RIGHT", row, "RIGHT", -LIST_PAD, 0)
        Script(check, "OnClick", function(box)
            Sound(box:GetChecked() and ON or OFF)
            item.write(box:GetChecked() and true or false)
            if item.apply then item.apply() end
            self:Refresh()
        end)
        Tooltip(check, item.title, item.tooltip)
        local edge = check

        local button
        if item.button then
            button = NewButton(row, item.button)
            button:SetPoint("RIGHT", check, "LEFT", -LIST_GAP, 0)
            Script(button, "OnClick", function() if item.onButton then item.onButton() end end)
            edge = button
        end

        local status
        if hasStatus then
            status = CreateFrame("Frame", nil, row)
            status:SetPoint("RIGHT", edge, "LEFT", -LIST_GAP, 0)
            local value = status:CreateFontString(nil, "ARTWORK", "GameFontHighlightLarge")
            value:SetPoint("TOPLEFT", status, "TOPLEFT", 0, 0)
            value:SetPoint("TOPRIGHT", status, "TOPRIGHT", 0, 0)
            value:SetJustifyH("CENTER")
            local caption = status:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
            caption:SetPoint("TOPLEFT", value, "BOTTOMLEFT", 0, -LIST_NAME_GAP)
            caption:SetPoint("TOPRIGHT", value, "BOTTOMRIGHT", 0, -LIST_NAME_GAP)
            caption:SetJustifyH("CENTER")
            if caption.SetWordWrap then caption:SetWordWrap(false) end
            function status:Set(kind, message, count)
                kind = TAG_ALIASES[kind] or kind
                self.state, self.message, self.value = kind, message, count
                if not kind then
                    self:SetAlpha(0)
                    return
                end
                self:SetAlpha(1)
                local grey = kind == "muted" and 0.5 or 1
                value:SetTextColor(grey, grey, grey)
                value:SetText(count or "")
                caption:SetTextColor(0.6, 0.6, 0.6)
                caption:SetText(message or "")
            end
            status.count, status.caption = value, caption
            -- Read by the tests and the preview.
            status.layoutStatusLine = status
            edge = status
        end

        ListWords(row, item, frame, edge)
        row.frame, row.icon = frame, icon
        row.check, row.button, row.status = check, button, status

        Script(row, "OnClick", function()
            if item.disabled and item.disabled() then return end
            Sound(item.read() and OFF or ON)
            item.write(not item.read())
            if item.apply then item.apply() end
            self:Refresh()
        end)

        local title = row.name
        function row:Update()
            local reason = item.disabled and item.disabled()
            local on = item.read() and true or false
            local live = on and not reason
            row.layoutReason, check.layoutReason = reason, reason
            row.layoutFaceOn, row.layoutFaceOff = live, reason ~= nil
            row.layoutHint = (not reason) and item.hint and item.hint(on) or nil
            check:SetChecked(live)
            if reason then check:Disable() else check:Enable() end
            if icon.SetDesaturated then icon:SetDesaturated(not live) end
            NameColor(title, live, 0.7)
            if status then
                if item.status then status:Set(item.status()) else status:Set(nil) end
            end
            if button then
                local usable = not item.buttonEnabled or item.buttonEnabled()
                if usable then button:Enable() else button:Disable() end
            end
            row.layoutChecked = live
            row:Look()
        end
        self:Index(row, item.title, item.tooltip)
    end
    local rows = panel.layoutRows
    Updater(self, function() for _, row in ipairs(rows) do row:Update() end end)

    -- The count's and the buttons' columns as wide as their widest, so they line up down the list.
    local function Right()
        local countWidth, buttonWidth = LIST_COUNT, LIST_BUTTON
        for _, row in ipairs(rows) do
            if row.status then
                local caption = row.status.caption
                local w = caption.GetStringWidth and caption:GetStringWidth() or 0
                if w + 8 > countWidth then countWidth = w + 8 end
            end
            if row.button then
                local w = (row.button.GetTextWidth and row.button:GetTextWidth() or 0) + LABEL_PADDING
                if w > buttonWidth then buttonWidth = w end
            end
        end
        countWidth, buttonWidth = math.ceil(countWidth), math.ceil(buttonWidth)
        local first = rows[1]
        local right = LIST_PAD + first.check:GetWidth() + LIST_GAP
            + (first.button and (buttonWidth + LIST_GAP) or 0) + (first.status and (countWidth + LIST_GAP) or 0)
        return right, function(row)
            if row.status then row.status:SetWidth(countWidth) end
            if row.button then row.button:SetWidth(buttonWidth) end
        end
    end
    return AddList(self, panel, iconSize, iconSize, Right, self.compactList and LIST_PAD_Y_COMPACT or nil)
end

-- A style's sketch, drawn by `item.art`, centred in its dark `screen`.
local function Sketch(screen, item)
    local sketch = CreateFrame("Frame", nil, screen)
    sketch:SetWidth(SKETCH_WIDTH)
    sketch:SetHeight(SKETCH_HEIGHT)
    sketch:SetPoint("CENTER", screen, "CENTER", 0, 0)
    sketch.width = SKETCH_WIDTH
    if item.art then item.art(sketch) end
    return sketch
end

-- What a click on a style does: choose it.
local function Chooser(layout, item, write, apply)
    return function()
        Sound(CLICK)
        write(item.value)
        if apply then apply() end
        layout:Refresh()
    end
end

--- The narrator's styles, a row each in a list, as the modules are: a sketch of the style in a
--- small dark screen at its left, its name over a line about it, and the page's checkbox at its
--- right, ticked on the chosen style only: one is always chosen, so an empty box on the others
--- offers nothing. A click on a row chooses it. An item is { value, title, text, tooltip,
--- art(frame) }; `art` draws the sketch, scaled to its screen. `labels.choose` adds a line to an
--- unchosen style's tooltip saying a click picks it.
function Layout:Choices(items, read, write, apply, labels)
    self:Columns(nil)
    labels = labels or {}
    local panel = ListPanel(self.parent)
    local scale = math.min(1, (LIST_SCREEN_WIDTH - 8) / SKETCH_WIDTH, (LIST_SCREEN_HEIGHT - 8) / SKETCH_HEIGHT)
    for _, item in ipairs(items) do
        local row = ListRow(panel, item)
        row.layoutTile = item
        local screen = InputFrame(row)
        screen:SetWidth(LIST_SCREEN_WIDTH)
        screen:SetHeight(LIST_SCREEN_HEIGHT)
        screen:SetPoint("LEFT", row, "LEFT", LIST_PAD, 0)
        local sketch = Sketch(screen, item)
        if sketch.SetScale then sketch:SetScale(scale) end

        local check = NewCheck(row, 26)
        check:SetPoint("RIGHT", row, "RIGHT", -LIST_PAD, 0)
        Tooltip(check, item.title, item.tooltip)
        ListWords(row, item, screen, check)
        row.screen, row.sketch, row.check = screen, sketch, check

        Script(row, "OnClick", Chooser(self, item, write, apply))
        Script(check, "OnClick", function() check:SetChecked(true) end)

        local title = row.name
        function row:Update()
            local chosen = read() == item.value
            row.layoutFaceOn = chosen
            row.layoutHint = (not chosen) and labels.choose or nil
            check:SetChecked(chosen)
            if chosen then check:Show() else check:Hide() end
            Layout.Grey(sketch, not chosen)
            NameColor(title, chosen, 0.7)
            row.layoutSelected = chosen
            row:Look()
        end
        self:Index(row, item.title, item.tooltip)
    end
    local rows = panel.layoutRows
    Updater(self, function() for _, row in ipairs(rows) do row:Update() end end)
    local function Right()
        return LIST_PAD + rows[1].check:GetWidth() + LIST_GAP, nil
    end
    return AddList(self, panel, LIST_SCREEN_WIDTH, LIST_SCREEN_HEIGHT, Right)
end

--- The narrator's styles, a card each, side by side, where a list is too tall (the welcome
--- window): a sketch of the style in a small dark screen across the top (the input field's frame,
--- as a module's icon has), then its name and a line about it. An item is { value, title, text, tooltip, art(frame) }; `art` draws the sketch,
--- scaled to its screen where that is narrow. `labels.choose` adds a line to an unchosen
--- style's tooltip saying a click picks it.
local STYLE_HEAD = SCREEN_HEIGHT + 10 + 16 + TITLE_GAP
local SCREEN_RIM = 6          -- inside the input frame's rim, where a tick sits on the sketch
function Layout:Tiles(items, read, write, apply, labels)
    self:Columns(nil)
    labels = labels or {}
    local parent = self.parent
    local tiles = {}
    for _, item in ipairs(items) do
        local tile = Card(parent)
        tile.layoutTile = item
        local screen = InputFrame(tile)
        screen:SetPoint("TOPLEFT", tile, "TOPLEFT", CARD_PAD, -CARD_PAD)
        screen:SetPoint("TOPRIGHT", tile, "TOPRIGHT", -CARD_PAD, -CARD_PAD)
        screen:SetHeight(SCREEN_HEIGHT)
        local sketch = Sketch(screen, item)
        local title, text = Words(tile, item)
        title:SetPoint("TOPLEFT", screen, "BOTTOMLEFT", 0, -10)
        title:SetPoint("RIGHT", tile, "RIGHT", -CARD_PAD, 0)
        text:SetPoint("TOPLEFT", title, "BOTTOMLEFT", 0, -TITLE_GAP)
        tile.screen, tile.sketch, tile.name, tile.text = screen, sketch, title, text

        Script(tile, "OnClick", Chooser(self, item, write, apply))
        -- The page's checkbox on the sketch's screen, in its top right corner inside its rim,
        -- over the picture. Only on the chosen style: one is always chosen, so an empty box on
        -- the others offers nothing.
        local check = NewCheck(tile, 26)
        check:SetPoint("TOPRIGHT", screen, "TOPRIGHT", -SCREEN_RIM, -SCREEN_RIM)
        if check.SetFrameLevel and screen.GetFrameLevel then check:SetFrameLevel(screen:GetFrameLevel() + 2) end
        Script(check, "OnClick", function() check:SetChecked(true) end)
        Tooltip(check, item.title, item.tooltip)
        tile.check = check
        Tooltip(tile, item.title, item.tooltip)
        function tile:Update()
            local chosen = read() == item.value
            tile.layoutFaceOn = chosen
            tile.layoutHint = (not chosen) and labels.choose or nil
            check:SetChecked(chosen)
            if chosen then check:Show() else check:Hide() end
            Layout.Grey(sketch, not chosen)
            NameColor(title, chosen, 1)
            tile.layoutSelected = chosen
            tile:Look()
        end
        self:Index(tile, item.title, item.tooltip)
        table.insert(tiles, tile)
    end
    Updater(self, function() for _, tile in ipairs(tiles) do tile:Update() end end)
    local foot = 8          -- under a style's words
    local row = self:AddRow(PlaceCards(self, tiles, nil, STYLE_HEAD, foot, 26), tiles[1], tiles, function(top)
        local _, width = PlaceCards(self, tiles, top, STYLE_HEAD, foot, 26)
        local scale = math.min(1, (width - CARD_PAD * 2 - 8) / SKETCH_WIDTH, (SCREEN_HEIGHT - 8) / SKETCH_HEIGHT)
        for _, tile in ipairs(tiles) do
            if tile.sketch.SetScale then tile.sketch:SetScale(scale) end
        end
    end)
    row.measure = function() return PlaceCards(self, tiles, nil, STYLE_HEAD, foot, 26) end
    row.members = tiles
    for _, tile in ipairs(tiles) do tile.layoutRow = row end
    return tiles
end

--- A link out of the game, a row of its own: its icon in the frame a module card's icon sits in,
--- where a row's label starts, and the address in a box after it, ending where a dropdown with
--- its steppers does. The game cannot open a web page: a click on either selects the address,
--- for Ctrl+C, and whatever is typed over it comes back. An item is { icon, title, tooltip, url }.
local LINK_FRAME = 32
local LINK_ICON = LINK_FRAME - 6
local LINK_SPAN = DROPDOWN_WIDTH + 64    -- a dropdown and its two steppers, from the column
function Layout:Link(item)
    self:Columns(nil)
    local parent = self.parent
    local frame = InputFrame(parent)
    frame:SetWidth(LINK_FRAME)
    frame:SetHeight(LINK_FRAME)
    if frame.EnableMouse then frame:EnableMouse(true) end
    local icon = frame:CreateTexture(nil, "ARTWORK")
    icon:SetWidth(LINK_ICON)
    icon:SetHeight(LINK_ICON)
    icon:SetPoint("CENTER", frame, "CENTER", 0, 0)
    icon:SetTexture(item.icon)
    local glow = frame:CreateTexture(nil, "HIGHLIGHT")
    glow:SetAllPoints(icon)
    glow:SetTexture(item.icon)
    if glow.SetBlendMode then glow:SetBlendMode("ADD") end
    glow:SetAlpha(0.3)
    local box = CreateFrame("EditBox", nil, parent, "InputBoxTemplate")
    box:SetAutoFocus(false)
    box:SetHeight(FIELD_HEIGHT)
    -- Text given to an edit box before it is first on screen is not drawn: it is given again
    -- each time the box shows, from its start.
    local function Fill()
        box:SetText(item.url)
        if box.SetCursorPosition then box:SetCursorPosition(0) end
    end
    Fill()
    Script(box, "OnShow", Fill)
    local function Select()
        box:SetFocus()
        box:HighlightText()
    end
    Script(box, "OnTextChanged", function()
        if box:GetText() ~= item.url then
            box:SetText(item.url)
            box:HighlightText()
        end
    end)
    Script(box, "OnEditFocusGained", function() box:HighlightText() end)
    Script(box, "OnEscapePressed", function() box:ClearFocus() end)
    Script(box, "OnEnterPressed", function() box:ClearFocus() end)
    Script(frame, "OnMouseUp", function() Sound(CLICK); Select() end)
    Tooltip(frame, item.title, item.tooltip)
    Tooltip(box, item.title, item.tooltip)
    frame.layoutLink, frame.icon, frame.box = item, icon, box
    -- One stop: A on the icon selects the address, as a click does.
    ColumnStop(frame)
    NoStop(box)
    self:Index(frame, item.title, item.tooltip)
    self:AddRow(LINK_FRAME, frame, { frame, box }, function(top)
        local x = self.left + LABEL_X
        Put(frame, parent, x, top)
        -- The input box's caps reach 5 outside it: in by as much, its art starts 10 after the icon.
        local start = x + LINK_FRAME + 15
        box:SetWidth(math.max(120, self:Column() + LINK_SPAN - 5 - start))
        Put(box, parent, start, top - math.floor((LINK_FRAME - FIELD_HEIGHT) / 2))
    end)
    return frame
end

--- A state as a row of its own, with no label: `read()` returns the kind and the words.
function Layout:Status(read)
    self:Columns(nil)
    local parent = self.parent
    local badge = NewBadge(parent)
    Updater(self, function() badge:Set(read()) end)
    ColumnStop(badge)
    self:AddRow(STATUS_HEIGHT, badge, { badge }, function(top, x) Put(badge, parent, x + LABEL_X, top) end)
    return badge
end

--- A state beside its name: the name on the left of the row, as a setting's is, and the state
--- on the dropdown's face where the setting's control would be -- a key, a count. Not a setting,
--- so search passes it by. A dropdown's width, for a column of them, as the keys are; `hug`
--- fits it to its words instead, for one standing alone.
function Layout:Badge(label, read, tooltip, hug)
    self:Columns(nil)
    local parent = self.parent
    local hit = Band(parent, ROW_HEIGHT)
    local caption = Caption(parent, label)
    local badge = NewBadge(parent)
    badge.layoutHug = hug
    Above(badge, parent)
    hit.layoutControl, badge.layoutHit, badge.layoutLabel = badge, hit, caption
    Tooltip(hit, label, tooltip)
    Updater(self, function() badge:Set(read()) end)
    badge.layoutLabel = caption
    OneStop(hit, { badge }, caption)
    self:AddRow(ROW_HEIGHT, badge, { hit, badge, caption }, function(top, x)
        PlaceBand(self, hit, top)
        PlaceLabel(self, caption, x, top)
        local column = self:Column()
        Put(badge, parent, column, top - math.floor((ROW_HEIGHT - FIELD_HEIGHT) / 2))
        badge.layoutColumn = column
    end)
    return badge
end

--- Something to have, as a voice pack is: its name on the left of the row, as a setting's is,
--- and where a setting's control would be, what `read` says of it on the dropdown's face -- its
--- version -- or, while `read` returns nothing, a button the field's width to get it.
function Layout:Download(label, read, buttonLabel, onClick, tooltip)
    self:Columns(nil)
    local parent = self.parent
    local hit = Band(parent, ROW_HEIGHT)
    local caption = Caption(parent, label)
    local field = NewBadge(parent)
    local button = NewButton(parent, buttonLabel)
    FitToLabel(button, 120)
    Script(button, "OnClick", onClick)
    Above(field, parent)
    Above(button, parent)
    hit.layoutControl, field.layoutHit, field.layoutLabel = field, hit, caption
    Tooltip(hit, label)
    Tooltip(button, label, tooltip)
    -- Shown by alpha, as a field with nothing to say is: a row's regions are all shown when
    -- the row is, so a hidden one would come back.
    local function Show()
        local kind, words = read()
        field:Set(kind, words)
        local get = not kind
        button:SetAlpha(get and 1 or 0)
        if button.EnableMouse then button:EnableMouse(get) end
        field.layoutGet = get
    end
    Updater(self, Show)
    -- A on the row is its Download button while the pack is missing.
    OneStop(hit, { field, button }, caption, nil, function()
        if field.layoutGet then button:Click() end
    end)
    -- Found by search, so "voice pack" leads to the list.
    self:Index(field, label, tooltip)
    self:AddRow(ROW_HEIGHT, field, { hit, field, button, caption }, function(top, x)
        PlaceBand(self, hit, top)
        PlaceLabel(self, caption, x, top)
        local column = self:Column()
        local y = top - math.floor((ROW_HEIGHT - FIELD_HEIGHT) / 2)
        Put(field, parent, column, y)
        Put(button, parent, column, y)
        field.layoutColumn = column
    end)
    field.layoutButton = button
    return field
end

--- Nil for the left and right buttons: they work the field and are never bound.
local function MouseKey(button)
    if button == "MiddleButton" then return "BUTTON3" end
    local number = button and button:match("^Button(%d+)$")
    return number and "BUTTON" .. number
end

--- A key for an action, set right there: its name on the left of the row and its key on the
--- dropdown's face, as Badge has them. A click on the row or the field listens for the next key
--- -- `labels.press` saying so -- and hands it to `set`, with its modifiers, as the game names
--- them ("ALT-CTRL-SHIFT-P"). Over the row, a mouse button or the wheel is a key too
--- ("BUTTON4", "MOUSEWHEELUP"). Escape, or another left click, stops listening; a right click
--- hands `set` nil, to clear it.
local MODIFIER_KEYS = { LSHIFT = true, RSHIFT = true, LCTRL = true, RCTRL = true, LALT = true, RALT = true,
    LMETA = true, RMETA = true }
function Layout:Key(label, read, set, tooltip, labels)
    self:Columns(nil)
    local parent = self.parent
    local hit = Band(parent, ROW_HEIGHT)
    local caption = Caption(parent, label)
    local field = NewBadge(parent, true)
    Above(field, parent)
    hit.layoutControl, field.layoutHit, field.layoutLabel = field, hit, caption
    OneStop(hit, { field }, caption)
    Tooltip(hit, label, tooltip)
    Tooltip(field, label, tooltip)
    local layout = self
    local function Show()
        if field.listening then
            field:Set("neutral", labels.press)
        else
            field:Set(read())
        end
    end
    -- The key handler is set only while listening, and taken away after: the client gives a
    -- frame with an OnKeyDown script every key, whether it asked for the keyboard or not, and
    -- three of them left set took every key from the game while the page was open.
    local OnKey
    local function OnWheel(_, delta) OnKey(field, delta > 0 and "MOUSEWHEELUP" or "MOUSEWHEELDOWN") end
    -- Only while listening, or the page would not scroll with the cursor over the row.
    local function ListenToWheel(on)
        for _, frame in ipairs({ hit, field }) do
            Script(frame, "OnMouseWheel", on and OnWheel or nil)
            if frame.EnableMouseWheel then frame:EnableMouseWheel(on) end
        end
    end
    local function Stop()
        field.listening = false
        ListenToWheel(false)
        Script(field, "OnKeyDown", nil)
        if field.EnableKeyboard then field:EnableKeyboard(false) end
        Show()
    end
    local function Listen()
        field.listening = true
        ListenToWheel(true)
        Script(field, "OnKeyDown", OnKey)
        if field.EnableKeyboard then field:EnableKeyboard(true) end
        -- The key is this field's: not the game's as well, nor the window's Escape.
        if field.SetPropagateKeyboardInput then field:SetPropagateKeyboardInput(false) end
        Show()
    end
    OnKey = function(_, key)
        if not field.listening or MODIFIER_KEYS[key] then return end
        if key == "ESCAPE" then
            Stop()
            return
        end
        local mods = (IsAltKeyDown and IsAltKeyDown() and "ALT-" or "")
            .. (IsControlKeyDown and IsControlKeyDown() and "CTRL-" or "")
            .. (IsShiftKeyDown and IsShiftKeyDown() and "SHIFT-" or "")
        Stop()
        set(mods .. key)
        layout:Refresh()
    end
    Script(field, "OnHide", function() if field.listening then Stop() end end)
    local function Click(_, button)
        local key = MouseKey(button)
        if key then
            OnKey(field, key)
        elseif button == "RightButton" then
            Stop()
            set(nil)
            layout:Refresh()
        elseif field.listening then
            Stop()
        else
            Listen()
        end
    end
    for _, frame in ipairs({ hit, field }) do
        if frame.RegisterForClicks then frame:RegisterForClicks("AnyUp") end
        Script(frame, "OnClick", Click)
    end
    Updater(self, Show)
    self:Index(field, label, tooltip)
    self:AddRow(ROW_HEIGHT, field, { hit, field, caption }, function(top, x)
        PlaceBand(self, hit, top)
        PlaceLabel(self, caption, x, top)
        local column = self:Column()
        Put(field, parent, column, top - math.floor((ROW_HEIGHT - FIELD_HEIGHT) / 2))
        field.layoutColumn = column
    end)
    return field
end

--- The top of a page, as the game's settings head one (SettingsListTemplate's Header): its name
--- in GameFontHighlightHuge, white, at 7, -22 from the canvas's top left; a Defaults button at
--- its top right (Layout:Defaults); the game's divider 50 down, at its own size, across the
--- middle. `icon` is taken and not drawn, for the pages that pass it. `text`, where given, is a
--- paragraph under the divider, above the first section: the welcome window's, which says what
--- it is for. The game's settings pages have none, and neither do Spoken's: they pass nil.
--- On a page that scrolls (Layout.Scroll) the header stays put, as the game's does: it is drawn
--- on the canvas over the scroll view, which starts under the divider, so the rows scroll up
--- and go out of sight under it.
function Layout:Intro(icon, title, text)
    local scroller = self.parent.layoutScroller
    local parent = scroller and scroller.outer or self.parent
    if scroller then scroller:SetTop(HEADER_HEIGHT + 2) end
    local name = parent:CreateFontString(nil, "ARTWORK", "GameFontHighlightHuge")
    name:SetJustifyH("LEFT")
    name:SetText(title)
    local rule = Rule(parent)
    local layout = self
    local regions = { name, rule }
    -- On the page rather than the header's holder, so on a page that scrolls it scrolls with the
    -- rows under it. Softer than a setting's name, as a header's description is.
    local body
    if text then
        body = self.parent:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
        body:SetJustifyH("LEFT")
        body:SetJustifyV("TOP")
        body:SetTextColor(0.78, 0.78, 0.78)
        body:SetText(text)
        table.insert(regions, body)
    end
    local item = { kind = "intro", regions = regions, measure = function() return HEADER_HEIGHT end,
        place = function()
            -- On a settings page, across the canvas as the game's header is. In a window of its
            -- own (the welcome), the divider from layout.titleX, set out from the rows as a
            -- settings page's name is, to as far past their other side; the name at titleX, or
            -- over the middle where the layout is centred.
            local width = parent.GetWidth and parent:GetWidth() or (layout.left + layout:Width())
            local titleX, centre, span = SECTION_TITLE_X, width / 2, width - SECTION_TITLE_X * 2
            if layout.titleX then
                titleX = layout.titleX
                centre = layout.left + layout:Width() / 2
                span = layout:Width() + (layout.left - titleX) * 2
            end
            if layout.centred then
                name:SetJustifyH("CENTER")
                name:ClearAllPoints()
                name:SetPoint("TOP", parent, "TOPLEFT", math.floor(centre), -22)
            else
                Put(name, parent, titleX, -22)
            end
            rule:ClearAllPoints()
            rule:SetPoint("TOP", parent, "TOPLEFT", math.floor(centre), -HEADER_HEIGHT)
            if not rule.layoutAtlas then rule:SetWidth(span) end
            local defaults = layout.defaults
            if defaults then
                defaults:ClearAllPoints()
                defaults:SetPoint("TOPRIGHT", parent, "TOPLEFT", width - 36, -16)
            end
        end }
    if body then
        -- Put at `top`, in line with the sections' titles and as wide as the rows; hands back
        -- where what follows it starts.
        item.body = function(top)
            local width = layout:Width() - SECTION_TITLE_X * 2
            if layout.centred then body:SetJustifyH("CENTER") end
            body:SetWidth(width)
            Put(body, layout.parent, layout.left + SECTION_TITLE_X, top)
            local height = TextHeight(body, 32)
            body:SetHeight(height)
            return top - height - HEADER_PAD
        end
    end
    table.insert(self.items, item)
    self.intro = { name = name, rule = rule, text = body, holder = parent, fixed = scroller and true or false }
    self.empty = false
    self.dirty = true
    return name
end

--- Putting a page back to its defaults: the header's Defaults button where the page has the
--- game's header, or a button of its own in a `title` section at the end where it has not.
function Layout:StartOver(title, label, onClick, tooltip)
    if self.intro then
        return self:Defaults(onClick, nil, tooltip)
    end
    self:Section(title)
    return self:Button(label, 200, onClick, tooltip)
end

--- The page's Defaults button, in its header's top right as the game's settings have one: 96 by
--- 22, red. A page with no header gets it as a button row instead.
function Layout:Defaults(onClick, label, tooltip)
    label = label or _G.SETTINGS_DEFAULTS or "Defaults"
    if not self.intro then
        return self:Button(label, nil, onClick, tooltip)
    end
    local holder = self.intro.holder
    local button = NewButton(holder, label)
    button:SetWidth(DEFAULTS_WIDTH)
    Script(button, "OnClick", onClick)
    Above(button, holder)
    Tooltip(button, label, tooltip)
    DownToFirstRow(button, function()
        local rows = {}
        EachRow(self, function(row) table.insert(rows, row) end)
        return rows
    end)
    self.defaults = button
    self.dirty = true
    return button
end

--- A flat rectangle inside `parent`, for the sketches on tiles: `x`, `y` from its top left.
function Layout.Rect(parent, x, y, width, height, r, g, b, a)
    -- White, tinted: Grey recolours it by its tint alone. Setting a flat colour again on this
    -- client drops rects at random.
    local texture = Flat(parent, "ARTWORK", 1, 1, 1, 1)
    texture:SetVertexColor(r, g, b)
    texture:SetAlpha(a or 1)
    texture:SetPoint("TOPLEFT", parent, "TOPLEFT", x, -y)
    texture:SetWidth(width)
    texture:SetHeight(height)
    texture.layoutColor = { r, g, b }
    parent.layoutRects = parent.layoutRects or {}
    table.insert(parent.layoutRects, texture)
    return texture
end

--- A sketch drawn with Rect in grey, or back in its own colours: a narrator style not chosen
--- greys out as a module's icon does while it is off. Each rect is tinted at its own
--- brightness, since a flat colour does not desaturate on every client.
function Layout.Grey(art, grey)
    if not art.layoutRects then return end
    for _, texture in ipairs(art.layoutRects) do
        local c = texture.layoutColor
        if grey then
            local l = c[1] * 0.3 + c[2] * 0.59 + c[3] * 0.11
            texture:SetVertexColor(l, l, l)
        else
            texture:SetVertexColor(c[1], c[2], c[3])
        end
    end
    art.layoutGrey = grey and true or false
end

--------------------------------------------------------------------------------
-- Scrolling
--------------------------------------------------------------------------------
--
-- Settings.RegisterCanvasLayoutCategory hands the addon a fixed-size canvas and does
-- nothing else: a canvas taller than the settings window does not scroll, and does not
-- even clip, so the overflow draws over the game world. Any panel that can outgrow one
-- screen has to bring its own viewport, and a panel of sections always can.
--
-- The scrollbar is hand-rolled: ScrollFrameTemplate needs XML KeyValues naming a
-- scrollBarTemplate, none of which can be verified without launching the client, while a
-- track and a thumb are deterministic.

local SCROLL_STEP = 32
local BAR_WIDTH = 6
local MIN_THUMB = 20

local Scroller = {}
Scroller.__index = Scroller

local function Clamp(value, low, high)
    if value < low then
        return low
    elseif value > high then
        return high
    end
    return value
end

--------------------------------------------------------------------------------
-- Scrollbar
--------------------------------------------------------------------------------

-- Measures and redraws the bar, and NOTHING ELSE. In particular it must never
-- scroll: OnVerticalScroll calls it, so a SetVerticalScroll in here is an infinite
-- recursion and a dead settings panel. Moving the scroll position is ScrollTo's
-- job, and Recalculate below is what calls it when the range changes.
function Scroller:UpdateScrollBar()
    local viewHeight = self.frame:GetHeight() or 0
    local contentHeight = self.contentHeight or 0
    local range = contentHeight - viewHeight

    -- Nothing to scroll: keep the bar out of the way entirely.
    if range <= 1 or viewHeight <= 0 then
        self.range = 0
        self.bar:Hide()
        return
    end

    self.range = range
    self.bar:Show()

    local barHeight = self.bar:GetHeight() or 0
    local thumbHeight = Clamp((viewHeight / contentHeight) * barHeight, MIN_THUMB, barHeight)
    self.thumb:SetHeight(thumbHeight)

    local travel = barHeight - thumbHeight
    local fraction = range > 0 and (self.frame:GetVerticalScroll() / range) or 0
    self.thumb:ClearAllPoints()
    self.thumb:SetPoint("TOP", self.bar, "TOP", 0, -Clamp(fraction * travel, 0, travel))
end

function Scroller:ScrollTo(value)
    self.frame:SetVerticalScroll(Clamp(value, 0, self.range or 0))
end

-- Start the view `offset` under the canvas's top, leaving that much to a fixed header.
function Scroller:SetTop(offset)
    self.top = offset
    self.frame:ClearAllPoints()
    self.frame:SetPoint("TOPLEFT", self.outer, "TOPLEFT", 0, -offset)
    self.frame:SetPoint("BOTTOMRIGHT", self.outer, "BOTTOMRIGHT", 0, 0)
    self:Recalculate()
end

-- Re-measure, then pull the scroll position back inside whatever range is left.
-- Without the second half, shrinking the viewport's content leaves the view parked
-- past the end of it, showing empty space under the last control.
function Scroller:Recalculate()
    self:UpdateScrollBar()
    self:ScrollTo(self.frame:GetVerticalScroll())
end

-- How tall the content actually is. The caller knows, because it laid the widgets
-- out; nothing here can measure a frame whose children are absolutely positioned.
function Scroller:SetContentHeight(height)
    self.contentHeight = height
    self.child:SetHeight(height)
    self:Recalculate()
end

-- The game's minimal scroll bar (MinimalScrollBar): its track and its small thumb, each drawn
-- in three pieces, where the client has them; a plain bar where it does not.
local function ThreePiece(frame, layer, top, middle, bottom)
    local first = AtlasTexture(frame, layer, top, true)
    local last = AtlasTexture(frame, layer, bottom, true)
    local mid = AtlasTexture(frame, layer, middle, false)
    if not (first and last and mid) then return nil end
    first:SetPoint("TOP", frame, "TOP", 0, 0)
    last:SetPoint("BOTTOM", frame, "BOTTOM", 0, 0)
    mid:SetPoint("TOPLEFT", first, "BOTTOMLEFT", 0, 0)
    mid:SetPoint("BOTTOMRIGHT", last, "TOPRIGHT", 0, 0)
    return { first, mid, last }
end

local function BuildScrollBar(view, parent)
    local minimal = HasAtlas("minimal-scrollbar-track-top")
    local barWidth = minimal and 8 or BAR_WIDTH
    view.barWidth = barWidth
    local bar = CreateFrame("Frame", nil, parent)
    bar:SetWidth(barWidth)
    bar:SetPoint("TOPRIGHT", view.frame, "TOPRIGHT", 0, minimal and -4 or 0)
    bar:SetPoint("BOTTOMRIGHT", view.frame, "BOTTOMRIGHT", 0, minimal and 7 or 0)
    bar:Hide()

    if not (minimal and ThreePiece(bar, "BACKGROUND", "minimal-scrollbar-track-top",
        "!minimal-scrollbar-track-middle", "minimal-scrollbar-track-bottom")) then
        local track = bar:CreateTexture(nil, "BACKGROUND")
        track:SetAllPoints()
        track:SetColorTexture(1, 1, 1, 0.06)
    end

    local thumb = CreateFrame("Button", nil, bar)
    -- A drag the controller cannot make; its cursor scrolls the page to the row it is on.
    NoStop(thumb)
    thumb:SetWidth(barWidth)
    thumb:SetHeight(MIN_THUMB)
    thumb:SetPoint("TOP", bar, "TOP", 0, 0)

    local pieces = minimal and ThreePiece(thumb, "ARTWORK", "minimal-scrollbar-small-thumb-top",
        "minimal-scrollbar-small-thumb-middle", "minimal-scrollbar-small-thumb-bottom")
    local thumbTex
    if not pieces then
        thumbTex = thumb:CreateTexture(nil, "ARTWORK")
        thumbTex:SetAllPoints()
    end
    local over = false
    -- Brighter under the pointer and while held, as the game's thumb is.
    local function Look()
        local alpha = (view.dragging or over) and 1 or 0.8
        if view.flatThumb then
            view.flatThumb:SetColorTexture(1, 1, 1, (view.dragging or over) and 0.5 or 0.3)
            return
        end
        if pieces then
            for _, piece in ipairs(pieces) do piece:SetAlpha(alpha) end
        else
            thumbTex:SetColorTexture(1, 0.82, 0, (view.dragging or over) and 0.75 or 0.45)
        end
    end
    Look()
    -- A UI look draws the bar its own way; `repaint` takes the strip it draws for the thumb.
    if Layout.dressScrollBar then
        Layout.dressScrollBar(bar, thumb, function(strip) view.flatThumb = strip; Look() end)
    end

    Script(thumb, "OnEnter", function() over = true; Look() end)
    Script(thumb, "OnLeave", function() over = false; Look() end)

    -- The cursor's height in the bar's own units: the settings window has a scale of its own,
    -- so UIParent's would move the thumb faster or slower than the pointer.
    local function CursorY()
        local _, y = GetCursorPosition()
        local scale = (bar.GetEffectiveScale and bar:GetEffectiveScale())
            or (UIParent and UIParent:GetEffectiveScale()) or 1
        return y / scale
    end
    -- Held from the press, as the game's is, not from a drag the client starts a few pixels
    -- later; and held where it was taken, so the thumb moves with the pointer rather than
    -- jumping to centre on it.
    local function Release()
        if not view.dragging then return end
        view.dragging = false
        Script(bar, "OnUpdate", nil)
        Look()
        Sound(TICK)
    end

    -- Map the cursor's Y position onto the scroll range, every frame only while the thumb is held.
    local function Follow()
        -- Let go outside the client's window, the thumb never hears it.
        if IsMouseButtonDown and not IsMouseButtonDown("LeftButton") then
            Release()
            return
        end

        local barHeight = bar:GetHeight() or 0
        local thumbHeight = thumb:GetHeight() or 0
        local travel = barHeight - thumbHeight
        if travel <= 0 then
            return
        end

        local offset = (bar:GetTop() or 0) - (CursorY() + (view.grab or thumbHeight / 2))
        view:ScrollTo((Clamp(offset, 0, travel) / travel) * (view.range or 0))
    end

    Script(thumb, "OnMouseDown", function(_, button)
        if button and button ~= "LeftButton" then return end
        view.grab = (thumb:GetTop() or 0) - CursorY()
        view.dragging = true
        Script(bar, "OnUpdate", Follow)
        Look()
    end)
    Script(thumb, "OnMouseUp", Release)
    Script(thumb, "OnHide", Release)

    view.bar = bar
    view.thumb = thumb
end

--------------------------------------------------------------------------------
-- Construction
--------------------------------------------------------------------------------

-- Fills `parent`. Anchor widgets inside the returned `child`, then call
-- SetContentHeight with how far down they reach.
function Layout.Scroll(parent)
    local view = setmetatable({}, Scroller)
    view.range = 0
    view.contentHeight = 0

    local scroll = CreateFrame("ScrollFrame", nil, parent)
    scroll:SetAllPoints(parent)
    if scroll.SetClipsChildren then
        scroll:SetClipsChildren(true)
    end
    scroll:EnableMouseWheel(true)
    Script(scroll, "OnMouseWheel", function(_, delta)
        view:ScrollTo(scroll:GetVerticalScroll() - (delta * SCROLL_STEP))
    end)
    Script(scroll, "OnVerticalScroll", function()
        view:UpdateScrollBar()
    end)

    local child = CreateFrame("Frame", nil, scroll)
    child:SetSize(1, 1)
    scroll:SetScrollChild(child)

    view.frame = scroll
    view.child = child
    view.outer = parent
    -- Found by Layout:Intro, which puts a page's header on the canvas over the view.
    child.layoutScroller = view

    BuildScrollBar(view, parent)

    -- A canvas has no resolved size until the settings window lays it out, so the
    -- viewport height -- and with it whether there is anything to scroll at all --
    -- is not known at construction time. Setting the child's width does not resize
    -- the ScrollFrame, so this cannot recurse.
    -- Belt and braces: the settings window can size its canvas before this is ever
    -- shown, in which case OnSizeChanged has already fired and there is nothing to
    -- recompute -- but a bar left hidden because the height was still 0 at that
    -- moment is invisible until something else resizes.
    Script(scroll, "OnShow", function()
        view:Recalculate()
    end)

    Script(scroll, "OnSizeChanged", function(self)
        local width = self:GetWidth() or 0
        if width > 0 then
            child:SetWidth(width - (view.barWidth or BAR_WIDTH) - 2)
        end
        view:Recalculate()
    end)

    return view
end

SpokenLayout = Layout

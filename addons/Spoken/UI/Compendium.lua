-- Azeroth's Compendium: one window, a tab for each Spoken part that has something to browse --
-- the quests (Spoken Quests), the places (Spoken Places), the writings (Spoken Readables) -- each a
-- list on the left and a page on the right.
--
-- Spoken's, so every module's tab shares one window. The window is the game's portrait frame, resizable from its corner
-- and folding down to the list. The list is a search box over an inset of rows, with the tab's
-- switches (Started Only, Discovered Only, Found Only and the like) in the filter menu beside the
-- search. Its rows are drawn in the professions window's look: its header bar across the list for
-- a banner (a continent, a section, a type of writing), and a line for everything
-- else: a group of lines (a place, a chain, a kind of quest or of writing) with its plus or minus
-- and numbers, and each single thing with its tick, quest mark or padlock. What is inside an open
-- group is indented under it. What the rows are, what a click
-- does and the page beside them are each
-- tab's own.
--
-- A tab: SpokenCompendium:Register(key, { label, order, build(panel), onShow(panel), open(),
-- enabled(), unlock = { get(), set(value) } }). build lays the tab out in `panel`, which fills the
-- window, and sets panel.pageInset, folded away with the window. open shows the tab as its part
-- wants it opened, enabled says whether its part is on, and unlock is its Unlock switch, which Spoken's page shows
-- (SpokenCompendium:Toggle opens the window from there and from the minimap menu). Shared
-- with the tabs too: the zones' tree (C.MapName, C.ContinentOf, C.CITY_IN, C.BATTLEGROUNDS and
-- C.OpenAround, C.OpenZone, C.PlayerZone, C.PlayerContinent to open it where the player stands),
-- the page's inset (C.PageHolder) and the parchment page (C.NewPage). The window's size is kept in
-- Spoken's settings.
--
-- Not under setfenv(1, SpokenEnv): the frames are built here, and the client's mixins are looked
-- up in the calling function's environment.

local C = { tabs = {} }
SpokenCompendium = C

--- Runs `dress(skin)`, with EllesmereUI's skinning API, while Spoken's windows wear its look; never
--- otherwise. The tabs' modules dress their own frames with it too.
function C.Ellesmere(dress)
	local ellesmere = SpokenEnv and SpokenEnv.Ellesmere
	if ellesmere then ellesmere:When(dress) end
end

--- `frame`'s title in EllesmereUI's font and white, as its own windows have theirs.
function C.EllesmereTitle(skin, frame)
	local container = type(frame.TitleContainer) == "table" and frame.TitleContainer
	local title = container and container.TitleText or frame.TitleText or frame.titleText
	if type(title) ~= "table" or not title.SetTextColor then return end
	-- In its font only where it writes the client's language, as every other text of Spoken's.
	if SpokenEnv.Ellesmere:Font() then skin.Font(title) end
	skin.White(title)
end

local WINDOW_WIDTH = 920
local WINDOW_HEIGHT = 600
local WINDOW_MIN_HEIGHT = 360
-- Room for the longest zone name in any language (Portuguese's Cordilheira das Torres de
-- Pedra) beside its count, found out of all and the share: 27/27 · 100%.
local LIST_WIDTH = 353
-- The narrowest the page beside the list lays out at.
local PAGE_MIN_WIDTH = 278
local BANNER_ROW = 28
local BANNER_GAP = 14         -- above each banner but the first
local BANNER_IN = 10          -- a banner's plus or minus from its left
local BANNER_DROP = 1.5       -- a flat banner's plus or minus sits this much under its row's middle
local BANNER_TEXT = 32        -- a banner's name from its left
local FIRST_GAP = 2           -- above the first row
local LEAF_ROW = 22
-- A group (a place, a quest chain, a zone's dungeons, a zone's letters): one line, its plus or
-- minus at the left, its name over theirs, its numbers on the right.
local GROUP_ROW = 24
-- The quest log's plus and minus are drawn 2 left of their picture's middle: the picture moves
-- right by that, so the sign sits in the step's column.
local TOGGLE_SHIFT = 2
local LEAF_GAP = 4            -- between a banner and the first line under it
local NEST_AFTER = 2          -- more under an open group's contents, for each one closed there
local NEST_STEP = 16          -- what an open group holds, this far in under it
-- The plus or minus and the chosen row's light stand this far into the step.
local RAIL_X = 12
-- A line's name stands this much over its middle, which the font's own spacing leaves a little low; its
-- numbers, in a smaller face, one more so that their foot is the name's, and its tick or quest mark as
-- far as the name.
local TEXT_LIFT, COUNT_LIFT = 1, 2
local LIST_LEFT, LIST_RIGHT = 6, 6
-- The scroll bar stands BAR_SIDE in from the scroll frame's right, BAR_HEAD down from its top and BAR_FOOT
-- up from its foot. With the rows' own margins that leaves 8 px, measured in the game, between the
-- inset's border and the rows, between the border and the bar, and between the rows and the bar.
-- The scroll child ends BAR_ROOM short of the bar, and the rows LIST_RIGHT short of the child's edge.
local BAR_SIDE, BAR_HEAD, BAR_FOOT, BAR_ROOM = 6, 8, 4, 1
-- What a banner holds sits this far in from it, one step down the tree; with no banners, nothing
-- is set in.
local UNDER_BANNER_IN = 20.4
local LIST_TOP, LIST_FOOT = 6, 8
local SCROLL_STEP = 60
local GRABBER_SIZE = 16
local FILTER_ROOM = 26       -- what the search box gives up for the filter menu's arrow beside it
local NAME = "SpokenCompendiumWindow"
local VERSION = SpokenEnv and SpokenEnv.Version
-- Era's client, Season of Discovery's too: its frames, atlases and art predate Forever's.
local IS_ERA = VERSION and (VERSION.Variant == "era" or VERSION.Variant == "sod")
-- The window's portrait: a tome from the game, the Compendium's own rather than any one part's.
-- inv_toy_booklibrary, by file id.
-- Classic Era does not have that modern file, so keep the icon that was used before it.
local ICON = IS_ERA and [[Interface\Icons\INV_Misc_Book_11]] or 5341597
C.ICON = ICON

local GRABBER_UP = [[Interface\ChatFrame\UI-ChatIM-SizeGrabber-Up]]
local GRABBER_DOWN = [[Interface\ChatFrame\UI-ChatIM-SizeGrabber-Down]]
local GRABBER_HIGHLIGHT = [[Interface\ChatFrame\UI-ChatIM-SizeGrabber-Highlight]]
local SMALLER_UP = [[Interface\Buttons\UI-Panel-SmallerButton-Up]]
local SMALLER_DOWN = [[Interface\Buttons\UI-Panel-SmallerButton-Down]]
local BIGGER_UP = [[Interface\Buttons\UI-Panel-BiggerButton-Up]]
local BIGGER_DOWN = [[Interface\Buttons\UI-Panel-BiggerButton-Down]]
local PANEL_HI = [[Interface\Buttons\UI-Panel-MinimizeButton-Highlight]]

--------------------------------------------------------------------------------
-- Art with a way out
--------------------------------------------------------------------------------

local function HasAtlas(name)
	return C_Texture and C_Texture.GetAtlasInfo and C_Texture.GetAtlasInfo(name) ~= nil or false
end

-- Paint `texture` with the game's atlas and say so, or leave it alone and say not: a missing
-- atlas draws nothing at all.
local function Atlas(texture, atlas, useAtlasSize)
	if texture.SetAtlas and HasAtlas(atlas) then
		texture:SetAtlas(atlas, useAtlasSize)
		return true
	end
	return false
end

-- Classic Era has the old backdrop API and the old panel textures, while Forever keeps the
-- modern InsetFrameTemplate and its atlas art. Use only the classic art here: changing the
-- template on Forever makes its compendium lose the textures that are already correct there.
local ERA_INSET_BACKDROP = {
	bgFile = [[Interface\Tooltips\UI-Tooltip-Background]],
	edgeFile = [[Interface\Tooltips\UI-Tooltip-Border]],
	tile = true, tileSize = 16, edgeSize = 16,
	insets = { left = 3, right = 3, top = 3, bottom = 3 },
}

local function NewInset(parent)
	local template = IS_ERA and "BackdropTemplate" or "InsetFrameTemplate"
	local ok, inset = pcall(CreateFrame, "Frame", nil, parent, template)
	if not ok or not inset then inset = CreateFrame("Frame", nil, parent) end
	if IS_ERA and inset.SetBackdrop then
		inset:SetBackdrop(ERA_INSET_BACKDROP)
		inset:SetBackdropColor(0.08, 0.06, 0.04, 1)
		inset:SetBackdropBorderColor(0.45, 0.35, 0.22, 1)
	end
	return inset
end

-- Where `atlas` sits in its file, for drawing a piece of it: nil where the client has not got it,
-- or does not say.
local function AtlasSpot(atlas)
	local info = C_Texture and C_Texture.GetAtlasInfo and C_Texture.GetAtlasInfo(atlas)
	local file = info and (info.file or info.filename)
	if not file or not info.leftTexCoord or not info.rightTexCoord or not info.topTexCoord
		or not info.bottomTexCoord or (info.width or 0) <= 0 or (info.height or 0) <= 0 then
		return nil
	end
	return info
end

local function Sound(kit)
	if SpokenLayout and SpokenLayout.Sound then SpokenLayout.Sound(kit) end
end

--------------------------------------------------------------------------------
-- The tabs
--------------------------------------------------------------------------------

local window, tabButtons
-- In EllesmereUI's look, the panel colour the tabs are boxes of, opaque; nil otherwise.
local flatTabs
local function TabColor(skin)
	local r, g, b = skin.GetPanelColor()
	return { r or 0.08, g or 0.08, b or 0.08, 1 }
end
local active
-- Whether the player has chosen a tab with the tabs along the window's foot this session: until
-- then the window opens on the first tab (C:Toggle), not on whichever a part opened it on last.
local picked = false
local minimized = false
local resizer, minimizeButton, minimizeFrame
-- The window under Forever's controller UI. Declared here because the window's code above its
-- section calls into it.
local Pad = { pages = {} }

local function Ordered()
	local list = {}
	for key, tab in pairs(C.tabs) do
		tab.key = key
		table.insert(list, tab)
	end
	table.sort(list, function(a, b)
		if (a.order or 0) ~= (b.order or 0) then return (a.order or 0) < (b.order or 0) end
		return a.key < b.key
	end)
	return list
end

-- Spoken's settings, where the window's size is kept: nil before they have loaded.
local function Profile()
	local addon = SpokenEnv and SpokenEnv.Addon
	return addon and addon.db and addon.db.profile
end
local SIZE_KEYS = { width = "CompendiumWidth", height = "CompendiumHeight" }

-- The list's margins inside the window, left and right, and how far below its top the tab's
-- content starts: a templated frame's portrait takes the top-left corner.
function C.Margins()
	if window and window.templated then
		return 6, 6, -24
	end
	return 14, 12, -36
end

--------------------------------------------------------------------------------
-- The window's size
--------------------------------------------------------------------------------

local function CollapsedWidth()
	local left, right = C.Margins()
	return LIST_WIDTH + left + right
end

local function MinWidth()
	local left, right = C.Margins()
	return LIST_WIDTH + left + right + PAGE_MIN_WIDTH
end

local function ScreenMaxWidth()
	return math.floor((UIParent:GetWidth() or 1920) * 0.95)
end

local function ScreenMaxHeight()
	return math.floor((UIParent:GetHeight() or 1080) * 0.95)
end

local function ApplyResizeBounds()
	local maxW = minimized and CollapsedWidth() or ScreenMaxWidth()
	local minW = minimized and CollapsedWidth() or MinWidth()
	if window.SetResizeBounds then
		window:SetResizeBounds(minW, WINDOW_MIN_HEIGHT, maxW, ScreenMaxHeight())
	else
		window:SetMinResize(minW, WINDOW_MIN_HEIGHT)
		window:SetMaxResize(maxW, ScreenMaxHeight())
	end
end

-- StartSizing does not hold the opposite corner still. Anchored at CENTER, that corner moves
-- away from the cursor every frame and the size runs to its bound.
local function PinTopLeft()
	local left, top = window:GetLeft(), window:GetTop()
	if not left or not top then
		return
	end
	window:ClearAllPoints()
	window:SetPoint("TOPLEFT", UIParent, "BOTTOMLEFT", left, top)
end

-- Saved sizes are clamped on the way in: a size persisted by the runaway would otherwise
-- reopen at the bound for good.
local function SavedSize(key, min, max, fallback)
	local profile = Profile()
	local saved = profile and profile[SIZE_KEYS[key]]
	if type(saved) ~= "number" or saved < min then
		return fallback
	end
	return math.min(saved, max)
end

local function ExpandedWidth()
	return SavedSize("width", MinWidth(), ScreenMaxWidth(), WINDOW_WIDTH)
end

local function SavedHeight()
	return SavedSize("height", WINDOW_MIN_HEIGHT, ScreenMaxHeight(), WINDOW_HEIGHT)
end

local function SaveWindowSize()
	local profile = Profile()
	local width, height = window:GetSize()
	if not profile or not width or not height or width <= 0 or height <= 0 then
		return
	end
	profile[SIZE_KEYS.height] = math.floor(height + 0.5)
	if not minimized then
		profile[SIZE_KEYS.width] = math.floor(width + 0.5)
	end
end

-- In EllesmereUI's look the fold and unfold buttons as it draws the world map's: the game's quest
-- tracker collapse and expand arrows, 16 across, 2 left of the button's middle, desaturated, white at
-- 75% and whole under the pointer. Where the client has not got them, the game's own buttons stay.
local FOLD_GLYPH, UNFOLD_GLYPH = "UI-QuestTrackerButton-Secondary-Collapse", "UI-QuestTrackerButton-Secondary-Expand"

-- The world map's fold buttons against its close button, which EllesmereUI leaves where the game puts
-- them: the fold's anchor, the buttons' size and the close button's anchor and size. Nil where the client
-- has no such map, or has not laid it out yet: a frame never shown reads 0 across.
local function MapFold()
	local border = _G.WorldMapFrame and type(WorldMapFrame.BorderFrame) == "table" and WorldMapFrame.BorderFrame
	local mm = border and border.MaximizeMinimizeFrame
	local close = border and border.CloseButton
	if type(mm) ~= "table" or type(close) ~= "table" or type(mm.GetPoint) ~= "function" then return nil end
	local point, relativeTo, relativePoint, x, y = mm:GetPoint(1)
	if relativeTo ~= close then return nil end
	local button = type(mm.MinimizeButton) == "table" and mm.MinimizeButton or mm
	if (close:GetWidth() or 0) <= 0 or (close:GetHeight() or 0) <= 0 or (button:GetWidth() or 0) <= 0
		or (button:GetHeight() or 0) <= 0 then
		return nil
	end
	-- Where the map puts its close button on its frame, where it is anchored to it.
	local closePoint, closeRelative, closeRelativePoint, closeX, closeY
	if type(close.GetPoint) == "function" then
		closePoint, closeRelative, closeRelativePoint, closeX, closeY = close:GetPoint(1)
		if closeRelative ~= border then closePoint = nil end
	end
	return { point = point, relativePoint = relativePoint, x = x or 0, y = y or 0,
		closePoint = closePoint, closeRelativePoint = closeRelativePoint, closeX = closeX or 0, closeY = closeY or 0,
		buttonWidth = button:GetWidth(), buttonHeight = button:GetHeight(),
		closeWidth = close:GetWidth(), closeHeight = close:GetHeight() }
end

-- EllesmereUI's look has a fold button of its own: a plain button with the quest tracker's arrow on
-- it, the game's template hidden. The template draws its red art again as the window folds and shows,
-- and the arrow drawn over it could be lost with it. Nil where the client has not got the arrows.
local flatFold
local function FlatFold(parent, close)
	if not (HasAtlas(FOLD_GLYPH) and HasAtlas(UNFOLD_GLYPH)) then return nil end
	local button = CreateFrame("Button", nil, parent)
	button:SetSize(close:GetWidth(), close:GetHeight())
	button:SetPoint("TOPRIGHT", close, "TOPLEFT", 0, 0)
	button:SetFrameLevel(close:GetFrameLevel() + 1)
	local glyph = button:CreateTexture(nil, "OVERLAY")
	glyph:SetSize(16, 16)
	glyph:SetPoint("CENTER", button, "CENTER", -2, 0)
	if glyph.SetDesaturated then glyph:SetDesaturated(true) end
	glyph:SetVertexColor(1, 1, 1, 0.75)
	button.flatGlyph = glyph
	button:SetScript("OnEnter", function() glyph:SetVertexColor(1, 1, 1, 1) end)
	button:SetScript("OnLeave", function() glyph:SetVertexColor(1, 1, 1, 0.75) end)
	return button
end
local function FoldGlyph(button, fold)
	button.flatGlyph:SetAtlas(fold and FOLD_GLYPH or UNFOLD_GLYPH, false)
end

local function SetCollapseArrow()
	if flatFold then FoldGlyph(flatFold, not minimized) end
	if minimizeFrame then
		minimizeFrame.MaximizeButton:SetShown(minimized)
		minimizeFrame.MinimizeButton:SetShown(not minimized)
		return
	end
	if not minimizeButton then
		return
	end
	if minimized then
		minimizeButton:SetNormalTexture(BIGGER_UP)
		minimizeButton:SetPushedTexture(BIGGER_DOWN)
	else
		minimizeButton:SetNormalTexture(SMALLER_UP)
		minimizeButton:SetPushedTexture(SMALLER_DOWN)
	end
end

-- Folded down to the list: the page goes, and only the height resizes, so folding never reflows
-- the rows.
local function ShowPages()
	for _, tab in pairs(C.tabs) do
		if tab.panel and tab.panel.pageInset then tab.panel.pageInset:SetShown(not minimized) end
	end
end

local function SetMinimized(want)
	if not window or want == minimized then
		return
	end
	minimized = want
	ApplyResizeBounds()
	PinTopLeft()
	window:SetWidth(minimized and CollapsedWidth() or ExpandedWidth())
	ShowPages()
	SetCollapseArrow()
	if not minimized and active and C.tabs[active].panel and C.tabs[active].panel.Refresh then
		C.tabs[active].panel:Refresh()
	end
	Pad.Retarget()
end

--------------------------------------------------------------------------------
-- Construction
--------------------------------------------------------------------------------

-- The game's portrait frame where the client has it: its border, title bar, portrait and close
-- button. A plain dialog box where it does not.
local function NewWindow(title, icon)
	local ok, frame = pcall(CreateFrame, "Frame", NAME, UIParent, "PortraitFrameTemplate")
	if ok and frame and frame.SetTitle then
		frame:SetTitle(title)
		if frame.SetPortraitToAsset and icon then frame:SetPortraitToAsset(icon) end
		frame.templated = true
		return frame
	end
	frame = CreateFrame("Frame", NAME, UIParent, "BackdropTemplate")
	frame:SetBackdrop({
		bgFile = "Interface\\DialogFrame\\UI-DialogBox-Background-Dark",
		edgeFile = "Interface\\DialogFrame\\UI-DialogBox-Border",
		tile = true, tileSize = 32, edgeSize = 32,
		insets = { left = 11, right = 12, top = 12, bottom = 11 },
	})
	local text = frame:CreateFontString(nil, "ARTWORK", "GameFontNormal")
	text:SetPoint("TOP", frame, "TOP", 0, -14)
	text:SetText(title)
	frame.titleText = text
	local close = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
	close:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -10, -8)
	close:SetScript("OnClick", function() frame:Hide() end)
	frame.CloseButton = close
	return frame
end

local function BuildChrome()
	local close = type(window.CloseButton) == "table" and window.CloseButton
	if close then
		local buttonSize = math.max((close:GetWidth() > 0 and close:GetWidth() or 32) - 2, 24)
		local eraButtonSize = IS_ERA and 32 or buttonSize
		close:SetSize(eraButtonSize, eraButtonSize)
		close:ClearAllPoints()
		if IS_ERA then
			close:SetPoint("TOPRIGHT", window, "TOPRIGHT", 4, 5)
		elseif window.templated then
			close:SetPoint("TOPRIGHT", window, "TOPRIGHT", -6, -1)
		else
			close:SetPoint("TOPRIGHT", window, "TOPRIGHT", -10, -8)
		end

		local ok, mm = pcall(CreateFrame, "Frame", nil, window, "MaximizeMinimizeButtonFrameTemplate")
		if ok and mm and mm.MaximizeButton and mm.MinimizeButton then
			minimizeFrame = mm
			-- The same size as Close and on its top edge. The template sizes the frame itself (28 on
			-- Forever, 32 on Era) while Close is cut to buttonSize, and the arrows are centred in the
			-- frame: left at the template's size, the arrow sits off Close's row.
			mm:SetSize(buttonSize, buttonSize)
			mm:ClearAllPoints()
			mm:SetPoint("TOPRIGHT", close, "TOPLEFT", IS_ERA and 12 or 0, 0)
			mm:SetFrameLevel(close:GetFrameLevel())
			for _, arrow in ipairs({ mm.MinimizeButton, mm.MaximizeButton }) do
				arrow:SetSize(buttonSize, buttonSize)
				arrow:ClearAllPoints()
				arrow:SetPoint("CENTER", mm, "CENTER", 0, 0)
			end
			mm.MinimizeButton:SetScript("OnClick", function() SetMinimized(true) end)
			mm.MaximizeButton:SetScript("OnClick", function() SetMinimized(false) end)
		else
			minimizeButton = CreateFrame("Button", nil, window)
			minimizeButton:SetSize(buttonSize, buttonSize)
			minimizeButton:SetPoint("RIGHT", close, "LEFT", 0, 0)
			minimizeButton:SetFrameLevel(close:GetFrameLevel())
			minimizeButton:SetHighlightTexture(PANEL_HI)
			minimizeButton:SetScript("OnClick", function() SetMinimized(not minimized) end)
		end
		SetCollapseArrow()
	end

	resizer = CreateFrame("Button", nil, window)
	resizer:SetPoint("BOTTOMRIGHT", -2, 2)
	resizer:SetSize(GRABBER_SIZE, GRABBER_SIZE)
	resizer:SetNormalTexture(GRABBER_UP)
	resizer:SetPushedTexture(GRABBER_DOWN)
	resizer:SetHighlightTexture(GRABBER_HIGHLIGHT)
	resizer:SetFrameLevel(window:GetFrameLevel() + 5)
	resizer:SetScript("OnEnter", function() SetCursor([[Interface\Cursor\UI-Cursor-SizeRight]]) end)
	resizer:SetScript("OnLeave", function() SetCursor(nil) end)
	resizer:SetScript("OnMouseDown", function(_, button)
		if button ~= "LeftButton" then
			return
		end
		local highlight = resizer:GetHighlightTexture()
		if highlight then highlight:Hide() end
		PinTopLeft()
		window:StartSizing("BOTTOMRIGHT")
	end)
	resizer:SetScript("OnMouseUp", function()
		local highlight = resizer:GetHighlightTexture()
		if highlight then highlight:Show() end
		window:StopMovingOrSizing()
		SaveWindowSize()
		SetCursor(nil)
	end)
	Pad.NoStop(resizer)
end

-- How much further down the chosen tab reaches than the others in EllesmereUI's look, and how far up
-- into the window its cover over the window's bottom edge reaches.
local TAB_DROP, TAB_COVER = 3, 1

-- The template's own label hidden for good in EllesmereUI's look, its text kept so the template still
-- sizes the tab: its font objects (normal, under the pointer, disabled) see-through, and the label
-- itself, whichever the template keeps (tab.Text or the button's), faded. Under the pointer the
-- template's highlight font would bring it back in gold over Spoken's.
local mutedFont
local function MuteLabel(tab)
	if not mutedFont and CreateFont and GameFontNormalSmall then
		mutedFont = CreateFont("SpokenTabMutedFont")
		local file, size = GameFontNormalSmall:GetFont()
		if file then mutedFont:SetFont(file, size or 10, "") end
		mutedFont:SetTextColor(0, 0, 0, 0)
		mutedFont:SetShadowColor(0, 0, 0, 0)
	end
	if mutedFont then
		for _, setter in ipairs({ "SetNormalFontObject", "SetHighlightFontObject", "SetDisabledFontObject" }) do
			if tab[setter] then tab[setter](tab, mutedFont) end
		end
	end
	for _, text in pairs({ tab.Text or false, tab.GetFontString and tab:GetFontString() or false }) do
		if type(text) == "table" and text.SetAlpha and text ~= (tab.flat and tab.flat.label) then text:SetAlpha(0) end
	end
end

-- A tab as a box in EllesmereUI's look, its own art hidden whichever pieces the template shows.
local function FlatTab(tab)
	if tab.flat then return end
	for _, region in ipairs({ tab:GetRegions() }) do
		if region.SetAlpha and not (region.GetObjectType and region:GetObjectType() == "FontString") then
			region:SetAlpha(0)
		end
	end
	local highlight = tab.GetHighlightTexture and tab:GetHighlightTexture()
	if type(highlight) == "table" and highlight.SetAlpha then highlight:SetAlpha(0) end
	local flat = { backing = tab:CreateTexture(nil, "BACKGROUND", nil, -8) }
	-- The chosen tab's fill: black, one piece with the window's dark foot, opaque as the window is, and
	-- its cover over the window's bottom edge along the tab, which EllesmereUI draws as one piece and
	-- cannot be split. On a sibling over the window's edge and under the tab, since a child would draw
	-- over its text.
	local plate = CreateFrame("Frame", nil, window)
	plate:Hide()
	plate.fill = plate:CreateTexture(nil, "BACKGROUND")
	plate.fill:SetColorTexture(0, 0, 0, 1)
	plate.fill:SetAllPoints(plate)
	plate.cover = plate:CreateTexture(nil, "BACKGROUND")
	plate.cover:SetColorTexture(0, 0, 0, 1)
	flat.plate = plate
	flat.backing:SetColorTexture(unpack(flatTabs))
	-- Round the backing, so they follow it down on the chosen tab.
	local edges = SpokenEnv.Ellesmere:Edges(tab, flat.backing, SpokenLayout.Pixels(tab, 1, 1), 0)
	flat.edges = { TOP = edges[1], BOTTOM = edges[2], LEFT = edges[3], RIGHT = edges[4] }
	-- Its own label, as EllesmereUI's tabs have, the template's hidden: under the pointer the template
	-- swaps its label's font object, which would bring the game's gold back.
	local text = tab.Text or (tab.GetFontString and tab:GetFontString())
	local label = tab:CreateFontString(nil, "OVERLAY")
	local face = SpokenEnv.Ellesmere:Font()
	-- The size is GetFont's second value: an and-or expression would keep only its first.
	local size
	if type(text) == "table" and text.GetFont then size = select(2, text:GetFont()) end
	local file = face or (GameFontNormalSmall and GameFontNormalSmall:GetFont())
	if file then label:SetFont(file, size or 10, "") end
	flat.label = label
	tab.flat = flat
	MuteLabel(tab)
	tab:HookScript("OnEnter", function()
		MuteLabel(tab)
		if not tab.selected then label:SetTextColor(0.85, 0.85, 0.85) end
	end)
	tab:HookScript("OnLeave", function()
		MuteLabel(tab)
		if not tab.selected then label:SetTextColor(0.6, 0.6, 0.6) end
	end)
end

-- The chosen tab's text white and its box joined to the window, reaching a little lower than the
-- others; the others' text dimmer and their box shut along the top.
local function PaintFlatTab(tab, selected)
	local flat = tab.flat
	local backing = flat.backing
	backing:ClearAllPoints()
	backing:SetPoint("TOPLEFT", tab, "TOPLEFT", 0, 0)
	backing:SetPoint("BOTTOMRIGHT", tab, "BOTTOMRIGHT", 0, selected and -TAB_DROP or 0)
	flat.edges.TOP:SetShown(not selected)
	backing:SetAlpha(selected and 0 or 1)
	local plate = flat.plate
	plate:ClearAllPoints()
	plate:SetPoint("TOPLEFT", backing, "TOPLEFT", 0, 0)
	plate:SetPoint("BOTTOMRIGHT", backing, "BOTTOMRIGHT", 0, 0)
	-- Inside the side edges, so they run on up into the window's.
	plate.cover:ClearAllPoints()
	plate.cover:SetPoint("BOTTOMLEFT", plate, "TOPLEFT", 1, 0)
	plate.cover:SetPoint("BOTTOMRIGHT", plate, "TOPRIGHT", -1, 0)
	-- One screen pixel, the line EllesmereUI draws: no taller, or its top showed in the window.
	plate.cover:SetHeight(SpokenLayout.Pixels(plate, TAB_COVER, 1))
	-- Over the window's border, so nothing parts the chosen tab from it; the tab's text and edges
	-- over the plate.
	plate:SetFrameLevel(window:GetFrameLevel() + SpokenEnv.Ellesmere.OVER_SHELL)
	-- None for a hidden tab: the window with one part on has no tabs, and its one tab is chosen.
	plate:SetShown(selected and tab:IsShown())
	tab:SetFrameLevel(window:GetFrameLevel() + (selected and SpokenEnv.Ellesmere.OVER_SHELL + 1 or 1))
	-- After the template's select or deselect, which sets its fonts again.
	MuteLabel(tab)
	local label = flat.label
	label:SetText(tab:GetText() or "")
	if selected then label:SetTextColor(1, 1, 1) else label:SetTextColor(0.6, 0.6, 0.6) end
	-- In the middle of its box, which the template sets lower on the chosen tab.
	label:ClearAllPoints()
	label:SetPoint("CENTER", backing, "CENTER", 0, 0)
end

-- A failure in the look is said in chat and leaves the tab as the game made it, not the window
-- without it.
local function SafeFlatTab(tab)
	SpokenEnv.Ellesmere:When(function() FlatTab(tab) end)
end

-- The tabs along the window's foot, as the character sheet has them; none with only one.
local function NewTab(index, label)
	local tab
	local templates = IS_ERA and { "CharacterFrameTabButtonTemplate", "PanelTabButtonTemplate" }
		or { "PanelTabButtonTemplate", "CharacterFrameTabButtonTemplate" }
	for _, template in ipairs(templates) do
		local ok, button = pcall(CreateFrame, "Button", NAME .. "Tab" .. index, window, template)
		if ok and button then
			tab = button
			tab.template = template
			break
		end
	end
	if not tab then
		tab = CreateFrame("Button", NAME .. "Tab" .. index, window, "UIPanelButtonTemplate")
		tab:SetSize(110, 22)
	end
	tab:SetID(index)
	tab:SetText(label)
	if PanelTemplates_TabResize then pcall(PanelTemplates_TabResize, tab, 0) end
	if flatTabs then SafeFlatTab(tab) end
	return tab
end

-- Whether a tab's part is on: a tab that does not say always is.
local function Enabled(tab)
	return not tab.enabled or (tab.enabled() and true or false)
end

-- Only the tabs whose part is on: a part switched off in Spoken's settings takes its tab away.
local function LayOutTabs()
	local list = {}
	for _, def in ipairs(Ordered()) do
		if Enabled(def) then table.insert(list, def) end
	end
	tabButtons = tabButtons or {}
	for i, def in ipairs(list) do
		local button = tabButtons[i] or NewTab(i, def.label)
		tabButtons[i] = button
		button:SetText(def.label)
		button.key = def.key
		button:ClearAllPoints()
		if i == 1 then
			button:SetPoint("TOPLEFT", window, "BOTTOMLEFT", 12, flatTabs and 0 or 2)
		else
			-- The character sheet's tabs overlap, each tucked under the one before; boxes do not.
			local gap = flatTabs and 2 or button.template == "CharacterFrameTabButtonTemplate" and -15 or 3
			button:SetPoint("LEFT", tabButtons[i - 1], "RIGHT", gap, 0)
		end
		button:SetScript("OnClick", function(self)
			Sound("IG_CHARACTER_INFO_TAB")
			picked = true
			C:Select(self.key)
		end)
		button:SetShown(#list > 1)
	end
	-- A spare tab names no part, so choosing a part never paints it chosen. Its nil key equals only the
	-- nil `active` of a window made by C:Window before any part is chosen, and it is hidden then.
	for i = #list + 1, #tabButtons do
		tabButtons[i]:Hide()
		tabButtons[i].key = nil
	end
end

local function PaintTabs()
	if not tabButtons then return end
	for _, button in ipairs(tabButtons) do
		local selected = button.key == active
		-- Era uses the Classic character tab template, whose active art is the original selected
		-- target. Its normal and active pieces share the same dimensions, so selecting it does not
		-- resize the tab.
		if PanelTemplates_SelectTab and PanelTemplates_DeselectTab then
			if selected then pcall(PanelTemplates_SelectTab, button) else pcall(PanelTemplates_DeselectTab, button) end
		elseif button.LockHighlight and button.UnlockHighlight then
			if selected then button:LockHighlight() else button:UnlockHighlight() end
		end
		button.selected = selected
		if button.flat then PaintFlatTab(button, selected) end
	end
end

C.Ellesmere(function(skin)
	flatTabs = TabColor(skin)
	if not tabButtons then return end
	for _, button in ipairs(tabButtons) do SafeFlatTab(button) end
	LayOutTabs()
	PaintTabs()
end)

local function BuildWindow()
	local L = SpokenEnv and SpokenEnv.L
	window = NewWindow(L and L.OPT_COMPENDIUM_TITLE or "", ICON)
	window:SetSize(ExpandedWidth(), SavedHeight())
	window:SetPoint("CENTER")
	window:SetFrameStrata("HIGH")
	window:SetToplevel(true)
	window:EnableMouse(true)
	window:SetMovable(true)
	window:SetResizable(true)
	window:SetClampedToScreen(true)
	window:RegisterForDrag("LeftButton")
	window:SetScript("OnDragStart", window.StartMoving)
	window:SetScript("OnDragStop", window.StopMovingOrSizing)
	window:SetScript("OnShow", function()
		-- The screen may have changed size since the bounds were last set.
		ApplyResizeBounds()
		local tab = active and C.tabs[active]
		if tab and tab.onShow then tab.onShow(tab.panel) end
		if PlaySound and SOUNDKIT and SOUNDKIT.IG_SPELLBOOK_OPEN then PlaySound(SOUNDKIT.IG_SPELLBOOK_OPEN) end
	end)
	window:SetScript("OnHide", function()
		if PlaySound and SOUNDKIT and SOUNDKIT.IG_SPELLBOOK_CLOSE then PlaySound(SOUNDKIT.IG_SPELLBOOK_CLOSE) end
	end)
	window:Hide()
	BuildChrome()
	local built = window
	C.Ellesmere(function(skin)
		skin.Shell(built)
		if type(built.CloseButton) == "table" then skin.CloseButton(built.CloseButton) end
		C.EllesmereTitle(skin, built)
		-- EllesmereUI's windows have no portrait: the tome goes, with its ring.
		-- False for a part the window lacks: ipairs would stop at the gap and leave the rest.
		for _, part in pairs({ built.PortraitContainer or false, built.portrait or false, built.PortraitButton or false }) do
			if type(part) == "table" and part.SetAlpha then part:SetAlpha(0) end
		end
		-- Fold and unfold as the world map's beside its close button: the same sizes and place. The map
		-- may not be built yet, so the fit is tried again each time the window opens until it lands.
		local close = type(built.CloseButton) == "table" and built.CloseButton
		local template = minimizeFrame or minimizeButton
		if close and template then
			flatFold = FlatFold(built, close)
			if flatFold then
				flatFold:SetScript("OnClick", function() SetMinimized(not minimized) end)
				-- The game's own buttons stay out of sight.
				template:Hide()
				FoldGlyph(flatFold, not minimized)
			end
		end
		local function FitFolds()
			local map = MapFold()
			if not (map and close) then return false end
			close:SetSize(map.closeWidth, map.closeHeight)
			if map.closePoint then
				close:ClearAllPoints()
				close:SetPoint(map.closePoint, built, map.closeRelativePoint, map.closeX, map.closeY)
			end
			if flatFold then
				flatFold:SetSize(map.buttonWidth, map.buttonHeight)
				flatFold:ClearAllPoints()
				flatFold:SetPoint(map.point, close, map.relativePoint, map.x, map.y)
			end
			return true
		end
		if not FitFolds() then
			built:HookScript("OnShow", function(self)
				if not self.spokenFoldsFitted then self.spokenFoldsFitted = FitFolds() end
			end)
		end
	end)
	if UISpecialFrames then table.insert(UISpecialFrames, NAME) end -- close on Escape
	Pad.Follow(window)
	C.window = window
end

-- A tab's panel, built the first time it is asked for: the tab lays itself out in it.
local function Panel(key)
	local tab = C.tabs[key]
	if not tab then return nil end
	if not tab.panel then
		local panel = CreateFrame("Frame", nil, window)
		panel:SetAllPoints(window)
		panel:Hide()
		tab.panel, panel.tab = panel, tab
		tab.build(panel)
		if panel.pageInset then panel.pageInset:SetShown(not minimized) end
	end
	return tab.panel
end

--------------------------------------------------------------------------------
-- Public
--------------------------------------------------------------------------------

--- A tab, registered by the part that fills it. The window is built when first opened.
function C:Register(key, def)
	C.tabs[key] = def
	if window then
		LayOutTabs()
		PaintTabs()
	end
end

--- The tab a part registered, and its panel once built.
function C:Tab(key)
	return C.tabs[key]
end

function C:Window()
	if not window then BuildWindow() end
	return window
end

--- Show `key`'s tab in the window, building either the first time.
function C:Select(key, detail, zone)
	if not C.tabs[key] or not Enabled(C.tabs[key]) then return end
	self:Window()
	LayOutTabs()
	local previous = active
	active = key
	for k, tab in pairs(C.tabs) do
		if tab.panel then tab.panel:SetShown(k == key) end
	end
	local panel = Panel(key)
	if panel.browser then
		panel.browser.detail = detail == true
		if zone then
			panel.browser.selected = zone
			panel.browser.revealContinent = zone
		end
	end
	panel:Show()
	PaintTabs()
	if previous ~= key and window:IsShown() and C.tabs[key].onShow then C.tabs[key].onShow(panel) end
	if panel.Refresh then panel:Refresh() end
	Pad.Refind()
	Pad.Retarget()
	return panel
end

--- Open the window on `key`'s tab.
function C:Open(key, detail, zone)
	local panel = self:Select(key, detail, zone)
	if panel and not window:IsShown() then window:Show() end
	return panel
end

--- Whether the window is open, on `key`'s tab when one is given.
function C:IsOpen(key)
	return window ~= nil and window:IsShown() and (key == nil or active == key)
end

function C:Hide()
	if window then window:Hide() end
end

--- Unfold the window to its page: asked for an entry, a window closed folded would reopen as the
--- bare list.
function C:Expand()
	SetMinimized(false)
end

function C:Active()
	return active
end

--- Lay the tabs out again when a part is switched on or off, and close the window if the tab it
--- shows is one switched off: left open, it would go on listing a part turned off. What is playing
--- goes on, as it does whenever the window closes.
function C:Relayout()
	if not window then return end
	LayOutTabs()
	PaintTabs()
	Pad.BuildTabs()
	if active and C.tabs[active] and not Enabled(C.tabs[active]) then window:Hide() end
end

--- Whether there is anything to open: a tab whose part is on.
function C:Available()
	for _, tab in ipairs(Ordered()) do
		if Enabled(tab) then return true end
	end
	return false
end

--- Open the window, or close it when it is open: on the first tab by order whose part is on
--- (Quests), or once the player has chosen a tab this session, on the tab last looked at; through
--- the tab's own open() where it has one (the places' lands on where the player stands). Spoken's
--- minimap menu and settings page open it this way.
function C:Toggle()
	if window and window:IsShown() then
		window:Hide()
		return
	end
	local ordered = Ordered()
	local tab = picked and active and C.tabs[active]
	if not (tab and Enabled(tab)) then
		tab = nil
		for _, each in ipairs(ordered) do
			if Enabled(each) then
				tab = each
				break
			end
		end
	end
	if not tab then return end
	if tab.open then tab.open() else C:Open(tab.key) end
end

--------------------------------------------------------------------------------
-- The list
--------------------------------------------------------------------------------

local PLUS = [[Interface\Buttons\UI-PlusButton-Up]]
local MINUS = [[Interface\Buttons\UI-MinusButton-Up]]
local PLUS_OFF = [[Interface\Buttons\UI-PlusButton-Disabled]]
local READY = [[Interface\RaidFrame\ReadyCheck-Ready]]
local ACTIVE = [[Interface\GossipFrame\ActiveQuestIcon]]
local UNKNOWN_ICON = [[Interface\Icons\INV_Misc_QuestionMark]]
local CHECK = "questlog-icon-checkmark-yellow"
-- One size for every tick in the column down the list's right, on every line.
local TICK_WIDTH, TICK_HEIGHT = 15, 13

-- HeaderBar is 256x64 with rounded ends BAR_CAP texels wide. HeaderPlus and HeaderMinus are white, tinted
-- to the banner's gold.
local BAR_FILE = [[Interface\AddOns\Spoken\Textures\HeaderBar]]
local SIGN_FILES = { [true] = [[Interface\AddOns\Spoken\Textures\HeaderMinus]],
	[false] = [[Interface\AddOns\Spoken\Textures\HeaderPlus]] }
local BAR_WIDTH, BAR_HEIGHT, BAR_CAP = 256, 64, 24
local BAR_PIECES = { { 0, BAR_CAP }, { BAR_CAP, BAR_WIDTH - BAR_CAP }, { BAR_WIDTH - BAR_CAP, BAR_WIDTH } }
local SIGN_SIZE = 14
local SIGN_INK = { 1, 0.82, 0 }
local LIST_BACKGROUND = "Professions-background-summarylist"

local ROW_END = 12            -- from a row's right side to its numbers
local SHARE_INK = { 0.80, 0.76, 0.70 }
local BANNER_INK = { 0.85, 0.81, 0.73 }
local LOCKED_INK = { 0.50, 0.48, 0.45 }

-- `size` in whole screen pixels as `frame` is drawn (Layout.Pixels): lines and icons stay crisp.
local function Pixels(frame, size, least)
	return SpokenLayout and SpokenLayout.Pixels and SpokenLayout.Pixels(frame, size, least) or size
end

local function Tint(fontString, colour)
	fontString:SetTextColor(colour[1], colour[2], colour[3])
end

local NAME_INK = { 1, 0.82, 0 }
local MISSING_INK = { 0.84, 0.71, 0.31 }
-- The chosen row's edge.
local EDGE_INK = { 1, 0.82, 0, 0.9 }
-- In EllesmereUI's look: names white, as its windows draw
-- them, the chosen row's edge in its accent, banners as flat boxes and the rows in its
-- font, where it writes the client's language.
local flatBanners, listFont
-- Every list and page built, for what follows EllesmereUI's live changes (OnLooksChanged).
local lists, pages = {}, {}
C.Ellesmere(function(skin)
	NAME_INK, MISSING_INK = { 1, 1, 1 }, { 0.62, 0.62, 0.62 }
	local r, g, b = skin.GetAccentColor()
	EDGE_INK = { r, g, b, 0.9 }
	flatBanners = true
	listFont = SpokenEnv.Ellesmere:Font() and skin.Font or nil
end)

-- A row's label, and `count` where it has one, in the game's font objects for its kind and in
-- EllesmereUI's font in its look. Set only when the row takes another kind: a search lists a few
-- hundred rows a keystroke, and a font object does not change between them.
local function RowFont(row, kind, label, count)
	local key = kind .. (listFont and "+" or "")
	if row.fontKey == key then return end
	row.fontKey = key
	if count then row.count:SetFontObject(count) end
	row.label:SetFontObject(label)
	if listFont then
		listFont(row.label)
		if count then listFont(row.count) end
	end
end

-- A group's name: gold, duller for what has nothing found yet, grey where it is locked.
local function NameInk(label, item)
	if item.locked then
		Tint(label, LOCKED_INK)
	elseif item.none or item.missing then
		Tint(label, MISSING_INK)
	else
		Tint(label, NAME_INK)
	end
end

local function Share(item)
	local total = item.total or 0
	return total > 0 and math.max(0, math.min(1, (item.count or 0) / total)) or 0
end

-- A tick: the game's yellow check, else its ready check.
local function Ticked(texture)
	-- Era reports the modern atlas but has no backing texture for it, which renders as a green
	-- square. Its classic ready-check texture is the visible equivalent.
	if not IS_ERA and Atlas(texture, CHECK) then
		texture:SetSize(TICK_WIDTH, TICK_HEIGHT)
	else
		texture:SetTexture(READY)
		texture:SetSize(14, 14)
	end
end

-- A count as the game writes numbers in the player's language: 1,054 rather than 1054.
local function Number(n)
	n = math.floor((n or 0) + 0.5)
	if BreakUpLargeNumbers then return BreakUpLargeNumbers(n) end
	return string.format("%d", n)
end

-- A line's numbers: what is found out of all and the share, 5/27 and 18%, or only what
-- is found out of all once ticked; the quest mark first with how many are under way.
local function Numbers(item, total, ratio, ticked)
	if total <= 0 then return "" end
	local numbers = Number(item.count) .. "/" .. Number(total)
	if not ticked then
		numbers = numbers .. string.format(" \194\183 %d%%", math.floor(100 * ratio + 1e-6))
	end
	local going = item.goingCount or 0
	if going > 0 then numbers = "|T" .. ACTIVE .. ":12:12:0:0|t" .. Number(going) .. "   " .. numbers end
	return numbers
end

local function ShowAll(parts, shown)
	for _, part in ipairs(parts) do part:SetShown(shown and true or false) end
end

-- A row's light. A banner brightens; a plain row, or EllesmereUI's flat banner, takes a wash under the
-- pointer and a yellow one when chosen (in EllesmereUI's look its one wash, stronger, with an accent edge).
local function Light(row)
	local style = row.row and row.row.style
	local over, chosen = row.over and true or false, row.selected and true or false
	local flat = style ~= "banner" or not row.bannerArt
	-- EllesmereUI's flat light and accent edge, not the professions list's streak.
	if flatBanners and not row.flatLight then
		row.flatLight = true
		row.wash:SetColorTexture(1, 1, 1, 0.08)
		row.edge:SetColorTexture(EDGE_INK[1], EDGE_INK[2], EDGE_INK[3], EDGE_INK[4])
	end
	if flatBanners then
		row.wash:SetShown(flat and (over or chosen))
		row.chosenWash:Hide()
		row.edge:SetShown(flat and chosen)
	else
		row.wash:SetShown(flat and over and not chosen)
		row.chosenWash:SetShown(flat and chosen)
		row.edge:Hide()
	end
	row.wash:SetAlpha(chosen and 1 or 0.55)
	if style == "zoneCard" and row.cardEdges then
		local border = chosen and EDGE_INK or { 0.49, 0.38, 0.22, 0.65 }
		for _, edge in ipairs(row.cardEdges) do edge:SetColorTexture(unpack(border)) end
		row.cardBackground:SetColorTexture(0.16, 0.12, 0.075, chosen and 0.8 or (over and 0.6 or 0.35))
	end
	if row.glow then
		ShowAll(row.glow, style == "banner" and row.bannerArt and (over or chosen))
		for _, part in ipairs(row.glow) do part:SetAlpha(chosen and 0.25 or 0.15) end
	end
end


local List = {}
List.__index = List

--- The list down a tab's left: a search box, the filter menu beside it, and an inset of rows under
--- them running to the window's foot. opts = { search = text, none = text, only = text, onlyGet(),
--- onlySet(on), checks = { { label, get(), set(on) }... }, arrange = { values, describe(value), get(),
--- set(value) }, build() -> items,
--- isSelected(item), onClick(item), onSearch(), onHidden(), addScrollBar(scroll, child, inset),
--- hint(item) -> a line of help under an open row's name in its tooltip, or nil }.
--- While the tab's Unlock switch (its `unlock.get`) is on, nothing is greyed for having none found,
--- as every row is open to read.
--- onHidden is called when a switch in the filter menu leaves the chosen row out of the list, after
--- the list is drawn again; the tab chooses what to show in its place. Without it the page keeps
--- what it showed. The search does not call it: what it hides comes back when it is cleared. The filter
--- menu is the spellbook's, the arrow beside its search box: the tab's only switch (Started Only,
--- Discovered Only, Found Only) and any other checks as checkboxes, and where the tab can arrange its tree more than
--- one way, those ways under a divider. An item is { label, count, total, open, locked, missing }
--- and one of:
--- - style = "banner": across the list, for a continent, a section or a type: its plus or minus,
---   the name, count/total.
--- - style = "group": one line holding more lines (a place, a chain, a kind of quest or of
---   writing): its plus or minus, the name, beside it `count`/`total` and the share or a tick with
---   `tick` (and `goingCount` by the quest mark); no plus or minus with nothing to count.
--- - leaf = true: one line for a single thing: the name, and at the line's end a tick with `done`,
---   the quest mark with `going`, or the padlock with `locked`.
--- Groups and leaves give `nest`, how many open groups hold them.
function C.NewList(panel, opts)
	local list = setmetatable({ panel = panel, opts = opts, rows = {}, filter = "" }, List)
	table.insert(lists, list)
	if panel.tab and panel.tab.zoneEntries and C.PrepareZoneBrowser then
		C.PrepareZoneBrowser(list, Pad.Retarget)
	end
	local left, _, top = C.Margins()
	local filtered = opts.only ~= nil or opts.checks ~= nil or opts.arrange ~= nil

	local searchBox = CreateFrame("EditBox", nil, panel, "SearchBoxTemplate")
	searchBox:SetSize(LIST_WIDTH - 66 - (filtered and FILTER_ROOM or 0), 20)
	-- Halfway down the strip of the window between its title bar and the list.
	searchBox:SetPoint("TOPLEFT", panel, "TOPLEFT", left + 66, top - 11.5)
	if type(searchBox.Instructions) == "table" then searchBox.Instructions:SetText(opts.search or "") end
	-- Drawn again for a new search or filter: on the chosen row where it is still listed, else at
	-- the top. A search's results start at the top.
	local function Rescroll()
		if list.filter ~= "" or not (list.items and list:ScrollToSelection(list.items)) then
			list.scroll:SetVerticalScroll(0)
		end
	end
	searchBox:HookScript("OnTextChanged", function(self)
		list.filter = string.lower(strtrim(self:GetText() or ""))
		if opts.onSearch then opts.onSearch(list.filter) end
		Rescroll()
	end)
	list.searchBox = searchBox
	-- The cursor stops on an edit box but has no press of its own for one.
	searchBox.OnSmartNavClick = function(self) self:SetFocus() end
	Pad.FollowSearch(searchBox)

	local inset = NewInset(panel)
	-- The game's dark marble under the list, at its own colour.
	-- Forever has the professions list's background; Era keeps the marble.
	if type(inset.Bg) == "table" and inset.Bg.SetTexture
		and (IS_ERA or not Atlas(inset.Bg, LIST_BACKGROUND)) then
		inset.Bg:SetTexture([[Interface\FrameGeneral\UI-Background-Marble]], "REPEAT", "REPEAT")
		if inset.Bg.SetHorizTile then inset.Bg:SetHorizTile(true); inset.Bg:SetVertTile(true) end
		if inset.Bg.SetVertexColor then inset.Bg:SetVertexColor(1, 1, 1, 1) end
	end
	inset:SetPoint("TOPLEFT", panel, "TOPLEFT", left, top - 38)
	-- Down to the window's foot, level with the page beside it.
	inset:SetPoint("BOTTOMLEFT", panel, "BOTTOMLEFT", left, (window and window.templated) and 6 or 12)
	inset:SetWidth(LIST_WIDTH)
	list.inset = inset
	C.Ellesmere(function(skin)
		skin.Inset(inset)
		skin.EditBox(searchBox)
		-- With no tome over its corner, across the list to the filter menu's arrow.
		searchBox:ClearAllPoints()
		-- Level with the rows: in by the scroll frame's 4 and the rows' own LIST_LEFT.
		local rows = 4 + LIST_LEFT
		searchBox:SetPoint("TOPLEFT", panel, "TOPLEFT", left + rows, top - 11.5)
		searchBox:SetWidth(LIST_WIDTH - rows - (filtered and FILTER_ROOM or 0))
	end)

	local scroll = CreateFrame("ScrollFrame", nil, inset)
	scroll:SetPoint("TOPLEFT", inset, "TOPLEFT", 4, -2)
	scroll:SetPoint("BOTTOMRIGHT", inset, "BOTTOMRIGHT", -4, 4)
	if scroll.SetClipsChildren then scroll:SetClipsChildren(true) end
	scroll:EnableMouseWheel(true)
	scroll:SetScript("OnMouseWheel", function(self, delta)
		local range = math.max(0, (list.child:GetHeight() or 0) - (self:GetHeight() or 0))
		local target = self:GetVerticalScroll() - (delta * SCROLL_STEP)
		self:SetVerticalScroll(math.max(0, math.min(range, target)))
	end)
	list.scroll = scroll

	local child = CreateFrame("Frame", nil, scroll)
	child:SetSize(LIST_WIDTH - 8, 1)
	scroll:SetScrollChild(child)
	list.child = child
	-- The game's minimal scroll bar down the list's right side, as each part draws its pages'.
	if opts.addScrollBar then
		list.bar = opts.addScrollBar(scroll, child, inset)
		list.bar:SetBarInsets(BAR_SIDE, BAR_HEAD, BAR_FOOT, BAR_ROOM)
	end
	Pad.NoStop(list.bar and list.bar.bar)

	-- The filter menu.
	local function Listed()
		if not (opts.isSelected and list.items) then return false end
		for _, item in ipairs(list.items) do
			if opts.isSelected(item) then return true end
		end
		return false
	end
	-- A filter that leaves out the chosen row tells the tab, which says what the page shows instead:
	-- left alone, the list went to its top and the page went on showing a row no longer there.
	local function Changed()
		local was = Listed()
		if panel.Refresh then panel:Refresh() end
		if was and not Listed() and opts.onHidden then opts.onHidden() end
		Rescroll()
	end
	local function OnlyOn() return opts.onlyGet ~= nil and opts.onlyGet() and true or false end
	local function SetOnly(on)
		if opts.onlySet then opts.onlySet(on) end
		Changed()
	end
	local function Arrange(value)
		opts.arrange.set(value)
		Changed()
	end
	list.setOnly, list.chooseArrange = SetOnly, Arrange
	-- Every checkbox the menu holds, the only switch first.
	local boxes = {}
	if opts.only then table.insert(boxes, { label = opts.only, get = OnlyOn, set = SetOnly }) end
	for _, check in ipairs(opts.checks or {}) do
		table.insert(boxes, { label = check.label, get = function() return check.get() and true or false end,
			set = function(on) check.set(on); Changed() end })
	end
	if filtered then
		local button
		if MenuUtil then
			local okMenu, made = pcall(CreateFrame, "DropdownButton", nil, panel, "UIPanelArrowDropdownButtonTemplate")
			if okMenu and made and made.SetupMenu then
				button = made
				button:SetupMenu(function(_, root)
					for _, box in ipairs(boxes) do
						root:CreateCheckbox(box.label, box.get, function() box.set(not box.get()) end)
					end
					if opts.arrange then
						if #boxes > 0 then root:CreateDivider() end
						for _, value in ipairs(opts.arrange.values) do
							root:CreateRadio(opts.arrange.describe(value), function() return opts.arrange.get() == value end,
								function() Arrange(value) end, value)
						end
					end
				end)
			end
		end
		if not button and UIDropDownMenu_Initialize and UIDropDownMenu_AddButton and ToggleDropDownMenu then
			-- Where the client has not got the game's menus: the older one, from an arrow of the same
			-- shape. Named: the template's parts are found by their parent's name on the older clients.
			C.filterMenus = (C.filterMenus or 0) + 1
			local menu = CreateFrame("Frame", NAME .. "Filter" .. C.filterMenus, panel, "UIDropDownMenuTemplate")
			UIDropDownMenu_Initialize(menu, function(_, level)
				for _, box in ipairs(boxes) do
					local info = UIDropDownMenu_CreateInfo()
					info.text, info.isNotRadio, info.keepShownOnClick = box.label, true, true
					info.checked = box.get()
					info.func = function() box.set(not box.get()) end
					UIDropDownMenu_AddButton(info, level)
				end
				if opts.arrange then
					if #boxes > 0 and UIDropDownMenu_AddSeparator then UIDropDownMenu_AddSeparator(level) end
					for _, value in ipairs(opts.arrange.values) do
						local info = UIDropDownMenu_CreateInfo()
						info.text = opts.arrange.describe(value)
						info.checked = opts.arrange.get() == value
						info.func = function() Arrange(value) end
						UIDropDownMenu_AddButton(info, level)
					end
				end
			end, "MENU")
			button = CreateFrame("Button", nil, panel)
			button:SetSize(20, 20)
			button:SetNormalTexture([[Interface\ChatFrame\UI-ChatIcon-ScrollDown-Up]])
			button:SetPushedTexture([[Interface\ChatFrame\UI-ChatIcon-ScrollDown-Down]])
			button:SetHighlightTexture([[Interface\Buttons\UI-Common-MouseHilight]], "ADD")
			button:SetScript("OnClick", function(self) ToggleDropDownMenu(1, nil, menu, self, 0, 0) end)
			list.filterMenu = menu
		end
		if button then
			-- As close to the box, and as level with it, as the spellbook's arrow is to its search.
			button:SetPoint("LEFT", searchBox, "RIGHT", 4, -3)
			list.filterButton = button
			-- The game's menu, opened from an addon's arrow under the controller UI, taints the
			-- frame controls manager and leaves the controller's own filter open beside it.
			local down = button:GetScript("OnMouseDown")
			button:SetScript("OnMouseDown", function(self, ...)
				if Pad.OpenFilter(list) then return end
				if down then down(self, ...) end
			end)
			-- What the menu holds, for the controller's own (Pad.OpenFilter): its checkboxes, then
			-- the orders to choose one of.
			list.filterEntries = function()
				local entries = {}
				for _, box in ipairs(boxes) do
					table.insert(entries, { label = box.label, get = box.get, set = function() box.set(not box.get()) end })
				end
				if opts.arrange then
					for _, value in ipairs(opts.arrange.values) do
						table.insert(entries, { label = opts.arrange.describe(value), radio = true,
							get = function() return opts.arrange.get() == value end,
							set = function() Arrange(value) end })
					end
				end
				return entries
			end
			button.OnSmartNavClick = function() Pad.Filter(list) end
		end
	end

	list.noMatch = inset:CreateFontString(nil, "ARTWORK", "GameFontDisable")
	list.noMatch:SetPoint("TOP", inset, "TOP", 0, -24)
	list.noMatch:SetText(opts.none or "")
	list.noMatch:Hide()
	return list
end

--- Why a locked row does not open, for a tab's `locked` option: Spoken's own sentence naming the
--- Unlock switch (`label` is its key in Spoken's strings).
function C.LockedReason(label)
	local L = SpokenEnv and SpokenEnv.L
	return L and L.LOCKED_ROW_FMT and L[label] and string.format(L.LOCKED_ROW_FMT, L[label]) or nil
end

local function OnRowClick(self)
	local item = self.row
	if not item or item.locked then
		return
	end
	Sound("U_CHAT_SCROLL_BUTTON")
	local list = self.list
	if list.opts.onClick then list.opts.onClick(item) end
end

-- `reason`, why a row does not open, in the colour the settings give a reason; `hint` in white.
local function ShowTip(owner, text, reason, hint)
	GameTooltip:SetOwner(owner, "ANCHOR_RIGHT")
	GameTooltip:SetText(text or "")
	if reason then GameTooltip:AddLine(reason, 1, 0.5, 0.25, true) end
	if hint then GameTooltip:AddLine(hint, 1, 1, 1, true) end
	GameTooltip:Show()
	owner.tipShown = true
end

local function HideTip(owner)
	if not owner.tipShown then return end
	owner.tipShown = nil
	if GameTooltip then GameTooltip:Hide() end
end

function List:AcquireRow(index)
	local row = self.rows[index]
	if row then
		return row
	end
	row = Pad.Detached("Button", self.child)
	row.list = self
	self.grew = true

	-- A flat wash where the client has not got the professions list's hover light.
	row.wash = row:CreateTexture(nil, "BACKGROUND")
	if not Atlas(row.wash, "Professions_Recipe_Hover", false) then
		row.wash:SetColorTexture(1, 1, 1, 0.1)
	end
	row.wash:Hide()
	-- Yellow, as the professions list's chosen row. Era names these atlases without their art, so it gets a flat wash.
	row.chosenWash = row:CreateTexture(nil, "BACKGROUND")
	if not IS_ERA and Atlas(row.chosenWash, "Professions_Recipe_Active", false) then
		-- The client's own.
	elseif not IS_ERA and Atlas(row.chosenWash, "Professions_Recipe_Hover", false) then
		row.chosenWash:SetVertexColor(1, 0.82, 0)
	else
		row.chosenWash:SetColorTexture(1, 0.82, 0, 0.3)
	end
	row.chosenWash:SetAllPoints(row.wash)
	row.chosenWash:Hide()
	row.edge = row:CreateTexture(nil, "ARTWORK")
	row.edge:SetWidth(Pixels(row, 2))
	row.edge:SetColorTexture(EDGE_INK[1], EDGE_INK[2], EDGE_INK[3], EDGE_INK[4])
	row.edge:Hide()

	-- A plain row's tick or quest mark, before its name.
	row.status = row:CreateTexture(nil, "ARTWORK")
	row.status:Hide()

	row.toggle = row:CreateTexture(nil, "ARTWORK")
	row.toggle:SetSize(16, 16)

	row.label = row:CreateFontString(nil, "OVERLAY", "GameFontNormal")
	row.label:SetJustifyH("LEFT")
	if row.label.SetWordWrap then row.label:SetWordWrap(false) end

	row.count = row:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
	row.count:SetJustifyH("RIGHT")

	-- A padlock where the count goes, on what is not found yet: the group finder's own. None where
	-- the client has not got it; the grey name still says it.
	row.lock = row:CreateTexture(nil, "ARTWORK")
	row.lock:SetSize(12, 14)
	row.hasLock = Atlas(row.lock, "LFG-lock", false)
	row.lock:SetAlpha(0.7)
	row.lock:Hide()

	row:SetScript("OnClick", OnRowClick)
	row:SetScript("OnEnter", function(self)
		self.over = not (self.row and self.row.locked)
		Light(self)
		-- A name cut short with an ellipsis, whole in the tooltip; a locked row says why it does not
		-- open, in the reason's colour the settings use; an open one gives the tab's hint.
		local opts = self.list.opts
		local reason = self.row and self.row.locked and opts.locked and opts.locked(self.row)
		local hint = self.row and not self.row.locked and opts.hint and opts.hint(self.row)
		if GameTooltip and self.row and (reason or hint or (self.label.IsTruncated and self.label:IsTruncated())) then
			ShowTip(self, self.row.label, reason, hint)
		end
	end)
	row:SetScript("OnLeave", function(self)
		self.over = false
		Light(self)
		HideTip(self)
	end)

	self.rows[index] = row
	return row
end

-- The parts only a banner has, made the first time a row is drawn as one: most rows in a
-- long list are plain ones and never need them.
local function BannerParts(row)
	if row.bannerParts then return end
	row.headLeft = row:CreateTexture(nil, "BACKGROUND")
	row.headMiddle = row:CreateTexture(nil, "BACKGROUND")
	row.headRight = row:CreateTexture(nil, "BACKGROUND")
	row.heads = { row.headLeft, row.headMiddle, row.headRight }
	row.headLeft:SetPoint("TOPLEFT", row, "TOPLEFT", 0, 0)
	row.headRight:SetPoint("TOPRIGHT", row, "TOPRIGHT", 0, 0)
	row.headMiddle:SetPoint("TOPLEFT", row.headLeft, "TOPRIGHT", 0, 0)
	row.headMiddle:SetPoint("BOTTOMRIGHT", row.headRight, "BOTTOMLEFT", 0, 0)
	row.glow = {}
	for i = 1, 3 do
		local glow = row:CreateTexture(nil, "BORDER")
		if glow.SetBlendMode then glow:SetBlendMode("ADD") end
		glow:SetAllPoints(row.heads[i])
		glow:Hide()
		row.glow[i] = glow
	end
	-- In three pieces, so the rounded ends are not stretched.
	for i, piece in ipairs(BAR_PIECES) do
		for _, part in ipairs({ row.heads[i], row.glow[i] }) do
			part:SetTexture(BAR_FILE)
			part:SetTexCoord(piece[1] / BAR_WIDTH, piece[2] / BAR_WIDTH, 0, 1)
		end
	end
	-- EllesmereUI's flat box: a fill and a line along each edge, coloured in DrawBanner.
	row.bannerFill = row:CreateTexture(nil, "BACKGROUND", nil, -1)
	row.bannerFill:SetAllPoints(row)
	row.bannerTop = row:CreateTexture(nil, "BORDER")
	row.bannerTop:SetHeight(Pixels(row, 1))
	row.bannerTop:SetPoint("TOPLEFT", row, "TOPLEFT", 0, 0)
	row.bannerTop:SetPoint("TOPRIGHT", row, "TOPRIGHT", 0, 0)
	row.bannerBottom = row:CreateTexture(nil, "BORDER")
	row.bannerBottom:SetHeight(Pixels(row, 1))
	row.bannerBottom:SetPoint("BOTTOMLEFT", row, "BOTTOMLEFT", 0, 0)
	row.bannerBottom:SetPoint("BOTTOMRIGHT", row, "BOTTOMRIGHT", 0, 0)
	row.bannerLeft = row:CreateTexture(nil, "BORDER")
	row.bannerLeft:SetWidth(Pixels(row, 1))
	row.bannerLeft:SetPoint("TOPLEFT", row, "TOPLEFT", 0, 0)
	row.bannerLeft:SetPoint("BOTTOMLEFT", row, "BOTTOMLEFT", 0, 0)
	row.bannerRight = row:CreateTexture(nil, "BORDER")
	row.bannerRight:SetWidth(Pixels(row, 1))
	row.bannerRight:SetPoint("TOPRIGHT", row, "TOPRIGHT", 0, 0)
	row.bannerRight:SetPoint("BOTTOMRIGHT", row, "BOTTOMRIGHT", 0, 0)
	row.bannerParts = { row.headLeft, row.headMiddle, row.headRight, row.bannerFill, row.bannerTop, row.bannerBottom,
		row.bannerLeft, row.bannerRight,
		row.glow[1], row.glow[2], row.glow[3] }
end

-- Only the parts of the style a row is drawn in: a row drawn as a banner before and reused for a
-- line would otherwise keep the banner's bar.
local function ShowStyle(row, style)
	if row.bannerParts and style ~= "banner" then ShowAll(row.bannerParts, false) end
	if row.continentIcon then row.continentIcon:Hide() end
	if style ~= "zoneCard" then
		if row.progress then row.progress:Hide() end
		if row.cardBackground then
			row.cardBackground:Hide()
			ShowAll(row.cardEdges, false)
		end
	end
	if style ~= nil then row.status:Hide() end
	row.bannerArt = style == "banner" and row.bannerArt
end


-- The quest log's own expand and collapse, on a banner or a group. Where nothing inside
-- opens -- locked, empty, or none found with the tab's only switch on -- greyed, as the name
-- beside it is. `found`, where an item counts something narrower than what it holds (the quests
-- completed, not those in progress too).
local function Toggle(row, item, onlyFound, bar)
	local count = item.found or item.count or 0
	-- A card with nothing inside it (a dungeon's, a city with no areas) has nothing to open: no
	-- button, rather than a disabled one that does nothing.
	if not item.continentHeader and (item.total or count) <= 0 then
		row.toggle:Hide()
		return
	end
	local opens = not item.locked and (item.continentHeader or not (onlyFound and count == 0))
	if bar then
		-- The banner's own sign, white art in the bar's gold, dim where there is nothing to open.
		row.toggle:SetSize(SIGN_SIZE, SIGN_SIZE)
		row.toggle:SetTexture(SIGN_FILES[opens and item.open and true or false])
		row.toggle:SetTexCoord(0, 1, 0, 1)
		if row.toggle.SetDesaturated then row.toggle:SetDesaturated(false) end
		row.toggle:SetVertexColor(SIGN_INK[1], SIGN_INK[2], SIGN_INK[3])
		row.toggle:SetAlpha(opens and 1 or 0.45)
		row.toggle:Show()
		return
	end
	row.toggle:SetSize(16, 16)
	row.toggle:SetVertexColor(1, 1, 1)
	local atlas = opens and item.open and "questlog-icon-shrink" or "questlog-icon-expand"
	-- Era exposes these modern atlas names even though their backing textures are not present. Using
	-- them paints the missing-texture green square; its older button files are still available.
	if not IS_ERA and Atlas(row.toggle, atlas) then
		if row.toggle.SetDesaturated then row.toggle:SetDesaturated(not opens) end
		row.toggle:SetAlpha(opens and 0.9 or 0.45)
	else
		if row.toggle.SetDesaturated then row.toggle:SetDesaturated(false) end
		row.toggle:SetAlpha(1)
		row.toggle:SetTexture(opens and (item.open and MINUS or PLUS) or PLUS_OFF)
		row.toggle:SetTexCoord(0, 1, 0, 1)
	end
	row.toggle:Show()
end

do
local CARD_GAP, CARD_HEIGHT = 6, 52

local function GapAbove(items, i)
	local item, before = items[i], items[i - 1]
	if not before then return FIRST_GAP end
	if item.style == "banner" then return BANNER_GAP end
	if before.style == "banner" then return LEAF_GAP end
	local was, now = before.nest or 0, item.nest or 0
	-- Lines one under another, as a list: none between them, a little where a group closes.
	return now < was and (was - now) * NEST_AFTER or 0
end

local function RowHeight(item)
	if item.style == "zoneCard" then return CARD_HEIGHT end
	if item.style == "banner" then return BANNER_ROW end
	if item.style == "group" then return GROUP_ROW end
	return LEAF_ROW
end

-- The gap above `items[i]` and its height, in whole screen pixels: unrounded, a 28 bar at 33.6 px drew 33 px
-- tall here and 34 there.
local function RowSpan(child, items, i)
	local item, before = items[i], items[i - 1]
	local height = Pixels(child, RowHeight(item), 1)
	if item.style == "zoneCard" then
		if item.column == 2 then return -height, height end
		if before and before.style == "zoneCard" then return Pixels(child, CARD_GAP, 0), height end
	end
	return Pixels(child, GapAbove(items, i), 0), height
end

local function Outline(frame, r, g, b, a)
	local edges = {}
	local corners = {
		{ "TOPLEFT", "TOPRIGHT" }, { "BOTTOMLEFT", "BOTTOMRIGHT" },
		{ "TOPLEFT", "BOTTOMLEFT" }, { "TOPRIGHT", "BOTTOMRIGHT" },
	}
	for i, points in ipairs(corners) do
		local edge = frame:CreateTexture(nil, "BORDER", nil, 1)
		edge:SetPoint(points[1], frame, points[1])
		edge:SetPoint(points[2], frame, points[2])
		if i <= 2 then edge:SetHeight(1) else edge:SetWidth(1) end
		edge:SetColorTexture(r, g, b, a)
		edges[i] = edge
	end
	return edges
end

local function DrawProgress(row, item)
	local bar = row.progress
	if not bar then
		bar = CreateFrame("StatusBar", nil, row)
		bar:SetHeight(13)
		bar:SetStatusBarTexture([[Interface\TargetingFrame\UI-StatusBar]])
		bar:SetStatusBarColor(0.27, 0.56, 0.15)
		bar:SetMinMaxValues(0, 1)
		local background = bar:CreateTexture(nil, "BACKGROUND")
		background:SetAllPoints(bar)
		background:SetColorTexture(0, 0, 0, 0.78)
		Outline(bar, 0.43, 0.36, 0.24, 0.95)
		bar.text = bar:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
		bar.text:SetPoint("CENTER")
		row.progress = bar
	end
	bar:ClearAllPoints()
	if item.continentHeader then
		bar:SetWidth(112)
		bar:SetPoint("RIGHT", row, "RIGHT", -ROW_END, 0)
	else
		bar:SetPoint("BOTTOMLEFT", row, "BOTTOMLEFT", 48, 9)
		bar:SetPoint("BOTTOMRIGHT", row, "BOTTOMRIGHT", -7, 9)
	end
	bar:SetValue(Share(item))
	bar.text:SetText(Number(item.count) .. " / " .. Number(item.total))
	bar:Show()
	return bar
end

local function DrawCard(row, item)
	if not row.cardBackground then
		row.cardBackground = row:CreateTexture(nil, "BACKGROUND", nil, -1)
		row.cardBackground:SetAllPoints(row)
		row.cardEdges = Outline(row, 0.49, 0.38, 0.22, 0.65)
	end

	local art = C.PlaceIcon(item.mapID, item.dungeon)
	row.toggle:ClearAllPoints()
	row.toggle:SetVertexColor(1, 1, 1)
	row.toggle:SetAlpha(1)
	row.toggle:SetDesaturated(false)
	row.toggle:SetTexture(art.icon)
	row.toggle:SetTexCoord(unpack(art.iconCrop or { 0, 1, 0, 1 }))
	row.toggle:SetSize(34, 34)
	row.toggle:SetPoint("LEFT", row, "LEFT", 7, 0)
	row.toggle:Show()
	row.lock:Hide()
	row.count:Hide()
	RowFont(row, "zoneCard", "GameFontNormalSmall")
	row.label:SetPoint("LEFT", row, "LEFT", 48, 9)
	row.label:SetPoint("RIGHT", row, "RIGHT", -7, 9)
	row.label:SetText(item.label)
	Tint(row.label, NAME_INK)

	DrawProgress(row, item)
	row.cardBackground:Show()
	ShowAll(row.cardEdges, true)
end

local function DrawBanner(row, item, onlyFound)
	BannerParts(row)
	row.bannerArt = not flatBanners
	if row.bannerArt then
		-- The ends keep their shape at any row height: BAR_CAP texels of the bar's BAR_HEIGHT.
		local height = Pixels(row, BANNER_ROW, 1)
		local cap = height * BAR_CAP / BAR_HEIGHT
		row.headLeft:SetSize(cap, height)
		row.headRight:SetSize(cap, height)
	end
	ShowAll(row.heads, row.bannerArt)
	ShowAll({ row.bannerFill, row.bannerTop, row.bannerBottom, row.bannerLeft, row.bannerRight }, flatBanners)
	if flatBanners then
		-- A faint box with a faint edge all round, as EllesmereUI's flat plates are.
		row.bannerFill:SetColorTexture(1, 1, 1, 0.05)
		for _, line in ipairs({ row.bannerTop, row.bannerBottom, row.bannerLeft, row.bannerRight }) do
			line:SetColorTexture(1, 1, 1, 0.12)
		end
	end

	row.toggle:ClearAllPoints()
	-- A flat box's sign sits BANNER_DROP under its middle, where the quest log's minus has its bar; the
	-- bar is level, and so is its sign.
	local sign = flatBanners and Pixels(row, BANNER_DROP, 0) or 0
	row.toggle:SetPoint("LEFT", row, "LEFT", BANNER_IN, -sign)
	Toggle(row, item, onlyFound, row.bannerArt)
	local locked = item.locked and row.hasLock
	-- The numbers and padlock in the column the lines' numbers end in.
	row.lock:SetPoint("RIGHT", row, "RIGHT", -ROW_END, 0)
	row.count:SetPoint("RIGHT", row, "RIGHT", -ROW_END, row.bannerArt and TEXT_LIFT or 0)
	row.lock:SetShown(locked and true or false)
	row.count:SetShown(not locked and not item.continentHeader)
	local progress = item.continentHeader and DrawProgress(row, item)
	RowFont(row, "banner", "GameFontNormal", "GameFontHighlightSmall")
	Tint(row.count, BANNER_INK)
	row.count:SetText(item.total and item.total > 0 and (Number(item.count) .. "/" .. Number(item.total)) or "")
	-- Both on the bar's middle line, by their own middle.
	if row.label.SetJustifyV then row.label:SetJustifyV("MIDDLE"); row.count:SetJustifyV("MIDDLE") end
	if item.continentHeader then
		if not row.continentIcon then
			local icon = row:CreateTexture(nil, "ARTWORK")
			icon:SetSize(20, 20)
			icon:SetPoint("LEFT", row, "LEFT", BANNER_TEXT, 0)
			row.continentIcon = icon
		end
		local icon = row.continentIcon
		local art = C.PlaceIcon(item.continentHeader)
		icon:SetTexture(art.icon)
		icon:SetTexCoord(unpack(art.iconCrop or { 0, 1, 0, 1 }))
		icon:Show()
		row.label:SetPoint("LEFT", icon, "RIGHT", 6, 0)
	else
		row.label:SetPoint("LEFT", row, "LEFT", BANNER_TEXT, 0)
	end
	row.label:SetPoint("RIGHT", progress or (locked and row.lock or row.count), "LEFT", -8, 0)
	if item.locked then Tint(row.label, LOCKED_INK) else Tint(row.label, NAME_INK) end
	row.label:SetShadowColor(0, 0, 0, 1)
	row.label:SetShadowOffset(0, -1)
	row.label:SetText(item.label)
end

-- A group: its plus or minus at the left, its name in gold over
-- the names of what it holds, and on the right what is found out of all and the share, the quest
-- mark with how many are under way, a tick once all are found, a padlock on what does not open.
local function DrawGroup(row, item, indent, onlyFound)
	Toggle(row, item, onlyFound)
	row.toggle:ClearAllPoints()
	row.toggle:SetPoint("CENTER", row, "LEFT", indent + RAIL_X + TOGGLE_SHIFT, 0)

	local locked = item.locked and row.hasLock
	local total = item.total or 0
	local ratio = Share(item)
	local ticked = not locked and item.tick and true or false
	local edge = -(ROW_END + 6)
	row.lock:SetPoint("CENTER", row, "RIGHT", edge, 0)
	row.lock:SetShown(locked and true or false)
	if ticked then
		Ticked(row.status)
		row.status:ClearAllPoints()
		row.status:SetPoint("CENTER", row, "RIGHT", edge, TEXT_LIFT)
	end
	row.status:SetShown(ticked)
	RowFont(row, "group", "GameFontNormal", "GameFontHighlightSmall")
	Tint(row.count, SHARE_INK)
	if ticked then
		row.count:SetPoint("RIGHT", row.status, "LEFT", -4, COUNT_LIFT - TEXT_LIFT)
	else
		row.count:SetPoint("RIGHT", row, "RIGHT", -ROW_END, COUNT_LIFT)
	end
	local numbers = Numbers(item, total, ratio, ticked)
	row.count:SetText(numbers)
	row.count:SetShown(not locked and numbers ~= "")

	row.label:SetPoint("LEFT", row, "LEFT", indent + NEST_STEP + 12, TEXT_LIFT)
	-- The numbers are lifted already; the padlock and the row's edge are not.
	if locked then
		row.label:SetPoint("RIGHT", row.lock, "LEFT", -8, TEXT_LIFT)
	elseif numbers ~= "" then
		row.label:SetPoint("RIGHT", row.count, "LEFT", -8, TEXT_LIFT - COUNT_LIFT)
	else
		row.label:SetPoint("RIGHT", row, "RIGHT", -8, TEXT_LIFT)
	end
	NameInk(row.label, item)
	row.label:SetText(item.label)
end

-- One thing on its own: its tick once completed or the quest mark while under way, its name, and
-- a padlock on what is not found yet.
local function DrawLeaf(row, item, indent)
	row.toggle:Hide()
	local status = item.done and "done" or item.going and "going" or nil
	if status == "done" then
		Ticked(row.status)
	elseif status == "going" then
		-- A file after an atlas keeps the atlas's tex coords.
		row.status:SetTexture(ACTIVE)
		row.status:SetTexCoord(0, 1, 0, 1)
		row.status:SetSize(Pixels(row, 15), Pixels(row, 15))
	end
	-- At the row's end, where a padlock goes: one place for what a row's state is.
	row.status:ClearAllPoints()
	row.status:SetPoint("CENTER", row, "RIGHT", -(ROW_END + 6), TEXT_LIFT)
	row.status:SetShown(status ~= nil)

	local locked = item.locked and row.hasLock
	row.lock:SetPoint("CENTER", row, "RIGHT", -(ROW_END + 6), 0)
	row.lock:SetShown(locked and true or false)
	row.count:SetText("")
	row.count:Hide()
	RowFont(row, "leaf", "GameFontHighlight")
	row.label:SetPoint("LEFT", row, "LEFT", indent + 12, TEXT_LIFT)
	-- Clear of the tick, quest mark or padlock at the row's end, which reach 25.5 in.
	row.label:SetPoint("RIGHT", row, "RIGHT", -28, TEXT_LIFT)
	-- Something with nothing to read yet, greyed a little: still there to choose. One not yet
	-- found, greyer: listed, but it does not open.
	if item.locked then
		Tint(row.label, LOCKED_INK)
	elseif item.missing then
		row.label:SetTextColor(0.66, 0.64, 0.60)
	else
		row.label:SetTextColor(0.94, 0.93, 0.89)
	end
	row.label:SetText(item.label)
end

--- Build the items again and draw them. Returns the items.
function List:Render()
	local items = self.opts.build()
	local onlyFound = self.opts.onlyGet and self.opts.onlyGet()
	local unlock = self.panel.tab and self.panel.tab.unlock
	local unlocked = unlock and unlock.get and unlock.get()
	local y = Pixels(self.child, LIST_TOP, 0)
	local underBanner = false
	for i, item in ipairs(items) do
		if unlocked then item.none = false end
		if item.style == "banner" then underBanner = true end
		local row = self:AcquireRow(i)
		row.row = item
		local gap, height = RowSpan(self.child, items, i)
		y = y + gap
		row:SetHeight(height)
		row:ClearAllPoints()
		if item.column == 1 then
			row:SetPoint("TOPLEFT", self.child, "TOPLEFT", LIST_LEFT, -y)
			row:SetPoint("TOPRIGHT", self.child, "TOP", -CARD_GAP / 2, -y)
		elseif item.column == 2 then
			row:SetPoint("TOPLEFT", self.child, "TOP", CARD_GAP / 2, -y)
			row:SetPoint("TOPRIGHT", self.child, "TOPRIGHT", -LIST_RIGHT, -y)
		else
			row:SetPoint("TOPLEFT", self.child, "TOPLEFT", LIST_LEFT, -y)
			row:SetPoint("TOPRIGHT", self.child, "TOPRIGHT", -LIST_RIGHT, -y)
		end
		y = y + height

		ShowStyle(row, item.style)
		local nest = item.style ~= "banner" and item.nest or 0
		local indent = (underBanner and not item.column and UNDER_BANNER_IN or 0) + nest * NEST_STEP
		row.indent = indent
		row.label:ClearAllPoints()
		row.lock:ClearAllPoints()
		row.count:ClearAllPoints()
		if item.style == "banner" then
			indent = 0
			DrawBanner(row, item, onlyFound)
		elseif item.style == "group" then
			DrawGroup(row, item, indent, onlyFound)
		elseif item.style == "zoneCard" then
			DrawCard(row, item)
		else
			DrawLeaf(row, item, indent)
		end
		-- A single row's light starts at the step's column, its gold edge over it.
		local lit = indent
		if item.style ~= "banner" and not item.column and (nest > 0 or underBanner) then
			lit = indent - (NEST_STEP - RAIL_X) - 0.5
		end
		row.wash:ClearAllPoints()
		row.wash:SetPoint("TOPLEFT", row, "TOPLEFT", lit, 0)
		row.wash:SetPoint("BOTTOMRIGHT", row, "BOTTOMRIGHT", 0, 0)
		row.edge:ClearAllPoints()
		row.edge:SetPoint("TOPLEFT", row, "TOPLEFT", lit, 0)
		row.edge:SetPoint("BOTTOMLEFT", row, "BOTTOMLEFT", lit, Pixels(row, 2, 0))
		-- Clicks on the row, not on the room beside its line.
		if row.SetHitRectInsets then row:SetHitRectInsets(indent, 0, 0, 0) end

		row.selected = self.opts.isSelected and self.opts.isSelected(item) or false
		Light(row)
		row:Show()
	end

	for i = #items + 1, #self.rows do
		self.rows[i]:Hide()
		self.rows[i].row = nil
	end

	self.child:SetHeight(math.max(y + LIST_FOOT, 1))
	self.noMatch:SetShown(#items == 0)
	self.items = items
	if self.grew then
		self.grew = nil
		Pad.Refind()
	end
	return items
end

--- Bring the chosen row into view, and say whether it is listed. Only when a tab opens on
--- something or the list is filtered again: doing it on every refresh would yank the list out
--- from under a click.
function List:ScrollToSelection(items)
	local y = Pixels(self.child, LIST_TOP, 0)
	for i, item in ipairs(items) do
		local gap, height = RowSpan(self.child, items, i)
		y = y + gap
		if self.opts.isSelected and self.opts.isSelected(item) then
			local viewHeight = self.scroll:GetHeight() or 0
			-- GetVerticalScrollRange is stale until the next layout pass, right after
			-- child:SetHeight, so derive the range instead.
			local range = math.max(0, (self.child:GetHeight() or 0) - viewHeight)
			local target = y - (viewHeight / 2) + (height / 2)
			self.scroll:SetVerticalScroll(math.max(0, math.min(range, target)))
			return true
		end
		y = y + height
	end
	return false
end
end

--- Whether the list as last drawn holds a row `test(item)` says yes to.
function List:ListsAny(test)
	for _, item in ipairs(self.items or {}) do
		if test(item) then return true end
	end
	return false
end

function List:ClearSearch()
	if self.searchBox:GetText() ~= "" then self.searchBox:SetText("") end
	self.filter = ""
end

--- The chosen row brought into view. The client's scroll frame takes an offset only within the
--- range it last measured, which a list just drawn longer has not measured yet; nor has the frame
--- a height until the window is first laid out. Either left the list at its top, the chosen row
--- off screen: the range is measured now, and the row brought into view again a frame later.
function List:ScrollToChosen(items)
	if self.scroll.UpdateScrollChildRect then self.scroll:UpdateScrollChildRect() end
	self:ScrollToSelection(items)
	C_Timer.After(0, function()
		if self.filter == "" and self.items then self:ScrollToSelection(self.items) end
	end)
end

--------------------------------------------------------------------------------
-- The zones, as every tab lays them out
--------------------------------------------------------------------------------

C.WORLD = 947
C.CONTINENTS = { 1414, 1415 } -- Kalimdor, the Eastern Kingdoms
-- Forever's client can attach Zephras Isle to the Eastern Kingdoms even though it is a
-- separate island in the Compendium. Keep it in Other Lands on every client.
local NOT_ON_CONTINENT = { [2521] = true } -- Zephras Isle
-- Where the client cannot say (C_Map's parents), Classic's own map ids: Kalimdor's zones and
-- cities, then the Eastern Kingdoms'.
local KNOWN_CONTINENT = {}
for _, id in ipairs({ 1411, 1412, 1413, 1438, 1439, 1440, 1441, 1442, 1443, 1444, 1445, 1446, 1447,
	1448, 1449, 1450, 1451, 1452, 1454, 1456, 1457 }) do KNOWN_CONTINENT[id] = 1414 end
for _, id in ipairs({ 1416, 1417, 1418, 1419, 1420, 1421, 1422, 1423, 1424, 1425, 1426, 1427, 1428,
	1429, 1430, 1431, 1432, 1433, 1434, 1435, 1436, 1437, 1453, 1455, 1458 }) do KNOWN_CONTINENT[id] = 1415 end
-- The cities, each inside the zone around it, as the places list them.
C.CITY_IN = { [1453] = 1429, [1454] = 1411, [1455] = 1426, [1456] = 1412, [1457] = 1438, [1458] = 1420 }
-- The battlegrounds, under a banner of their own after the continents, whatever map the client
-- hangs them under: Forever's newer client puts Alterac Valley in Hillsbrad Foothills, its older
-- one under Azeroth, where no continent's list reached them.
C.BATTLEGROUNDS = { 1459, 1460, 1461, 2524 } -- Alterac Valley, Warsong Gulch, Arathi Basin, Darkspear Islands
C.IS_BATTLEGROUND = {}
for _, mapID in ipairs(C.BATTLEGROUNDS) do C.IS_BATTLEGROUND[mapID] = true end

function C.IsContinent(mapID)
	return mapID == 1414 or mapID == 1415
end

function C.MapName(mapID)
	local info = C_Map and C_Map.GetMapInfo and C_Map.GetMapInfo(mapID)
	return info and info.name or tostring(mapID)
end

--- A dungeon or raid by its instance map (Data/Dungeons.lua): { zone = its entrance's, story =
--- { mapID, key } of the Places area telling it or nil, its name by locale }; nil for any other map.
function C.Dungeon(map)
	return _G.SpokenDungeons and SpokenDungeons.dungeons and SpokenDungeons.dungeons[map] or nil
end

--- A dungeon's name in the client's language, as its Map table has it.
function C.DungeonName(map)
	local dungeon = C.Dungeon(map)
	if not dungeon then return tostring(map) end
	return dungeon[GetLocale and GetLocale() or "enUS"] or dungeon[1]
end

local continentCache = {}
--- The continent a zone is on: up the game's map tree until one is reached, else Classic's ids.
function C.ContinentOf(mapID)
	if continentCache[mapID] ~= nil then return continentCache[mapID] or nil end
	if NOT_ON_CONTINENT[mapID] then
		continentCache[mapID] = false
		return nil
	end
	local found
	local current, steps = mapID, 0
	while current and steps < 8 and C_Map and C_Map.GetMapInfo do
		if NOT_ON_CONTINENT[current] then break end
		local info = C_Map.GetMapInfo(current)
		local parent = info and info.parentMapID
		if not parent or parent == 0 then break end
		if parent == 1414 or parent == 1415 then found = parent break end
		current, steps = parent, steps + 1
	end
	found = found or KNOWN_CONTINENT[mapID]
	continentCache[mapID] = found or false
	return found
end

--- Open what holds a zone's row, as every tab nests them: the battlegrounds' banner, its
--- continent's, or the banner of the zones on none. `continentOpen` and `bannerOpen` are the tab's
--- own, by continent and by "battlegrounds" and "lands".
function C.OpenAround(zone, continentOpen, bannerOpen)
	if C.IS_BATTLEGROUND[zone] then
		bannerOpen.battlegrounds = true
		return
	end
	local continent = C.ContinentOf(C.CITY_IN[zone] or zone)
	if continent then
		continentOpen[continent] = true
	else
		bannerOpen.lands = true
	end
end

--- Open a zone's row in `openZones` and, for a city, the zone's around it, leaving the others as
--- they are.
function C.OpenZone(zone, openZones)
	openZones[zone] = true
	if C.CITY_IN[zone] then openZones[C.CITY_IN[zone]] = true end
end

--- The map the player stands in, or nil where there is none or the game hides it (instances).
local function PlayerMap()
	return _G.Spoken.NotSecret(C_Map and C_Map.GetBestMapForUnit and C_Map.GetBestMapForUnit("player"))
end

--- The map the player stands in that `has(map)` says a tab lists, walking up from an inn's or a
--- cave's map, or nil.
function C.PlayerZone(has)
	local map = PlayerMap()
	local steps = 0
	while map and steps < 8 do
		if has(map) then return map end
		local info = C_Map.GetMapInfo and C_Map.GetMapInfo(map)
		map, steps = info and info.parentMapID, steps + 1
	end
end

--- Of `listed`, the continents a tab's list shows, the one the player is on, else the first.
function C.PlayerContinent(listed)
	local map = PlayerMap()
	for _, continent in ipairs(listed) do
		if map == continent or (map and C.ContinentOf(map) == continent) then return continent end
	end
	return listed[1]
end

--- The page's side of a tab: an inset beside `list` down the rest of `panel`, as the game's split
--- windows frame each pane (the professions window), so list and page are parted by their borders.
--- Returns the frame the page fills; `panel.pageInset` is folded away with the window.
function C.PageHolder(panel, list)
	local _, right = C.Margins()
	local inset = NewInset(panel)
	inset:SetPoint("TOPLEFT", list.inset, "TOPRIGHT", 6, 38)
	inset:SetPoint("BOTTOMRIGHT", panel, "BOTTOMRIGHT", -right, (window and window.templated) and 6 or 12)
	panel.pageInset = inset
	C.Ellesmere(function(skin) skin.Inset(inset) end)
	local holder = CreateFrame("Frame", nil, inset)
	holder:SetPoint("TOPLEFT", inset, "TOPLEFT", 3, -3)
	holder:SetPoint("BOTTOMRIGHT", inset, "BOTTOMRIGHT", -3, 3)
	-- The inset's border over the parchment's edge, not under it.
	if type(inset.NineSlice) == "table" and inset.NineSlice.SetFrameLevel then
		inset.NineSlice:SetFrameLevel(holder:GetFrameLevel() + 5)
	end
	return panel.browser and panel.browser:Mount(holder) or holder
end

--------------------------------------------------------------------------------
-- The controller
--------------------------------------------------------------------------------

-- Under Forever's controller UI the d-pad moves a cursor (SmartNavigation) over the buttons of
-- the window the frame controls manager has focused, and the manager knows only the windows it
-- is told of: the game's panels as ShowUIPanel shows them, and this one, which is no panel,
-- tells it itself on show and hide (FrameControlsManager.lua, forever branch). From there the
-- game drives it: A presses the button under the cursor, B the window's CloseButton, the
-- triggers move between windows, and a row moved onto out of sight scrolls the list to it. The
-- manager and the cursor's setters refuse an addon while combat holds addons back, showing the
-- game's "action blocked" error for each, so what falls in combat waits for its end.

local function GamepadUI()
	return SpokenLayout and SpokenLayout.IsGamepadUI and SpokenLayout.IsGamepadUI() or false
end

local function CombatRestricted()
	return SpokenLayout and SpokenLayout.CombatRestricted and SpokenLayout.CombatRestricted() or false
end

local function Manager()
	return GamepadMode and GamepadMode.FrameControlsManager
end

local joined = false      -- the manager holds the window
local waiter

local function Locked()
	return InCombatLockdown and InCombatLockdown() or false
end

-- Put the cursor on `button` when `frame` next has the controller.
local function Target(frame, button)
	if SpokenLayout and SpokenLayout.Target then SpokenLayout.Target(frame, button) end
end

local function AfterCombat()
	if waiter then return end
	waiter = CreateFrame("Frame")
	waiter:SetScript("OnEvent", function(_, event)
		if event == "PLAYER_REGEN_DISABLED" then
			Pad.fighting = true
			Pad.Unbind()
			Pad.ReleaseSearch()
			if Pad.SettleFilter then Pad.SettleFilter() end
		else
			Pad.fighting = nil
			Pad.Settle()
			Pad.CatchSearch()
		end
	end)
	-- Combat's start comes before the game holds addons back: the last moment to let go of keys.
	waiter:RegisterEvent("PLAYER_REGEN_DISABLED")
	waiter:RegisterEvent("PLAYER_REGEN_ENABLED")
end

--- A frame made with no parent and only then put under `parent`. The game hooks CreateFrame:
--- for a parent inside the window its cursor is in, it looks for the window's stops again there
--- and then, from inside the caller, which combat refuses with its "action blocked" error.
--- SetParent is not hooked; Pad.Refind looks for them instead.
function Pad.Detached(kind, parent, template)
	local frame = CreateFrame(kind, nil, nil, template)
	frame:SetParent(parent)
	return frame
end

--- Take `frame` from the cursor: a drag it cannot make, or a scroll bar beside what moving the
--- cursor or the right stick scrolls already. Its children go with it.
function Pad.NoStop(frame)
	if frame and SpokenLayout and SpokenLayout.NoStop then SpokenLayout.NoStop(frame) end
end

--- The cursor's stops looked for again, for rows a redraw added; in combat, once it ends.
function Pad.Refind()
	if not (joined and SmartNavigation and SmartNavigation.RefreshButtonGroups) then return end
	if CombatRestricted() then
		Pad.refindLater = true
		AfterCombat()
		return
	end
	Pad.refindLater = nil
	SmartNavigation:RefreshButtonGroups(window)
end

-- The page in sight: the shown tab's, unless the window is folded down to its list. The map's story
-- panel builds its page the same way and can be in sight beside the window.
local function ShownPage()
	for _, page in ipairs(Pad.pages) do
		local frame = page.frame:IsVisible() and page.frame
		while frame and frame ~= window do frame = frame:GetParent() end
		if frame then return page end
	end
end

local function ShownList()
	local tab = active and C.tabs[active]
	for _, list in ipairs(lists) do
		if tab and list.panel == tab.panel then return list end
	end
end

-- The chosen row of the shown tab's list, where it is drawn; else, with `orFirst`, its first row.
local function ChosenRow(orFirst)
	local list = ShownList()
	if not list then return nil end
	local first
	for _, row in ipairs(list.rows) do
		if row.row and row:IsVisible() then
			if row.selected then return row end
			first = first or row
		end
	end
	return orFirst and first or nil
end

--- The right stick on the page's words, as on the game's book (ItemTextFrame); the list scrolls
--- as the cursor moves down it.
function Pad.Retarget()
	if not (joined and SmartNavigation and SmartNavigation.SetScrollFrameForFrame) or CombatRestricted() then return end
	local scroll
	if not minimized then
		local tab = active and C.tabs[active]
		local browser = tab and tab.panel and tab.panel.browser
		if browser and browser.results:IsVisible() then
			scroll = browser.scroll
		else
			local page = ShownPage()
			scroll = page and page.body.frame
		end
	end
	SmartNavigation:SetScrollFrameForFrame(window, scroll)
end

--- Every tab whose part is on, built now: as the window joins the manager (`joining`), or while
--- it holds the window, for a part switched on since. Built in sight of the cursor in combat, a
--- tab's frames would make the game look for stops from inside Spoken's call, which it refuses.
function Pad.BuildTabs(joining)
	if not (joining or joined) or CombatRestricted() then return end
	for key, tab in pairs(C.tabs) do
		if Enabled(tab) then Panel(key) end
	end
end

--- Join the manager while the window is shown under the controller UI, and leave it otherwise.
--- Run on show and hide, and again once combat ends.
function Pad.Settle()
	if CombatRestricted() then
		AfterCombat()
		return
	end
	local manager = Manager()
	if not (manager and window) then return end
	local want = window:IsShown() and GamepadUI()
	if not want then Pad.focused = false end
	if want ~= joined then
		joined = want
		if want then
			Pad.BuildTabs(true)
			manager:FrameShown(window)
		else
			manager:FrameHidden(window)
		end
	end
	if Pad.focused then Pad.Bind() else Pad.Unbind() end
	if Pad.refindLater then Pad.Refind() end
	-- A tab changed or the window folded in combat left the right stick where it was.
	Pad.Retarget()
	-- A part switched on in combat has its tab built only now.
	Pad.BuildTabs()
	if Pad.SettleFilter then Pad.SettleFilter() end
end

-- The shoulders, View and Menu while the window has the controller, as the game's own windows
-- take them. They are override bindings owned by the window: the game's binding stack is secure,
-- and an addon writing to it taints the d-pad. Bindings cannot change in combat, so they go as
-- combat starts and come back after.
local SHOULDER_LEFT = GAMEPAD_SHOULDER_LEFT or "PADLSHOULDER"
local SHOULDER_RIGHT = GAMEPAD_SHOULDER_RIGHT or "PADRSHOULDER"
local VIEW = GAMEPAD_MENU_LEFT or "PADBACK"
local MENU = GAMEPAD_MENU_RIGHT or "PADFORWARD"
local bound = false

-- The tab `step` along from the shown one, round from the last to the first.
local function StepTab(step)
	local shown, at = {}, nil
	for _, button in ipairs(tabButtons or {}) do
		if button.key and button:IsShown() then
			table.insert(shown, button)
			if button.key == active then at = #shown end
		end
	end
	if #shown < 2 or not at then return end
	shown[(at - 1 + step) % #shown + 1]:Click()
	-- The cursor would stay on a row of the tab just hidden.
	Target(window, ChosenRow(true))
end

-- Into the shown tab's search, or out of it again.
local function Search()
	local list = ShownList()
	if not list then return end
	local box = list.searchBox
	if box:HasFocus() then box:ClearFocus() else box:SetFocus() end
end

-- The shown tab's filter menu opened, as Menu opens the professions' and the trainer's: the
-- game's dropdown opens on the press, the older menu's arrow on its click.
local function Filter()
	local list = ShownList()
	if list then Pad.Filter(list) end
end

local function KeyButton(suffix, onClick)
	local button = CreateFrame("Button", NAME .. suffix, nil)
	button:Hide()
	button:SetScript("OnClick", onClick)
	return button
end

function Pad.Bind()
	if bound or not (window and SetOverrideBindingClick) or not GamepadUI()
		or Locked() or CombatRestricted() then
		return
	end
	if not Pad.keys then
		Pad.keys = {
			KeyButton("PreviousTab", function() StepTab(-1) end),
			KeyButton("NextTab", function() StepTab(1) end),
			KeyButton("Search", Search),
			KeyButton("Filter", Filter),
		}
	end
	SetOverrideBindingClick(window, true, SHOULDER_LEFT, NAME .. "PreviousTab")
	SetOverrideBindingClick(window, true, SHOULDER_RIGHT, NAME .. "NextTab")
	SetOverrideBindingClick(window, true, VIEW, NAME .. "Search")
	SetOverrideBindingClick(window, true, MENU, NAME .. "Filter")
	bound = true
end

function Pad.Unbind()
	if not bound or not ClearOverrideBindings or Locked() then return end
	ClearOverrideBindings(window)
	bound = false
end

--- Hook the window up: joining and leaving as it shows and hides, and what the manager calls
--- on it as it takes the controller.
function Pad.Follow(frame)
	frame:HookScript("OnShow", Pad.Settle)
	frame:HookScript("OnHide", function()
		Pad.CloseFilter()
		Pad.Settle()
	end)
	-- The cursor starts on the chosen row, where the list shows one.
	frame.FocusGamepad = function()
		Pad.focused = true
		AfterCombat()
		Pad.Retarget()
		Pad.Bind()
		Target(frame, ChosenRow())
	end
	frame.UnfocusGamepad = function()
		Pad.focused = false
		Pad.Unbind()
	end
end

do
	-- The search box under the controller UI. While an edit box has the keyboard, the controller's
	-- buttons go to it and none of the game's bindings run, so the cursor, B and View are all dead
	-- there. The box takes the controller's buttons itself while it has the keyboard, and any of
	-- them gives the keyboard back, as B leaves the game's bag search (ContainerFrame.lua). Typing
	-- is the on-screen keyboard's, which sends keys. Taking the buttons is protected: never in
	-- combat, and given back as combat starts, while the game still allows it.
	local searching

	local function LeaveSearch(self) self:ClearFocus() end

	-- A frame with a script for the controller's buttons takes them all while shown, focused or
	-- not, so the box has one only while it has the keyboard.
	local function CatchPad(box, on)
		if not box.EnableGamePadButton or Locked() then return end
		if on and not GamepadUI() then return end
		box:SetScript("OnGamePadButtonDown", on and LeaveSearch or nil)
		box:EnableGamePadButton(on)
		box.padCaught = on or nil
	end

	function Pad.FollowSearch(box)
		box:HookScript("OnEditFocusGained", function(self)
			searching = self
			CatchPad(self, true)
			if GamepadUI() then AfterCombat() end
		end)
		box:HookScript("OnEditFocusLost", function(self)
			if searching == self then searching = nil end
			if self.padCaught then CatchPad(self, false) end
		end)
	end

	-- A box focused in combat could not take the controller's buttons then, and kept them all.
	function Pad.CatchSearch()
		if searching and not searching.padCaught then CatchPad(searching, true) end
	end

	-- Only a box holding the controller's buttons: one typed in with a keyboard keeps its focus.
	function Pad.ReleaseSearch()
		if searching and searching.padCaught then searching:ClearFocus() end
	end

	-- The filter under the controller UI. The game's menu, opened by an addon, never takes the
	-- controller and taints the frame controls manager, so a menu of Spoken's own, drawn as the
	-- game's (Blizzard_Menu's MenuStyle1Mixin), joins the manager as a popup instead. With the
	-- mouse, or in combat, where the manager refuses addons, the game's menu opens as before.
	local ROW, DIVIDER, MIN_WIDTH = 20, 13, 120
	local INSET = { left = 8, top = 8, right = 8, bottom = 15 }
	-- The game's menu draws its background this far past its edges.
	local BG_X, BG_Y = 10, 3
	local filterPad

	local function PaintRow(row)
		local on = row.entry.get() and true or false
		local radio = row.entry.radio
		if not (Atlas(row.mark, radio and "common-dropdown-tickradial" or "common-dropdown-ticksquare", true)
			and Atlas(row.tick, radio and "common-dropdown-icon-radialtick-yellow"
				or "common-dropdown-icon-checkmark-yellow", true)) then
			row.mark:SetTexture(radio and [[Interface\Buttons\UI-RadioButton]] or [[Interface\Buttons\UI-CheckBox-Up]])
			row.mark:SetTexCoord(0, radio and 0.25 or 1, 0, 1)
			row.mark:SetSize(16, 16)
			row.tick:SetTexture(radio and [[Interface\Buttons\UI-RadioButton]] or [[Interface\Buttons\UI-CheckBox-Check]])
			row.tick:SetTexCoord(radio and 0.25 or 0, radio and 0.5 or 1, 0, 1)
			row.tick:SetSize(16, 16)
		end
		row.mark:ClearAllPoints()
		row.mark:SetPoint("LEFT", row, "LEFT", radio and -3 or 0, 0)
		row.tick:ClearAllPoints()
		if radio then
			row.tick:SetPoint("TOPLEFT", row.mark, "TOPLEFT")
		else
			row.tick:SetPoint("CENTER", row.mark, "CENTER", 2, 1)
		end
		row.label:ClearAllPoints()
		row.label:SetPoint("LEFT", row.mark, "RIGHT", radio and 1 or 7, radio and 0 or 1)
		row.tick:SetShown(on)
	end

	local function BuildFilterPad()
		local frame = CreateFrame("Frame", NAME .. "FilterPad", UIParent)
		frame:SetFrameStrata("FULLSCREEN_DIALOG")
		frame:SetToplevel(true)
		frame:EnableMouse(true)
		frame:SetClampedToScreen(true)
		local back = frame:CreateTexture(nil, "BACKGROUND")
		if Atlas(back, "common-dropdown-bg", false) then
			back:SetAlpha(0.925)
		else
			back:SetColorTexture(0, 0, 0, 0.85)
		end
		back:SetPoint("TOPLEFT", -BG_X, BG_Y)
		back:SetPoint("BOTTOMRIGHT", BG_X, -BG_Y)
		frame.divider = frame:CreateTexture(nil, "ARTWORK")
		frame.divider:SetTexture([[Interface\Common\UI-TooltipDivider-Transparent]])
		frame.divider:SetHeight(DIVIDER)
		frame.rows = {}
		frame:Hide()
		if UISpecialFrames then table.insert(UISpecialFrames, NAME .. "FilterPad") end
		-- B, as the game's own menus take it (FrameControlsManager's MenuProxy.OnShow).
		frame.SmartNavigationCloseHandler = function()
			frame:Hide()
			return true
		end

		frame:HookScript("OnShow", function(self)
			self:RegisterEvent("GLOBAL_MOUSE_DOWN")
			local manager = Manager()
			if manager and GamepadUI() and not CombatRestricted() then
				manager:HandlePopupShown(self)
				self.joined = true
			end
		end)
		frame:HookScript("OnHide", function(self)
			self:UnregisterEvent("GLOBAL_MOUSE_DOWN")
			self.list = nil
			Pad.SettleFilter()
		end)
		-- A click anywhere else closes it, as it closes the game's menus.
		frame:SetScript("OnEvent", function(self, _, mouseButton)
			if mouseButton ~= "LeftButton" and mouseButton ~= "RightButton" then return end
			local button = self.list and self.list.filterButton
			if not (self:IsMouseOver() or (button and button:IsMouseOver())) then self:Hide() end
		end)
		-- The cursor starts on the first row. Taking the controller unfocuses the window, which
		-- lets go of its keys, so the menu holds Menu itself while it has the controller.
		frame.FocusGamepad = function(self)
			self.focused = true
			Pad.SettleFilter()
			local first = self.rows[1]
			if first and first:IsShown() then Target(self, first) end
		end
		frame.UnfocusGamepad = function(self)
			self.focused = nil
			Pad.SettleFilter()
		end
		filterPad = frame
		return frame
	end

	-- Menu while the menu has the controller, and the manager told of it closing. Neither can
	-- happen in combat: run again once it ends.
	function Pad.SettleFilter()
		local frame = filterPad
		if not frame then return end
		local locked = Locked() or CombatRestricted()
		local wantKey = frame.focused and frame:IsShown() and not Pad.fighting and GamepadUI()
			and SetOverrideBindingClick and true or false
		if (frame.keyBound or false) ~= wantKey and not locked then
			if wantKey then
				SetOverrideBindingClick(frame, true, MENU, NAME .. "Filter")
			else
				ClearOverrideBindings(frame)
			end
			frame.keyBound = wantKey or nil
		end
		if frame.joined and not frame:IsShown() then
			local manager = Manager()
			if not manager then
				frame.joined = nil
			elseif not CombatRestricted() then
				frame.joined = nil
				manager:HandlePopupHide(frame)
			end
		end
		if locked and (frame.joined or frame.keyBound) then AfterCombat() end
	end

	local function FilterRow(frame, index)
		local row = frame.rows[index]
		if row then return row end
		row = CreateFrame("Button", nil, frame)
		row:SetHeight(ROW)
		local highlight = row:CreateTexture(nil, "BACKGROUND")
		highlight:SetTexture([[Interface\QuestFrame\UI-QuestTitleHighlight]])
		highlight:SetBlendMode("ADD")
		highlight:SetAllPoints(row)
		row:SetHighlightTexture(highlight)
		row.mark = row:CreateTexture(nil, "ARTWORK")
		row.tick = row:CreateTexture(nil, "ARTWORK", nil, 1)
		row.label = row:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
		row.label:SetHeight(ROW)
		row.label:SetJustifyH("LEFT")
		row:SetScript("OnClick", function(self)
			local was = self.entry.get()
			Sound((was and not self.entry.radio) and "IG_MAINMENU_OPTION_CHECKBOX_OFF" or "IG_MAINMENU_OPTION_CHECKBOX_ON")
			self.entry.set()
			for _, each in ipairs(frame.rows) do
				if each.entry and each:IsShown() then PaintRow(each) end
			end
		end)
		frame.rows[index] = row
		return row
	end

	-- Anchored to the window's filter arrow but shown under UIParent, it would outlive the window.
	function Pad.CloseFilter()
		if filterPad and filterPad:IsShown() then filterPad:Hide() end
	end

	--- Open `list`'s filter as the controller's menu, or close it when it is open on `list`.
	--- Says whether it did: false where the game's menu is to open instead.
	function Pad.OpenFilter(list)
		local manager = Manager()
		if not (GamepadUI() and manager and manager.HandlePopupShown) or not list.filterEntries then
			return false
		end
		local frame = filterPad or BuildFilterPad()
		if frame:IsShown() then
			local same = frame.list == list
			frame:Hide()
			if same then return true end
		end
		local entries = list.filterEntries()
		local y, widest = -INSET.top, MIN_WIDTH
		frame.divider:Hide()
		for i, entry in ipairs(entries) do
			-- A line between the switches and the orders, as the game's menu has.
			if entry.radio and i > 1 and not entries[i - 1].radio then
				frame.divider:ClearAllPoints()
				frame.divider:SetPoint("TOPLEFT", frame, "TOPLEFT", INSET.left, y)
				frame.divider:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -INSET.right, y)
				frame.divider:Show()
				y = y - DIVIDER
			end
			local row = FilterRow(frame, i)
			row.entry = entry
			row.label:SetText(entry.label)
			PaintRow(row)
			row:ClearAllPoints()
			row:SetPoint("TOPLEFT", frame, "TOPLEFT", INSET.left, y)
			row:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -INSET.right, y)
			row:Show()
			local width = (row.mark:GetWidth() or 16) + 7 + (row.label:GetStringWidth() or 0) + 20
			if width > widest then widest = width end
			y = y - ROW
		end
		for i = #entries + 1, #frame.rows do
			frame.rows[i]:Hide()
			frame.rows[i].entry = nil
		end
		frame:SetSize(INSET.left + widest + INSET.right, -y + INSET.bottom)
		frame:ClearAllPoints()
		frame:SetPoint("TOPLEFT", list.filterButton, "BOTTOMLEFT", 0, -2)
		frame.list = list
		frame:Show()
		return true
	end

	--- The filter opened from the controller: its dialog, else the game's menu as the cursor's A
	--- presses it (or the older menu's arrow, clicked).
	function Pad.Filter(list)
		local button = list.filterButton
		if not (button and button:IsShown()) or Pad.OpenFilter(list) then return end
		if button.MouseDown and button.MouseUp and not list.filterMenu then
			button:MouseDown()
			button:MouseUp()
		else
			button:Click()
		end
	end
end

--------------------------------------------------------------------------------
-- The page
--------------------------------------------------------------------------------

-- The parchment: Spoken Places' copies of the spellbook's page and divider where it is installed,
-- so every tab is on the same paper as the places; the game's own atlas where the client has it;
-- a plain colour where neither.
local ZONES_ART = "Interface\\AddOns\\Spoken_Places\\Textures\\Art\\"
-- What a page with nothing to read shows in its middle: the client's wax seal of the player's
-- faction at MARK_ALPHA and its own size (larger, it blurs), else the lattice in the ink at LATTICE_ALPHA.
local LATTICE = "Interface\\AddOns\\Spoken\\Textures\\Lattice"
local LATTICE_SIZE, LATTICE_ALPHA, MARK_ALPHA, MARK_MOST = 240, 0.18, 0.35, 380
local FACE_GAP, FACE_SIZE = 10, 50
-- For a page the tab gives no picture: with one on every page, the title never moves.
local TOME = { objectOrItem = true, icon = ICON }

-- The wax seal of the player's faction, else the other's; nil where the client has neither.
local function MarkAtlas()
	local horde = UnitFactionGroup and UnitFactionGroup("player") == "Horde"
	for _, faction in ipairs(horde and { "Horde", "Alliance" } or { "Alliance", "Horde" }) do
		local name = "Quest-" .. faction .. "-WaxSeal"
		if HasAtlas(name) then return name end
	end
end
-- One ink for every word on the page: a lighter one for the line under the title and for a page
-- with nothing chosen read as greyed out, and was hard to make out on the parchment.
-- The spellbook's own, as the places' page has it: the game's colour is darker than the brown
-- this falls back to.
local INK = { 0.25, 0.16, 0.08 }
if _G.SPELLBOOK_FONT_COLOR and SPELLBOOK_FONT_COLOR.GetRGB then INK = { SPELLBOOK_FONT_COLOR:GetRGB() } end
-- The line under the title under the pointer, where a click on it goes up a level: the places'
-- page's link colour.
local LINK = { 0.5, 0.12, 0.04 }
-- On EllesmereUI's dark shell in place of the parchment: light words, the title and
-- the parts' headings white, as its windows write them, and links in its accent colour.
local LIGHT_INK, LIGHT_TITLE = { 0.9, 0.9, 0.9 }, { 1, 1, 1 }
local PAD, TOP, RIGHT = 24, 36, 36
-- The spellbook header's backplate behind the title, as the places' page lays it: laid out as if it
-- started this far left of the page, and cut there.
local BACKPLATE_CUT, BACKPLATE_FULL = 40, 460

local function PlacesLoaded()
	if C_AddOns and C_AddOns.IsAddOnLoaded then return C_AddOns.IsAddOnLoaded("Spoken_Places") end
	return IsAddOnLoaded and IsAddOnLoaded("Spoken_Places") or false
end

local function Ink(fontString, color)
	fontString:SetTextColor(color[1], color[2], color[3])
	fontString:SetShadowColor(0, 0, 0, 0)
end

function C.PlayState(clip)
	return _G.Spoken and _G.Spoken:PlayState(clip) or "play"
end

--- A click on a Play button whose line is `clip` (nil when not queued): Stop and Replay stop the
--- queue and play the line again; a line waiting behind a stopped one plays now; one not queued is
--- started with `start()`; one waiting behind a line speaking is left where it is.
function C.PlayClick(clip, start)
	local spoken = _G.Spoken
	if not spoken then return end
	local state = C.PlayState(clip)
	if state == "stop" or state == "replay" then
		Sound("U_CHAT_SCROLL_BUTTON")
		spoken:TogglePause()
	elseif clip and spoken:IsPaused() then
		Sound("U_CHAT_SCROLL_BUTTON")
		if clip.source and clip.source.PlayNow then clip.source:PlayNow(clip) end
	elseif not clip then
		start()
	end
end

local Page = {}
Page.__index = Page

--- The state's name in Spoken's words, and why the button is greyed where it is.
function C.PlayTooltip(button, state)
	local words = _G.SpokenEnv and _G.SpokenEnv.L
	if not (words and GameTooltip) then return end
	GameTooltip:SetOwner(button, "ANCHOR_LEFT")
	GameTooltip:SetText(words[(state or "play"):upper()])
	if button.IsEnabled and not button:IsEnabled() then
		GameTooltip:AddLine(words.PLAY_NO_VOICE, 1, 0.8, 0.2, true)
	end
	GameTooltip:Show()
end

function C.ReportTooltip(button, title)
	if not GameTooltip then return end
	GameTooltip:SetOwner(button, "ANCHOR_LEFT")
	GameTooltip:SetText(title or "")
	GameTooltip:Show()
end

-- The spellbook's page, its top band cut off: a band made to sit under the spellbook's own top bar.
local SPELLBOOK_PAGE = { file = ZONES_ART .. "spellbook-Page-Right-C60", coords = { 0, 0.791016, 0.666016 * 0.07, 0.666016 } }

--- A page of parchment filling `parent`: a title, the line under it, the divider, the words in a
--- scrolling view (UI/TextView.lua, in `addon`'s font for its language), and Report and Play on the
--- title's right, as the places' page has them. `play` = { has(target), find(target) -> the line in
--- the queue or nil, start(target) }, what Play does for whatever Show was given (C.PlayState,
--- C.PlayClick); `report` = { has(target), open(target), title }, what Report does, hidden where
--- it has nothing to report or the player hides Report buttons.
---
--- `look`, where given, changes the page's art from the spellbook's for the Compendium:
--- { art = { file, coords } the parchment; top, right, the heading's room from the page's top and
--- its right edge; titleSize; oneLine, a title cut short at one line rather than two; backplate = { full,
--- height }; noFace, no round picture by the title unless an entry has `face`; inlineHeight(height),
--- reports the full page height to the list that scrolls it }.
function C.NewPage(parent, addon, play, report, look)
	look = look or {}
	local top, right = look.top or TOP, look.right or RIGHT
	local titleSize = look.titleSize or 26
	local self = setmetatable({ playing = play, reporting = report, defaultPlaying = play,
		defaultReporting = report, top = top, right = right,
		titleSize = titleSize, extra = {}, shift = 0, ink = INK, link = LINK, addon = addon,
		noFace = look.noFace, inlineHeight = look.inlineHeight }, Page)
	local frame = CreateFrame("Frame", nil, parent)
	frame:SetAllPoints()
	self.frame = frame

	local bg = frame:CreateTexture(nil, "BACKGROUND")
	bg:SetAllPoints()
	-- Spoken Places' copy of the spellbook's page where it is installed, so every tab is on the same
	-- paper as the places; the game's own atlas where the client has it; a plain colour where
	-- neither. Drawn from a file wherever it can be, so the text's fade is cut from the same picture.
	local art = look.art or (PlacesLoaded() and SPELLBOOK_PAGE) or nil
	local file, coords
	if art then
		file, coords = art.file, art.coords
		bg:SetTexture(file)
		bg:SetTexCoord(coords[1], coords[2], coords[3], coords[4])
	elseif not Atlas(bg, "spellbook-Page-Right-C60") then
		bg:SetColorTexture(0.86, 0.76, 0.56, 1)
	end
	self.bg, self.bgFile, self.bgCoords = bg, file, coords
	-- Off the pixel grid, as the text's fade cut from the same picture is: snapped apart, the two
	-- part by a pixel along the fade's edge.
	SpokenTextView.Unsnap(bg)

	-- The spellbook header's backplate behind the title, faint, as the spellbook lays one behind
	-- each heading. Laid out as if it started BACKPLATE_CUT left of the page, and cut there and at
	-- the page's right edge rather than drawn past them: past the left it showed over the window's
	-- list and over the map's border beside the panel.
	if PlacesLoaded() then
		local plate = look.backplate or { full = BACKPLATE_FULL, height = 110 }
		local backplate = frame:CreateTexture(nil, "BORDER")
		backplate:SetTexture(ZONES_ART .. "spellbook-list-backplate")
		backplate:SetHeight(plate.height)
		backplate:SetPoint("TOPLEFT", frame, "TOPLEFT", 0, 28 - top)
		backplate:SetAlpha(0.55)
		local plateRight, plateBottom = 0.617188, 0.828125
		local function Fit()
			local shown = plate.full - BACKPLATE_CUT
			local room = frame:GetWidth() or 0
			if room > 0 then shown = math.min(shown, room) end
			backplate:SetWidth(shown)
			backplate:SetTexCoord(plateRight * BACKPLATE_CUT / plate.full,
				plateRight * (BACKPLATE_CUT + shown) / plate.full, 0, plateBottom)
		end
		frame:HookScript("OnSizeChanged", Fit)
		Fit()
		self.backplate = backplate
	end

	-- The quest log's title face, as a quest's name is written on its page, in the font `addon`
	-- writes its language in (Spoken Places' stories in another language than the client's).
	local title = frame:CreateFontString(nil, "ARTWORK", _G.QuestTitleFont and "QuestTitleFont" or "GameFontNormalLarge")
	local face = addon and addon.FontFor and addon:FontFor(_G.QuestTitleFont)
		or (_G.QuestTitleFont and _G.QuestTitleFont.GetFont and _G.QuestTitleFont:GetFont())
	if face then title:SetFont(face, titleSize, "") end
	title:SetPoint("TOPLEFT", frame, "TOPLEFT", PAD, -top)
	title:SetPoint("RIGHT", frame, "RIGHT", -right - 34, 0)
	title:SetJustifyH("LEFT")
	-- Two lines at most, one where the page is narrow, cut short with an ellipsis after: the line
	-- under it and the divider move down with it.
	if look.oneLine and title.SetWordWrap then title:SetWordWrap(false) end
	if title.SetMaxLines then title:SetMaxLines(look.oneLine and 1 or 2) end
	-- Its shadow is the quest log's: the font's own, which Ink would take away.
	title:SetTextColor(INK[1], INK[2], INK[3])
	self.title = title
	-- A title cut short, whole in the tooltip.
	local titleHit = CreateFrame("Frame", nil, frame)
	titleHit:SetAllPoints(title)
	titleHit:EnableMouse(true)
	titleHit:SetScript("OnEnter", function(hit)
		if GameTooltip and title.IsTruncated and title:IsTruncated() then ShowTip(hit, title:GetText()) end
	end)
	titleHit:SetScript("OnLeave", HideTip)
	self.titleHit = titleHit

	-- The line under the title as the places' page sets it: a line 16 high, its words in the middle,
	-- 2 under the title; none at all where there is nothing to say. Where the tab gives it somewhere
	-- to go (Page:Show's onSubtitle), a click goes there and the pointer paints it as a link.
	local sub = CreateFrame("Button", nil, frame)
	sub:SetPoint("TOPLEFT", title, "BOTTOMLEFT", 0, -2)
	sub:SetPoint("RIGHT", frame, "RIGHT", -right, 0)
	sub:SetHeight(16)
	local words = sub:CreateFontString(nil, "ARTWORK", "GameFontNormal")
	words:SetAllPoints()
	words:SetJustifyH("LEFT")
	if words.SetJustifyV then words:SetJustifyV("MIDDLE") end
	-- One line, cut short with an ellipsis: a book found in several places names them all.
	if words.SetWordWrap then words:SetWordWrap(false) end
	if words.SetMaxLines then words:SetMaxLines(1) end
	Ink(words, INK)
	sub.text = words
	sub:SetScript("OnClick", function(b) if b.onClick then b.onClick() end end)
	sub:SetScript("OnEnter", function(b) if b.onClick then Ink(b.text, self.link) end end)
	sub:SetScript("OnLeave", function(b) Ink(b.text, self.ink) end)
	sub:Disable()
	self.sub = sub

	-- The spellbook's divider, as the places' page draws it: at its own size, cut short where the
	-- page is narrower, never stretched (stretched, its flourish widens).
	local divider = frame:CreateTexture(nil, "ARTWORK")
	divider:SetHeight(11)
	divider:SetPoint("TOPLEFT", sub, "BOTTOMLEFT", -6, -10)
	local rule
	if PlacesLoaded() then
		rule = { file = ZONES_ART .. "spellbook-divider", width = 657, left = 0, right = 0.641602, top = 0, bottom = 0.6875 }
	else
		local spot = AtlasSpot("spellbook-divider")
		if spot then
			rule = { file = spot.file or spot.filename, width = spot.width, left = spot.leftTexCoord, right = spot.rightTexCoord,
				top = spot.topTexCoord, bottom = spot.bottomTexCoord }
		end
	end
	if rule then
		divider:SetTexture(rule.file)
		local function Fit()
			local room = (frame:GetWidth() or 0) - (PAD - 6) - right
			if room <= 0 then return end
			local width = math.min(room, rule.width)
			divider:SetWidth(width)
			divider:SetTexCoord(rule.left, rule.left + (rule.right - rule.left) * width / rule.width, rule.top, rule.bottom)
		end
		frame:HookScript("OnSizeChanged", Fit)
		Fit()
	else
		divider:SetPoint("RIGHT", frame, "RIGHT", -right, 0)
		divider:SetColorTexture(INK[1], INK[2], INK[3], 0.35)
		divider:SetHeight(Pixels(frame, 1))
	end
	self.divider = divider
	-- A narrower page can wrap the title onto its second line.
	frame:HookScript("OnSizeChanged", function() self:PlaceDivider() end)

	local body = SpokenTextView.Create(frame, addon, look.inlineHeight ~= nil)
	body.cameraPlace = look.place
	body.frame:SetPoint("TOPLEFT", divider, "BOTTOMLEFT", 6, -2)
	body.frame:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", -right, PAD - 6)
	body:SetInk(INK[1], INK[2], INK[3])
	body:SetThumbColor(INK[1], INK[2], INK[3])
	-- Text cut off at an edge fades into the parchment under it.
	if file then body:SetFadeSource(frame, file, coords) end
	self.body = body
	if self.inlineHeight then
		body.child:HookScript("OnSizeChanged", function() self:PlaceDivider() end)
	end
	Pad.NoStop(body.bar)
	table.insert(Pad.pages, self)
	if not self.noFace then self:MakeFace() end
	local mark = frame:CreateTexture(nil, "BORDER")
	mark:SetPoint("CENTER", body.frame, "CENTER")
	mark:Hide()
	self.mark = mark
	-- The header's buttons stand over the words' right edge, which moves as the bar comes and goes.
	body.onRoom = function() self:RefreshPlay() end

	-- Contribute, under the words that say nothing is written yet: on a page that says so only, and
	-- where the player has not hidden the Contribute buttons.
	local words = SpokenEnv and SpokenEnv.L or {}
	local contribute = CreateFrame("Button", nil, body.child, "UIPanelButtonTemplate")
	contribute:SetSize(100, 22)
	contribute:SetText(words.COMPENDIUM_CONTRIBUTE or "Contribute")
	contribute:Hide()
	-- Under the last part, where the words of a part are the page's.
	body.onPartsEnd = function(y)
		contribute:ClearAllPoints()
		contribute:SetPoint("TOPLEFT", body.child, "TOPLEFT", 0, -(y + 12))
	end
	contribute:SetScript("OnClick", function() if self.unwritten then self.unwritten() end end)
	contribute:SetScript("OnEnter", function(b)
		GameTooltip:SetOwner(b, "ANCHOR_RIGHT")
		GameTooltip:SetText(words.COMPENDIUM_CONTRIBUTE or "Contribute")
		GameTooltip:AddLine(words.COMPENDIUM_CONTRIBUTE_TIP or "", 1, 0.8, 0.2, true)
		GameTooltip:Show()
	end)
	contribute:SetScript("OnLeave", function() GameTooltip:Hide() end)
	self.contribute = contribute
	if _G.Spoken and Spoken.RegisterCallback then
		Spoken:RegisterCallback("CONTRIBUTE_SETTINGS_CHANGED", function() self:RefreshContribute() end)
	end

	-- Report in the heading's corner, the game's bug in the player's round button, as the places'
	-- page has it.
	if report and _G.Spoken and Spoken.CreateRoundButton then
		local button = Spoken:CreateRoundButton(frame, "report")
		button:SetScript("OnClick", function()
			if self.target ~= nil and self.reporting then self.reporting.open(self.target) end
		end)
		button:HookScript("OnEnter", function(b)
			if self.reporting then C.ReportTooltip(b, self.reporting.title) end
		end)
		button:HookScript("OnLeave", function() if GameTooltip then GameTooltip:Hide() end end)
		button:Hide()
		self.report = button
		if Spoken.RegisterCallback then
			Spoken:RegisterCallback("REPORT_SETTINGS_CHANGED", function() self:RefreshPlay() end)
		end
	end

	-- Play, the player's round button, beside Report as the places' page has it.
	if play and _G.Spoken and Spoken.CreateRoundButton then
		local button = Spoken:CreateRoundButton(frame, "play")
		button:SetScript("OnClick", function()
			local target = self.target
			if target == nil or not self.playing then return end
			-- Looked up each click: a line that has since finished is no longer in the queue.
			C.PlayClick(self.playing.find(target), function() self.playing.start(target) end)
			self:RefreshPlay()
			if GameTooltip and GameTooltip:GetOwner() == button then C.PlayTooltip(button, button.pageState) end
		end)
		button:HookScript("OnEnter", function(b) C.PlayTooltip(b, b.pageState) end)
		button:HookScript("OnLeave", function() if GameTooltip then GameTooltip:Hide() end end)
		button:Hide()
		self.play = button
		if Spoken.RegisterCallback then
			Spoken:RegisterCallback("AUDIO_CHANGED", function() self:RefreshPlay() end)
		end
	end
	C.Ellesmere(function(skin) self:Darken(skin) end)
	return self
end

--- Changes the actions for the next page shown; nil restores the one the page was built with.
function Page:SetActions(play, report)
	self.playing = play == nil and self.defaultPlaying or play
	self.reporting = report == nil and self.defaultReporting or report
end

-- EllesmereUI's window backdrop where a page's text is cut, for its fade to blend into: in its own
-- style its texture under its 62% black wash, measured at the words' top and foot in the Compendium
-- (920 by 600) and the Place Story panel (360 by 600), which come within 0.005 of each other; in its
-- Modern style its flat default, #111111.
local BACKDROP = { TOP = { 0.094, 0.082, 0.069 }, BOTTOM = { 0.071, 0.063, 0.054 } }
local function BackdropAt(skin, edge)
	if skin.GetStyle and skin.GetStyle() == "modern" then return { 0.067, 0.067, 0.067 } end
	return BACKDROP[edge]
end

--- The page on EllesmereUI's dark shell: no parchment or backplate, and light words with no fade
--- cut from the parchment. Its pictures and faces stay as they are.
function Page:Darken(skin)
	local accent = { skin.GetAccentColor() }
	self.ink, self.link = LIGHT_INK, accent[1] and accent or LIGHT_TITLE
	table.insert(pages, self)
	-- No page of its own: the window's backdrop, the list's, shows through.
	self.bg:SetAlpha(0)
	if self.backplate then self.backplate:SetAlpha(0) end
	-- EllesmereUI's font, where it writes the page's language: Spoken Places' FontFor falls back
	-- to the client's font for another script.
	-- Nil on a client whose script it does not write: the client's fonts stay.
	local path = SpokenEnv and SpokenEnv.Ellesmere and SpokenEnv.Ellesmere:Font()
	local face = path and { GetFont = function() return path, 12, "" end } or nil
	local addon = self.addon
	local file = path
	if face and addon and addon.FontFor then file = addon:FontFor(face) end
	if file then self.title:SetFont(file, self.titleSize, "") end
	self.title:SetTextColor(LIGHT_TITLE[1], LIGHT_TITLE[2], LIGHT_TITLE[3])
	if file then
		local _, size = self.sub.text:GetFont()
		self.sub.text:SetFont(file, size or 12, "")
	end
	Ink(self.sub.text, self.ink)
	-- EllesmereUI's plain line in place of the spellbook's divider, where the divider stood.
	self.divider:SetAlpha(0)
	local line = self.frame:CreateTexture(nil, "ARTWORK")
	line:SetColorTexture(1, 1, 1, 0.25)
	line:SetHeight(Pixels(self.frame, 1))
	line:SetPoint("LEFT", self.divider, "LEFT", 6, 0)
	line:SetPoint("RIGHT", self.frame, "RIGHT", -self.right, 0)
	self.line = line
	local body = self.body
	if file then body:SetFace(face) end
	body:SetInk(self.ink[1], self.ink[2], self.ink[3])
	body:SetColor(self.ink[1], self.ink[2], self.ink[3])
	body:SetThumbColor(self.ink[1], self.ink[2], self.ink[3])
	body:SetHeadInk(LIGHT_TITLE[1], LIGHT_TITLE[2], LIGHT_TITLE[3])
	body:SetFadeColors(BackdropAt(skin, "TOP"), BackdropAt(skin, "BOTTOM"))
	body:SetCleanPictures()
	skin.Button(self.contribute)
	-- White, as EllesmereUI writes the rest of the page.
	skin.WhiteButtonLabel(self.contribute)
end

-- What was read from EllesmereUI follows its live changes: the chosen row's edge, the page links and
-- the tabs' boxes.
C.Ellesmere(function(skin)
	if not skin.OnLooksChanged then return end
	skin.OnLooksChanged(function()
		SpokenEnv.Ellesmere:When(function()
			local accent = { skin.GetAccentColor() }
			EDGE_INK = { accent[1], accent[2], accent[3], 0.9 }
			for _, list in ipairs(lists) do
				for _, row in ipairs(list.rows) do
					if row.edge then row.edge:SetColorTexture(EDGE_INK[1], EDGE_INK[2], EDGE_INK[3], EDGE_INK[4]) end
				end
			end
			for _, page in ipairs(pages) do page.link = accent[1] and accent or LIGHT_TITLE end
			flatTabs = TabColor(skin)
			for _, tab in ipairs(tabButtons or {}) do
				if tab.flat then tab.flat.backing:SetColorTexture(unpack(flatTabs)) end
			end
		end)
	end)
end)

--- The portrait of a place's page (`icon` of Page:Show): a dungeon's or a zone's picture, with the
--- world for a badge; the question mark where there is no picture yet. Made once for each place.
local placeIcons = {}
function C.PlaceIcon(mapID, dungeon)
	local at = tostring(mapID) .. ":" .. tostring(dungeon)
	if placeIcons[at] then return placeIcons[at] end
	local icon, crop
	if dungeon and Spoken and Spoken.DungeonIcon then
		icon, crop = Spoken:DungeonIcon(dungeon)
	elseif mapID and Spoken and Spoken.ZoneIcon then
		icon, crop = Spoken:ZoneIcon(mapID)
	end
	placeIcons[at] = { objectOrItem = true, icon = icon or UNKNOWN_ICON, iconCrop = icon and crop or nil, bullet = "zone" }
	return placeIcons[at]
end

--- The portrait of a page or a line whose picture does not exist yet: the question mark, with `bullet`'s badge.
function C.UnknownIcon(bullet)
	return { objectOrItem = true, icon = UNKNOWN_ICON, bullet = bullet }
end

function Page:PaintMark(shown)
	local mark = self.mark
	mark:SetShown(shown and true or false)
	if not shown then return end
	local atlas = MarkAtlas()
	if atlas then
		mark:SetAtlas(atlas, true)
		local width, height = mark:GetSize()
		local shrink = math.max(width, height) / MARK_MOST
		if shrink > 1 then mark:SetSize(width / shrink, height / shrink) end
		mark:SetVertexColor(1, 1, 1)
		mark:SetAlpha(MARK_ALPHA)
	else
		mark:SetTexture(LATTICE)
		mark:SetTexCoord(0, 1, 0, 1)
		mark:SetSize(LATTICE_SIZE, LATTICE_SIZE)
		mark:SetVertexColor(self.ink[1], self.ink[2], self.ink[3])
		mark:SetAlpha(LATTICE_ALPHA)
	end
end

--- A round button of the caller's on the heading's line, left of Report and Play, shown or hidden
--- by the caller: Open in Azeroth's Compendium on Spoken Places' page beside the map.
function Page:AddButton(button)
	table.insert(self.extra, button)
	button:HookScript("OnShow", function() self:RefreshPlay() end)
	button:HookScript("OnHide", function() self:RefreshPlay() end)
end

--- What a page nobody has written yet says.
function C.NotWritten()
	local words = SpokenEnv and SpokenEnv.L
	return words and words.COMPENDIUM_NOT_WRITTEN or "Nothing has been written for this yet."
end

--- Where Contribute goes for a page with nothing written and no way of its own: Spoken's
--- contribution page.
function C.ContributeGeneral()
	if _G.Spoken and Spoken.ShowContribution then
		Spoken:ShowContribution(Spoken.SITE_URL .. "/contribute", nil, true)
	end
end

function Page:RefreshContribute()
	local hidden = _G.Spoken and Spoken.AreContributeButtonsHidden and Spoken:AreContributeButtonsHidden()
	local can = _G.Spoken and Spoken.ShowContribution ~= nil
	self.contribute:SetShown(self.unwritten ~= nil and can and not hidden and true or false)
end

--- Report in the heading's corner where it has something to report, Play beside it on every page
--- that can have words (grey where there is no recording; none on an empty page), and the caller's
--- buttons after them; the title stops 10 short of the last shown.
function Page:RefreshPlay()
	local target = self.target
	local report, button = self.report, self.play
	if report then
		local hidden = _G.Spoken and Spoken.AreReportButtonsHidden and Spoken:AreReportButtonsHidden()
		report:SetShown(target ~= nil and not hidden and self.reporting and self.reporting.has(target) and true or false)
	end
	if button then
		local has = target ~= nil and self.playing and self.playing.has(target) and true or false
		button:SetShown(not self.empty)
		if has then button:Enable() else button:Disable() end
		button.pageState = has and C.PlayState(self.playing.find(target)) or "play"
		if button.SetState then button:SetState(button.pageState) end
	end
	-- Level with the title's first line, from the scroll bar's right edge leftward, 4 apart. The bar
	-- stands at the view's right edge whether or not it shows, so the buttons stay put.
	local edge = self.right
	local previous
	-- Built without holes: a table with a nil first would stop ipairs before the others.
	local buttons = {}
	if report then buttons[#buttons + 1] = report end
	if button then buttons[#buttons + 1] = button end
	for _, extra in ipairs(self.extra) do buttons[#buttons + 1] = extra end
	for _, shown in ipairs(buttons) do
		if shown:IsShown() then
			shown:ClearAllPoints()
			if previous then
				shown:SetPoint("RIGHT", previous, "LEFT", -4, 0)
			else
				shown:SetPoint("TOPRIGHT", self.frame, "TOPRIGHT", -edge, -self.top - self.titleSize / 2 + 12)
			end
			previous = shown
		end
	end
	self.title:ClearAllPoints()
	self.title:SetPoint("TOPLEFT", self.frame, "TOPLEFT", PAD + self.shift, -self.top)
	self.title:SetPoint("RIGHT", previous or self.frame, previous and "LEFT" or "RIGHT", previous and -10 or -self.right, 0)
	self:PlaceDivider()
end

-- The divider at the page's edge, 10 under the line under the title or under the face, whichever
-- reaches lower: with no line under the title, or a title of one line, the face reaches past it.
function Page:PlaceDivider()
	local title = self.title.GetStringHeight and self.title:GetStringHeight()
	if not title or title <= 0 then title = self.titleSize end
	local under = self.top + title + 2 + (self.sub:GetHeight() or 0)
	local face = self.face and (self.top - 4 + FACE_SIZE) or 0
	local offset = 10 + math.max(0, face - under)
	self.divider:SetPoint("TOPLEFT", self.sub, "BOTTOMLEFT", -6 - self.shift, -offset)
	if self.inlineHeight and self.body then
		local view = self.body
		local height = under + offset + self.divider:GetHeight() + 2 + view.child:GetHeight() + PAD - 6
		self.inlineHeight(height)
	end
end

--- entry = { title, subtitle, onSubtitle, text, target = what Play and Report act on, or nil for
--- none, icon = the round portrait left of the title (a Spoken:CreateSpeakerFace speaker table), the
--- Compendium's tome without it, and none on a page made with `noFace` unless `face` is set, model = { displayID }
--- above the words, picture = { file, mask } above the words, parts = { { heading, text, buttons } } in place
--- of `text`: words in parts, each under its heading with its own buttons (TextView:SetParts) }. With no text, parts, target or unwritten the page is a group's or a place's: no
--- Play, and its mark in the middle.
--- onSubtitle(), where given, is what a click on the line under the title does (the map panel's
--- area story returns to its zone's with it); without it the line is plain words.
-- The round picture by the title; false is made and failed. Made with the page, not on first show:
-- a page first shown in combat under the controller UI would build it in sight of the cursor,
-- which combat refuses. A `noFace` page, the map's, is outside the window and makes it on need.
function Page:MakeFace()
	local ok, made = false, nil
	if _G.Spoken and Spoken.CreateSpeakerFace then
		ok, made = pcall(Spoken.CreateSpeakerFace, Spoken, self.frame, FACE_SIZE)
		if not ok then print("|cffff5555Spoken|r: " .. tostring(made)) end
	end
	self.headFace = ok and made or false
	if not (made and ok) then return end
	made:SetPoint("TOPLEFT", self.frame, "TOPLEFT", PAD, -(self.top - 4))
end

function Page:Show(entry)
	if self.headFace == nil and (not self.noFace or entry.face) then self:MakeFace() end
	local face = self.headFace or nil
	if face and self.noFace then
		face:SetShown(entry.face and true or false)
		if not entry.face then face = nil end
	end
	local icon = entry.icon or TOME
	-- Drawn again only for another picture: a page is shown again on every refresh.
	if face and icon ~= self.faceIcon then
		face:SetSpeaker(icon)
		self.faceIcon = icon
	end
	self.face = face
	self.shift = face and ((face:GetWidth() or 0) + FACE_GAP) or 0
	self.title:SetText(entry.title or "")
	self.sub.text:SetText(entry.subtitle or "")
	-- No line under the title takes no room: the divider closes up under it.
	self.sub:SetHeight((entry.subtitle and entry.subtitle ~= "") and 16 or 1)
	self.sub.onClick = entry.onSubtitle
	if entry.onSubtitle then self.sub:Enable() else self.sub:Disable() end
	Ink(self.sub.text, self.ink)
	-- Told to the view rather than painted on its text, which a re-wrap would repaint.
	self.body:SetColor(self.ink[1], self.ink[2], self.ink[3])
	local unwritten = entry.unwritten
	self.unwritten = (type(unwritten) == "function" and unwritten) or (unwritten and C.ContributeGeneral) or nil
	local contribute = self.contribute
	-- A page with nothing to read or play (no words, parts, target or Contribute) is a group's or a
	-- place's: its mark.
	local empty = entry.text == nil and entry.parts == nil and entry.target == nil and not entry.unwritten
	self.body.extraBelow = self.unwritten and 34 or 0
	if entry.parts and self.body.SetParts then
		self.body:SetParts(entry.parts)
	else
		contribute:ClearAllPoints()
		contribute:SetPoint("TOPLEFT", self.body.text, "BOTTOMLEFT", 0, -12)
		local picture = entry.picture
		self.body:SetModel(entry.model)
		self.body:SetPicture(picture and picture.file, picture and picture.mask)
		-- A page with nothing written says so in one voice on every tab, with Contribute under it.
		local words = entry.unwritten and C.NotWritten()
		self.body:SetText(words or entry.text or "")
	end
	self:PaintMark(empty)
	self.empty = empty
	self.target = entry.target
	self:RefreshContribute()
	self:RefreshPlay()
end

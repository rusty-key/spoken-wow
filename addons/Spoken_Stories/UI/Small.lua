local _, Stories = ...

-- The stories' small window, which the Compendium folds to from their tab: the story, how far it is, the
-- next line and the buttons, so a teller sees the fire and not half a screen of parchment.

local L = Stories.L
local C = SpokenCompendium

local WIDTH, INSET, CORNER = 390, 20, 24
-- From the top: the title, the part and line under it, the bars, the next line.
local TITLE_SIZE, WHERE_GAP, BARS_GAP, WORDS_GAP = 17, 2, 7, 11
-- Under the next line: the hint, the buttons and the pause.
local FOOT_HEIGHT, HINT_HEIGHT = 90, 26
local PAPER = [[Interface\AddOns\Spoken\Textures\MinimalParchment]]
-- On parchment: the ink of the words, and of the line to say.
local INK, NEXT_INK = { 0.25, 0.16, 0.08 }, { 0.5, 0.12, 0.04 }

local small

local function Settings()
	local settings = Stories:Settings()
	settings.small = settings.small or {}
	return settings.small
end

-- Held by its bottom left corner: the window grows upwards with a longer line, and the buttons stay under
-- the pointer.
local function Place(left, bottom)
	small:ClearAllPoints()
	small:SetPoint("BOTTOMLEFT", UIParent, "BOTTOMLEFT", left, bottom)
end

local function SavePlace()
	local left, bottom = small:GetLeft(), small:GetBottom()
	if not left or not bottom then return end
	Settings().left, Settings().bottom = left, bottom
	Place(left, bottom)
end

local function CornerButton(button, tip, onClick)
	button:SetSize(CORNER, CORNER)
	button:SetScript("OnClick", onClick)
	button:SetScript("OnEnter", function(self) Stories.Tip(self, tip) end)
	button:SetScript("OnLeave", Stories.HideTip)
	return button
end

local function BuildCorner()
	small.close = CornerButton(CreateFrame("Button", nil, small, "UIPanelCloseButton"), _G.CLOSE or "Close",
		function() small:Hide() end)
	small.close:SetPoint("TOPRIGHT", small, "TOPRIGHT", -10, -10)
	local fold = CreateFrame("Frame", nil, small, "MaximizeMinimizeButtonFrameTemplate")
	fold:SetSize(CORNER, CORNER)
	fold:SetPoint("TOPRIGHT", small.close, "TOPLEFT", 0, 0)
	fold.MinimizeButton:Hide()
	small.expand = CornerButton(fold.MaximizeButton, L.EXPAND, function() Stories:ShowTab() end)
	small.expand:ClearAllPoints()
	small.expand:SetPoint("CENTER", fold, "CENTER", 0, 0)
	small.expand:Show()
	C.Ellesmere(function(skin) skin.CloseButton(small.close) end)
end

local function Words(fontObject, size, ink)
	local words = small:CreateFontString(nil, "ARTWORK", "GameFontNormal")
	local file = fontObject and fontObject.GetFont and fontObject:GetFont()
	if file then words:SetFont(file, size, "") end
	words:SetTextColor(ink[1], ink[2], ink[3])
	words:SetShadowColor(0, 0, 0, 0)
	words:SetJustifyH("LEFT")
	return words
end

local function Build()
	small = CreateFrame("Frame", "SpokenStoriesSmallFrame", UIParent, "BackdropTemplate")
	small:Hide()
	small:SetSize(WIDTH, 200)
	small:SetFrameStrata("HIGH")
	small:SetToplevel(true)
	small:SetClampedToScreen(true)
	small:EnableMouse(true)
	small:SetMovable(true)
	small:RegisterForDrag("LeftButton")
	small:SetScript("OnDragStart", small.StartMoving)
	small:SetScript("OnDragStop", function(self)
		self:StopMovingOrSizing()
		SavePlace()
	end)
	-- Placed from the settings: the client's own cache would only fight them.
	small:SetUserPlaced(false)

	small:SetBackdrop({ edgeFile = [[Interface\DialogFrame\UI-DialogBox-Border]], edgeSize = 24,
		insets = { left = 7, right = 7, top = 7, bottom = 7 } })
	local paper = small:CreateTexture(nil, "BACKGROUND")
	paper:SetPoint("TOPLEFT", 7, -7)
	paper:SetPoint("BOTTOMRIGHT", -7, 7)
	paper:SetTexture(PAPER)

	local ink, nextInk, dark = INK, NEXT_INK, false
	C.Ellesmere(function(skin)
		paper:Hide()
		small:SetBackdrop(nil)
		skin.Shell(small, { noTopBar = true })
		ink, nextInk, dark = { 0.9, 0.9, 0.9 }, { 1, 1, 1 }, true
	end)

	BuildCorner()

	small.title = Words(_G.QuestTitleFont, TITLE_SIZE, ink)
	small.title:SetPoint("TOPLEFT", small, "TOPLEFT", INSET, -16)
	small.title:SetWidth(WIDTH - 2 * INSET - 2 * CORNER)
	small.title:SetWordWrap(false)
	small.where = Words(_G.QuestFont, 12, ink)
	small.where:SetPoint("TOPLEFT", small.title, "BOTTOMLEFT", 0, -WHERE_GAP)
	small.where:SetWidth(WIDTH - 2 * INSET)
	small.where:SetWordWrap(false)
	small.bars = {}
	small.words = Words(_G.QuestFont, 14, nextInk)
	small.words:SetWidth(WIDTH - 2 * INSET)
	small.words:SetWordWrap(true)

	small.foot = CreateFrame("Frame", nil, small)
	small.foot:SetPoint("BOTTOMLEFT")
	small.foot:SetPoint("BOTTOMRIGHT")
	small.foot:SetHeight(FOOT_HEIGHT)
	Stories.NewControls(small.foot, { ink = ink, dark = dark, up = 25, tell = 150, side = 84, gap = 8,
		font = "GameFontNormalSmall", hint = HINT_HEIGHT, inset = INSET })
	SpokenLayout.FollowController(small, small.close)
	Stories.small = small
end

local function Draw()
	local text = Stories:Text(Stories.chosen)
	local lines, at = Stories:Telling()
	local line = lines[at]
	small.title:SetText(text.title)
	if line then
		local done, total = Stories.PartTally(text, lines, at)
		small.where:SetText(L.PART_FMT:format(line.part, #text.parts) .. " " .. Spoken.SEPARATOR .. " "
			.. L.LINE_FMT:format(done[line.part] + 1, total[line.part]))
		small.words:SetText(Stories.ChatText(line, Stories.MyName()))
	else
		small.where:SetText(L.THE_END)
		small.words:SetText(L.LINES_TOLD_FMT:format(#lines))
	end
	local y = 16 + (small.title:GetStringHeight() or 0) + WHERE_GAP + (small.where:GetStringHeight() or 0) + BARS_GAP
	Stories.LayOutBars(small.bars, small, Stories.PartShares(text, lines, at), INSET, y, WIDTH - 2 * INSET)
	y = y + Stories.BAR_HEIGHT + WORDS_GAP
	small.words:SetPoint("TOPLEFT", small, "TOPLEFT", INSET, -y)
	small:SetHeight(y + (small.words:GetStringHeight() or 0) + 6 + FOOT_HEIGHT)
	small.foot:Refresh()
end

function Stories:IsSmall()
	return small ~= nil and small:IsShown()
end

function Stories:RefreshSmall()
	if self:IsSmall() and self.chosen then Draw() end
end

--- Folds the tab to the small window, where the window `from` was when it has no place of its own yet.
--- Returns whether it did: with no story chosen there is nothing to show in it.
function Stories:ShowSmall(from)
	if not self.chosen then return false end
	if not small then Build() end
	local place = Settings()
	place.on = true
	if place.left and place.bottom then
		Place(place.left, place.bottom)
	else
		Place(from and from:GetRight() and from:GetRight() - WIDTH or 0, from and from:GetBottom() or 200)
		SavePlace()
	end
	Draw()
	-- A controller's cursor starts on the button that tells.
	SpokenLayout.Target(small, small.foot.tell)
	small:Show()
	return true
end

function Stories:HideSmall()
	if small then small:Hide() end
end

--- Hides the small window for the tab, which is then what Toggle opens next.
function Stories:LeaveSmall()
	Settings().on = nil
	self:HideSmall()
end

function Stories:ShowTab()
	self:LeaveSmall()
	C:Open("stories")
	C:Expand()
end

--- Opens the stories as they were last looked at, the tab or the small window, or closes them.
function Stories:Toggle()
	if self:IsSmall() then return self:HideSmall() end
	-- Toggle alone would close the window on another part's page instead of turning to the stories.
	if C:IsOpen("stories") then return C:Toggle() end
	if not (Settings().on and self:ShowSmall()) then self:ShowTab() end
end

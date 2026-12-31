local _, Stories = ...

-- The page of the Stories tab: the chosen story on the Compendium's parchment, its parts as one bar each,
-- the line just said, the next one, and the buttons that tell it.

local L = Stories.L
local C = SpokenCompendium

-- The page's margins, and the room the buttons take at its foot.
local LEFT, RIGHT, FOOT_HEIGHT = 24, 36, 96
local STAR, STAR_OFF = "auctionhouse-icon-favorite", "auctionhouse-icon-favorite-off"
local FAVORITE_OFF_ALPHA = 0.6

local ICON = { objectOrItem = true, icon = Stories.ICON }

local page, strip, foot, star, startOver
local bars = {}

function Stories.StarTip(owner, key)
	Stories.Tip(owner, Stories:IsFavorite(key) and L.FAVORITE_REMOVE or L.FAVORITE_ADD, L.FAVORITE_HINT)
end

function Stories.PaintStar(texture, key)
	local favorite = Stories:IsFavorite(key)
	texture:SetAtlas(favorite and STAR or STAR_OFF)
	texture:SetAlpha(favorite and 1 or FAVORITE_OFF_ALPHA)
end

local function OnDark()
	return page.ink[1] > 0.5
end

-- What is over, lighter than the page's ink on parchment and darker on EllesmereUI's shell.
local function FadedInk()
	if OnDark() then return 0.62, 0.62, 0.62 end
	return 0.32, 0.22, 0.13
end

local function Coloured(text, r, g, b)
	return ("|cff%02x%02x%02x%s|r"):format(r * 255, g * 255, b * 255, text)
end

-- The teaser, the part and its line, and the bars. Set by hand: the words under them start where these
-- end, and the teaser wraps with the page.
local function LayOutStrip()
	local width = (page.frame:GetWidth() or 0) - LEFT - RIGHT
	if width <= 0 or not strip.parts then return end
	strip:SetWidth(width)
	strip.teaser:SetWidth(width)
	local y = 4 + (strip.teaser:GetStringHeight() or 0) + 12
	strip.caption:SetPoint("TOPLEFT", strip, "TOPLEFT", 0, -y)
	y = y + (strip.caption:GetStringHeight() or 0) + 1
	strip.heading:SetPoint("TOPLEFT", strip, "TOPLEFT", 0, -y)
	strip.heading:SetWidth(math.max(1, width - (strip.where:GetStringWidth() or 0) - 8))
	y = y + (strip.heading:GetStringHeight() or 0)
	strip.where:SetPoint("BOTTOMRIGHT", strip, "TOPRIGHT", 0, -y)
	y = y + 8
	Stories.LayOutBars(bars, strip, strip.parts, 0, y, width)
	strip:SetHeight(y + Stories.BAR_HEIGHT + 6)
end

local function Paint(fontString, fontObject, size, r, g, b)
	local file = fontObject and fontObject.GetFont and fontObject:GetFont()
	if file then fontString:SetFont(file, size, "") end
	fontString:SetTextColor(r, g, b)
	fontString:SetShadowColor(0, 0, 0, 0)
end

local function FillStrip(text, lines, at)
	local line, size = lines[at], Spoken:CompendiumFontSize()
	local ink, r, g, b = page.ink, FadedInk()
	Paint(strip.teaser, _G.QuestFont, size + 1, r, g, b)
	Paint(strip.caption, _G.QuestFont, size - 1, ink[1], ink[2], ink[3])
	Paint(strip.where, _G.QuestFont, size + 1, ink[1], ink[2], ink[3])
	Paint(strip.heading, _G.QuestTitleFont, size + 6, ink[1], ink[2], ink[3])
	strip.teaser:SetText(text.teaser or "")
	local done, total = Stories.PartTally(text, lines, at)
	strip.parts = Stories.PartShares(text, lines, at)
	if line then
		strip.caption:SetText(L.PART_FMT:format(line.part, #text.parts))
		strip.heading:SetText(text.parts[line.part].title or "")
		strip.where:SetText(L.LINE_FMT:format(done[line.part] + 1, total[line.part]))
	else
		strip.caption:SetText(L.STORY_TOLD)
		strip.heading:SetText(L.THE_END)
		strip.where:SetText(L.LINES_TOLD_FMT:format(#lines))
	end
	LayOutStrip()
end

-- The line just said and the next, both as chat shows them, so the teller sees what the others will.
local function Words(lines, at)
	local name, parts = Stories.MyName(), {}
	local last, line = lines[at - 1], lines[at]
	if last then
		table.insert(parts, { heading = L.JUST_SAID, text = Coloured(Stories.ChatText(last, name), FadedInk()) })
	end
	if line then
		local begins = last and last.part ~= line.part
		table.insert(parts, { heading = begins and L.NEXT_PART_FMT:format(line.part) or L.NEXT,
			text = Coloured(Stories.ChatText(line, name), page.link[1], page.link[2], page.link[3]) })
	end
	return parts
end

function Stories:RefreshPage()
	if not page then return end
	local key = self.chosen
	local shown = key ~= nil
	strip:SetShown(shown)
	foot:SetShown(shown)
	star:SetShown(shown)
	startOver:SetShown(shown)
	local body = page.body.frame
	body:SetPoint("BOTTOMRIGHT", page.frame, "BOTTOMRIGHT", -RIGHT, shown and FOOT_HEIGHT or LEFT - 6)
	if not shown then
		body:SetPoint("TOPLEFT", page.divider, "BOTTOMLEFT", 6, -2)
		page:Show({ title = L.COMPENDIUM_STORIES, subtitle = L.STORIES_COUNT_FMT:format(#self:Keys()), icon = ICON })
		return
	end
	local text = self:Text(key)
	local lines, at = self:Telling()
	body:SetPoint("TOPLEFT", strip, "BOTTOMLEFT", 0, 0)
	FillStrip(text, lines, at)
	page:Show({ title = text.title, subtitle = self:About(key), icon = ICON, parts = Words(lines, at) })
	Stories.PaintStar(star.icon, key)
	foot:Refresh()
end

local function BuildStrip()
	strip = CreateFrame("Frame", nil, page.frame)
	strip:SetPoint("TOPLEFT", page.divider, "BOTTOMLEFT", 6, -4)
	strip:SetHeight(1)
	for _, name in ipairs({ "teaser", "caption", "heading", "where" }) do
		strip[name] = strip:CreateFontString(nil, "ARTWORK", "GameFontNormal")
		strip[name]:SetJustifyH(name == "where" and "RIGHT" or "LEFT")
	end
	strip.teaser:SetPoint("TOPLEFT", strip, "TOPLEFT", 0, -4)
	strip.teaser:SetWordWrap(true)
	strip.heading:SetWordWrap(false)
	page.frame:HookScript("OnSizeChanged", LayOutStrip)
end

local function BuildHead()
	startOver = CreateFrame("Button", nil, page.frame, "UIPanelButtonTemplate")
	startOver:SetSize(92, 22)
	startOver:SetText(L.START_OVER)
	startOver:SetScript("OnClick", function() Stories:StartOver() end)
	startOver:SetScript("OnEnter", function(self) Stories.Tip(self, L.START_OVER, L.START_OVER_TIP) end)
	startOver:SetScript("OnLeave", Stories.HideTip)
	star = CreateFrame("Button", nil, page.frame)
	star:SetSize(22, 22)
	star.icon = star:CreateTexture(nil, "ARTWORK")
	star.icon:SetAllPoints()
	star:SetScript("OnClick", function(self)
		Stories:ToggleFavorite(Stories.chosen)
		Stories.StarTip(self, Stories.chosen)
	end)
	star:SetScript("OnEnter", function(self) Stories.StarTip(self, Stories.chosen) end)
	star:SetScript("OnLeave", Stories.HideTip)
	page:AddButton(startOver)
	page:AddButton(star)
	page.titleHit:SetScript("OnEnter", function(self)
		local story = Stories.chosen and Stories:Story(Stories.chosen)
		if not story or #(story.sources or {}) == 0 then return end
		local names = {}
		for _, source in ipairs(story.sources) do table.insert(names, source[1]) end
		Stories.Tip(self, Stories:Text(Stories.chosen).title, L.TIP_SOURCES .. "\n" .. table.concat(names, "\n"))
	end)
	page.titleHit:SetScript("OnLeave", Stories.HideTip)
end

local function BuildFoot()
	foot = CreateFrame("Frame", nil, page.frame)
	foot:SetPoint("BOTTOMLEFT", page.frame, "BOTTOMLEFT", LEFT, 0)
	foot:SetPoint("BOTTOMRIGHT", page.frame, "BOTTOMRIGHT", -LEFT, 0)
	foot:SetHeight(FOOT_HEIGHT)
	Stories.NewControls(foot, { ink = page.ink, dark = OnDark(), up = 24, tell = 170, side = 90, gap = 12,
		font = "GameFontNormal",
		onRefresh = function(_, at) Stories.SetOn(startOver, not Stories.sent and at > 1) end })
	C.Ellesmere(function(skin)
		skin.Button(startOver)
		skin.WhiteButtonLabel(startOver)
	end)
end

function Stories:BuildPage(holder)
	page = C.NewPage(holder, self)
	BuildStrip()
	BuildHead()
	BuildFoot()
	page.strip, page.bars, page.star, page.startOver, page.foot = strip, bars, star, startOver, foot
	return page
end

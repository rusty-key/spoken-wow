local _, Stories = ...

-- The Stories tab of Azeroth's Compendium: the player's favorites and the stories of where they stand,
-- then each continent's zones with their cities, and the stories told anywhere last. A story is listed
-- under each of its zones, and counted once in what holds them.

local L = Stories.L
local C = SpokenCompendium
local MapName, CITY_IN = C.MapName, C.CITY_IN

-- A row's right side, in from its end: the minutes, the tick of a story told, the teller's crest.
local ROW_END, MINUTES_WIDTH, TICK_WIDTH, CREST_WIDTH = 12, 52, 18, 11
local STAR_SIZE = 14
local CRESTS = { horde = [[Interface\FriendsFrame\PlusManz-Horde]], alliance = [[Interface\FriendsFrame\PlusManz-Alliance]] }

local list
local filter = ""
local continentOpen = C.OpenContinents()
local bannerOpen = { favorites = true, here = true, anywhere = true }
local zoneOpen = {}

--------------------------------------------------------------------------------
-- The rows
--------------------------------------------------------------------------------

local function Matches(text)
	return filter == "" or string.find(string.lower(text), filter, 1, true) ~= nil
end

-- What the filters keep: { all, zones = { [zone] = its stories }, anywhere = those of no zone }.
local function Listed()
	local on = { zones = {}, anywhere = {}, all = {} }
	for _, key in ipairs(Stories:Keys()) do
		if Stories:Passes(key) then
			table.insert(on.all, key)
			local zones = Stories:Story(key).zones or {}
			if #zones == 0 then table.insert(on.anywhere, key) end
			for _, zone in ipairs(zones) do
				on.zones[zone] = on.zones[zone] or {}
				table.insert(on.zones[zone], key)
			end
		end
	end
	return on
end

local function Rows(keys, nest, whole)
	local rows = {}
	for _, key in ipairs(keys) do
		local title = Stories:Text(key).title
		if whole or Matches(title) then
			table.insert(rows, { kind = "story", leaf = true, key = key, label = title, nest = nest,
				done = Stories:TimesTold(key) > 0 })
		end
	end
	return rows
end

-- `item` with the stories of `held`, a set, told out of all, then `rows` while it is open.
local function Holding(item, held, rows, open)
	local told, total = 0, 0
	for key in pairs(held) do
		total = total + 1
		if Stories:TimesTold(key) > 0 then told = told + 1 end
	end
	item.count, item.total, item.open = told, total, open
	item.tick = total > 0 and told == total
	local out = { item }
	if open then
		for _, row in ipairs(rows) do table.insert(out, row) end
	end
	return out
end

local function Append(out, rows)
	for _, row in ipairs(rows) do table.insert(out, row) end
end

local function Hold(held, keys)
	for _, key in ipairs(keys) do held[key] = true end
end

local function ByName(zones)
	table.sort(zones, function(a, b) return MapName(a) < MapName(b) end)
	return zones
end

-- A zone's line and, opened or found in, its stories and then its cities'.
local function ZoneRows(on, zone, nest, whole, held)
	local name, mine = MapName(zone), {}
	whole = whole or (filter ~= "" and Matches(name))
	local open = filter ~= "" or zoneOpen[zone] == true
	local rows = Rows(on.zones[zone] or {}, nest + 1, whole)
	Hold(mine, on.zones[zone] or {})
	local cities = {}
	for city, around in pairs(CITY_IN) do
		if around == zone and on.zones[city] then table.insert(cities, city) end
	end
	for _, city in ipairs(ByName(cities)) do Append(rows, ZoneRows(on, city, nest + 1, whole, mine)) end
	for key in pairs(mine) do held[key] = true end
	if filter ~= "" and #rows == 0 then return {} end
	return Holding({ kind = "zone", style = "group", zone = zone, label = name, nest = nest }, mine, rows, open)
end

local function Banner(out, item, held, rows, open)
	if next(held) == nil or (filter ~= "" and #rows == 0) then return end
	item.style = "banner"
	Append(out, Holding(item, held, rows, filter ~= "" or open == true))
end

local function BuildRows()
	local out, on = {}, Listed()
	local function Section(id, label, keys)
		local held = {}
		Hold(held, keys)
		Banner(out, { kind = "section", section = id, label = label }, held,
			Rows(keys, 0, filter ~= "" and Matches(label)), bannerOpen[id])
	end
	-- A search finds each story in its place, not here a second time.
	if filter == "" then
		local favorites, near = {}, {}
		local here, zone = Stories:Here()
		for _, key in ipairs(on.all) do
			if Stories:IsFavorite(key) then table.insert(favorites, key) end
			for _, at in ipairs(Stories:Story(key).zones or {}) do
				if here[at] then
					table.insert(near, key)
					break
				end
			end
		end
		Section("favorites", L.GROUP_FAVORITES, favorites)
		if zone then Section("here", L.GROUP_HERE_FMT:format(MapName(zone)), near) end
	end
	local tops, listed = {}, {}
	for zone in pairs(on.zones) do
		local top = CITY_IN[zone] or zone
		if not listed[top] then
			listed[top] = true
			table.insert(tops, top)
		end
	end
	ByName(tops)
	local continents = {}
	for _, continent in ipairs(C.CONTINENTS) do table.insert(continents, continent) end
	for _, continent in ipairs(ByName(continents)) do
		local held, rows = {}, {}
		local whole = filter ~= "" and Matches(MapName(continent))
		for _, zone in ipairs(tops) do
			if C.ContinentOf(zone) == continent then Append(rows, ZoneRows(on, zone, 0, whole, held)) end
		end
		Banner(out, { kind = "continent", continent = continent, label = MapName(continent) }, held, rows,
			continentOpen[continent])
	end
	Section("anywhere", L.GROUP_ANYWHERE, on.anywhere)
	return out
end

local function Toggle(row)
	if row.kind == "zone" then
		zoneOpen[row.zone] = not zoneOpen[row.zone] or nil
	elseif row.kind == "continent" then
		continentOpen[row.continent] = not continentOpen[row.continent]
	else
		bannerOpen[row.section] = not bannerOpen[row.section]
	end
end

--------------------------------------------------------------------------------
-- What a story's row has besides its name
--------------------------------------------------------------------------------

local function Hint(row)
	if row.kind ~= "story" then return nil end
	local story, text = Stories:Story(row.key), Stories:Text(row.key)
	local lines = Stories.Lines(text)
	local at, told = Stories:Place(row.key, lines), Stories:TimesTold(row.key)
	local words = { Stories:About(row.key), "|cffffd100" .. text.teaser .. "|r",
		CRESTS[story.teller] and L.TIP_TELLER_FMT:format(Stories.FactionName(story.teller)) or L.TIP_TELLER_ANY }
	local races = {}
	for _, race in ipairs(story.races or {}) do table.insert(races, Stories.RaceName(race)) end
	if #races > 0 then table.insert(words, L.TIP_RACES_FMT:format(table.concat(races, ", "))) end
	if at > 1 and at <= #lines then
		table.insert(words, "|cff80ff80" .. L.TIP_PROGRESS_FMT:format(lines[at].part, #text.parts, at - 1, #lines) .. "|r")
	end
	if told > 0 then table.insert(words, told == 1 and L.TIP_TOLD_ONCE or L.TIP_TOLD_FMT:format(told)) end
	return table.concat(words, "\n")
end

local function Dressing(row)
	if row.story then return row.story end
	local story = {}
	-- Put under the row only once made, and no Button: the game's controller cursor would stop at the star
	-- of every row, and the page has one for it.
	local star = CreateFrame("Frame")
	star:SetParent(row)
	star:SetSize(STAR_SIZE, STAR_SIZE)
	star:EnableMouse(true)
	star.icon = star:CreateTexture(nil, "ARTWORK")
	star.icon:SetAllPoints()
	star:SetScript("OnMouseUp", function() Stories:ToggleFavorite(row.row.key) end)
	star:SetScript("OnEnter", function(self) Stories.StarTip(self, row.row.key) end)
	star:SetScript("OnLeave", function() GameTooltip:Hide() end)
	story.star = star
	story.crest = row:CreateTexture(nil, "ARTWORK")
	story.crest:SetSize(CREST_WIDTH, 14)
	-- The crest's own margins cut off.
	story.crest:SetTexCoord(0.125, 0.906, 0, 1)
	story.minutes = row:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
	story.minutes:SetJustifyH("RIGHT")
	story.minutes:SetPoint("RIGHT", row, "RIGHT", -ROW_END, 1)
	row.story = story
	return story
end

local function Dress(row)
	local item = row.row
	local shown = item ~= nil and item.kind == "story"
	if not shown and not row.story then return end
	local story = Dressing(row)
	story.star:SetShown(shown)
	story.minutes:SetShown(shown)
	story.crest:SetShown(shown and CRESTS[Stories:Story(item.key).teller] ~= nil)
	if not shown then return end
	local data = Stories:Story(item.key)
	Stories.PaintStar(story.star.icon, item.key)
	story.star:ClearAllPoints()
	story.star:SetPoint("LEFT", row, "LEFT", row.indent + 10, 1)
	-- How far a story begun is, in gold, where another has its length.
	local lines = Stories.Lines(Stories:Text(item.key))
	local at = Stories:Place(item.key, lines)
	local begun = at > 1 and at <= #lines
	story.minutes:SetFontObject(begun and "GameFontNormalSmall" or "GameFontDisableSmall")
	story.minutes:SetText(begun and (at - 1) .. "/" .. #lines or L["MINUTES_" .. data.length])
	local edge = ROW_END + MINUTES_WIDTH
	row.status:ClearAllPoints()
	row.status:SetPoint("CENTER", row, "RIGHT", -(edge + TICK_WIDTH / 2), 1)
	edge = edge + TICK_WIDTH
	story.crest:SetTexture(CRESTS[data.teller])
	story.crest:SetPoint("RIGHT", row, "RIGHT", -edge, 1)
	row.label:ClearAllPoints()
	row.label:SetPoint("LEFT", story.star, "RIGHT", 4, 0)
	row.label:SetPoint("RIGHT", row, "RIGHT", -(edge + CREST_WIDTH + 4), 1)
end

local function RenderList()
	local items = list:Render()
	for _, row in ipairs(list.rows) do Dress(row) end
	return items
end

--------------------------------------------------------------------------------
-- The tab
--------------------------------------------------------------------------------

function Stories:RefreshTab()
	RenderList()
	self:RefreshPage()
end

local function Build(panel)
	list = C.NewList(panel, {
		search = L.STORIES_SEARCH,
		none = L.STORIES_NONE,
		checks = Stories:FilterChecks(),
		build = BuildRows,
		isSelected = function(row) return row.key ~= nil and row.key == Stories.chosen end,
		hint = Hint,
		onClick = function(row)
			if row.kind == "story" then return Stories:Choose(row.key) end
			Toggle(row)
			RenderList()
		end,
		onSearch = function(text)
			filter = text
			RenderList()
		end,
		addScrollBar = function(scroll, child, inset) return SpokenTextView.AddScrollBar(scroll, child, inset) end,
	})
	panel.list, panel.page = list, Stories:BuildPage(C.PageHolder(panel, list))
	panel.foot = panel.page.foot
	panel.Refresh = function() Stories:RefreshTab() end
	Spoken:RegisterCallback("COMPENDIUM_FONT_CHANGED", function() Stories:RefreshPage() end)
	-- The story they left off at is in sight.
	local zone = Stories.chosen and (Stories:Story(Stories.chosen).zones or {})[1]
	if zone then
		C.OpenZone(zone, zoneOpen)
		C.OpenAround(zone, continentOpen, bannerOpen)
	end
end

function Stories:SetupTab()
	if C:Tab("stories") then return end
	C:Register("stories", {
		label = L.COMPENDIUM_STORIES,
		order = 4,
		build = Build,
		onShow = function()
			-- Opened by another way than the small window's own button.
			Stories:LeaveSmall()
			list:ScrollToChosen(list.items or {})
		end,
		minimize = function(window) return Stories:ShowSmall(window) end,
		enabled = function() return Spoken:IsPartOn("stories") end,
	})
end

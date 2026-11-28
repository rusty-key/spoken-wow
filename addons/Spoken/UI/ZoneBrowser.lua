local C, L = SpokenCompendium, SpokenEnv.L
local ROW_HEIGHT, BOOK_GAP = 30, 6
local Browser = {}
Browser.__index = Browser

local function ByLabel(a, b)
	if a.label == b.label then return tostring(a.id) < tostring(b.id) end
	return a.label < b.label
end

local function AddGrid(rows, cards)
	for i, card in ipairs(cards) do
		card.column = (i - 1) % 2 + 1
		table.insert(rows, card)
	end
end

function Browser:Cards()
	local cards, visible = {}, {}
	local sections, continentZones = {}, {}
	local search = self.list.filter
	local function Add(id, zone, dungeon)
		local info = C_Map and C_Map.GetMapInfo and C_Map.GetMapInfo(zone)
		if not info then return end
		local name = dungeon and C.DungeonName(dungeon) or (self.tab.zoneName and self.tab.zoneName(zone) or info.name)
		local continent = C.IsContinent(zone) and zone or C.ContinentOf(zone)
		local section = continent and C.MapName(continent)
		if continent then
			continentZones[continent] = continentZones[continent] or {}
			continentZones[continent][zone] = true
		end
		if name and (string.find(string.lower(name), search, 1, true)
			or (section and string.find(string.lower(section), search, 1, true))) then
			local card = { style = "zoneCard", id = id, mapID = zone, dungeon = dungeon,
				label = name, continent = continent }
			table.insert(cards, card)
			visible[id] = card
		end
	end
	if self.tab.browseCards then
		self.tab.browseCards(Add)
	else
		for zone in pairs(self.tab.browseZones()) do Add(zone, zone) end
	end
	table.sort(cards, ByLabel)
	local card = visible[self.selected]
	if not card and self.tab.currentCard then card = visible[self.tab.currentCard()] end
	if not card then
		local nearby = {}
		for _, row in ipairs(cards) do
			if not nearby[row.mapID] or not row.dungeon then nearby[row.mapID] = row end
		end
		local zone = C.PlayerZone(function(id) return nearby[id] end)
		card = nearby[zone] or cards[1]
	end
	self.selected = card and card.id
	self.card = card

	local destination = visible[self.revealContinent]
	if destination and destination.continent then self.continentOpen[destination.continent] = true end
	self.revealContinent = nil
	for _, item in ipairs(cards) do
		local key = item.continent or false
		sections[key] = sections[key] or {}
		table.insert(sections[key], item)
	end

	local headers = {}
	for _, id in ipairs(C.CONTINENTS) do
		if sections[id] then
			local open = search == "" and self.continentOpen[id] or search ~= "" and not self.searchClosed[id]
			local count, total = self.tab.continentProgress(continentZones[id])
			table.insert(headers, { style = "banner", continentHeader = id, id = id,
				label = C.MapName(id), open = open == true, count = count, total = total })
		end
	end
	table.sort(headers, ByLabel)

	local rows = {}
	for _, header in ipairs(headers) do
		table.insert(rows, header)
		if header.open then AddGrid(rows, sections[header.continentHeader]) end
	end
	if sections[false] then AddGrid(rows, sections[false]) end
	for _, item in ipairs(rows) do
		if item.style == "zoneCard" then item.count, item.total = self.tab.zoneProgress(item.mapID, item.dungeon) end
	end
	return rows
end

local function NewRow(parent, browser)
	local row = CreateFrame("Button", nil, nil)
	row:SetParent(parent)
	row:SetHeight(ROW_HEIGHT)
	row:SetHighlightTexture([[Interface\QuestFrame\UI-QuestTitleHighlight]], "ADD")
	row.icon = row:CreateTexture(nil, "ARTWORK")
	row.icon:SetSize(20, 20)
	row.icon:SetPoint("LEFT", 8, 0)
	row.label = row:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
	row.label:SetJustifyH("LEFT")
	row.label:SetWordWrap(false)
	row.mark = row:CreateFontString(nil, "OVERLAY", "GameFontNormal")
	row.mark:SetPoint("RIGHT", -10, 0)
	row:SetScript("OnClick", function(self)
		local entry = self.entry
		if not entry or entry.locked then return end
		if entry.queueOnShift and IsShiftKeyDown and IsShiftKeyDown() then
			browser.list.opts.onClick(entry)
		elseif browser.tab.buildInline then
			browser.expanded = browser.expanded ~= entry.id and entry.id or nil
			browser.revealBook = browser.expanded ~= nil
			browser.list.panel:Refresh()
		else
			browser.detail = true
			browser.list.opts.onClick(entry)
		end
	end)
	row:SetScript("OnEnter", function(self)
		local entry = self.entry
		if not entry then return end
		if entry.locked or self.label:IsTruncated() then
			GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
			GameTooltip:SetText(entry.label)
			if entry.locked then
				local reason = browser.list.opts.locked(entry)
				if reason then GameTooltip:AddLine(reason, 1, 0.65, 0.3, true) end
			end
			GameTooltip:Show()
		end
	end)
	row:SetScript("OnLeave", function(self)
		if GameTooltip:IsOwned(self) then GameTooltip:Hide() end
	end)
	return row
end

local function Paint(row, entry, top, open, inline)
	if row.entry ~= entry and GameTooltip:IsOwned(row) then GameTooltip:Hide() end
	row.entry = entry
	row:ClearAllPoints()
	row:SetPoint("TOPLEFT", 0, -top)
	row:SetPoint("TOPRIGHT", 0, -top)

	row.icon:SetTexture(entry.icon)
	row.icon:SetDesaturated(entry.locked == true)
	row.label:ClearAllPoints()
	row.label:SetPoint("LEFT", 36, 0)
	row.label:SetPoint("RIGHT", -40, 0)
	local value = entry.locked and 0.55 or 0.95
	row.label:SetTextColor(value, value, value)
	row.label:SetText(entry.label)
	row.mark:SetText(entry.locked and "" or (open and "-" or (inline and "+" or "›")))
	if open then row:LockHighlight() else row:UnlockHighlight() end
	row:Show()
end

function Browser:Mount(parent)
	local holder = CreateFrame("Frame", nil, parent)
	holder:SetAllPoints()
	self.results = holder
	local detail = CreateFrame("Frame", nil, parent)
	self.page = detail
	self.back = CreateFrame("Button", nil, parent, "UIPanelButtonTemplate")
	self.back:SetSize(100, 22)
	self.back:SetPoint("TOPLEFT", 5, -4)
	self.back:SetText(BACK or L.BROWSE_ZONES)
	self.back:SetScript("OnClick", function()
		self.detail = false
		self.list.panel:Refresh()
	end)
	local title = holder:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
	title:SetPoint("TOPLEFT", 14, -13)
	title:SetPoint("TOPRIGHT", -14, -13)
	title:SetJustifyH("LEFT")
	local empty = holder:CreateFontString(nil, "OVERLAY", "GameFontDisable")
	empty:SetPoint("TOPLEFT", 14, -55)
	empty:SetPoint("TOPRIGHT", -14, -55)
	empty:SetText(L.BROWSE_ZONE_FILTERED)
	local scroll = CreateFrame("ScrollFrame", nil, holder)
	scroll:SetPoint("TOPLEFT", 6, -43)
	scroll:SetPoint("BOTTOMRIGHT", -6, 6)
	scroll:SetClipsChildren(true)
	local child = CreateFrame("Frame", nil, scroll)
	child:SetSize(1, 1)
	scroll:SetScrollChild(child)
	SpokenTextView.AddScrollBar(scroll, child, holder)
	scroll:EnableMouseWheel(true)
	scroll:SetScript("OnMouseWheel", function(self, delta)
		local limit = math.max(0, child:GetHeight() - self:GetHeight())
		self:SetVerticalScroll(math.max(0, math.min(limit, self:GetVerticalScroll() - delta * ROW_HEIGHT * 3)))
	end)

	self.scroll = scroll
	local rows, buttons = {}, {}
	local lastZone, openIndex, bookPane, showBook
	local bookHeight = 1

	local function Draw()
		local extra = openIndex and bookHeight + 2 * BOOK_GAP or 0
		local offset = scroll:GetVerticalScroll()
		local bottom = offset + scroll:GetHeight()
		-- A long book can fill the viewport by itself. Skip straight to the first list
		-- row that could be visible on either side of the open book.
		local first = math.floor(offset / ROW_HEIGHT) + 1
		if openIndex and first > openIndex then
			first = math.max(openIndex + 1, math.floor((offset - extra) / ROW_HEIGHT) + 1)
		end
		local count = 0
		for i = first, #rows do
			local top = (i - 1) * ROW_HEIGHT
			if openIndex and i > openIndex then top = top + extra end
			if top >= bottom then break end
			count = count + 1
			local row = buttons[count] or NewRow(child, self)
			buttons[count] = row
			Paint(row, rows[i], top, i == openIndex, bookPane ~= nil)
		end
		for i = count + 1, #buttons do buttons[i]:Hide() end
	end

	local function ResizeList()
		local extra = 0
		if openIndex then
			local top = openIndex * ROW_HEIGHT + BOOK_GAP
			bookPane:ClearAllPoints()
			bookPane:SetPoint("TOPLEFT", child, "TOPLEFT", 8, -top)
			bookPane:SetPoint("TOPRIGHT", child, "TOPRIGHT", -8, -top)
			if bookPane:GetHeight() ~= bookHeight then bookPane:SetHeight(bookHeight) end
			extra = bookHeight + 2 * BOOK_GAP
		end
		child:SetHeight(math.max(1, #rows * ROW_HEIGHT + extra))
		Draw()
	end

	if self.tab.buildInline then
		bookPane = CreateFrame("Frame", nil, child)
		bookPane:Hide()
		showBook = self.tab.buildInline(bookPane, function(height)
			height = math.ceil(height)
			if height == bookHeight then return end
			bookHeight = height
			if openIndex then ResizeList() end
		end)
	end
	scroll:HookScript("OnVerticalScroll", Draw)
	scroll:HookScript("OnSizeChanged", Draw)

	function self:Display(cards)
		local showing = cards and not self.detail
		local changed = holder:IsShown() ~= showing
		holder:SetShown(showing)
		detail:SetShown(not showing)
		self.back:SetShown(cards and self.detail)
		detail:ClearAllPoints()
		detail:SetPoint("TOPLEFT", parent, "TOPLEFT", 0, cards and self.detail and -30 or 0)
		detail:SetPoint("BOTTOMRIGHT")
		if changed then self.retarget() end
		if not showing then
			if bookPane then bookPane:Hide() end
			self.expanded, openIndex = nil, nil
			return
		end
		local card = self.card
		rows = card and self.tab.zoneEntries(card.mapID, card.dungeon) or {}
		table.sort(rows, ByLabel)
		title:SetText(card and card.label or "")
		empty:SetShown(#rows == 0)
		openIndex = nil
		if self.selected ~= lastZone then
			self.expanded = nil
			scroll:SetVerticalScroll(0)
		end
		lastZone = self.selected
		if bookPane then
			for i, entry in ipairs(rows) do
				if self.expanded == entry.id and not entry.locked then
					openIndex = i
					break
				end
			end
			if openIndex then
				ResizeList()
				bookPane:Show()
				showBook(self.expanded)
			else
				self.expanded = nil
				bookPane:Hide()
			end
		end
		ResizeList()
		if openIndex and self.revealBook then
			if scroll.UpdateScrollChildRect then scroll:UpdateScrollChildRect() end
			local top = (openIndex - 1) * ROW_HEIGHT
			local offset, height = scroll:GetVerticalScroll(), scroll:GetHeight()
			local room = math.min(bookHeight + ROW_HEIGHT, 96)
			scroll:SetVerticalScroll(math.max(0, math.min(top, math.max(offset, top + room - height))))
		end
		self.revealBook = nil
	end
	return detail
end

function C.PrepareZoneBrowser(list, retarget)
	local opts = list.opts
	local browser = setmetatable({
		list = list, tab = list.panel.tab, retarget = retarget, continentOpen = {}, searchClosed = {},
	}, Browser)
	list.panel.browser = browser
	local function Enabled()
		return SpokenEnv.Addon.db.profile.CompendiumZoneCards ~= false
	end
	opts.checks = opts.checks or {}
	table.insert(opts.checks, { label = L.BROWSE_ZONES, get = Enabled, set = function(on)
		SpokenEnv.Addon.db.profile.CompendiumZoneCards = on
		browser.detail = false
		browser.expanded = nil
	end })
	local onSearch = opts.onSearch
	opts.onSearch = function(text)
		browser.detail = false
		browser.expanded = nil
		browser.searchClosed = {}
		onSearch(text)
	end
	local build, isSelected, onClick = opts.build, opts.isSelected, opts.onClick
	opts.build = function()
		local cards = Enabled() and (not opts.arrange or opts.arrange.get() == "zone")
		local items = cards and browser:Cards()
		-- A search for a title still reaches entries filed outside the geographical index.
		if cards and #items == 0 and list.filter ~= "" then cards = false end
		if not cards then
			browser.revealContinent = nil
			items = build()
		end
		browser:Display(cards)
		return items
	end
	opts.isSelected = function(row)
		if row.continentHeader then return false end
		if row.style == "zoneCard" then return row.id == browser.selected end
		return isSelected(row)
	end
	opts.onClick = function(row)
		if row.continentHeader then
			local id = row.continentHeader
			if list.filter == "" then
				browser.continentOpen[id] = not browser.continentOpen[id]
			else
				browser.searchClosed[id] = not browser.searchClosed[id]
			end
			list.panel:Refresh()
			return
		end
		if row.style ~= "zoneCard" then return onClick(row) end
		browser.selected, browser.detail, browser.expanded = row.id, false, nil
		C:Expand()
		list.panel:Refresh()
	end
end

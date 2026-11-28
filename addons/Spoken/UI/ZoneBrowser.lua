local C, L = SpokenCompendium, SpokenEnv.L
local ROW_HEIGHT = 30
local Browser = {}
Browser.__index = Browser

local function ByLabel(a, b)
	if a.label == b.label then return tostring(a.id) < tostring(b.id) end
	return a.label < b.label
end

function Browser:Cards()
	local rows, visible = {}, {}
	local function Add(id, zone, dungeon)
		local info = C_Map and C_Map.GetMapInfo and C_Map.GetMapInfo(zone)
		if not info then return end
		local name = dungeon and C.DungeonName(dungeon) or (self.tab.zoneName and self.tab.zoneName(zone) or info.name)
		if name and string.find(string.lower(name), self.list.filter, 1, true) then
			local continent = C.ContinentOf(zone)
			local card = { style = "zoneCard", id = id, mapID = zone, dungeon = dungeon, label = name,
				continent = continent and C.MapName(continent) or "" }
			table.insert(rows, card)
			visible[id] = card
		end
	end
	if self.tab.browseCards then
		self.tab.browseCards(Add)
	else
		for zone in pairs(self.tab.browseZones()) do Add(zone, zone) end
	end
	table.sort(rows, ByLabel)
	local card = visible[self.selected]
	if not card and self.tab.currentCard then card = visible[self.tab.currentCard()] end
	if not card then
		local nearby = {}
		for _, row in ipairs(rows) do
			if not nearby[row.mapID] or not row.dungeon then nearby[row.mapID] = row end
		end
		local zone = C.PlayerZone(function(id) return nearby[id] end)
		card = nearby[zone] or rows[1]
	end
	self.selected = card and card.id
	self.card = card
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
		if not (entry.queueOnShift and IsShiftKeyDown and IsShiftKeyDown()) then browser.detail = true end
		browser.list.opts.onClick(entry)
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

local function Paint(row, entry, index)
	if row.entry ~= entry and GameTooltip:IsOwned(row) then GameTooltip:Hide() end
	row.entry = entry
	row:ClearAllPoints()
	row:SetPoint("TOPLEFT", 0, -(index - 1) * ROW_HEIGHT)
	row:SetPoint("TOPRIGHT", 0, -(index - 1) * ROW_HEIGHT)

	row.icon:SetTexture(entry.icon)
	row.icon:SetDesaturated(entry.locked == true)
	row.label:ClearAllPoints()
	row.label:SetPoint("LEFT", 36, 0)
	row.label:SetPoint("RIGHT", -40, 0)
	local value = entry.locked and 0.55 or 0.95
	row.label:SetTextColor(value, value, value)
	row.label:SetText(entry.label)
	row.mark:SetText(entry.locked and "" or "›")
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
	local rows, buttons, lastZone = {}, {}, nil
	local function Draw()
		local offset = math.floor(scroll:GetVerticalScroll() / ROW_HEIGHT)
		local count = math.max(0, math.min(#rows - offset, math.ceil(scroll:GetHeight() / ROW_HEIGHT) + 1))
		for i = 1, count do
			local row = buttons[i] or NewRow(child, self)
			buttons[i] = row
			Paint(row, rows[offset + i], offset + i)
		end
		for i = count + 1, #buttons do buttons[i]:Hide() end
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
		if not showing then return end
		local card = self.card
		rows = card and self.tab.zoneEntries(card.mapID, card.dungeon) or {}
		table.sort(rows, ByLabel)
		title:SetText(card and card.label or "")
		empty:SetShown(#rows == 0)
		child:SetHeight(math.max(1, #rows * ROW_HEIGHT))
		if self.selected ~= lastZone then scroll:SetVerticalScroll(0) end
		lastZone = self.selected
		Draw()
	end
	return detail
end

function C.PrepareZoneBrowser(list, retarget)
	local opts = list.opts
	local browser = setmetatable({ list = list, tab = list.panel.tab, retarget = retarget }, Browser)
	list.panel.browser = browser
	local function Enabled()
		return SpokenEnv.Addon.db.profile.CompendiumZoneCards ~= false
	end
	opts.checks = opts.checks or {}
	table.insert(opts.checks, { label = L.BROWSE_ZONES, get = Enabled, set = function(on)
		SpokenEnv.Addon.db.profile.CompendiumZoneCards = on
		browser.detail = false
	end })
	local onSearch = opts.onSearch
	opts.onSearch = function(text)
		browser.detail = false
		onSearch(text)
	end
	local build, isSelected, onClick = opts.build, opts.isSelected, opts.onClick
	opts.build = function()
		local cards = Enabled() and (not opts.arrange or opts.arrange.get() == "zone")
		local items = cards and browser:Cards()
		-- A search for a title still reaches entries filed outside the geographical index.
		if cards and #items == 0 and list.filter ~= "" then cards = false end
		if not cards then items = build() end
		browser:Display(cards)
		return items
	end
	opts.isSelected = function(row)
		if row.style == "zoneCard" then return row.id == browser.selected end
		return isSelected(row)
	end
	opts.onClick = function(row)
		if row.style ~= "zoneCard" then return onClick(row) end
		browser.selected, browser.detail = row.id, false
		C:Expand()
		list.panel:Refresh()
	end
end

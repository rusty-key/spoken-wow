local C, L = SpokenCompendium, SpokenEnv.L
local sections = { "readables", "bosses", "quests" }
local ROW_HEIGHT = 30

local function Source(key)
	local tab = C:Tab(key)
	return tab and tab.browseZones and (not tab.enabled or tab.enabled()) and tab
end

local function ByLabel(a, b)
	if a.label == b.label then return tostring(a.id) < tostring(b.id) end
	return a.label < b.label
end

local function ZoneCards(filter)
	local zones, rows = {}, {}
	for _, key in ipairs(sections) do
		local tab = Source(key)
		if tab then
			for id in pairs(tab.browseZones()) do zones[id] = true end
		end
	end
	for id in pairs(zones) do
		local info = C_Map.GetMapInfo(id)
		if info and info.name and string.find(string.lower(info.name), filter, 1, true) then
			local continent = C.ContinentOf(id)
			table.insert(rows, { style = "zoneCard", id = id, mapID = id, label = info.name,
				continent = continent and C.MapName(continent) or "" })
		else
			zones[id] = nil
		end
	end
	table.sort(rows, ByLabel)
	return rows, zones
end

local function Entries(zone)
	local rows = {}
	for _, key in ipairs(sections) do
		local tab = Source(key)
		if tab and tab.browseZones()[zone] then
			local entries = tab.zoneEntries(zone)
			if #entries > 0 then
				table.sort(entries, ByLabel)
				table.insert(rows, { label = tab.label, count = #entries })
				for _, entry in ipairs(entries) do
					entry.source = tab
					table.insert(rows, entry)
				end
			end
		end
	end
	return rows
end

local function NewRow(parent)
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
		if entry and entry.source and not entry.locked then entry.source.openEntry(entry) end
	end)
	row:SetScript("OnEnter", function(self)
		local entry = self.entry
		if not entry or not entry.source then return end
		if entry.locked or self.label:IsTruncated() then
			GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
			GameTooltip:SetText(entry.label)
			if entry.locked then
				local reason = C.LockedReason(entry.source.lockSetting)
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
	row:EnableMouse(entry.source ~= nil)
	row.icon:SetTexture(entry.icon)
	row.icon:SetDesaturated(entry.locked == true)
	row.label:ClearAllPoints()
	row.label:SetPoint("LEFT", entry.source and 36 or 8, 0)
	row.label:SetPoint("RIGHT", -40, 0)
	row.label:SetFontObject(entry.source and GameFontHighlight or GameFontNormal)
	if entry.source then
		local value = entry.locked and 0.55 or 0.95
		row.label:SetTextColor(value, value, value)
	else
		row.label:SetTextColor(1, 0.82, 0)
	end
	row.label:SetText(entry.label)
	row.mark:SetText(entry.count or (entry.locked and "" or "›"))
	row:Show()
end

local function Build(panel)
	local list, selected
	local filter = ""
	local rows, buttons = {}, {}
	local lastZone
	list = C.NewList(panel, {
		search = L.BROWSE_ZONE_SEARCH, none = L.BROWSE_ZONE_EMPTY,
		build = function()
			local cards, visible = ZoneCards(filter)
			if not visible[selected] then
				selected = C.PlayerZone(function(id) return visible[id] end) or (cards[1] and cards[1].mapID)
			end
			return cards
		end,
		isSelected = function(item) return selected == item.mapID end,
		onClick = function(item)
			selected = item.mapID
			C:Expand()
			panel:Refresh()
		end,
		onSearch = function(text)
			filter = text
			panel:Refresh(true)
		end,
		addScrollBar = SpokenTextView.AddScrollBar,
	})
	local holder = C.PageHolder(panel, list)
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

	local function Draw()
		local offset = math.floor(scroll:GetVerticalScroll() / ROW_HEIGHT)
		local count = math.max(0, math.min(#rows - offset, math.ceil(scroll:GetHeight() / ROW_HEIGHT) + 1))
		for i = 1, count do
			local row = buttons[i] or NewRow(child)
			buttons[i] = row
			Paint(row, rows[offset + i], offset + i)
		end
		for i = count + 1, #buttons do buttons[i]:Hide() end
	end
	scroll:HookScript("OnVerticalScroll", Draw)
	scroll:HookScript("OnSizeChanged", Draw)

	function panel:Refresh(searchChanged)
		local cards = list:Render()
		if searchChanged and selected == lastZone then return end
		rows = selected and Entries(selected) or {}
		title:SetText(selected and C.MapName(selected) or "")
		empty:SetShown(selected ~= nil and #rows == 0)
		child:SetHeight(math.max(1, #rows * ROW_HEIGHT))
		if selected ~= lastZone then
			scroll:SetVerticalScroll(0)
			if not lastZone and selected then list:ScrollToChosen(cards) end
		end
		lastZone = selected
		Draw()
	end
end

C:Register("zoneBrowser", {
	labelKey = "BROWSE_ZONES",
	order = 4,
	enabled = function()
		for _, key in ipairs(sections) do if Source(key) then return true end end
		return false
	end,
	build = Build,
})

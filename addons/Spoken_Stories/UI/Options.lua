local _, Stories = ...

-- The Stories page in the game's settings, under Spoken's: whom the player hears, where, and whom not.

local L = Stories.L

-- The game's settings list sets its rows 25 in from the canvas's left.
local INDENT = 25
-- After the bosses' page.
local ORDER = 5.25

_G.BINDING_NAME_SPOKEN_STORIES_TELL = L.BIND_TELL

local layout

--- Draws the page again when a storyteller is muted while it is open.
function Stories:RefreshOptions()
	if layout then layout:Refresh() end
end

local function Muted()
	local muted, guids = Stories:Settings().muted, {}
	for guid in pairs(muted) do table.insert(guids, guid) end
	table.sort(guids, function(a, b)
		if muted[a] ~= muted[b] then return muted[a] < muted[b] end
		return a < b
	end)
	return guids
end

function Stories:SetupOptions()
	if self.optionsPage then return end
	local W = Spoken:Words()
	local settings = self:Settings()

	local panel = CreateFrame("Frame")
	panel.name = "Spoken Stories"
	-- The settings canvas neither scrolls nor clips: the rows go in the scroller's content frame.
	local scroller = SpokenLayout.Scroll(panel)
	local content = scroller.child
	layout = SpokenLayout.New(content, INDENT, -16)
	panel.content, panel.layout = content, layout
	local refresh = function() layout:Refresh() end

	layout:Intro(Stories.ICON, L.OPT_PAGE_TITLE)

	layout:Section(L.OPT_HEAR_SECTION)
	layout:Dropdown(L.OPT_HEAR, nil, { "everyone", "friends", "nobody" },
		function() return settings.hear or "everyone" end,
		function(hear) settings.hear = hear ~= "everyone" and hear or nil end,
		nil, function(hear) return L["HEAR_" .. hear] end)

	-- A client that hides chat in instances from addons plays nothing there, whatever these say.
	layout:Section(L.OPT_WHERE_SECTION)
	for _, place in ipairs({ "dungeons", "raids", "battlegrounds" }) do
		layout:Checkbox(L["OPT_" .. place], nil, function() return settings[place] end,
			function(on) settings[place] = on or nil end, function() Stories:Changed() end)
	end

	layout:Section(L.OPT_MUTED_SECTION)
	local function Any() return next(settings.muted) ~= nil end
	layout:ShowWhen(layout:Note(L.OPT_MUTED_NONE, nil, 32), function() return not Any() end)
	local picked
	local function Picked()
		if not picked or not settings.muted[picked] then picked = Muted()[1] end
		return picked
	end
	layout:ShowWhen(layout:Dropdown(L.OPT_MUTED, nil, Muted, Picked, function(guid) picked = guid end, nil,
		function(guid) return settings.muted[guid] or "" end), Any)
	panel.unmute = layout:Button(L.OPT_UNMUTE, 120, function()
		if Picked() then Stories:Unmute(picked) end
		layout:Refresh()
	end)
	layout:ShowWhen(panel.unmute, Any)

	-- The muted stay muted: a player who set a page back would not expect to hear them again.
	layout:Defaults(function()
		SpokenLayout.Confirm(L.OPT_RESET_PAGE_CONFIRM, W.MODULE_RESET, W.CANCEL, function()
			for _, name in ipairs({ "hear", "dungeons", "raids", "battlegrounds" }) do settings[name] = nil end
			layout:Refresh()
			Stories:Changed()
		end)
	end, nil, W.OPT_RESET_ALL_TIP)
	layout:Refresh()
	content:SetScript("OnShow", refresh)
	scroller:SetContentHeight(layout:Height() + 40)

	self.optionsPage = Spoken:AddSettingsPage(panel, L.OPT_PAGE_TITLE, ORDER, layout, scroller)
	self.optionsPanel = panel
end

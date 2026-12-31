local _, Stories = ...

-- What a story is told with, the same on the tab's page and in the small window: a bar for each part, and
-- the buttons with the pause after a line.

local L = Stories.L
local C = SpokenCompendium

local BAR_HEIGHT, BAR_GAP = 9, 10
local BUTTON_HEIGHT = 26
-- How often the buttons look again: combat, a city's gates and another teller all lock them, and the
-- rest after a story counts down.
local TICK = 0.2

Stories.BAR_HEIGHT = BAR_HEIGHT

function Stories.Tip(owner, title, words)
	GameTooltip:SetOwner(owner, "ANCHOR_RIGHT")
	GameTooltip:SetText(title)
	if words then GameTooltip:AddLine(words, 1, 1, 1, true) end
	GameTooltip:Show()
end

function Stories.HideTip()
	GameTooltip:Hide()
end

function Stories.SetOn(button, on)
	if on then button:Enable() else button:Disable() end
end

--------------------------------------------------------------------------------
-- The bars
--------------------------------------------------------------------------------

--- How many of each part's lines are over, and how many it has.
function Stories.PartTally(text, lines, at)
	local done, total = {}, {}
	for part = 1, #text.parts do done[part], total[part] = 0, 0 end
	for i, line in ipairs(lines) do
		total[line.part] = total[line.part] + 1
		if i < at then done[line.part] = done[line.part] + 1 end
	end
	return done, total
end

--- The share of each part that is over, 0 to 1.
function Stories.PartShares(text, lines, at)
	local done, total = Stories.PartTally(text, lines, at)
	local shares = {}
	for part = 1, #text.parts do shares[part] = total[part] > 0 and done[part] / total[part] or 1 end
	return shares
end

local function NewBar(parent)
	local bar = CreateFrame("Frame", nil, parent)
	bar:SetHeight(BAR_HEIGHT)
	local back = bar:CreateTexture(nil, "BACKGROUND")
	back:SetAtlas("UI-HUD-ExperienceBar-Background")
	back:SetAllPoints()
	bar.fill = bar:CreateTexture(nil, "ARTWORK")
	bar.fill:SetAtlas("UI-HUD-ExperienceBar-Fill-Experience")
	bar.fill:SetPoint("TOPLEFT")
	bar.fill:SetPoint("BOTTOMLEFT")
	local border = bar:CreateTexture(nil, "OVERLAY")
	border:SetAtlas("UI-HUD-ExperienceBar-Frame")
	border:SetPoint("TOPLEFT", bar, "TOPLEFT", -2, 3)
	border:SetPoint("BOTTOMRIGHT", bar, "BOTTOMRIGHT", 2, -3)
	return bar
end

--- Lays a bar for each of `shares` in the list `bars` side by side, `width` across together, from `x`, `y`
--- in `parent`'s top left corner.
function Stories.LayOutBars(bars, parent, shares, x, y, width)
	local count = #shares
	local each = (width - BAR_GAP * (count - 1)) / count
	for i, share in ipairs(shares) do
		local bar = bars[i] or NewBar(parent)
		bars[i] = bar
		bar:ClearAllPoints()
		bar:SetPoint("TOPLEFT", parent, "TOPLEFT", x + (i - 1) * (each + BAR_GAP), -y)
		bar:SetWidth(each)
		bar.share = share
		bar.fill:SetShown(share > 0)
		bar.fill:SetWidth(math.max(1, each * share))
		bar:Show()
	end
	for i = count + 1, #bars do bars[i]:Hide() end
end

--------------------------------------------------------------------------------
-- The buttons
--------------------------------------------------------------------------------

--- The buttons that tell the story, along the foot of `foot`, which hides with them: Back, Tell and Skip,
--- the pause under Tell, and over them the hint. look = { ink, dark, up, tell, side, gap: the room under
--- the buttons, their widths and the room between them; font, the hint's; hint, its height where the
--- problem takes its place, and nil where it has a line of its own over it; onRefresh() }.
function Stories.NewControls(foot, look)
	local function Button(label, width, onClick, tip)
		local button = CreateFrame("Button", nil, foot, "UIPanelButtonTemplate")
		button:SetSize(width, BUTTON_HEIGHT)
		button:SetText(label)
		button:SetScript("OnClick", onClick)
		if tip then
			button:SetScript("OnEnter", function(self) Stories.Tip(self, label, tip) end)
			button:SetScript("OnLeave", Stories.HideTip)
		end
		return button
	end
	foot.tell = Button("", look.tell, function() Stories:Tell() end)
	foot.back = Button(L.BACK, look.side, function() Stories:Move(-1) end, L.BACK_TIP)
	foot.skip = Button(L.SKIP, look.side, function() Stories:Move(1) end, L.SKIP_TIP)
	foot.tell:SetPoint("BOTTOM", foot, "BOTTOM", 0, look.up)
	foot.back:SetPoint("RIGHT", foot.tell, "LEFT", -look.gap, 0)
	foot.skip:SetPoint("LEFT", foot.tell, "RIGHT", look.gap, 0)

	foot.pause = CreateFrame("StatusBar", nil, foot)
	foot.pause:SetSize(look.tell, 4)
	foot.pause:SetPoint("TOP", foot.tell, "BOTTOM", 0, -4)
	foot.pause:SetStatusBarTexture([[Interface\TargetingFrame\UI-StatusBar]])
	foot.pause:SetStatusBarColor(1, 0.82, 0)
	foot.pause:SetMinMaxValues(0, 1)
	local back = foot.pause:CreateTexture(nil, "BACKGROUND")
	back:SetAllPoints()
	back:SetColorTexture(0, 0, 0, 0.5)

	local over = look.up + BUTTON_HEIGHT + 7
	local function Words()
		local words = foot:CreateFontString(nil, "ARTWORK", look.font)
		words:SetShadowColor(0, 0, 0, 0)
		return words
	end
	foot.hint, foot.problem = Words(), Words()
	for _, words in ipairs({ foot.hint, look.hint and foot.problem or nil }) do
		words:SetPoint("BOTTOMLEFT", foot, "BOTTOMLEFT", look.inset or 0, over)
		words:SetPoint("BOTTOMRIGHT", foot, "BOTTOMRIGHT", -(look.inset or 0), over)
		if look.hint then
			words:SetHeight(look.hint)
			words:SetJustifyV("BOTTOM")
		end
	end
	if not look.hint then
		foot.problem:SetPoint("BOTTOMLEFT", foot.hint, "TOPLEFT", 0, 4)
		foot.problem:SetPoint("BOTTOMRIGHT", foot.hint, "TOPRIGHT", 0, 4)
	end
	foot.hint:SetTextColor(look.ink[1], look.ink[2], look.ink[3])
	if look.dark then foot.problem:SetTextColor(1, 0.3, 0.25) else foot.problem:SetTextColor(0.75, 0.05, 0.02) end

	local function Pause()
		local passed = Stories:PausePassed(GetTime())
		foot.pause:SetShown(passed ~= nil)
		if passed then foot.pause:SetValue(passed) end
	end

	function foot:Refresh()
		local state = Stories:TellState(GetTime())
		local lines, at = Stories:Telling()
		foot.tell:SetText(state.told and L.TELL_AGAIN or L["TELL_" .. state.kind])
		foot.hint:SetText(state.hint)
		foot.problem:SetText(state.problem or "")
		if look.hint then foot.hint:SetShown(not state.problem) end
		Stories.SetOn(foot.tell, state.ready)
		if state.ready and not state.told then foot.tell:LockHighlight() else foot.tell:UnlockHighlight() end
		Stories.SetOn(foot.back, not Stories.sent and at > 1)
		Stories.SetOn(foot.skip, not Stories.sent and at <= #lines)
		if look.onRefresh then look.onRefresh(lines, at) end
		Pause()
	end

	local since = 0
	foot:SetScript("OnUpdate", function(_, elapsed)
		Pause()
		since = since + elapsed
		if since < TICK then return end
		since = 0
		if Stories.chosen then foot:Refresh() end
	end)
	C.Ellesmere(function(skin)
		for _, button in ipairs({ foot.tell, foot.back, foot.skip }) do
			skin.Button(button)
			skin.WhiteButtonLabel(button)
		end
	end)
end

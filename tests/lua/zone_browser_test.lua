-- Follow a zone card through the shared browser into each module's actual detail page.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local addons = here .. "/../../addons/"
stub.SetClient("16001")
stub.ResetFrames()
stub.SetZone({ map = 1436 })
_G.UISpecialFrames = {}
local maps = { [1415] = "Eastern Kingdoms", [1429] = "Elwynn Forest", [1436] = "Westfall" }
C_Map.GetMapInfo = function(id)
	if maps[id] then return { name = maps[id], parentMapID = id ~= 1415 and 1415 or nil } end
end
_G.UnitRace = function() return "Human", "Human", 1 end
_G.UnitClass = function() return "Mage", "MAGE", 8 end
_G.GetQuestsCompleted = function() return { [36] = true } end
local VO = stub.LoadQuests(addons .. "Spoken_Quests/", addons .. "Spoken/")
VO.Addon:OnInitialize()

local function Load(module, files)
	local addon = {}
	for _, file in ipairs(files) do
		assert(loadfile(addons .. module .. "/" .. file .. ".lua"))(module, addon)
	end
	return addon
end
Load("Spoken_Quests", { "Data/Compendium", "Data/QuestText", "Data/QuestFaces", "UI/QuestsTab" })
VO.QuestsTab:Setup()
local books = Load("Spoken_Readables", { "Locale/enUS", "Checksum", "Core", "Language", "Reader", "Audio",
	"Playlist", "Data/Books", "Data/Places", "UI/Readables" })
books:InitDB()
books:SetupReadables()
local bosses = Load("Spoken_Bosses", { "Locale/enUS", "Core", "Audio", "Data/Bosses", "Data/Stories", "UI/Bosses" })
bosses:InitDB()
bosses:SetupBosses()

local C = SpokenCompendium
assert(not C:Tab("zoneBrowser"), "browsing zones belongs to the existing tabs")
local panel = C:Open("bosses")
local function Find(frame, test)
	for _, child in ipairs(frame.children) do
		if test(child) then return child end
		local match = Find(child, test)
		if match then return match end
	end
end
local function Card(id)
	return Find(panel, function(row) return row.row and row.row.mapID == id end)
end
assert(Card(1436).selected, "land on the player's zone")
panel = C:Select("readables")
Card(1429):Click()
assert(Card(1429).selected and not Card(1436).selected, "zone click switches cards")
Card(1436):Click()

local function Entry()
	local scroll = panel.browser.scroll
	local limit = scroll:GetScrollChild():GetHeight()
	for offset = 0, limit, scroll:GetHeight() do
		scroll:SetVerticalScroll(offset)
		for _, hook in ipairs(scroll.hooks.OnVerticalScroll) do hook(scroll, offset) end
		local button = Find(panel.browser.results, function(row)
			return row.shown and row.entry
		end)
		if button then return button end
	end
end
panel = C:Select("bosses")
assert(not Entry(), "Found Only leaves unmet bosses out")
SpokenBossesSettings.compendiumFoundOnly = false
panel:Refresh()
local locked = assert(Entry())
assert(locked.entry.locked)
locked:Click()
assert(panel.browser.results:IsShown(), "locked rows keep their page closed")
SpokenBossesSettings.unlockUnfound = true
SpokenReadablesSettings.unlockUnfound = true
SpokenReadablesSettings.compendiumFoundOnly = false
for _, key in ipairs({ "readables", "bosses", "quests" }) do
	panel = C:Select(key)
	assert(Card(1436).selected)
	local row = assert(Entry(), key)
	local title = row.entry.label
	row:Click()
	assert(C:Active() == key, "open " .. key)
	assert(C:Tab(key).panel.page.title:GetText() == title, "open the clicked entry " .. title)
	assert(panel.browser.page:IsShown() and not panel.browser.results:IsShown())
	panel.browser.back:Click()
	assert(panel.browser.results:IsShown() and Card(1436).selected)
end
panel = C:Select("quests")
local search = assert(Find(panel, function(f) return f.frameType == "EditBox" end))
local function Search(text)
	search:SetText(text)
	for _, hook in ipairs(search.hooks.OnTextChanged) do hook(search) end
end
Search("ELWYNN")
assert(Card(1429).selected and not Card(1436), "filter by zone name")
Search("zzzzzz")
assert(not Card(1429) and not panel.browser.results:IsShown(), "no stale entries after an empty search")
Search("")
assert(Card(1436).selected, "clearing an empty search restores the player's zone")
stub.print("Zone browser click-through tests passed")

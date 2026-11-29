-- Follow a zone card through the shared browser into each module's actual detail page.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local addons = here .. "/../../addons/"
stub.SetClient("16001")
stub.ResetFrames()
stub.SetZone({ map = 1436 })
_G.UISpecialFrames = {}
local east, west = 1415, 1414
local maps = { [west] = "Kalimdor", [east] = "Eastern Kingdoms", [1429] = "Elwynn Forest", [1436] = "Westfall",
	[1427] = "Searing Gorge", [1444] = "Feralas", [1431] = "Duskwood", [2521] = "Zephras Isle" }
C_Map.GetMapInfo = function(id)
	if maps[id] then
		local parent = id ~= east and id ~= west and (id == 1444 and west or east) or nil
		return { name = maps[id], parentMapID = parent }
	end
end
_G.UnitRace = function() return "Human", "Human", 1 end
_G.UnitClass = function() return "Mage", "MAGE", 8 end
local completed = { [36] = true }
_G.GetQuestsCompleted = function() return completed end
local Create = CreateFrame
_G.CreateFrame = function(kind, ...)
	local frame = Create(kind, ...)
	if kind == "StatusBar" then
		function frame:SetValue(value) self.value = value end
	end
	return frame
end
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
SpokenQuestsCompendium.quests[990001] = { "An island quest", zones = { 2521 } }
SpokenQuestsCompendium.quests[990002] = { "A quest in two zones", zones = { 1429, 1436 } }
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
local inlinePage
local NewPage = C.NewPage
C.NewPage = function(parent, addon, play, report, look)
	local page = NewPage(parent, addon, play, report, look)
	if look and look.inlineHeight then inlinePage = page end
	return page
end
local panel = C:Open("bosses")
local function Find(frame, test)
	for _, child in ipairs(frame.children) do
		if test(child) then return child end
		local match = Find(child, test)
		if match then return match end
	end
end
local function Card(id)
	return Find(panel, function(row) return row.row and row.row.style == "zoneCard" and row.row.id == id end)
end
local function Header(id)
	return assert(Find(panel, function(row) return row.row and row.row.continentHeader == id end))
end
local deadmines = "dungeon:36"
assert(Header(east).row.label == "Eastern Kingdoms" and Header(west).row.label == "Kalimdor")
assert(not Header(east).row.open and not Header(west).row.open, "both continents start collapsed")
for _, id in ipairs({ east, west }) do
	local icon = Header(id).continentIcon
	assert(icon:IsShown() and icon:GetTexture() == Spoken:ZoneIcon(id), "use the continent's map artwork")
end
assert(not Card(deadmines) and not Card(1444), "collapsed continents hide their grids")
local easternBosses = Header(east).row.total
assert(Header(east).progress:IsShown() and Header(east).progress.value == 0 and easternBosses > 0,
	"collapsed headers show progress even when nothing has been found")
Header(east):Click()
assert(Header(east).row.open and not Header(west).row.open and not Card(1444), "opening the east only shows its zones")
assert(Header(east).row.total == easternBosses and Header(east).progress:IsShown())
assert(Card(deadmines).selected and Card(deadmines).row.label == "Deadmines", "land on the nearby dungeon")
assert(not Card(1436), "Westfall has no world boss")
assert(Card(deadmines).toggle:GetTexture() == Spoken:DungeonIcon(36), "use the dungeon picture")
assert(Card(deadmines).progress.value == 0, "unmet dungeon bosses start at zero")
panel = C:Select("readables")
assert(not Header(east).row.open, "each tab starts collapsed")
Header(east):Click()
Card(1429):Click()
assert(Card(1429).selected and not Card(1436).selected, "zone click switches cards")
Card(1436):Click()
assert(Card(1436).progress.value == 0, "unread books start at zero")

local function Entry(test)
	local scroll = panel.browser.scroll
	local limit = scroll:GetScrollChild():GetHeight()
	for offset = 0, limit, scroll:GetHeight() do
		scroll:SetVerticalScroll(offset)
		for _, hook in ipairs(scroll.hooks.OnVerticalScroll) do hook(scroll, offset) end
		local button = Find(panel.browser.results, function(row)
			return row.shown and row.entry and (not test or test(row.entry))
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
SpokenReadablesSettings.compendiumFoundOnly = false
panel = C:Select("readables")
local lockedBook = assert(Entry())
local bookID, bookTitle = lockedBook.entry.id, lockedBook.entry.label
local scroll = panel.browser.scroll
local child = scroll:GetScrollChild()
local collapsedHeight = child:GetHeight()
lockedBook:Click()
assert(not panel.browser.expanded and child:GetHeight() == collapsedHeight, "locked books stay closed")

local total, easternBooks = Card(1436).row.total, Header(east).row.total
SpokenReadablesCharacter.found[bookID] = true
SpokenReadablesSettings.unlockUnfound = true
panel:Refresh()
assert(Card(1436).progress.text:GetText() == "1 / " .. total, "count a found book without changing the total")
assert(Header(east).progress.text:GetText() == "1 / " .. easternBooks, "a found book updates the continent too")
local function Book(id)
	return assert(Entry(function(entry) return entry.id == id end))
end
Book(bookID):Click()
local paper = inlinePage.frame:GetParent()
assert(paper:IsShown() and paper:GetParent() == child and inlinePage.bg:IsShown(), "show the page art inside the scrolling list")
assert(panel.browser.results:IsShown() and not panel.browser.page:IsShown() and not panel.browser.back:IsShown())
assert(inlinePage.title:GetText() == bookTitle and inlinePage.body.text:GetText() ~= "", "show the opened book's words")
assert(inlinePage.target == bookID and inlinePage.report:IsShown(), "reuse the book's reading controls")
assert(child:GetHeight() > collapsedHeight and Book(bookID).highlightLocked, "expand the book's row")

-- A long book increases the outer scroll range and has no separate reading scrollbar.
function inlinePage.body.text:GetStringHeight() return 600 end
panel:Refresh()
assert(paper:GetHeight() > 600 and not inlinePage.body.bar:IsShown(), "long text flows into the list scroll")
local nextBook = assert(Entry(function(entry) return entry.id ~= bookID end))
local nextID, nextTitle = nextBook.entry.id, nextBook.entry.label
nextBook:Click()
assert(panel.browser.expanded == nextID and inlinePage.target == nextID, "replacing the expanded book keeps one reader open")
local survivor = Book(bookID)
local clearLabel = survivor.label.ClearAllPoints
local labelResets = 0
function survivor.label:ClearAllPoints()
	labelResets = labelResets + 1
	clearLabel(self)
end
Book(nextID):Click()
assert(not paper:IsShown() and child:GetHeight() == collapsedHeight, "clicking the open title collapses the book")
panel.browser.list.setOnly(true)
assert(Book(bookID).label:GetText() == bookTitle and not Entry(function(entry) return entry.id == nextID end),
	"Found Only keeps the found title and filters out the unread book")
panel.browser.list.setOnly(false)
assert(Book(nextID).label:GetText() == nextTitle, "the restored book has its title")
assert(labelResets == 0, "book collapse and filter refreshes keep visible titles anchored")
Book(bookID):Click()
Card(1429):Click()
assert(not paper:IsShown() and not panel.browser.expanded, "changing zones closes the expanded book")

books:ShowReadables(bookID)
assert(panel.browser.page:IsShown() and panel.page.target == bookID, "direct book links open the requested title")

for _, key in ipairs({ "bosses", "quests" }) do
	panel = C:Select(key)
	if not Header(east).row.open then Header(east):Click() end
	local id = key == "bosses" and deadmines or 1436
	assert(Card(id).selected)
	local row = assert(Entry(), key)
	local title = row.entry.label
	row:Click()
	assert(C:Active() == key, "open " .. key)
	assert(C:Tab(key).panel.page.title:GetText() == title, "open the clicked entry " .. title)
	assert(panel.browser.page:IsShown() and not panel.browser.results:IsShown())
	panel.browser.back:Click()
	assert(panel.browser.results:IsShown() and Card(id).selected)
end
panel = C:Select("bosses")
assert(Card("dungeon:230").row.label == "Blackrock Depths" and Card("dungeon:409").row.label == "Molten Core")
for _, map in ipairs({ 230, 409 }) do
	Card("dungeon:" .. map):Click()
	assert(Entry().entry.map == map, "each instance at the same entrance lists its own bosses")
end
Header(west):Click()
local world = assert(Card(1444))
assert(world.row.label == "Feralas" and world.toggle:GetTexture() == Spoken:ZoneIcon(1444))
world:Click()
assert(Entry().entry.key == "lethon", "the Feralas card lists its outdoor dragon")
SpokenBossesCharacter.found["2832:lethon"] = true
panel:Refresh()
assert(Card(1444).progress.value == 1 and Card(1444).progress.text:GetText() == "1 / 1",
	"world-boss progress only counts bosses in that zone")
assert(Card("dungeon:429").progress.value == 0, "the dungeon has its own progress")
assert(Header(west).row.count == 1 and Header(east).row.count == 0, "world boss progress goes to its own continent")
Card("dungeon:429"):Click()
assert(Entry().entry.map == 429, "Dire Maul has its own card beside Feralas")
Header(west):Click()
assert(not Card(1444) and Card(deadmines) and Entry().entry.map == 429,
	"collapsing one continent leaves the other open and keeps the selected zone on the right")
bosses:ShowBoss(2832, "emeriss")
panel.browser.back:Click()
assert(Card(1431).selected and Entry().entry.key == "emeriss", "a world boss link returns to its specific zone")
local dungeonBoss = SpokenBosses.maps[409][1]
bosses:ShowBoss(409, dungeonBoss.key)
panel.browser.back:Click()
assert(Card("dungeon:409").selected, "a raid boss link returns to the raid")
local locale = GetLocale
GetLocale = function() return "esMX" end
panel:Refresh()
assert(Card(deadmines).row.label == "Minas de la Muerte", "instance cards use localized dungeon names")
GetLocale = locale
panel = C:Select("quests")
assert(Card(2521) and not Card(2521).row.continent, "zones outside the two continents stay reachable")
assert(C.ContinentOf(2521) == nil, "Zephras Isle stays out of Eastern Kingdoms when the client attaches it there")
local rows = panel.browser.list.rows
local _, _, firstColumn, _, firstY = rows[2]:GetPoint(1)
local _, _, secondColumn, _, secondY = rows[3]:GetPoint(1)
assert(firstY == secondY and firstColumn == "TOP" and secondColumn == "TOPRIGHT", "cards lay out in two columns")
local westfall = Card(1436)
local total = westfall.row.total
assert(total > 1 and westfall.progress.value == 1 / total, "the quest fill is the completed share")
assert(westfall.progress.text:GetText() == "1 / " .. total, "Started Only leaves the full denominator visible")
completed[36] = nil
panel:Refresh()
assert(Card(1436).progress.value == 0, "quest progress refreshes with completion data")
completed[36] = true
local easternQuests = Header(east).row.total
local elwynnBefore = Card(1429).row.count
completed[990002] = true
panel:Refresh()
assert(Card(1429).row.count == elwynnBefore + 1 and Card(1436).row.count == 2)
assert(Header(east).row.count == 2 and Header(east).row.total == easternQuests,
	"a quest listed in multiple zones counts once per continent")
local search = assert(Find(panel, function(f) return f.frameType == "EditBox" end))
local function Search(text)
	search:SetText(text)
	for _, hook in ipairs(search.hooks.OnTextChanged) do hook(search) end
end
Header(east):Click()
assert(not Card(1429), "collapse the continent before searching")
Search("ELWYNN")
assert(Header(east).row.open and Card(1429).selected and not Card(1436), "search reveals cards under their header")
assert(Header(east).progress.text:GetText() == "2 / " .. easternQuests, "search does not narrow continent progress")
Search("Eastern Kingdoms")
assert(Card(1429) and Card(1436), "search can match a continent heading")
Search("zzzzzz")
assert(not Card(1429) and not Card(2521) and not panel.browser.results:IsShown(), "no stale entries after an empty search")
assert(not rows[1]:IsShown(), "empty searches hide the old cards")
completed[7] = true
Search("Kobold Camp Cleanup")
assert(rows[2]:IsShown() and not rows[2].progress:IsShown(), "recycled search rows do not show a progress bar")
assert(rows[1].continentIcon and not rows[1].continentIcon:IsShown(), "full-index search banners hide the card header icon")
Search("")
assert(not Header(east).row.open and not Card(1436), "clearing search restores the collapsed continent")
assert(panel.browser.selected == 1436 and panel.browser.results:IsShown(), "clearing search restores the player’s zone")
stub.print("Zone browser click-through tests passed")

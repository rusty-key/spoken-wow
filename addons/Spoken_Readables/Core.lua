-- SpokenReadables -- books, letters and notes read aloud.
--
-- Client targets: Classic Era 1.15.9 (11509), Anniversary 2.5.6 (20506) and
-- Forever 1.60 (16001). Nothing here branches on the client: the book UI is the same API
-- on all three -- ITEM_TEXT_BEGIN/READY/CLOSED and the ItemTextGet* family -- which was
-- checked against all three branches of the client UI source before any of this was built.
--
-- This addon is one *source* on the Spoken player: its clips wait their turn behind
-- whatever another Spoken addon queued, and stopping here stops narration of a book rather
-- than a quest line that happens to be speaking.

local ADDON_NAME, SpokenReadables = ...

-- Other addons reach the module here; docs/readables/README.md lists the functions they call.
-- PlayFrom does not check CompendiumHas, so callers do, and they call PlayFrom(pageId, true, true):
-- without `browsing` the book counts as read in the world.
_G.SpokenReadables = SpokenReadables

local L = SpokenReadables.L

-- C_AddOns is the modern home of GetAddOnMetadata; the global is the older one. Reading
-- through whichever exists removes a class of load-time failure on a client this has not
-- been run on.
local GetAddOnMeta = (C_AddOns and C_AddOns.GetAddOnMetadata) or GetAddOnMetadata
SpokenReadables.GetAddOnMeta = GetAddOnMeta

SpokenReadables.name = ADDON_NAME
SpokenReadables.version = GetAddOnMeta and GetAddOnMeta(ADDON_NAME, "Version") or "dev"

-- The API version this addon was written against: what lets an older Spoken and this addon
-- disagree safely.
local REQUIRED_API = 1

local defaults = {
	-- On, unlike the places addon's area autoplay: opening a book is already a deliberate
	-- act, so a player who opened one has asked to read it. The switch is for whoever
	-- would rather press play themselves.
	autoplay = true,
	-- Whole book rather than the page on screen. A twenty-page journal read one button
	-- press at a time is a worse experience than one that reads on while you turn pages.
	readWholeBook = true,
	-- A book is one line in the queue: Skip skips the rest of it and the progress bar runs
	-- across it. Off, each page waits in the queue on its own, with its page count.
	bookAsOneLine = true,
	-- Off, because a reader who has not asked for it should hear a book whenever they open
	-- it. On, a book is narrated the first time it is opened and stays quiet after that.
	readOnce = false,
	-- As Quests' Stop When Window Closes: off, a book carries on being read after it is shut.
	stopOnClose = false,
	-- Off: a reader may still be reading along when the voice ends. On, the book shuts after its
	-- last page has been heard, which also gives back the interface DialogueUI's book view hides.
	closeWhenRead = false,
	-- Why a page was or was not read, in chat (/spr debug).
	debug = false,
	-- Follow the client, and fall back on English: every pack that exists today is English,
	-- so a player with the pack they already have hears what they heard before.
	voiceLanguage = "auto",
	fallbackLanguage = "enUS",
	-- Azeroth's Compendium (UI/Readables.lua): every readable openable, found or not; and the
	-- list leaving out those not found.
	unlockUnfound = false,
	compendiumFoundOnly = false,
	compendiumUnfoundOnly = false,
	compendiumVoicedOnly = false,
	-- On, its tree is zones then types; off, the types alone.
	compendiumByZone = true,
}

--- Every setting back to its default. What this character has heard is not a setting, and
--- stays: Forget is the button for that.
function SpokenReadables:ResetOptions()
	if not SpokenReadablesSettings then return end
	-- Unlock Unfound Readables is on Spoken's page where Spoken is installed, and not this one's.
	local elsewhere = Spoken and Spoken.ShowsCompendium and { unlockUnfound = true } or {}
	for key, value in pairs(defaults) do
		if not elsewhere[key] then SpokenReadablesSettings[key] = value end
	end
end

local function FillDefaults()
	SpokenReadablesSettings = SpokenReadablesSettings or {}
	for key, value in pairs(defaults) do
		if SpokenReadablesSettings[key] == nil then
			SpokenReadablesSettings[key] = value
		end
	end
	-- A Found Only saved while it was on by default cannot be told from the player's choice: turned off
	-- once behind this marker. An on set after that is kept.
	if not SpokenReadablesSettings.foundOnlyDefaultOff then
		SpokenReadablesSettings.foundOnlyDefaultOff, SpokenReadablesSettings.foundOnlyDefaultOn = true, nil
		SpokenReadablesSettings.compendiumFoundOnly = false
	end
end

function SpokenReadables:InitDB()
	-- The saved variables were SpokenBooksSettings and SpokenBooksCharacter before the module was
	-- Readables. The .toc lists the old names after the new, so they are loaded once more and
	-- carried over here; left nil, they are not saved again.
	if SpokenReadablesSettings == nil then SpokenReadablesSettings = SpokenBooksSettings end
	if SpokenReadablesCharacter == nil then SpokenReadablesCharacter = SpokenBooksCharacter end
	SpokenBooksSettings, SpokenBooksCharacter = nil, nil
	FillDefaults()
	-- The settings live in Spoken's profile, copied from SpokenBooksSettings the first time. The
	-- table bound is the one read from now on, and again whenever another profile is chosen.
	if Spoken and Spoken.BindModuleSettings then
		Spoken:BindModuleSettings("Readables", SpokenReadablesSettings, function(settings)
			SpokenReadablesSettings = settings
			FillDefaults()
		end)
	end

	-- What has been heard is the character's, not the account's: the settings above are how
	-- you like the addon to behave and belong to you, while "I have read this" is something
	-- a particular character did. An alt walking into the same library hears it fresh.
	SpokenReadablesCharacter = SpokenReadablesCharacter or {}
	SpokenReadablesCharacter.read = SpokenReadablesCharacter.read or {}
	-- Opened or carried, heard or not: what Azeroth's Compendium counts as found. Kept apart from `read`,
	-- which Read Only Once goes by, so opening a book with autoplay off does not stop it being
	-- read the next time, and Play in the Compendium does not find one. A character from before
	-- `found` was kept had only `read` to say what it opened, so that is carried over once.
	if not SpokenReadablesCharacter.found then
		SpokenReadablesCharacter.found = {}
		for book in pairs(SpokenReadablesCharacter.read) do SpokenReadablesCharacter.found[book] = true end
	end
	self:CarryMergedBooks(SpokenReadablesCharacter.read)
	self:CarryMergedBooks(SpokenReadablesCharacter.found)

	return SpokenReadablesSettings
end

--- A setting by name.
function SpokenReadables:Get(key)
	return SpokenReadablesSettings and SpokenReadablesSettings[key]
end

function SpokenReadables:Set(key, value)
	if SpokenReadablesSettings then SpokenReadablesSettings[key] = value end
end

--- Whether this character has already been read `book` -- the book key from PlaceOf, not a
--- page. Answers false for a nil book so the caller does not have to check twice.
function SpokenReadables:HasReadBook(book)
	if not book or not SpokenReadablesCharacter then
		return false
	end
	return SpokenReadablesCharacter.read[book] == true
end

--- Remember that this character has heard `book`.
---
--- Called when narration STARTS rather than when it finishes. The addon is not told when a
--- clip ends -- the player owns the queue -- so "finished" would have to be inferred from a
--- queue that a zone change or `/spr stop` can empty early, and a book abandoned halfway
--- would count as read anyway. Starting is the moment this addon actually observes.
function SpokenReadables:MarkBookRead(book)
	if not book or not SpokenReadablesCharacter then
		return
	end
	SpokenReadablesCharacter.read[book] = true
end

--- Remember that this character has opened or carried `book`, or completed a quest it is had in,
--- whether or not it was read aloud.
function SpokenReadables:MarkBookFound(book)
	self:MarkBooksFound({ book })
end

--- For several books at once: an open Readables tab is drawn again once, not for each.
function SpokenReadables:MarkBooksFound(books)
	if not SpokenReadablesCharacter then return end
	SpokenReadablesCharacter.found = SpokenReadablesCharacter.found or {}
	local new = false
	for _, book in ipairs(books) do
		if not SpokenReadablesCharacter.found[book] then
			SpokenReadablesCharacter.found[book] = true
			new = true
		end
	end
	if not new then return end
	-- The Readables tab open meanwhile ticks it and counts it now, not when it is next opened.
	if self.readables and self.readables:IsVisible() and self.RefreshReadables then self:RefreshReadables() end
end

--- Whether this character has found `book`. Hearing it from the Compendium does not count.
function SpokenReadables:IsBookFound(book)
	if not book or not SpokenReadablesCharacter then
		return false
	end
	return (SpokenReadablesCharacter.found and SpokenReadablesCharacter.found[book]) == true
end

--- Forget everything this character has heard, and say how much that was. What `/spr forget`
--- and the settings panel's button reach: a reader who turns the setting on, then wants the
--- library back, has no other way to undo it.
function SpokenReadables:ForgetRead()
	local count = 0
	if not SpokenReadablesCharacter then
		return count
	end
	for _ in pairs(SpokenReadablesCharacter.read) do
		count = count + 1
	end
	SpokenReadablesCharacter.read = {}
	return count
end

--- Whether the player addon is present and speaks a version this addon understands.
function SpokenReadables:PlayerAvailable()
	return _G.Spoken ~= nil and Spoken.IsCompatible ~= nil and Spoken:IsCompatible(REQUIRED_API)
end

--- Whether the player has this part of Spoken switched on (Spoken's settings). Without the
--- player there is no switch to read, and the part counts as on. Off, no play button shows.
function SpokenReadables:IsPartOn()
	return not (Spoken and Spoken.IsPartOn) or Spoken:IsPartOn("readables")
end

--- Whether the player offers background gathering this panel can switch: present with
--- the Gather table, absent on older players and where contributing is off.
function SpokenReadables:GatherAvailable()
	return _G.Spoken ~= nil and Spoken.Gather ~= nil
		and type(Spoken.Gather.IsEnabled) == "function"
		and type(Spoken.Gather.SetEnabled) == "function"
end

--- Registers this addon with the player. Returns the source, or nil when there is no
--- player to register with -- which is not an error: the addon loads, and says so.
function SpokenReadables:SetupSource()
	-- PLAYER_ENTERING_WORLD fires again on every loading screen, and a second registration
	-- would hand back a source the playlist is not holding -- so a book queued before a zone
	-- change could no longer be stopped by the one this addon kept.
	if self.source then
		return self.source
	end

	if not self:PlayerAvailable() then
		self.compatible = false
		return nil
	end
	self.compatible = true

	self.source = Spoken:RegisterSource("readables", {
		title = L.OPT_PAGE_TITLE,
		addon = ADDON_NAME,
		order = 4,
		-- No limit, unlike the places source. Zone lore arrives in bursts nobody asked for --
		-- crossing a cluster of small subzones queues narration about places the player has
		-- already left -- so it caps the backlog and drops the oldest. A readable is one the
		-- player opened, and each queues after the one being read: they pile up on purpose, a
		-- gravestone read on the way waiting for the book, and a cap would drop what was opened.
		queueLimit = nil,
		-- Durations come from a generated lookup and are exact, so the gap only has to
		-- separate two pages of prose rather than absorb a bad measurement.
		interClipGap = 0.35,
		-- A page whose file the client cannot find (a pack updated without a restart, a partial
		-- install) is refused at the door, so the book reads on from the next page.
		testBeforeQueue = true,
		recording = function(pageId) return SpokenReadables:Recording(pageId) end,
		-- Printed after Spoken's own by its Show Diagnostics.
		diagnostics = function() SpokenReadables:ShowStatus() end,
		onScreen = function(clip) return clip.pageId ~= nil and SpokenReadables:IsOpen(clip.pageId) end,
		-- What Spoken's settings show on this part's card: which voice packs are installed.
		packs = function()
			local names = {}
			for _, pack in ipairs(SpokenReadables:GetAudioPacks()) do table.insert(names, pack.title or pack.addon) end
			return names
		end,
	})

	if Spoken.RegisterBookReader then
		Spoken:RegisterBookReader({
			Page = function()
				local pageId = SpokenReadables:PageOnScreen()
				local bookId, number = SpokenReadables:PlaceOf(pageId)
				if not bookId then return nil end
				local book = SpokenReadables:BookById(bookId)
				return { book = bookId, page = number, pages = book and #book.pages or nil, title = book and book.title or nil }
			end,
			Reading = function(bookId) return SpokenReadables:IsNarrating(bookId) end,
			ReadFrom = function(bookId, number)
				local book = SpokenReadables:BookById(bookId)
				for _, id in ipairs(book and book.pages or {}) do
					local _, n = SpokenReadables:PlaceOf(id)
					if n == number then
						SpokenReadables:StopReading(bookId)
						-- Asked, as Play is: behind the line speaking, and the book counts as read.
						local queued = SpokenReadables:PlayFrom(id, nil, true)
						SpokenReadables:RefreshPlayButton()
						return queued
					end
				end
				return 0
			end,
			Stop = function(bookId)
				SpokenReadables:StopReading(bookId)
				SpokenReadables:RefreshPlayButton()
			end,
			Find = function(title, firstPage) return SpokenReadables:FindBook(title, firstPage) end,
			HideButtons = function(hidden) SpokenReadables:HideBookButtons(hidden) end,
		})
	end

	-- Switchable from the player's settings, named there by this addon. The other two
	-- declare the same id, so one setting covers whichever is speaking.
	if Spoken.RegisterOptionalAction then
		Spoken:RegisterOptionalAction("report", L.REPORT)
	end

	-- The row bullet the clips ask for. Registered rather than assumed: an unregistered id
	-- draws nothing, which looks like a rendering bug rather than a missing declaration.
	if Spoken.RegisterBullet then
		Spoken:RegisterBullet("book", [[Interface\AddOns\Spoken\Textures\Book]], 14)
	end

	-- Switched off or on in Spoken's settings: the Play button on the page follows, and so does the
	-- Compendium's Readables tab.
	if Spoken.RegisterCallback then
		Spoken:RegisterCallback("PART_SWITCHED", function(key)
			if key ~= "readables" then return end
			SpokenReadables:RefreshPlayButton()
			if SpokenCompendium and SpokenCompendium.Relayout then SpokenCompendium:Relayout() end
		end)
	end

	if Spoken.Minimap then
		-- No "read this book" entry: it only did anything with a book already open, and an
		-- open book has its own Play button.
		Spoken.Minimap:AddEntry("readables", { id = "Options", text = L.MENU_BOOK_SETTINGS,
			order = 2, onClick = function() SpokenReadables:OpenOptions() end })
	end

	return self.source
end

--- The corpus, as Data/Books.lua left it. Nil only when that file failed to load, which is
--- worth answering for rather than indexing into nil from four call sites.
function SpokenReadables:Data()
	return _G.SpokenReadablesData
end

local NONE = {}

--- Old id -> the id it was merged into, for `kind` "pages" or "books". The site merges a page two
--- players sent into one, and what a player already has still names the old id: saved progress,
--- voice packs and text packs.
function SpokenReadables:MergedIds(kind)
	local data = self:Data()
	return data and data.merged and data.merged[kind] or NONE
end

--- The ids merged into `id`, lowest first, so a choice between two does not change with `pairs`.
function SpokenReadables:MergedInto(kind, id)
	local merged = self:MergedIds(kind)
	self.mergedInto = self.mergedInto or {}
	local kept = self.mergedInto[kind]
	if not kept or kept.of ~= merged then
		kept = { of = merged, byId = {} }
		for old, new in pairs(merged) do
			kept.byId[new] = kept.byId[new] or {}
			table.insert(kept.byId[new], old)
		end
		for _, olds in pairs(kept.byId) do table.sort(olds) end
		self.mergedInto[kind] = kept
	end
	return kept.byId[id] or NONE
end

--- Saved progress under a merged book moves to the book it is part of now, or that book would lock
--- again in the Compendium.
function SpokenReadables:CarryMergedBooks(saved)
	for old, new in pairs(self:MergedIds("books")) do
		if saved[old] then saved[old], saved[new] = nil, true end
	end
end

--- Rename the merged ids in a voice pack's tables, or in the data a pack added to, so a pack built
--- before a merge plays its clip for the page as it is now and lists no second copy of it. What the
--- tables already have under the new id is kept.
function SpokenReadables:FoldMerged(tables)
	local merged = self:MergedIds("pages")
	if next(merged) == nil then return end
	for old, new in pairs(merged) do
		if tables.pages[old] and tables.pages[new] == nil then
			for _, id in ipairs(self:MergedInto("pages", new)) do
				tables.pages[new] = tables.pages[new] or tables.pages[id]
			end
		end
		tables.pages[old] = nil
		if tables.places then tables.places[old] = nil end
	end
	local function Rename(byChecksum)
		for checksum, id in pairs(byChecksum) do byChecksum[checksum] = merged[id] or id end
	end
	for _, index in ipairs({ tables.index or NONE, tables.extraIndex or NONE }) do
		for _, byNumber in pairs(index) do
			for _, byChecksum in pairs(byNumber) do Rename(byChecksum) end
		end
	end
	if tables.loose then Rename(tables.loose) end
	if tables.extraLoose then Rename(tables.extraLoose) end
	for bookId, book in pairs(tables.books or NONE) do
		local pages, folded = {}, false
		for _, id in ipairs(book.pages or NONE) do
			if merged[id] then folded = true else table.insert(pages, id) end
		end
		if folded then
			book.pages = pages
			if #pages == 0 then tables.books[bookId] = nil end
		end
	end
end

--- A voice pack added to the data: what was built from it is built again.
function SpokenReadables:OnContentAdded()
	local data = self:Data()
	if data then
		self:FoldMerged(data)
		local places = _G.SpokenReadablesBookInfo and SpokenReadablesBookInfo.books or NONE
		local merged = self:MergedIds("books")
		for old in pairs(merged) do places[old] = nil end
		for _, owned in pairs(data.owners or NONE) do
			for id, book in pairs(owned) do owned[id] = merged[book] or book end
		end
	end
	self.tokenPages, self.itemForBook = nil, nil
	if self.ForgetCompendiumIndex then self:ForgetCompendiumIndex() end
end

--- The id of the book titled `title` (case and outer spaces aside) in the corpus or a pack of the
--- client's language, for another addon's library (Spoken:FindBook). Where several share the
--- title, the one whose first page is `firstPage`; else the lowest id, numbers before minted ids.
function SpokenReadables:FindBook(title, firstPage)
	local function Key(s) return (s:lower():gsub("^%s+", ""):gsub("%s+$", "")) end
	local want = Key(title)

	local sums = {}
	if firstPage and firstPage ~= "" then
		for _, sum in pairs(self:ChecksumsOf(firstPage)) do sums[sum] = true end
	end

	local scores = {}
	local function Consider(book, score)
		if book ~= nil and (scores[book] or -1) < score then scores[book] = score end
	end
	-- A title's first pages, keyed by checksum: the shape of Books.lua's index and a pack's.
	local function Walk(index)
		if type(index) ~= "table" then return end
		for t, byNumber in pairs(index) do
			if type(t) == "string" and type(byNumber) == "table" and type(byNumber[1]) == "table" and Key(t) == want then
				for checksum, pageId in pairs(byNumber[1]) do
					Consider(self:PlaceOf(pageId), sums[checksum] and 1 or 0)
				end
			end
		end
	end

	local data = self:Data()
	if data then
		for id, book in pairs(data.books or {}) do
			if type(book) == "table" and type(book.title) == "string" and Key(book.title) == want then Consider(id, 0) end
		end
		Walk(data.index)
	end
	-- A client in another language shows its own titles, which only its pack's index has.
	local client = self:GetClientLanguage()
	for _, pack in ipairs(self:GetAudioPacks()) do
		if self:PackLanguage(pack) == client then
			Walk(pack.index)
			Walk(pack.extraIndex)
		end
	end

	-- `<` between a number and a string raises.
	local function Before(a, b)
		if type(a) ~= type(b) then return type(a) == "number" end
		return a < b
	end
	local best
	for book, score in pairs(scores) do
		if not best or score > scores[best] or (score == scores[best] and Before(book, best)) then best = book end
	end
	return best
end

--- Where two items own one book the lowest id wins, so its icon does not change with `pairs`
--- order between reloads.
function SpokenReadables:ItemForBook(bookID)
	if not self.itemForBook then
		self.itemForBook = {}
		local data = self:Data()
		for itemID, owner in pairs(data and data.owners and data.owners.item or {}) do
			local held = self.itemForBook[owner]
			if held == nil or itemID < held then self.itemForBook[owner] = itemID end
		end
	end
	return self.itemForBook[bookID]
end

--- Nil for a world object.
function SpokenReadables:ItemIcon(bookID)
	return Spoken:ItemIcon(self:ItemForBook(bookID))
end

--- Spoken's site, or nil when Spoken is not loaded: no page is read aloud without it, so there
--- is no report to send.
function SpokenReadables:SiteURL()
	return _G.Spoken and _G.Spoken.SITE_URL
end

--- The page to send a reader to when they want to complain about a page or its narration.
---
--- Built from the page id alone, and that is the whole reason the address has this shape:
--- the id is frozen -- `b:{pageTextID}` per docs/readables/AGENTS.md -- so the addon can build
--- the link from what it already has, with no per-page table to ship and nothing to escape.
--- The places landing page makes the same trade with its {mapID}/{slug} path.
function SpokenReadables:ReportURL(pageId, language)
	local key = type(pageId) == "number" and format("%d", pageId)
		or (type(pageId) == "string" and pageId:match("^n[%x%-]+$"))
	if not key or not self:SiteURL() then
		return nil
	end
	-- Filed under the language of the clip being reported.
	return _G.Spoken:ReportURL("readables", key, language)
end

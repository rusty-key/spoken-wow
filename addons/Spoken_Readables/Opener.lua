-- What the reader opened the book frame with: an item in the bags or an object in the world.
--
-- The client never says which page it shows, and ITEM_TEXT_BEGIN carries nothing. But the
-- click that opened the frame came a server round trip earlier, and the client does say what
-- that touched: the bag slot a used item sits in, the object a tooltip or the interact key is
-- on. Books.lua's `owners` turns that id into the book, which the page number then narrows to
-- the page. Reader.lua asks only once every checksum has missed.
--
-- Each source is a guess at what was clicked, and a stale one names the wrong book. So an id
-- is only a candidate: it is kept for a few seconds, the frame takes the ones still fresh when
-- it opens, and Reader.lua accepts a candidate only where its book has the page on screen.
--
-- An object the client's own "npc" unit names is no guess, so it alone is marked `certain`:
-- Contribute.lua sends no other object, as the site saves the id on the book.

local ADDON_NAME, SpokenReadables = ...

-- A value the game hands over as a secret, in an instance or in combat, reads as nil.
local NotSecret = Spoken and Spoken.NotSecret or function(value) return value end

-- How long a use or a hover still counts as the click that opened the frame, in seconds.
local FRESH = 10

--- The entry id inside a game object's GUID ("GameObject-0-1-2-3-<entry>-<spawn>"), or nil.
function SpokenReadables:ObjectEntryOf(guid)
	guid = NotSecret(guid)
	local entry = type(guid) == "string" and string.match(guid, "^GameObject%-%d+%-%d+%-%d+%-%d+%-(%d+)%-")
	return entry and tonumber(entry) or nil
end

--- The item id behind an Item GUID, when this client exposes the API for it. Forever has this
--- on the unit that opened a note; older Classic clients do not, so the bag-use candidate below
--- remains the fallback there.
function SpokenReadables:ItemIDOfGUID(guid)
	guid = NotSecret(guid)
	if type(guid) ~= "string" or not string.match(guid, "^Item%-") then
		return nil
	end

	local getID = _G.C_Item and C_Item.GetItemIDByGUID or _G.GetItemIDByGUID
	if not getID then
		return nil
	end
	local ok, itemID = pcall(getID, guid)
	itemID = ok and NotSecret(itemID) or nil
	return type(itemID) == "number" and itemID or nil
end

--- Something the reader used or pointed at, which may be what opens the next book.
function SpokenReadables:NoteOpener(kind, id)
	id = NotSecret(id)
	if type(id) ~= "number" then
		return
	end
	self.openers = self.openers or {}
	self.openers[kind] = { kind = kind, id = id, at = GetTime() }
end

--- The interact key's object: a candidate for as long as it stays the target, however long ago
--- it was picked, because pressing the key is what opens it.
function SpokenReadables:NoteSoftInteract(guid)
	local entry = self:ObjectEntryOf(guid)
	self.softObject = entry and { kind = "object", id = entry } or nil
end

--- The frame is opening. Takes the candidates for this book, most recent first, and clears
--- them: the page turns that follow are this book's, and the next book has its own click.
function SpokenReadables:OnTextBegin()
	local now = GetTime()
	local fresh = {}
	for _, opener in pairs(self.openers or {}) do
		if now - opener.at <= FRESH then
			fresh[#fresh + 1] = opener
		end
	end
	table.sort(fresh, function(a, b) return a.at > b.at end)
	if self.softObject then
		fresh[#fresh + 1] = self.softObject
	end
	-- Forever can expose a note's item through the unit that opened it, even when no bag-use
	-- hook ran. Keep this alongside the older bag-use candidate, without duplicating it.
	local guid = UnitGUID and UnitGUID("npc")
	local itemID = self:ItemIDOfGUID(guid)
	-- By the GUID, not the id: Era names the letter but gives no item id for it.
	local shown = NotSecret(guid)
	if type(shown) == "string" and string.find(shown, "^Item%-") then
		self.unitNamesItems = true
	end
	if itemID then
		local already = false
		for _, opener in ipairs(fresh) do
			if opener.kind == "item" and opener.id == itemID then
				already = true
				break
			end
		end
		if not already then
			table.insert(fresh, 1, { kind = "item", id = itemID, at = now })
		end
	end
	local entry = self:ObjectEntryOf(guid)
	if entry then
		-- A client whose unit has named an item moves it with every text that opens, so the object is
		-- no leftover. A used item is: its own text can open before the bag hook runs.
		if self.unitNamesItems then
			for i = #fresh, 1, -1 do
				if fresh[i].kind == "item" then
					table.remove(fresh, i)
				end
			end
		end
		table.insert(fresh, 1, { kind = "object", id = entry, at = now, certain = true })
	end
	self.openers = nil
	self.openedBy = fresh
end

--- The book frame closed: what opened it no longer names anything on screen.
function SpokenReadables:OnOpenerClosed()
	self.openedBy = nil
end

--- Listen for the clicks that open a book. Each is guarded, because a client without the
--- API still reads books by checksum and title.
function SpokenReadables:SetupOpeners()
	if self.openersSetUp then
		return
	end
	self.openersSetUp = true

	-- Right-clicking an item in the bags.
	local container = _G.C_Container
	if container and container.UseContainerItem and container.GetContainerItemID then
		hooksecurefunc(container, "UseContainerItem", function(bag, slot)
			-- Food or a potion used just before a plaque is clicked would hide what was clicked.
			local info = container.GetContainerItemInfo and container.GetContainerItemInfo(bag, slot)
			if info and NotSecret(info.isReadable) == false then
				return
			end
			self:NoteOpener("item", container.GetContainerItemID(bag, slot))
		end)
	end

	-- Hovering an object in the world, which is where the mouse is when it is clicked.
	local processor = _G.TooltipDataProcessor
	local object = _G.Enum and Enum.TooltipDataType and Enum.TooltipDataType.Object
	if processor and processor.AddTooltipPostCall and object then
		processor.AddTooltipPostCall(object, function(_, data)
			self:NoteOpener("object", self:ObjectEntryOf(data and data.guid))
		end)
	end

	-- The interact key's target. pcall, because a client without soft targeting refuses an
	-- event it does not know.
	if self.eventFrame then
		pcall(self.eventFrame.RegisterEvent, self.eventFrame, "PLAYER_SOFT_INTERACT_CHANGED")
	end
end

-- SpokenPlaces -- narrate an area when the player discovers it.
--
-- The trigger is the game's own discovery, the moment it prints "Discovered
-- Durotar". Nothing else comes close:
--
--   * Zone-change events do not fire for it. A new orc stands in Valley of Trials,
--     which is a subzone of Durotar, so GetBestMapForUnit already answers "Durotar"
--     from the first second. Walking out into open Durotar changes no map ID.
--   * Tracking first visits ourselves means deciding when a visit starts, and any
--     answer to that is a guess. The client already knows, exactly, and remembers
--     per character across sessions for free.
--
-- The game fires a discovery once and never again, which is precisely the
-- semantics this feature wanted.
--
-- The cost of leaning on it is that a character who explored Azeroth before
-- installing Places already spent every discovery it will ever get, and so is
-- narrated nothing at all. The `autoplayExplored` option answers that by keeping
-- the record here instead -- see "Per-character record" below -- and narrating on
-- zone change rather than on discovery. It is off by default. On a fresh character a
-- zone change and its discovery name the same place, which the queue takes once; the
-- one difference is at login, where the starting zone is read after the greeting
-- rather than when the character walks out into it, and its discovery then reads
-- nothing.

local ADDON_NAME, SpokenPlaces = ...

-- A value the game hands over as a secret, in an instance or in combat, reads as nil.
local NotSecret = Spoken and Spoken.NotSecret or function(value) return value end

-- The queue itself is the Spoken player's, shared with every other route to a clip
-- and with every other Spoken addon. This file decides what deserves narrating and
-- hands it over; the depth cap, the dedup and the retry after combat are the
-- player's business, configured on this addon's source in Audio.lua.

--------------------------------------------------------------------------------
-- Reading the client's own discovery messages
--------------------------------------------------------------------------------
--
-- ERR_ZONE_EXPLORED_XP is "Discovered %s: %d experience gained." and
-- ERR_ZONE_EXPLORED is "Discovered %s." -- but only in English. Building the
-- patterns from the globals the running client defines makes this work in every
-- locale without shipping a translation table, and makes a Blizzard rewording a
-- non-event.

local patterns = nil

-- How many of the two message forms this client actually defines. Reported by /spp,
-- so "the feature cannot work here" is distinguishable from "nothing has been
-- discovered yet" without another character.
local formCount = 0

-- Two patterns per message form. The anchored one is exact; the loose one matches
-- the same text sitting inside a longer line, which is what happens if the client
-- ever prefixes or colours the message. Anchoring alone would reject that
-- silently, and every test of this feature costs a fresh character to run.
local function BuildPatterns(globalString)
	if type(globalString) ~= "string" or globalString == "" then
		return nil, nil
	end
	-- Escape the Lua pattern magic characters first, so the literal parts of the
	-- message match themselves, then reopen the format specifiers as captures.
	local escaped = globalString:gsub("([%^%$%(%)%%%.%[%]%*%+%-%?])", "%%%1")
	escaped = escaped:gsub("%%%%d", "%%d+")

	-- Greedy inside anchors, since the whole line is the message. Non-greedy when
	-- loose, so a trailing sentence is not swallowed into the area name.
	local anchored = "^" .. escaped:gsub("%%%%s", "(.+)") .. "$"
	local loose = escaped:gsub("%%%%s", "(.-)")
	return anchored, loose
end

local function DiscoveryPatterns()
	if patterns then
		return patterns
	end
	patterns = {}

	-- Every anchored form before any loose one: an exact match on the plain message
	-- is better evidence than a loose match on the experience one.
	local anchoredSet, looseSet = {}, {}
	-- The XP form first within each set: it is the more specific of the two, and at
	-- max level the client falls back to the plain form.
	for _, name in ipairs({ "ERR_ZONE_EXPLORED_XP", "ERR_ZONE_EXPLORED" }) do
		local anchored, loose = BuildPatterns(_G[name])
		if anchored then
			table.insert(anchoredSet, anchored)
			table.insert(looseSet, loose)
		end
	end
	formCount = #anchoredSet

	for _, pattern in ipairs(anchoredSet) do
		table.insert(patterns, pattern)
	end
	for _, pattern in ipairs(looseSet) do
		table.insert(patterns, pattern)
	end
	return patterns
end

local function AreaFromMessage(message)
	if type(message) ~= "string" then
		return nil
	end
	for _, pattern in ipairs(DiscoveryPatterns()) do
		local area = message:match(pattern)
		if area then
			return area
		end
	end
	return nil
end

--------------------------------------------------------------------------------
-- Queue
--------------------------------------------------------------------------------

-- Whether an intro cinematic or a movie is up. InCinematic as well as the frame: it is
-- already true while CINEMATIC_START is being delivered, when CinematicFrame may not
-- have shown itself yet.
local function CinematicUp()
	return (InCinematic and InCinematic())
		or (CinematicFrame and CinematicFrame:IsShown())
		or (MovieFrame and MovieFrame:IsShown())
		or false
end

function SpokenPlaces:IsPlayerDead()
	return UnitIsDeadOrGhost("player") and true or false
end

-- Why a queued clip may not start yet. Registered onto the queue at setup, and
-- consulted every time it tries to advance.
--
-- Combat is worth waiting out rather than skipping: a clip starting mid-pull
-- competes with everything the player actually needs to hear. The queue holds
-- rather than drops, and retries once the pull or the movie ends.
--
-- The item is inspected, not just the moment, because none of this applies to a
-- player who pressed Play: clicking Play mid-pull means now. Only what this file
-- queued waits.
local function HoldReason(item)
	if not item.autoplay then
		return nil
	end
	if not SpokenPlaces:Get("autoplay") or not SpokenPlaces:IsVoiceEnabled() then
		return SpokenPlaces.L.QUEUE_HELD_OFF
	end
	if SpokenPlaces:Get("autoplayStopInCombat") and UnitAffectingCombat("player") then
		return SpokenPlaces.L.QUEUE_HELD_COMBAT
	end
	-- A starting-zone cinematic is the one moment a new character is guaranteed to
	-- be discovering things, so narrating over it is the likeliest collision there
	-- is.
	if CinematicUp() then
		return SpokenPlaces.L.QUEUE_HELD_CINEMATIC
	end
	return nil
end

-- A continent is never autoplayed.
--
-- "Eastern Kingdoms" and "Kalimdor" are lore in their own right and the map panel and
-- /spp play will read them on request, but they are not somewhere a character arrives:
-- every player who ever logs in is standing on one, so autoplaying them means every new
-- character is greeted with the history of a landmass rather than with the valley it
-- woke up in. They reach the queue by accident anyway -- GetLoreWithFallback climbs the
-- parent chain, so any map without lore of its own eventually resolves to its continent,
-- and a player's map resolves to exactly that for the first moments after login.
--
-- Guarded here rather than at each caller because all three autoplay routes -- the login
-- greeting, a discovery, and the already-explored sweep -- share this queue and all three
-- resolve their map the same way.
local CONTINENT_MAP_TYPE = (Enum and Enum.UIMapType and Enum.UIMapType.Continent) or 2

local function IsAutoplayableMap(mapID)
	if not mapID then
		return false
	end
	local info = C_Map.GetMapInfo(mapID)
	-- An unknown map type is allowed through: this is a filter against three specific
	-- maps, and refusing everything it cannot classify would silence the feature on a
	-- client whose map table this addon has not seen.
	if not info or not info.mapType then
		return true
	end
	return info.mapType > CONTINENT_MAP_TYPE
end

-- Returns whether the entry was queued, which the login greeting needs: a greeting that
-- resolved nothing must not count as having greeted.
local function Enqueue(mapID, areaKey)
	-- A ghost's run back to the corpse discovers nothing.
	if SpokenPlaces:IsPlayerDead() then
		return false
	end

	-- Skip flyover lore so it cannot queue up for landing.
	if (UnitOnTaxi and UnitOnTaxi("player")) or (IsFlying and IsFlying()) then
		return false
	end

	-- A subzone of a continent is not a thing, so the guard applies to the zone-level
	-- entries only -- but those are the ones that carry the continent lore.
	if not areaKey and not IsAutoplayableMap(mapID) then
		if SpokenPlaces:Get("debug") then
			SpokenPlaces:Print("autoplay: %s is a continent -- not queued", tostring(SpokenPlaces:GetMapName(mapID)))
		end
		return false
	end

	-- An entry the installed pack cannot narrate never enters the queue. PlayLore
	-- would refuse it anyway, but silently queueing it would spend one of three slots
	-- on nothing and make the Next button count clips that will not play.
	if not SpokenPlaces:HasAudio(mapID, areaKey) then
		if SpokenPlaces:Get("debug") then
			SpokenPlaces:Print("autoplay: no clip for %s/%s -- not queued", tostring(mapID), tostring(areaKey))
		end
		return false
	end

	local item = SpokenPlaces:NewLoreSound(mapID, areaKey)
	if not item then
		return false
	end

	-- Marks this as something the player did not ask for, which is what the hold
	-- above keys on and what keeps a background failure from printing.
	item.autoplay = true

	-- The queue refuses a duplicate of its own accord: the login greeting and a
	-- real discovery message can name the same area, and an area on a zone border
	-- can be announced twice. Narrating it twice in a row is worse than missing it.
	-- A clip already speaking or waiting counts as queued, so a caller that needs the
	-- area read is not told it was not.
	if SpokenPlaces:EnqueueLore(item) then
		return true
	end
	for _, queued in ipairs(Spoken:GetQueue()) do
		if queued.key == item.key then
			return true
		end
	end
	return false
end

--------------------------------------------------------------------------------
-- Per-character record
--------------------------------------------------------------------------------
--
-- What this character has already been narrated. `autoplayExplored`, a discovery
-- with it on, and a dungeon's story read it; everything writes it, because an area
-- heard from the map panel is still an area the player has heard.
--
-- Marking happens when playback starts rather than when an area is queued. The
-- queue holds three, so riding across an explored Stranglethorn drops most of what
-- it queues; marking on entry would spend those areas on silence and the player
-- would never get them back. Marking on playback leaves them eligible, at the price
-- of a place passed through weeks ago narrating late.

local function CharDB()
	if type(SpokenPlacesCharacter) ~= "table" then
		SpokenPlacesCharacter = {}
	end
	return SpokenPlacesCharacter
end

-- String keys throughout, including for zones, so the two kinds cannot collide and
-- the saved variable reads the same way for both.
local function HeardKey(mapID, areaKey)
	if areaKey then
		return mapID .. "/" .. areaKey
	end
	return tostring(mapID)
end

local function HeardSet()
	return SpokenPlaces:HistorySet("heard")
end

-- The wall clock, not GetTime(): a wait can be a month, and GetTime() restarts from zero with the
-- client. A day at the least: a shorter wait repeats the stories to a player riding back and forth.
SpokenPlaces.EVERY_VISIT_GAPS = { 24 * 3600, 7 * 24 * 3600, 30 * 24 * 3600 }
local DEFAULT_GAP = SpokenPlaces.EVERY_VISIT_GAPS[1]
local OFFERED_GAP = {}
for _, gap in ipairs(SpokenPlaces.EVERY_VISIT_GAPS) do
	OFFERED_GAP[gap] = true
end

-- os.time under the luajit tests, which have no time().
local function Now()
	return (time or os.time)()
end

function SpokenPlaces:EveryVisitGap()
	local chosen = self:Get("autoplayEveryVisitGap")
	return OFFERED_GAP[chosen] and chosen or DEFAULT_GAP
end

local function ReadAtSet()
	return SpokenPlaces:HistorySet("readAt")
end

function SpokenPlaces:ReadRecently(mapID, areaKey)
	local at = mapID and ReadAtSet()[HeardKey(mapID, areaKey)]
	if type(at) ~= "number" then
		return false
	end
	local now = Now()
	-- A time ahead of now is the clock set back: counting it as recent would silence the place.
	return now >= at and now - at < SpokenPlaces:EveryVisitGap()
end

local function ReadsKnownPlaces()
	return SpokenPlaces:Get("autoplayExplored") or SpokenPlaces:Get("autoplayEveryVisit")
end

local function Due(mapID, areaKey)
	if SpokenPlaces:Get("autoplayEveryVisit") then
		return not SpokenPlaces:ReadRecently(mapID, areaKey)
	end
	return not SpokenPlaces:HasHeard(mapID, areaKey)
end

function SpokenPlaces:HasHeard(mapID, areaKey)
	if not mapID then
		return false
	end
	return HeardSet()[HeardKey(mapID, areaKey)] == true
end

-- Called by SpokenPlaces:PlayLore once a clip is confirmed started, whatever asked for
-- it. That is what keeps a discovery and a zone change landing together from
-- narrating the same area twice.
function SpokenPlaces:MarkHeard(mapID, areaKey)
	if not mapID then
		return
	end
	local key = HeardKey(mapID, areaKey)
	self:RememberHistory("heard", key, true)
	self:RememberHistory("readAt", key, Now())
end

function SpokenPlaces:HeardCount(zone)
	local count = 0
	for entry in pairs(HeardSet()) do
		if not zone or self:IsHeardIn(entry, zone) then count = count + 1 end
	end
	return count
end

--- The zone the player is in, or nil where there is none: at sea, or inside a dungeon.
function SpokenPlaces:CurrentZone()
	local _, mapID = self:GetLoreWithFallback(self:GetPlayerMapID())
	return IsAutoplayableMap(mapID) and mapID or nil
end

--------------------------------------------------------------------------------
-- Narrating what the client already considers explored
--------------------------------------------------------------------------------
--
-- Zone changes, not discoveries. Core dispatches these from ZONE_CHANGED,
-- ZONE_CHANGED_INDOORS and ZONE_CHANGED_NEW_AREA, which between them cover subzone
-- transitions as well as zone ones -- and unlike a discovery they fire every time,
-- which is exactly why the record above has to exist.

-- Whether the login greeting is settled. Until it is, nothing here reads the zone or a
-- subzone, whichever route asks: a zone change at login would otherwise queue the zone ahead
-- of the valley the greeting is still to queue. Set where the greeting settles.
local greetingSettled = false

local function SameName(areaName, zoneName)
	if areaName == zoneName then
		return true
	end
	-- Nil for a Korean, Chinese or Russian name, which has no Latin letters: two nils are not one place.
	local key = SpokenPlaces:NormaliseAreaKey(areaName)
	return key ~= nil and key == SpokenPlaces:NormaliseAreaKey(zoneName)
end

-- At login the client has no area names for the first seconds, and a blank subzone then says nothing
-- about where the player stands. Once they are in, the minimap names the zone on open ground.
local function NamesLoading()
	local subZone = SpokenPlaces:CurrentSubZone()
	return (not subZone or subZone == "") and GetMinimapZoneText ~= nil and NotSecret(GetMinimapZoneText()) == ""
end

-- Whether the player stands in the zone itself and not in one of its areas, with a story or
-- without. A city is districts from wall to wall: waiting for open ground would never read it.
local function OnOpenGround(mapID, subZone)
	if not subZone or subZone == "" or (SpokenPlaces.CityIn and SpokenPlaces.CityIn[mapID]) then
		return true
	end
	local zoneName = SpokenPlaces:GetMapName(mapID)
	return zoneName ~= nil and SameName(subZone, zoneName)
end

local function NarrateUnheard()
	if not greetingSettled or NamesLoading() then
		return
	end
	if not ReadsKnownPlaces() then
		return
	end
	if not SpokenPlaces:Get("autoplay") or not SpokenPlaces:IsVoiceEnabled() then
		return
	end

	local _, mapID = SpokenPlaces:GetLoreWithFallback(SpokenPlaces:GetPlayerMapID())
	if not mapID then
		return
	end

	local subZone = SpokenPlaces:CurrentSubZone()
	if OnOpenGround(mapID, subZone) and Due(mapID, nil) and SpokenPlaces:GetLore(mapID) then
		Enqueue(mapID, nil)
	end

	if not SpokenPlaces:Get("autoplaySubzones") then
		return
	end

	if not subZone or subZone == "" then
		return
	end

	local entry, key, storyMapID = SpokenPlaces:GetSubzoneLore(mapID, subZone)
	if entry and key and Due(storyMapID, key) then
		Enqueue(storyMapID, key)
	end
end

--------------------------------------------------------------------------------
-- Entering a dungeon or raid
--------------------------------------------------------------------------------
--
-- Inside an instance the client has no map for the player (no dungeon or raid map has a
-- UiMapAssignment row) and announces no discovery, so neither route above ever reaches one. The
-- instance's own map is asked instead, and Spoken's Data/Dungeons.lua names the area whose story
-- is its card. Once per character, by the heard record: an instance can be entered any number of
-- times, and its story may already have been read at an outdoor area of the same name. With Read
-- Each Place on a day, week or month, again on any entry once that wait has passed.

-- The stories { mapID, key } of a place the client never announces as discovered: the dungeon or
-- raid the player is in, an area that is a map of its own, which the client may not call an
-- instance, and a building named only by its rooms.
local function UnannouncedStories()
	local stories = {}
	if SpokenPlaces.RoomNames then
		local _, zone = SpokenPlaces:GetLoreWithFallback(SpokenPlaces:GetPlayerMapID())
		local rooms = zone and SpokenPlaces.RoomNames[zone]
		local building = rooms and rooms[SpokenPlaces:CurrentSubZone() or ""]
		if building then
			table.insert(stories, { zone, building })
		end
	end
	if not GetInstanceInfo then
		return stories
	end
	local map = NotSecret((select(8, GetInstanceInfo())))
	local inside, kind
	if IsInInstance then
		inside, kind = IsInInstance()
	end
	if inside and kind ~= "pvp" and kind ~= "arena" then
		local mapID, key = SpokenPlaces:InstanceStory(map)
		if mapID then
			table.insert(stories, { mapID, key })
		end
	end
	for _, story in ipairs(map and SpokenPlaces.OwnMaps and SpokenPlaces.OwnMaps[map] or {}) do
		table.insert(stories, story)
	end
	return stories
end

local function ReadUnannounced()
	local stories = UnannouncedStories()
	if not stories[1] then
		return
	end
	-- Found whatever the reading settings say: there, the card has no other way to count.
	for _, story in ipairs(stories) do
		if SpokenPlaces.MarkFound then
			SpokenPlaces:MarkFound(story[1], story[2])
		end
	end
	if not SpokenPlaces:Get("autoplay") or not SpokenPlaces:Get("autoplaySubzones") or not SpokenPlaces:IsVoiceEnabled() then
		return
	end
	-- One place, so having heard any of its stories is having heard it.
	for _, story in ipairs(stories) do
		if not Due(story[1], story[2]) then
			return
		end
	end
	local mapID, key = stories[1][1], stories[1][2]
	local entry = SpokenPlaces.Subzones[mapID] and SpokenPlaces.Subzones[mapID][key]
	if not entry or SpokenPlaces:IsPending(entry) then
		return
	end
	if SpokenPlaces:Get("debug") then
		SpokenPlaces:Print("entered -> %s/%s -- queued", tostring(mapID), key)
	end
	Enqueue(mapID, key)
end

--------------------------------------------------------------------------------
-- The one discovery that cannot be placed
--------------------------------------------------------------------------------
--
-- A new character's spawn area is announced while the player's map is still the
-- continent, so OnAreaDiscovered finds no lore for it. The greeting narrates it instead.
--
-- Its once-per-character flag is a saved variable, which a crash or a wiped WTF folder
-- loses. So it also needs level 1 in a starting area, or a character parked in Stormwind
-- is greeted with Stormwind.

local LOGIN_SEED_DELAY = 2

local STARTING_AREAS = {
	[1411] = "valley of trials", -- Durotar
	[1412] = "camp narache", -- Mulgore
	[1420] = "deathknell", -- Tirisfal Glades
	[1426] = "coldridge valley", -- Dun Morogh
	[1429] = "northshire valley", -- Elwynn Forest
	[1438] = "shadowglen", -- Teldrassil
}

-- A brand-new character is the worst case for asking the client where it is: the world
-- is still loading, the intro cinematic is up, and GetBestMapForUnit answers with the
-- continent -- which is how a dwarf who should hear Coldridge Valley was greeted with
-- the history of the Eastern Kingdoms instead. So the greeting retries rather than
-- spending its one turn on whatever the first answer happened to be.
local LOGIN_SEED_ATTEMPTS = 8

-- Whether the greeting is settled: it queued something, or there is nothing it will ever
-- queue. False means "ask again shortly".
local function SeedLoginArea(attempt)
	local db = CharDB()
	local debugOn = SpokenPlaces:Get("debug")

	if db.greeted then
		return true
	end

	if (UnitLevel("player") or 1) > 1 then
		if debugOn then
			SpokenPlaces:Print("greeting: level %d -- not a new character", UnitLevel("player"))
		end
		return true
	end
	if not SpokenPlaces:Get("autoplay") or not SpokenPlaces:IsVoiceEnabled() then
		-- Deliberately without setting the flag, so turning autoplay on later still
		-- greets on the next login rather than having silently used up its turn.
		if debugOn then
			SpokenPlaces:Print("greeting: autoplay %s, voice %s -- nothing to do",
				SpokenPlaces:Get("autoplay") and "on" or "off",
				SpokenPlaces:IsVoiceEnabled() and "on" or "off")
		end
		return true
	end

	-- Every step of the resolution, because a greeting that says nothing is
	-- indistinguishable from a greeting that never ran -- and reproducing either costs a
	-- fresh character.
	local playerMap = SpokenPlaces:GetPlayerMapID()
	local _, mapID = SpokenPlaces:GetLoreWithFallback(playerMap)
	local subZone = SpokenPlaces:CurrentSubZone()
	if debugOn then
		SpokenPlaces:Print("greeting %d: player map %s (%s), resolved %s (%s), subzone \"%s\"",
			attempt or 0, tostring(playerMap), tostring(SpokenPlaces:GetMapName(playerMap)),
			tostring(mapID), tostring(mapID and SpokenPlaces:GetMapName(mapID)),
			tostring(subZone))
	end
	-- The continent: the map has not settled, so ask again.
	if not mapID or not IsAutoplayableMap(mapID) then
		return false
	end
	if not STARTING_AREAS[mapID] then
		if debugOn then
			SpokenPlaces:Print("greeting: map %s is not a starting zone -- not a new character", tostring(mapID))
		end
		return true
	end
	-- The subzone not filled in yet: ask again.
	if not subZone or subZone == "" then
		return false
	end

	local entry, key, storyMapID = SpokenPlaces:GetSubzoneLore(mapID, subZone)
	if key ~= STARTING_AREAS[mapID] then
		if debugOn then
			SpokenPlaces:Print("greeting: \"%s\" is not a starting area -- not a new character", subZone)
		end
		return true
	end

	-- The valley's own story or none: the zone is read when the character walks out into it. The
	-- flag stays unset, so turning smaller areas on later still greets.
	if not SpokenPlaces:Get("autoplaySubzones") or not entry then
		return true
	end
	if (SpokenPlaces:SharesHistory() and not Due(storyMapID, key)) or Enqueue(storyMapID, key) then
		db.greeted = true
		return true
	end

	-- Nothing queued: no clip installed. Worth another look, and the flag stays unset so a
	-- later login still greets if this one never resolves.
	if debugOn then
		SpokenPlaces:Print("greeting %d: nothing queued for map %s -- retrying", attempt or 0, tostring(mapID))
	end
	return false
end

function SpokenPlaces:ForgetAutoplayHistory(zone)
	self:ForgetHeardHistory(zone)
	-- The greeting reads a starting zone's valley, so another zone leaves it alone.
	if not zone or STARTING_AREAS[zone] then CharDB().greeted = nil end
end

--------------------------------------------------------------------------------
-- Discovery handling
--------------------------------------------------------------------------------

-- With Read Each Place on anything but Only When Discovered, the zone change that comes with a
-- discovery reads the place too, so one read moments ago is not read twice.
local function HeardAlready(mapID, key, areaName)
	if (not ReadsKnownPlaces() and not SpokenPlaces:SharesHistory()) or Due(mapID, key) then
		return false
	end
	if SpokenPlaces:Get("debug") then
		SpokenPlaces:Print('discovered "%s" -- heard already', areaName)
	end
	return true
end

-- Discovering the area that shares the zone's name -- stepping out of Valley of
-- Trials into open Durotar -- is what "discovered a zone" means. Everything else
-- the client announces is a subzone.
local function IsZoneDiscovery(areaName, mapID)
	local zoneName = SpokenPlaces:GetMapName(mapID)
	if not zoneName then
		return false
	end
	return SameName(areaName, zoneName)
end

function SpokenPlaces:OnAreaDiscovered(areaName)
	if not areaName or areaName == "" then
		return
	end

	local debugOn = self:Get("debug")

	if not self:Get("autoplay") or not self:IsVoiceEnabled() then
		if debugOn then
			self:Print('discovered "%s" -- autoplay off, ignoring', areaName)
		end
		return
	end

	local _, mapID = self:GetLoreWithFallback(self:GetPlayerMapID())
	if not mapID then
		return
	end

	if IsZoneDiscovery(areaName, mapID) then
		if self:GetLore(mapID) and not HeardAlready(mapID, nil, areaName) then
			if debugOn then
				self:Print('discovered zone "%s" -- queued', areaName)
			end
			Enqueue(mapID, nil)
		end
		return
	end

	if not self:Get("autoplaySubzones") then
		if debugOn then
			self:Print('discovered subzone "%s" -- subzone autoplay is off', areaName)
		end
		return
	end

	local entry, key, storyMapID = self:GetSubzoneLore(mapID, areaName)
	if entry and key then
		if not HeardAlready(storyMapID, key, areaName) then
			if debugOn then
				self:Print('discovered subzone "%s" -> key "%s" -- queued', areaName, key)
			end
			Enqueue(storyMapID, key)
		end
	elseif debugOn then
		self:Print('discovered subzone "%s" -> key "%s" -- no lore', areaName, tostring(key))
	end
end

--------------------------------------------------------------------------------
-- Setup
--------------------------------------------------------------------------------

-- Four events, because the message's route is not something to bet on. Its text
-- lives in a global named ERR_*, and ERR_ strings normally arrive on
-- UI_INFO_MESSAGE / UI_ERROR_MESSAGE; but exploration also awards experience,
-- which is CHAT_MSG_COMBAT_XP_GAIN territory, and plain system text is
-- CHAT_MSG_SYSTEM. Registering all four costs nothing -- anything that is not a
-- discovery fails the patterns -- and betting on one costs a play session.
local DISCOVERY_EVENTS = {
	"CHAT_MSG_SYSTEM",
	"CHAT_MSG_COMBAT_XP_GAIN",
	"UI_INFO_MESSAGE",
	"UI_ERROR_MESSAGE",
}

-- A cinematic or a fight can start after a clip has. The hold above is asked only
-- before a clip starts, and the login greeting fires two seconds after load -- before a
-- new character's intro, often enough -- so without these it narrates over the whole
-- thing. Combat is the same: a narration that began as the player rode into an area
-- would talk through the pull, or through a PvP fight.
local HOLD_EVENTS = {
	CINEMATIC_START = true,
	PLAY_MOVIE = true,
	PLAYER_REGEN_DISABLED = true,
}

-- Stops our clip if the hold now applies to it, keeping it queued to replay once the
-- cinematic or the fight ends. Asked twice: now, and a frame later, because MovieFrame
-- shows itself from its own PLAY_MOVIE handler and the order frames receive an event in
-- is not defined. InCinematic covers CINEMATIC_START on the first ask, and
-- UnitAffectingCombat PLAYER_REGEN_DISABLED.
local function RecheckHolds()
	local source = SpokenPlaces.source
	if source and source.RecheckGates then
		source:RecheckGates()
	end
end

local function OnHoldStart()
	RecheckHolds()
	C_Timer.After(0, RecheckHolds)
end

-- The payload is not in the same position across those events: CHAT_MSG_* put the
-- text first, while UI_*_MESSAGE put a numeric messageType first and the text
-- second. Rather than encode that per event, take whichever argument is a string.
-- A secret one yields nothing: indexing it from addon code raises a Lua error, and the
-- strings after it are sender and channel fields, not the message.
local function TextFrom(...)
	for i = 1, select("#", ...) do
		local value = select(i, ...)
		if type(value) == "string" then
			return NotSecret(value)
		end
	end
	return nil
end

function SpokenPlaces:SetupAutoplay()
	-- PLAYER_ENTERING_WORLD has already fired by the time modules finish loading.
	self:MergeHistory()
	local frame = CreateFrame("Frame")
	for _, event in ipairs(DISCOVERY_EVENTS) do
		frame:RegisterEvent(event)
	end
	for event in pairs(HOLD_EVENTS) do
		frame:RegisterEvent(event)
	end
	-- Every loading screen, an instance's included. Core's own frame stops listening after login.
	frame:RegisterEvent("PLAYER_ENTERING_WORLD")

	frame:SetScript("OnEvent", function(_, event, ...)
		if HOLD_EVENTS[event] then
			-- Off, a story already speaking plays through the fight. One not yet started still
			-- waits for combat to end (HoldReason).
			if event ~= "PLAYER_REGEN_DISABLED" or SpokenPlaces:Get("autoplayStopInCombat") then
				OnHoldStart()
			end
			return
		end
		if event == "PLAYER_ENTERING_WORLD" then
			ReadUnannounced()
			return
		end
		local message = TextFrom(...)
		local area = AreaFromMessage(message)
		if area then
			SpokenPlaces:OnAreaDiscovered(area)
		elseif message and SpokenPlaces:Get("debug") then
			-- Under debug only, and for every watched event rather than one of
			-- them. If a discovery ever stops being recognised, this is the line
			-- that shows which event carried it and what it actually said.
			SpokenPlaces:Print("|cff888888%s: %s|r", event, message)
		end
	end)

	-- The hold applies to this addon's clips only; the player asks the gate per clip.
	if self.source then
		self.source:AddGate(HoldReason)
	end
	self:OnZoneChanged(NarrateUnheard)
	self:OnZoneChanged(ReadUnannounced)
	self.autoplayFrame = frame

	-- Delayed because GetSubZoneText is not reliably populated the instant the
	-- world finishes loading, and repeated because on a new character the map is not
	-- either. The greeting queues as soon as it can; the hold above keeps it there
	-- until the intro ends, and the cinematic events stop it if the intro starts late.
	local attempts = 0
	local seed
	seed = function()
		-- An intro does not spend the greeting's attempts. The character is not standing
		-- in its valley while it plays -- on some clients the intro is somewhere else
		-- entirely, with a loading screen after it -- so every answer is wrong, and a
		-- player who watched it to the end arrived after the last attempt and was greeted
		-- by nothing. The attempts start counting once it is over.
		if CinematicUp() then
			C_Timer.After(LOGIN_SEED_DELAY, seed)
			return
		end
		attempts = attempts + 1
		local settled = SeedLoginArea(attempts)
		-- Logging in is not a zone change, so without this a player who logs out
		-- and back in somewhere unheard stands there in silence until they walk
		-- into the next subzone. Only once the greeting is settled, or out of tries,
		-- for this call and for every zone change after it: before, the zone would be
		-- read ahead of the valley still to be greeted. The greeting runs first and
		-- Enqueue refuses a duplicate, so the spawn area cannot end up queued by both.
		local retry = (not settled or NamesLoading()) and attempts < LOGIN_SEED_ATTEMPTS
		if retry then
			C_Timer.After(LOGIN_SEED_DELAY, seed)
		else
			greetingSettled = true
			NarrateUnheard()
		end
	end
	C_Timer.After(LOGIN_SEED_DELAY, seed)
	-- This runs inside the login's loading screen, which the frame above was too late to hear: a
	-- login or /reload inside an instance is read from here.
	C_Timer.After(LOGIN_SEED_DELAY, ReadUnannounced)
end

-- Reports whether the client defined the strings this feature is built on, so a
-- silent failure can be told apart from "nothing has been discovered yet".
function SpokenPlaces:DescribeAutoplay()
	DiscoveryPatterns()
	local found = formCount
	if found == 0 then
		self:Print("|cffff5555autoplay cannot work|r: this client defines neither "
			.. "ERR_ZONE_EXPLORED nor ERR_ZONE_EXPLORED_XP")
		return
	end
	self:Print("autoplay %s, matching %d discovery message form(s); subzones %s",
		self:Get("autoplay") and "on" or "off", found,
		self:Get("autoplaySubzones") and "included" or "excluded")

	-- The count distinguishes "the option is doing nothing yet" from "everything
	-- around here is already marked", which otherwise sound identical: silence.
	if self:Get("autoplayExplored") then
		self:Print("already-explored areas included -- %d narrated on this character so far",
			self:HeardCount())
	end
	if self:Get("autoplayEveryVisit") then
		local days = self:EveryVisitGap() / (24 * 3600)
		self:Print("every visit -- a place is read again %d %s after it was last read",
			days, days == 1 and "day" or "days")
	end
end

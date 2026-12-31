local _, Stories = ...

-- The stories as this player keeps them: which they told and how far they are in the others, their
-- favorites, and the filters of the list. The account's, as a teller is a player and not a character.

local L = Stories.L
local C = SpokenCompendium

Stories.KINDS = { "local", "history", "legend" }
Stories.LENGTHS = { "short", "medium", "long" }

-- The races the stories are told about, by the client's ids for their names in its language.
local RACE_IDS = { human = 1, orc = 2, dwarf = 3, nightelf = 4, scourge = 5, tauren = 6, gnome = 7, troll = 8,
	goblin = 9, bloodelf = 10 }
local FACTIONS = { horde = "alliance", alliance = "horde" }

function Stories:InitSettings()
	SpokenStoriesSettings = SpokenStoriesSettings or {}
	local settings = SpokenStoriesSettings
	-- progress[story] is the frozen key of the next line to tell, or 0 once it is told: a place in the
	-- list of lines would move when a line is written in before it.
	for _, name in ipairs({ "progress", "told", "favorites", "hidden", "muted" }) do
		settings[name] = settings[name] or {}
	end
	self.chosen = settings.chosen and self:Story(settings.chosen) and settings.chosen or nil
end

function Stories:Settings()
	return SpokenStoriesSettings
end

--------------------------------------------------------------------------------
-- Told, favorites and how far
--------------------------------------------------------------------------------

function Stories:TimesTold(key)
	return self:Settings().told[key] or 0
end

function Stories:IsFavorite(key)
	return self:Settings().favorites[key] == true
end

function Stories:ToggleFavorite(key)
	local favorites = self:Settings().favorites
	favorites[key] = not favorites[key] or nil
	self:Changed()
end

--- The place of the next line to tell among `lines`; one past the last when the story is told.
function Stories:Place(key, lines)
	local saved = self:Settings().progress[key]
	if saved == 0 then return #lines + 1 end
	for at, line in ipairs(lines) do
		if line.key == saved then return at end
	end
	return 1
end

function Stories:SetPlace(key, lines, at)
	local line = lines[at]
	self:Settings().progress[key] = at > 1 and (line and line.key or 0) or nil
end

--------------------------------------------------------------------------------
-- The filters
--------------------------------------------------------------------------------

function Stories:MyFaction()
	local faction = string.lower(Spoken.NotSecret(UnitFactionGroup("player")) or "")
	return FACTIONS[faction] and faction or nil
end

function Stories:OtherFaction()
	return FACTIONS[self:MyFaction() or ""]
end

function Stories.FactionName(faction)
	return faction == "horde" and (_G.FACTION_HORDE or "Horde") or (_G.FACTION_ALLIANCE or "Alliance")
end

--- The player's race as the stories write it, "scourge" for the undead, and its name; nil where hidden.
function Stories:MyRace()
	local name, file = UnitRace("player")
	name, file = Spoken.NotSecret(name), Spoken.NotSecret(file)
	return file and string.lower(file) or nil, name
end

function Stories.RaceName(race)
	local info = C_CreatureInfo and C_CreatureInfo.GetRaceInfo and RACE_IDS[race] and C_CreatureInfo.GetRaceInfo(RACE_IDS[race])
	return info and info.raceName or race
end

function Stories:Passes(key)
	local story, settings = self:Story(key), self:Settings()
	if settings.hidden[story.kind] or settings.hidden[story.length] then return false end
	if not settings.otherFaction and story.teller == self:OtherFaction() then return false end
	local race = settings.myRace and self:MyRace()
	if not race then return true end
	for _, about in ipairs(story.races or {}) do
		if about == race then return true end
	end
	return false
end

--- The filter menu's checkboxes (SpokenCompendium.NewList's `checks`). Read as the tab is built, when
--- the game knows the player's race and faction.
function Stories:FilterChecks()
	local checks = {}
	local function Add(label, get, set, apart)
		table.insert(checks, { label = label, get = get, set = set, apart = apart })
	end
	for _, values in ipairs({ self.KINDS, self.LENGTHS }) do
		for i, value in ipairs(values) do
			Add(L["FILTER_" .. value], function() return not self:Settings().hidden[value] end,
				function(on) self:Settings().hidden[value] = not on or nil end, i == 1)
		end
	end
	local other = self:OtherFaction()
	if other then
		Add(L.FILTER_HIDE_FMT:format(self.FactionName(other)), function() return not self:Settings().otherFaction end,
			function(on) self:Settings().otherFaction = not on or nil end, true)
	end
	local race, name = self:MyRace()
	if race then
		Add(L.FILTER_RACE_FMT:format(name or race), function() return self:Settings().myRace end,
			function(on) self:Settings().myRace = on or nil end, not other)
	end
	return checks
end

--------------------------------------------------------------------------------
-- Where
--------------------------------------------------------------------------------

--- The zones the player is in, { [zone] = true }: a city's and the one around it. The second value is the
--- innermost. Empty where the game does not say.
function Stories:Here()
	local zone = C.PlayerZone(function(map) return C.CITY_IN[map] ~= nil or C.ContinentOf(map) ~= nil end)
	if not zone then return {} end
	return { [zone] = true, [C.CITY_IN[zone] or zone] = true }, zone
end

function Stories:About(key)
	local story, places = self:Story(key), {}
	for _, zone in ipairs(story.zones or {}) do table.insert(places, C.MapName(zone)) end
	return table.concat({ L["KIND_" .. story.kind], L["LENGTH_" .. story.length],
		#places > 0 and table.concat(places, ", ") or L.GROUP_ANYWHERE }, " " .. Spoken.SEPARATOR .. " ")
end

--- The player's name as chat has it. On Forever UnitName answers the first name and the surname apart.
function Stories.MyName()
	return Spoken.NotSecret(GetUnitName and GetUnitName("player") or UnitName("player")) or ""
end

--- A line as chat shows it: "Name says: ...", "Name pokes at the embers with a stick."
function Stories.ChatText(line, name)
	local chat = line.kind == "emote" and (_G.CHAT_EMOTE_GET or "%s ")
		or line.kind == "yell" and (_G.CHAT_YELL_GET or "%s yells: ") or (_G.CHAT_SAY_GET or "%s says: ")
	return chat:format(name) .. line.text
end

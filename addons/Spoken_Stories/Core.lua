local _, Stories = ...

-- Spoken Stories: lore stories a player tells line by line in /say. Each line is played in a voice
-- of the teller's race and sex, for the teller and for every player near who has Spoken.

local L = Stories.L

-- For the key binding (Bindings.xml).
_G.SpokenStoriesAddon = Stories

Stories.ICON = [[Interface\Icons\Spell_Fire_Fire]]

local BASE_LANGUAGE = "enUS"

-- The settings that let stories into a kind of instance, by the client's name for it. In any other (an
-- arena, a scenario) no story is told.
local INSTANCES = { party = "dungeons", raid = "raids", pvp = "battlegrounds" }

local function Data()
	return _G.SpokenStories or {}
end

--- The story's words in `language`: { title, teaser, parts }, or nil.
local function TextIn(key, language)
	local story = Data()[key]
	return story and story.text and story.text[language]
end

--- The story's words in Spoken's Text Language, else in English, with their language.
function Stories:Text(key)
	local language = Spoken:TextLanguage()
	local text = TextIn(key, language)
	if text then return text, language end
	return TextIn(key, BASE_LANGUAGE), BASE_LANGUAGE
end

function Stories:HasStories()
	return next(Data()) ~= nil
end

--- Every story's key, by title.
function Stories:Keys()
	local keys = {}
	for key in pairs(Data()) do
		if self:Text(key) then table.insert(keys, key) end
	end
	table.sort(keys, function(a, b)
		local at, bt = self:Text(a).title, self:Text(b).title
		if at == bt then return a < b end
		return at < bt
	end)
	return keys
end

--- The lines of `text` through all its parts: { key, part, kind, text, was, order, after }. `key` is the
--- frozen name of the line and its clips, whatever its place. `kind` is "say", "yell" or "emote". `order`
--- counts the spoken lines alone, as listeners follow those; an emote has `after`, the order of the
--- spoken line before it.
function Stories.Lines(text)
	local lines, order = {}, 0
	for part, chapter in ipairs(text.parts) do
		for _, row in ipairs(chapter.lines) do
			local kind = row.say and "say" or row.yell and "yell" or row.emote and "emote"
			if kind then
				local line = { key = row[1], part = part, kind = kind, text = row[kind], was = row.was }
				if kind == "emote" then
					line.after = order
				else
					order = order + 1
					line.order = order
				end
				table.insert(lines, line)
			end
		end
	end
	return lines
end

function Stories:Story(key)
	return Data()[key]
end

--- Every story in every language it has, as Match.Index reads them. A teller may tell in a language
--- other than the listener's.
function Stories:Tellings()
	local tellings = {}
	for key, story in pairs(Data()) do
		for language, text in pairs(story.text or {}) do
			local said, emotes = {}, {}
			for _, line in ipairs(self.Lines(text)) do
				if line.order then said[line.order] = line else table.insert(emotes, line) end
			end
			table.insert(tellings, { story = key, language = language, title = text.title, said = said, emotes = emotes })
		end
	end
	return tellings
end

-- A value the game hides counts as a yes: where the rule cannot be checked, no story is told.
local function Yes(value)
	local issecret = rawget(_G, "issecretvalue")
	if issecret and issecret(value) then return true end
	return value and true or false
end

--- Why no story is told or heard where the player is now, as a string's key, or nil. The game's
--- "resting" flag cannot stand for a city: every inn sets it too.
function Stories:Blocked()
	if Yes(UnitAffectingCombat("player")) then return "NOT_IN_COMBAT" end
	local inside, kind = IsInInstance()
	if Yes(inside) then
		local setting = INSTANCES[Spoken.NotSecret(kind) or ""]
		if setting and self:Settings()[setting] and Spoken:ReadsHere() then return nil end
		return "NOT_IN_INSTANCE"
	end
	if not Spoken.NotSecret(C_Map.GetBestMapForUnit("player")) then return "NOT_HERE" end
	local cities = SpokenCompendium.CITY_IN
	if SpokenCompendium.PlayerZone(function(map) return cities[map] ~= nil end) then return "NOT_IN_CITY" end
	return nil
end

--- The turns by the fire, made on first use so that login does not pay for reading every story.
function Stories:Turns()
	if not self.turns then
		self.turns = self.Session.New(self.Match.Index(self:Tellings()))
	end
	return self.turns
end

--- Whether Spoken reads, or is about to read, something other than a story.
function Stories:IsReadingElse()
	for _, queued in ipairs(Spoken:GetQueue()) do
		if queued.source ~= self.source then return true end
	end
	return false
end

-- Another player's story never delays what the player's own game reads. Gossip and the bosses' stories
-- are low too, and the queue alone would have them wait for it.
local function GiveWay(clip)
	if clip.source == Stories.source then return end
	local strangers = {}
	for _, queued in ipairs(Spoken:GetQueue()) do
		if queued.source == Stories.source and queued.priority == "low" then table.insert(strangers, queued) end
	end
	for _, queued in ipairs(strangers) do Stories.source:Remove(queued) end
end

--- With no pack installed, Spoken would tell the player to download one from a settings page this part
--- does not have. Asked once every addon has loaded, as a pack may load after this one.
function Stories:CountPacks()
	self.source.textOnly = #self:PackNames() == 0
end

function Stories:Setup()
	if self.source then return end
	self:InitSettings()
	self.source = Spoken:RegisterSource("stories", {
		title = L.COMPENDIUM_STORIES,
		addon = "Spoken_Stories",
		icon = self.ICON,
		about = L.PART_ABOUT,
		order = 5.25,
		-- A stopped queue must not gather a whole story for later.
		queueLimit = 1,
		packs = function() return Stories:PackNames() end,
	})
	Spoken:RegisterCallback("CLIP_QUEUED", GiveWay)
	Spoken:RegisterCallback("PART_SWITCHED", function(key, on)
		if key ~= "stories" then return end
		if not on then Stories:HideSmall() end
		SpokenCompendium:Relayout()
	end)
	Spoken.Minimap:AddEntry("stories", { id = "stories", text = L.MENU_STORIES, order = 1,
		onClick = function() Stories:Toggle() end })
	Spoken.Minimap:AddEntry("stories", { id = "settings", text = L.MENU_SETTINGS, order = 2,
		onClick = function() Stories.optionsPage.Open() end })
end

local _, Stories = ...

-- The voice of a story line: its clip in an installed SpokenStoriesAudio pack. The packs register
-- themselves at load (their Data/Sounds.lua):
--
--   SpokenStoriesAudioPacks[folder] = { version = 1, format = "ogg", language = "enUS",
--     stories = { [story] = { [line key] = { ["orc-male"] = { file, len, times } } } } }

local PACK_FORMAT = 1

local SEXES = { [2] = "male", [3] = "female" }

-- How fast a line with no recording is read, in words a second, and the least time it stays.
local READING_SPEED, LEAST_SECONDS = 2.5, 3
-- An emote is a beat between two lines, not a line to hear out.
local EMOTE_LEAST, EMOTE_MOST = 1.5, 4

--- The seconds a line stays that no recording times.
function Stories.ReadingTime(line)
	local _, words = line.text:gsub("%S+", "")
	local seconds = words / READING_SPEED
	if line.kind == "emote" then return math.max(EMOTE_LEAST, math.min(EMOTE_MOST, seconds)) end
	return math.max(LEAST_SECONDS, seconds)
end

--- The installed packs, best first: by bitrate, then by folder name, so two copies of one pack resolve
--- the same way every time. `language` narrows them, and puts the voices the player chose for it first.
function Stories:Packs(language)
	local packs, ranks = {}, {}
	for rank, voice in ipairs(language and Spoken:VoiceOrder(language) or {}) do ranks[voice] = rank end
	for folder, pack in pairs(_G.SpokenStoriesAudioPacks or {}) do
		if type(pack) == "table" and pack.version == PACK_FORMAT and (not language or pack.language == language) then
			table.insert(packs, { folder = folder, pack = pack,
				rank = ranks[Spoken:VoiceOf(folder, pack.language)] or math.huge })
		end
	end
	table.sort(packs, function(a, b)
		if a.rank ~= b.rank then return a.rank < b.rank end
		local ar, br = a.pack.bitrate or 0, b.pack.bitrate or 0
		if ar ~= br then return ar > br end
		return a.folder < b.folder
	end)
	return packs
end

function Stories:PackNames()
	local names = {}
	for _, entry in ipairs(self:Packs()) do table.insert(names, entry.folder) end
	return names
end

--- The voice of the player `guid`, "orc-male", or nil where the game does not say. The race is the
--- client's file name for it, the same in every language: the undead are "scourge".
function Stories:VoiceOf(guid)
	local _, _, _, race, sex = GetPlayerInfoByGUID(guid)
	race, sex = Spoken.NotSecret(race), Spoken.NotSecret(sex)
	if not race or race == "" or not SEXES[sex or 0] then return nil end
	return string.lower(race) .. "-" .. SEXES[sex]
end

-- Only a pack in the language of the words said: another one says others.
local function Recording(telling, line, voice)
	if not voice then return nil end
	for _, entry in ipairs(Stories:Packs(telling.language)) do
		local story = entry.pack.stories[telling.story]
		local clip = story and story[line.key] and story[line.key][voice]
		if clip then
			local extension = entry.pack.format == "ogg" and ".ogg" or ".mp3"
			return clip, "Interface\\AddOns\\" .. entry.folder .. "\\Sounds\\" .. clip.file .. extension
		end
	end
end

--- The line as Spoken plays it, told by `name` in `voice`; words alone where no pack has it, and for an
--- emote, whose words are shown as chat has them.
function Stories:Clip(telling, line, voice, name)
	local recording, path = Recording(telling, line, voice)
	return {
		key = "st:" .. telling.story .. ":" .. line.key,
		path = path,
		textOnly = not recording or nil,
		length = recording and recording.len or self.ReadingTime(line),
		language = telling.language,
		present = {
			header = name,
			label = telling.title,
			transcript = line.kind == "emote" and self.ChatText(line, name) or line.text,
			timings = recording and recording.times,
			font = Spoken:ClipFont(telling.language, self),
			portrait = { kind = "texture", texture = self.ICON },
		},
	}
end

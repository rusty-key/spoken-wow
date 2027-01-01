local _, Stories = ...

-- Whose turn it is to tell a story. Anyone can type or paste a story line, so every client decides for
-- itself what it plays, and the teller's own client follows the same rules. Pure functions: the time is
-- passed in, and nothing here asks the game.
local Session = {}
Session.__index = Session
Stories.Session = Session

-- Seconds of silence that end a teller's turn. At least REST: a teller who leaves out the closing emote
-- rests by waiting this out.
Session.SILENCE = 60
-- Seconds a teller waits after a story. Without it a story's last line, which ends the turn, could be
-- played again and again.
Session.REST = 60
-- Seconds before a listener hears the same line from the same teller again.
Session.REPEAT = 600
-- A message reaches two clients at slightly different moments. This many seconds too early is on time.
Session.EARLY = 2

function Session.New(index)
	return setmetatable({ index = index, rests = {}, heard = {}, opened = {} }, Session)
end

--- Whether the message is worth a look: the words of a story, or anything the player telling one says, as
--- their line may be worded otherwise. Cheap, as it is asked of every /say around the player.
function Session:Knows(now, guid, text)
	local floor = self:Floor(now)
	return (floor ~= nil and floor.guid == guid) or self.index[Stories.Match.Normalize(text)] ~= nil
end

--- The turn that is on: { guid, name, telling, order, at, quiet, ended }, or nil. `at` is when its last line
--- came, and `quiet` when the last clip ends.
function Session:Floor(now)
	local floor = self.floor
	if not floor then return nil end
	return now < floor.quiet + (floor.ended and 0 or self.SILENCE) and floor or nil
end

function Session:RestLeft(now, guid)
	return math.max(0, (self.rests[guid] or 0) - now)
end

local function Id(telling, line)
	return telling.story .. ":" .. line.key
end

--- Seconds until those who heard `guid` say the line `key` of `story` hear it again.
function Session:RepeatLeft(now, guid, story, key)
	local heard = self.heard[guid]
	return math.max(0, (heard and heard[story .. ":" .. key] or 0) - now)
end

--- The line of `guid` is played, and not again for a while.
function Session:Played(now, guid, telling, line)
	self.heard[guid] = self.heard[guid] or {}
	self.heard[guid][Id(telling, line)] = now + self.REPEAT
end

-- Whether `guid` began with `line` a while ago and told no more. A loop of one opening line would keep
-- everybody else silent.
function Session:Loops(now, guid, telling, line)
	local opened = self.opened[guid]
	return opened ~= nil and opened.id == Id(telling, line) and now < opened.over
end

--- `guid` is muted: whatever they were telling is over.
function Session:Drop(guid)
	if self.floor and self.floor.guid == guid then self.floor = nil end
end

--- A line came from the teller `guid`, `kind` "say" or "yell", `own` when that is the player. Returns its
--- telling and line when it is the story's next, and whether it is to stay silent, as one already heard;
--- else nil and, for the words of a story, why not: "floor", "order", "kind", "yell", "rest", "shared" or
--- "repeat". The player hears their own line again: they mean to. A yell carries across a zone, so it is
--- played only for those who heard its teller's story in /say, and only where the story yells.
---
--- Others' turns and rests are timed by when lines came, which is the same for everybody near. Clips are
--- not: a player with no pack reads a line faster than another hears it.
function Session:Hear(now, guid, name, text, kind, own)
	local words = Stories.Match.Normalize(text)
	local known = self.index[words]
	local floor = self:Floor(now)
	if floor and floor.ended then floor = nil end
	if known == nil and not (floor and floor.guid == guid) then return nil end
	if floor and floor.guid ~= guid then
		if now + self.EARLY < floor.at + self.SILENCE then return nil, "floor" end
		floor = nil
	end
	local telling, line
	if floor then
		telling, line = floor.telling, Stories.Match.Next(floor.telling, floor.order, words)
		if not line then return nil, known ~= nil and "order" or nil end
		if line.kind ~= kind then return nil, "kind" end
		self.opened[guid] = nil
	else
		if self:RestLeft(now, guid) > self.EARLY then return nil, "rest" end
		if kind == "yell" then return nil, "yell" end
		if not known then return nil, "shared" end
		if known.line.kind ~= kind then return nil, "kind" end
		telling, line = known.telling, known.line
	end
	local again = not own and self:RepeatLeft(now, guid, telling.story, line.key) > 0
	if not floor then
		if again or not own and self:Loops(now, guid, telling, line) then return nil, "repeat" end
		self.opened[guid] = { id = Id(telling, line), over = now + self.REPEAT }
	end
	self.floor = { guid = guid, name = name, telling = telling, order = line.order, at = now,
		quiet = math.max(now, self.floor and self.floor.quiet or now), shown = floor and floor.shown or {} }
	return telling, line, again
end

-- Whether the emote `line` comes next and was not shown yet.
local function Due(floor, line)
	return line.after >= floor.order and line.after <= floor.order + Stories.Match.MISSED and not floor.shown[line.key]
end

--- Whether those who follow the story `floor` tells would hear `line` of it now.
function Session.Follows(floor, line)
	if line.kind == "emote" then return Due(floor, line) end
	return line.order > floor.order and line.order <= Stories.Match.Reach(floor.order)
end

--- An emote came from `guid`. Returns its telling and line when it is the next thing in the story that
--- `guid` is telling. An emote never begins a story: anyone may poke at a fire.
function Session:See(now, guid, text)
	local floor, words = self:Floor(now), Stories.Match.Normalize(text)
	if not floor or floor.guid ~= guid then return nil end
	for _, line in ipairs(floor.telling.emotes) do
		if Due(floor, line) and Stories.Match.Normalize(line.text) == words then
			floor.shown[line.key] = true
			floor.at, floor.quiet = now, math.max(now, floor.quiet)
			return floor.telling, line
		end
	end
	return nil
end

--- The line just heard or seen takes `seconds`, after the clip before it. A story may end
--- with an emote, which listeners see only while the turn is on.
function Session:Speaks(seconds)
	local floor = self.floor
	floor.quiet = floor.quiet + seconds
	if floor.order == #floor.telling.said then
		local emotes = floor.telling.emotes
		local closing = emotes[#emotes]
		if closing and Due(floor, closing) then return end
		floor.ended = true
		self.rests[floor.guid] = floor.at + self.REST
	end
end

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
-- Two clients start one clip at slightly different moments. This much too early is still on time.
Session.OVERLAP = 2

function Session.New(index)
	return setmetatable({ index = index, rests = {}, heard = {} }, Session)
end

--- Whether the message is worth a look: the words of a story, or anything the player telling one says, as
--- their line may be worded otherwise. Cheap, as it is asked of every /say around the player.
function Session:Knows(now, guid, text)
	local floor = self:Floor(now)
	return (floor ~= nil and floor.guid == guid) or self.index[Stories.Match.Normalize(text)] ~= nil
end

--- The turn that is on: { guid, name, telling, order, quiet, ended }, or nil. `quiet` is when its last
--- clip ends. `early` seconds count as passed already.
function Session:Floor(now, early)
	local floor = self.floor
	if not floor then return nil end
	local over = floor.quiet + (floor.ended and 0 or self.SILENCE)
	return now + (early or 0) < over and floor or nil
end

function Session:RestLeft(now, guid)
	return math.max(0, (self.rests[guid] or 0) - now)
end

--- Seconds until those who heard `guid` say the line `key` of `story` hear it again.
function Session:RepeatLeft(now, guid, story, key)
	local heard = self.heard[guid]
	return math.max(0, (heard and heard[story .. ":" .. key] or 0) - now)
end

--- `guid` is muted: whatever they were telling is over.
function Session:Drop(guid)
	if self.floor and self.floor.guid == guid then self.floor = nil end
end

--- A line came from the teller `guid`, `kind` "say" or "yell", `own` when that is the player. Returns its
--- telling and line when it is to be played, else nil and, for the words of a story, why not: "floor",
--- "order", "kind", "yell", "rushed", "rest", "shared" or "repeat". The player hears their own line
--- again: they mean to. A yell carries across a zone, so it is played only for those who heard
--- its teller's story in /say, and only where the story yells.
function Session:Hear(now, guid, name, text, kind, own)
	local words = Stories.Match.Normalize(text)
	local known = self.index[words]
	local floor = self:Floor(now)
	if known == nil and not (floor and floor.guid == guid) then return nil end
	if floor and floor.guid ~= guid then
		if self:Floor(now, self.OVERLAP) then return nil, "floor" end
		floor = nil
	end
	local telling, line, quiet
	if floor then
		telling, line, quiet = floor.telling, Stories.Match.Next(floor.telling, floor.order, words), floor.quiet
		if not line then return nil, known ~= nil and "order" or nil end
		if line.kind ~= kind then return nil, "kind" end
		if now + self.OVERLAP < quiet then return nil, "rushed" end
	else
		if self:RestLeft(now, guid) > self.OVERLAP then return nil, "rest" end
		if kind == "yell" then return nil, "yell" end
		if not known then return nil, "shared" end
		if known.line.kind ~= kind then return nil, "kind" end
		telling, line, quiet = known.telling, known.line, self.floor and self.floor.quiet or now
	end
	-- Asked before the turn is taken, or a loop of one opening line would keep everybody else silent.
	if not own and self:RepeatLeft(now, guid, telling.story, line.key) > 0 then return nil, "repeat" end
	self.heard[guid] = self.heard[guid] or {}
	self.heard[guid][telling.story .. ":" .. line.key] = now + self.REPEAT
	self.floor = { guid = guid, name = name, telling = telling, order = line.order, quiet = math.max(now, quiet),
		shown = floor and floor.shown or {} }
	return telling, line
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
	if not floor or floor.guid ~= guid or now + self.OVERLAP < floor.quiet then return nil end
	for _, line in ipairs(floor.telling.emotes) do
		if Due(floor, line) and Stories.Match.Normalize(line.text) == words then
			floor.shown[line.key] = true
			floor.quiet = math.max(now, floor.quiet)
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
		self.rests[floor.guid] = floor.quiet + self.REST
	end
end

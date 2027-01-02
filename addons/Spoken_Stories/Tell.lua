local _, Stories = ...

-- Telling a story: where the teller is in it, whether the next line may be said now, and saying it. The
-- line is not played from here. It comes back from chat as any listener gets it (Listen.lua), so the
-- teller hears what the others hear.

local L = Stories.L

-- A line the game blocks raises no error, it only never comes back.
local ECHO_SECONDS = 2
-- The breath after a part, on top of its last line.
local PART_BREAK = 2
-- A second click on the story's last line must not start it over.
local GUARD = 1

local CHAT = { say = "SAY", yell = "YELL", emote = "EMOTE" }

function Stories:Choose(key)
	self.chosen, self.problem, self.late = key, nil, nil
	self:Settings().chosen = key
	self:Changed()
end

--- The chosen story's lines, and the place of the next one among them.
function Stories:Telling()
	local text = self.chosen and self:Text(self.chosen)
	if not text then return {}, 1 end
	local lines = self.Lines(text)
	return lines, self:Place(self.chosen, lines)
end

--- Back, Skip and Start Over: moves `step` lines without saying anything. The pause after the last line
--- stays, or Back and Tell in turn would fill /say as fast as the player clicks.
function Stories:Move(step)
	if self.sent then return end
	local lines, at = self:Telling()
	self:SetPlace(self.chosen, lines, math.max(1, math.min(#lines + 1, at + step)))
	self.problem, self.late = nil, nil
	self:Changed()
end

function Stories:StartOver()
	self:Move(-#self:Telling() - 1)
end

-- What Spoken is reading. A stopped queue reads nothing, and the lines told meanwhile wait in it.
local function Reading()
	return not Spoken:IsPaused() and Spoken:GetCurrent() or nil
end

-- Why the next line cannot be told now, or nil. Listeners would drop a line told against these rules, so
-- the button waits instead.
local function WhyNot(now, line)
	if Stories.sent then return L.WAIT_ECHO end
	local blocked = Stories:Blocked()
	if blocked then return L[blocked] end
	local turns, me = Stories:Turns(), Spoken.NotSecret(UnitGUID("player"))
	local floor = turns:Floor(now)
	if floor and floor.guid ~= me then return L.WAIT_FLOOR_FMT:format(floor.name) end
	if floor and now >= floor.quiet and floor.telling.story ~= Stories.chosen then
		return L.WAIT_OTHER_FMT:format(floor.telling.title)
	end
	-- The queue would play the line only after what is being read, long after it was said.
	local current = Reading()
	if current and current.source ~= Stories.source then return L.WAIT_BUSY end
	local rest = not current and turns:RestLeft(now, me) or 0
	if rest > 0 then return L.WAIT_REST_FMT:format(math.ceil(rest)) end
	if floor and now >= floor.quiet and not turns.Follows(floor, line) then return L.WAIT_ORDER end
	if not floor and line.kind == "yell" then return L.WAIT_YELL end
	return nil
end

local function Lingers(now)
	if Stories.pause and now < Stories.pause.to then return true end
	return Reading() ~= nil or Stories:Turns():Speaking(now)
end

-- A story told again too soon is silent for those who just heard it, and its teller would not know why.
local function Again(now, lines)
	for _, line in ipairs(lines) do
		if line.order then
			local left = Stories:Turns():RepeatLeft(now, Spoken.NotSecret(UnitGUID("player")) or "", Stories.chosen, line.key)
			return left > 0 and L.READY_REPEATED_FMT:format(math.ceil(left / 60)) or nil
		end
	end
end

--- What the Tell button shows: { ready, told, kind, hint, problem }. `kind` is the next line's.
function Stories:TellState(now)
	local lines, at = self:Telling()
	local line, last = lines[at], lines[at - 1]
	if not line then
		local guarded = self.sent or self.pause and now < self.pause.to
		return { ready = not guarded, told = true, hint = L.THANKS, problem = self.problem }
	end
	local begins = last ~= nil and last.part ~= line.part
	local why, lingers = WhyNot(now, line), Lingers(now)
	local hint = why
	if not hint and lingers then hint = begins and L.WAIT_PART or L.WAIT_LINE end
	if not hint and not last then hint = Again(now, lines) end
	if not hint then
		hint = not last and L.READY_FIRST or begins and L.READY_PART_FMT:format(line.part) or L.READY_NEXT
	end
	return { ready = not why and not lingers, told = false, kind = line.kind, hint = hint, problem = self.problem }
end

--- How much of the pause after the last line has passed, 0 to 1, or nil when there is none.
function Stories:PausePassed(now)
	local pause = self.pause
	if not pause or now >= pause.to then return nil end
	return (now - pause.from) / (pause.to - pause.from)
end

local function Send(text, kind)
	local send = C_ChatInfo and C_ChatInfo.SendChatMessage or SendChatMessage
	send(text, kind)
end

--- The Tell button and its key: says the next line. Only from a click or a key press, or the game refuses it.
function Stories:Tell()
	if not self.chosen or not self.source or not Spoken:IsPartOn("stories") then return end
	local state = self:TellState(GetTime())
	if not state.ready then return end
	if state.told then return self:StartOver() end
	local lines, at = self:Telling()
	local line = lines[at]
	local sent = { story = self.chosen, at = at, line = line, words = self.Match.Normalize(line.text),
		event = "CHAT_MSG_" .. CHAT[line.kind] }
	self.sent, self.late, self.problem = sent, nil, nil
	Send(line.text, CHAT[line.kind])
	C_Timer.After(ECHO_SECONDS, function()
		if self.sent ~= sent then return end
		-- Kept, as on a slow connection it may still come.
		self.sent, self.late, self.problem = nil, sent, L.TELL_BLOCKED
		self:Changed()
	end)
	self:Changed()
end

-- What Tell sent, if `text` is its words.
local function Returned(text)
	local sent = Stories.sent or Stories.late
	return sent and Stories.Match.Normalize(text) == sent.words and sent or nil
end

--- The telling and line Tell sent and `text` is, or nil.
function Stories:SentLine(text)
	local sent = Returned(text)
	if not sent then return nil end
	local words, language = self:Text(sent.story)
	return { story = sent.story, language = language, title = words.title }, sent.line
end

--- The player's own line came back from chat. The story moves on here and not on the click, so a line
--- the game blocked is still the next one. `played` is whether the listening rules let it through.
function Stories:CameBack(event, text, played)
	local sent = Returned(text)
	if not sent or event ~= sent.event then return end
	self.sent, self.late, self.problem = nil, nil, nil
	local now, lines = GetTime(), self.Lines((self:Text(sent.story)))
	local line, next = sent.line, lines[sent.at + 1]
	self:SetPlace(sent.story, lines, sent.at + 1)
	if line.kind ~= "emote" and not played and not self:Blocked() then self.problem = L.TELL_SILENT end
	local floor = line.kind ~= "emote" and played and self:Turns():Floor(now)
	local seconds = floor and floor.quiet - now or self.ReadingTime(line)
	if not next then
		local told = self:Settings().told
		told[sent.story] = (told[sent.story] or 0) + 1
		seconds = GUARD
	elseif next.part ~= line.part then
		seconds = seconds + PART_BREAK
	end
	self.pause = { from = now, to = now + seconds }
	self:Changed()
end

--- The chosen story, its place, what the button says or what the list holds changed: the tab is drawn
--- again while it is open, and so is the small window.
function Stories:Changed()
	if self.RefreshTab and SpokenCompendium:IsOpen("stories") then self:RefreshTab() end
	self:RefreshSmall()
end

setfenv(1, SpokenEnv)

-- Use the text captured with each queued clip, never the currently open dialog.
-- Recordings have durations, not word timestamps; the highlight is an estimate unless the clip
-- brings its own (present.timings).
Transcript = { elapsed = 0, manualScroll = false }

-- In a window, Stop's section is the text on screen: it starts with the first line shown.
SoundQueue:AddSectionFinder(function(clip)
    local self = Transcript
    local frame = self.frame
    -- The subtitle answers for its own pages.
    if Addon:DisplayStyle() == "subtitle" then return nil end
    if self.clip ~= clip or not self.lines or not frame then return nil end
    if not (frame.IsVisible and frame:IsVisible() or (not frame.IsVisible and frame:IsShown())) then return nil end
    -- A paragraph's gap is a row with no words; the text on screen starts below it, as Render draws it.
    local index = self.topTarget or 1
    while self.lines[index] and #self.lines[index] == 0 do index = index + 1 end
    local line = self.lines[index]
    local first = line and line[1]
    local length = tonumber(clip.length)
    if not first or not length or not self.totalWeight or self.totalWeight <= 0 then return nil end
    return first.start / self.totalWeight * length
end)

local GAP = 4
local EXPANDED_LINES = 8
local BUTTON_SIZE = 14
local HIGHLIGHT = "|cffffd100"
Transcript.HIGHLIGHT = HIGHLIGHT
local UTF8_CHAR = "[%z\1-\127\194-\244][\128-\191]*"
local function Clamp(value, low, high)
    return math.max(low, math.min(high, value))
end
local function Config()
    return Addon:Profile("Transcript")
end
-- In the account-wide layout with the players' places, not the profile: see Addon:Layout.
local function Expanded()
    return Addon.db and Addon:Layout().CaptionsExpanded or false
end
local Label
local function LineCount()
    if Transcript.style and Transcript.style.lines then return Transcript.style.lines end
    if Expanded() then return EXPANDED_LINES end
    return Config().Lines == 1 and 1 or 2
end
-- How the captions follow the voice, by Config().ScrollMode:
--   line      the text glides up a line at a time as the voice reaches each line, the
--             line being read on the last row when typed out, else in the middle; the default
--   page      a page at a time, turned when the voice leaves it
--   off       the captions hold still; the wheel moves them
local function Mode()
    local mode = Config().ScrollMode
    if mode == "page" or mode == "off" then return mode end
    return "line"
end
local function PageOf(line)
    return math.floor((line - 1) / LineCount()) + 1
end
-- The glide's time constant, in seconds: it is 95% of the way there in three of these.
local GLIDE = 0.09
local function FontSize()
    return Transcript.style and Transcript.style.size or Config().FontSize or 16
end
local function LineGap()
    return Transcript.style and Transcript.style.lineGap or GAP
end
local function CharacterCount(text)
    local _, count = text:gsub(UTF8_CHAR, "")
    return math.max(1, count)
end
--- The first `count` characters of `text`, whole UTF-8 characters.
function Transcript.Prefix(text, count)
    local parts = {}
    for char in text:gmatch(UTF8_CHAR) do
        if #parts >= count then break end
        parts[#parts + 1] = char
    end
    return table.concat(parts)
end
local Prefix = Transcript.Prefix
--- How many of `word`'s `chars` characters are typed out at `progress`: at least one, all of
--- them once the word ends.
function Transcript.TypedChars(progress, totalWeight, word, chars)
    local share = (progress * totalWeight - word.start) / math.max(1e-6, word.finish - word.start)
    return math.max(1, math.ceil(Clamp(share, 0, 1) * chars))
end
--- A word's time is shared evenly by its characters.
function Transcript.SliceTime(word, before, count)
    local span = word.finish - word.start
    return word.start + span * before / word.count, word.start + span * (before + count) / word.count
end
-- Trailing punctuation lengthens a word's share of the recording.
local STOPS = { ["."] = 0.7, ["!"] = 0.7, ["?"] = 0.7, ["。"] = 0.7, ["！"] = 0.7, ["？"] = 0.7,
    [","] = 0.35, [";"] = 0.35, [":"] = 0.35, ["，"] = 0.35, ["、"] = 0.35, ["；"] = 0.35, ["："] = 0.35 }
local CLOSERS = { ['"'] = true, ["'"] = true, [")"] = true, ["]"] = true, ["”"] = true, ["’"] = true,
    ["」"] = true, ["』"] = true, ["）"] = true, ["》"] = true, ["】"] = true }
local OPENERS = { ["“"] = true, ["‘"] = true, ["「"] = true, ["『"] = true, ["（"] = true,
    ["《"] = true, ["【"] = true }
local function PausesAfter(chars)
    local i = #chars
    while i > 1 and CLOSERS[chars[i]] do i = i - 1 end
    return STOPS[chars[i]] or 0
end
local function CodePoint(char)
    local a, b, c = char:byte(1, 3)
    if #char ~= 3 then return 0 end
    return (a % 16) * 4096 + (b % 64) * 64 + c % 64
end
-- Chinese has no spaces between words: each character (and kana) is a word of its own.
local function IsHan(char)
    local code = CodePoint(char)
    return code >= 0x3040 and code <= 0x30FF -- kana
        or code >= 0x3400 and code <= 0x9FFF or code >= 0xF900 and code <= 0xFAFF
end
-- Punctuation after a character stays with it, so no line starts with "，".
local function IsPunctuation(char)
    local code = CodePoint(char)
    return char:find("^%p$") or code >= 0x2000 and code <= 0x206F
        or code >= 0x3000 and code <= 0x303F or code >= 0xFF00 and code <= 0xFF65
end
-- Splits one whitespace-separated run into words: Chinese characters each
-- (with their punctuation), anything else in between as a whole.
local function SplitRun(run)
    local words, open = {}, {}
    local function Add(char, han)
        local word = { chars = open, han = han }
        word.chars[#word.chars + 1] = char
        words[#words + 1], open = word, {}
    end
    for char in run:gmatch(UTF8_CHAR) do
        local last = words[#words]
        if IsHan(char) then Add(char, true)
        elseif OPENERS[char] then open[#open + 1] = char
        elseif #open == 0 and last and (not last.han or IsPunctuation(char)) then
            last.chars[#last.chars + 1] = char
        else Add(char, false) end
    end
    if #open > 0 then -- An opening quote with nothing after it.
        if #words == 0 then words[1] = { chars = {} } end
        local last = words[#words].chars
        for _, char in ipairs(open) do last[#last + 1] = char end
    end
    return words
end

function Transcript:CleanText(text)
    if type(text) ~= "string" then return "" end
    text = text:gsub("|H.-|h(.-)|h", "%1")
    text = text:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")
    text = text:gsub("|T.-|t", ""):gsub("|A.-|a", "")
    text = text:gsub("|n", "\n"):gsub("\r\n", "\n"):gsub("\r", "\n")
    return (text:gsub("^%s+", ""):gsub("%s+$", ""))
end

function Transcript:TextFor(clip)
    if not clip then return "" end
    return self:CleanText((clip.present or {}).transcript or clip.text)
end

function Transcript:AudioElapsed()
    if self.startedAt and self.clip and SoundQueue:IsPlaying(self.clip) then
        return GetTime() - self.startedAt
    end
    return self.elapsed or 0
end

function Transcript:GetElapsed()
    return math.max(0, self:AudioElapsed())
end

function Transcript:GetProgress()
    local duration = self.clip and tonumber(self.clip.length)
    if not duration or duration <= 0 then return nil end
    return Clamp(self:GetElapsed() / duration, 0, 1)
end

-- first/last are the word's bytes in text: SplitRun keeps every character in order, so a
-- caller can find the word in its own copy of the text.
local function Split(text)
    local words, total = {}, 0
    for at, space, run in text:gmatch("()(%s*)(%S+)") do
        local first = at + #space
        for i, word in ipairs(SplitRun(run)) do
            local count = #word.chars
            -- Longer words get more time, with a little extra for punctuation.
            -- Normalize these weights to the known duration of this recording.
            local weight = 0.6 + count * 0.12 + PausesAfter(word.chars)
            local wordText = table.concat(word.chars)
            words[#words + 1] = { text = wordText, count = count,
                breakBefore = i == 1 and space:find("\n") ~= nil, joined = i > 1,
                start = total, finish = total + weight,
                first = first, last = first + #wordText - 1 }
            first = first + #wordText
            total = total + weight
        end
    end
    return words, total
end

function Transcript:Split(text)
    return Split(text)
end

-- A timings list that does not fit the words exactly is ignored for the estimate: words drifting
-- a little beat words lit at random.
local function ApplyTimings(words, timings, length)
    -- A sound pack keeps a clip's times as one string, "0 .42 1.5", so a client holds a table
    -- only for the clip that plays.
    if type(timings) == "string" then
        local list = {}
        for at in timings:gmatch("%S+") do list[#list + 1] = tonumber(at) end
        timings = list
    end
    if type(timings) ~= "table" or #words == 0 or #timings ~= #words or not length or length <= 0 then
        return false
    end
    -- By index, not ipairs, which stops at a hole that # may count past.
    for i = 1, #words do
        local at = timings[i]
        if type(at) ~= "number" or at ~= at or at < (timings[i - 1] or 0) or at > length then return false end
    end
    for i, word in ipairs(words) do
        word.start, word.finish = timings[i], timings[i + 1] or length
    end
    return true
end

function Transcript:Tokenize()
    self.words, self.totalWeight = Split(self.text)
    local clip = self.clip
    local length = clip and tonumber(clip.length)
    -- Timed, a word's share is its own seconds, so progress times length finds it.
    self.timed = ApplyTimings(self.words, clip and clip.present and clip.present.timings, length)
    if self.timed then self.totalWeight = length end
end

function Transcript:IsSpeaking(progress)
    return self.hasStarted and self:AudioElapsed() >= 0 and progress ~= nil and progress < 1
end

-- The index in `spans` of the one being read at `progress`. Nil before the first starts: a recording
-- can read a book's title first, which the captions do not show.
local function IndexAt(spans, progress, totalWeight)
    if not progress or not spans or #spans == 0 then return nil end
    local target, low, high = progress * totalWeight, 1, #spans
    if target < spans[1].start then return nil end
    while low < high do
        local mid = math.floor((low + high) / 2)
        if spans[mid].finish <= target then low = mid + 1 else high = mid end
    end
    return low
end

--- The word being read at progress, without the layout, so it answers while the captions are
--- hidden and not laid out.
function Transcript:WordAt(progress)
    return IndexAt(self.words, progress, self.totalWeight)
end

function Transcript:SetClip(clip)
    self.clip, self.text = clip, self:TextFor(clip)
    self.manualScroll, self.hasStarted = false, false
    self.top, self.topTarget = 1, 1
    self:Tokenize()
    if not self.frame then return end
    -- Before Reflow, which breaks lines by measuring the text in the face it is drawn in.
    self:ApplyFont()
    self:Reflow()
end

--- Held while the window the captions are in is drawn as one image: nothing in that image may
--- change, or the client crashes (ASSERT(!m_deleted), CSimpleRender.cpp). The line that ends as
--- the window fades out keeps its words, which fade with it; whatever came meanwhile is caught up
--- on Release.
function Transcript:Hold()
    self.held = true
end

function Transcript:Release()
    if not self.held then return end
    self.held = nil
    local start = self.heldStart
    self.heldStart = nil
    if start then
        self:Started(start.clip, start.offset)
        -- Counted from when it really started, held: the voice has gone on meanwhile. Unless
        -- Started held the words again, for a window still turning: then it is not started yet.
        if not self.held and self.startedAt then
            self.startedAt = self.startedAt - (GetTime() - start.at)
        end
    end
    self:Sync()
end

--- A window that turns to the next line by fading out first sets this: fn(clip) is true while it
--- will, and the captions keep the words showing until it has faded (it releases them).
Transcript.holdFor = nil

local function HeldFor(self, clip)
    return clip ~= nil and clip ~= self.clip and self.holdFor ~= nil and self.holdFor(clip) and true or false
end

-- The last word of a sentence: the next word starts one. Closing quotes and brackets are looked past.
local SENTENCE_ENDS = { ["."] = true, ["!"] = true, ["?"] = true, ["…"] = true, ["。"] = true,
    ["！"] = true, ["？"] = true }
-- Closing quotes as each locale writes them: German “ and ‘, French and Russian » and ›, Chinese 」 and 』.
local CLOSERS = { "\"", "'", ")", "]", "”", "’", "“", "‘", "»", "›", "」", "』", "）" }
local function StripClosers(text)
    text = text or ""
    local stripped = true
    while stripped and text ~= "" do
        stripped = false
        for _, closer in ipairs(CLOSERS) do
            if text:sub(-#closer) == closer then
                text, stripped = text:sub(1, -#closer - 1), true
            end
        end
    end
    return text
end
local function EndsSentence(text)
    text = StripClosers(text)
    return SENTENCE_ENDS[text:sub(-1)] or SENTENCE_ENDS[text:sub(-3)] or false
end
-- The last word of a clause: a comma, semicolon, colon or dash. A voice can pause there as long as
-- at a full stop, and a piece is cut at a pause, so a piece may start at the word after one. Quest
-- text often writes a dash as "--" or a spaced "-".
local CLAUSE_ENDS = { [","] = true, [";"] = true, [":"] = true, ["-"] = true, ["—"] = true, ["–"] = true,
    ["，"] = true, ["、"] = true, ["；"] = true, ["："] = true }
local function EndsClause(text)
    text = StripClosers(text)
    return CLAUSE_ENDS[text:sub(-1)] or CLAUSE_ENDS[text:sub(-3)] or false
end
-- Whether the word before word `index` ends as `ends` says. French and Russian set » apart with a
-- space: a word of closing quotes alone belongs to the words before, and the one after it follows.
local function Follows(words, index, ends)
    if StripClosers(words[index].text) == "" then return false end
    local before = index - 1
    while before > 1 and StripClosers(words[before].text) == "" do before = before - 1 end
    return ends(words[before].text)
end
-- Whether word `index` starts a sentence.
local function StartsSentence(words, index)
    if index == 1 or words[index].breakBefore then return true end
    return Follows(words, index, EndsSentence)
end
-- Whether word `index` starts a clause.
local function StartsClause(words, index)
    return index > 1 and Follows(words, index, EndsClause)
end
-- Estimated, a resume picks a clause over the nearest sentence only where the clause is more than
-- this many seconds nearer. The estimate is off by a little everywhere and a line has nearly as many
-- clauses as sentences, so a piece that starts a sentence would otherwise often land on a comma
-- beside it. On 569 cuts of the quests packs, checked against the word heard first, 95% land on it,
-- from 82% with sentences alone.
local CLAUSE_MARGIN = 1.0

--- Where the words pick up when the line resumes `offset` seconds in, and the word there. A piece
--- starts in the pause before its sentence or clause, still the last one's time, so the time moves
--- to its first word: timed, the first word after the pause; estimated, the nearest sentence start,
--- or a clause start much nearer (CLAUSE_MARGIN). Timed, that is at most the cut's lead (0.25 s,
--- apps/web/src/lib/takes/cuts.ts) ahead of the voice, and the word lit is never the one before.
function Transcript:ResumeAnchor(offset)
    local words, length = self.words, tonumber(self.clip and self.clip.length)
    if not words or #words == 0 or not length or length <= 0 or not self.totalWeight or self.totalWeight <= 0 then
        return offset, nil
    end
    local scale = length / self.totalWeight
    if self.timed then
        for index, word in ipairs(words) do
            if word.start * scale >= offset - 0.001 then return word.start * scale, index end
        end
        return offset, nil
    end
    local function Nearest(starts)
        local best, bestIndex, bestGap
        for index, word in ipairs(words) do
            if starts(words, index) then
                local at = word.start * scale
                local gap = math.abs(at - offset)
                if not bestGap or gap < bestGap then best, bestIndex, bestGap = at, index, gap end
            end
        end
        return best, bestIndex, bestGap
    end
    local best, bestIndex, bestGap = Nearest(StartsSentence)
    local clause, clauseIndex, clauseGap = Nearest(StartsClause)
    if clauseGap and (not bestGap or clauseGap + CLAUSE_MARGIN < bestGap) then
        return clause, clauseIndex
    end
    return best or offset, bestIndex
end

--- The captions straight at word `index`, with no glide down from the top.
function Transcript:ShowWord(index)
    if not index or not self.segments then return end
    for _, segment in ipairs(self.segments) do
        if segment.word == index then
            self.topTarget = self:Snap(self:TargetFor(segment.line))
            self.top = self.topTarget
            return
        end
    end
end

--- `heldOffset`, where a held start's voice began: by its release the line may be pieces further on.
function Transcript:Started(clip, heldOffset)
    if not self.held and HeldFor(self, clip) then self.held = true end
    if self.held then
        self.heldStart = { clip = clip, at = GetTime(), offset = SoundQueue:PieceOffset(clip) }
        return
    end
    -- A line kept as pieces resumes from its sentence, and its words pick up there, not at the top.
    local offset = heldOffset or SoundQueue:PieceOffset(clip)
    -- The same words resumed stay laid out as they are: laid out again they start at the top.
    local resumed = offset > 0 and clip == self.clip and self.words ~= nil
    if not resumed then self:SetClip(clip) end
    local at, word = 0, nil
    if offset > 0 then
        at, word = self:ResumeAnchor(offset)
        -- Just inside the word, so the search for the word at this time lands on it, not before it.
        at = at + 0.01
        self.manualScroll = false
        self:ShowWord(word)
    end
    self.elapsed, self.startedAt = at, GetTime() - at
    self.hasStarted = true
    -- CLIP_STARTED precedes installation of the queue's timer. AUDIO_CHANGED
    -- follows it and supplies the final playback state.
    self:Update()
end

--- A line kept as pieces whose next piece started `seconds` late: its words wait as long, or they
--- would run ahead of the voice for the rest of the line.
function Transcript:Delayed(clip, seconds)
    local start = self.heldStart
    if start and start.clip == clip then
        start.at = start.at + seconds
    elseif clip == self.clip and self.startedAt then
        self.startedAt = self.startedAt + seconds
    end
end

function Transcript:Sync()
    if self.held then return end
    -- The line playing, or the sample a window previews.
    local current = PlayerFrame and PlayerFrame:Head() or SoundQueue:GetCurrentSound()
    -- A window turning to it by fading out first: these words stay until it has.
    if HeldFor(self, current) then
        self.held, self.heldStart = true, { clip = current, at = GetTime(), offset = SoundQueue:PieceOffset(current) }
        return
    end
    if current ~= self.clip then
        self.elapsed, self.startedAt = 0, nil
        self:SetClip(current)
    elseif self.startedAt and not SoundQueue:IsPlaying(current) then
        -- Pausing stops the sound. Keep its position. Resume starts the file over, or the piece it
        -- was stopped in, and fires CLIP_STARTED again.
        self.elapsed = GetTime() - self.startedAt
        self.startedAt = nil
    end
    self:Update()
end

function Transcript:TextWidth(text)
    self.measure:SetText(text)
    return self.measure:GetStringWidth()
end

function Transcript:SplitWord(text, width)
    if self:TextWidth(text) <= width then return { text } end
    local pieces, part = {}, ""
    -- A very long name/word must fit too. Split only between UTF-8 characters.
    for char in text:gmatch(UTF8_CHAR) do
        if part ~= "" and self:TextWidth(part .. char) > width then
            pieces[#pieces + 1], part = part, ""
        end
        part = part .. char
    end
    if part ~= "" then pieces[#pieces + 1] = part end
    return pieces
end

function Transcript:Reflow()
    if not self.measure or not self.labels then return end
    local button = self.expand:IsShown() and BUTTON_SIZE + GAP or 0
    local available = math.max(1, self.frame:GetWidth() - button)
    local paragraphs = self.style and self.style.paragraphs
    local width = math.max(1, available - 2) -- Leave room for glyph rounding.
    self.lines, self.segments = {}, {}
    local line, lineText
    local function NewLine()
        line, lineText = {}, ""
        self.lines[#self.lines + 1] = line
    end
    for wi, word in ipairs(self.words or {}) do
        local pieces = self:SplitWord(word.text, width)
        local chars = 0
        for pi, text in ipairs(pieces) do
            local prefix = line and #line > 0 and not word.joined and " " or ""
            local paragraph = pi == 1 and word.breakBefore and line and #line > 0
            if not line or paragraph or pi > 1 or self:TextWidth(lineText .. prefix .. text) > width then
                -- An empty line, about DialogueUI's paragraph gap, so the text still moves a
                -- line at a time.
                if paragraph and paragraphs then NewLine() end
                NewLine()
                prefix = ""
            end
            local count = CharacterCount(text)
            local segment = { text = text, prefix = prefix, word = wi, line = #self.lines }
            segment.start, segment.finish = Transcript.SliceTime(word, chars, count)
            chars = chars + count
            self.segments[#self.segments + 1] = segment
            segment.index = #self.segments
            line[#line + 1] = segment
            lineText = lineText .. prefix .. text
        end
    end
    for _, label in ipairs(self.labels) do label:SetWidth(available) end
    self.topTarget = self:Snap(self.topTarget or 1)
    self.top = Clamp(self.top or self.topTarget, 1, self:MaxTop())
    self.renderedKey, self.placedKey = nil, nil
    self:Render()
end

function Transcript:PageCount()
    return math.max(1, math.ceil(#(self.lines or {}) / LineCount()))
end

--- The scroll mode, with anything unknown saved read as "line".
function Transcript:ScrollMode()
    return Mode()
end

function Transcript:Page()
    return PageOf(self.topTarget or 1)
end

--- The highest first visible line; in page mode, the last page's first line.
function Transcript:MaxTop()
    if Mode() == "page" then return (self:PageCount() - 1) * LineCount() + 1 end
    return math.max(1, #(self.lines or {}) - LineCount() + 1)
end

--- `line` as a first visible line: within the text, and in page mode its page's first line.
function Transcript:Snap(line)
    local top = Clamp(math.floor(line + 0.5), 1, self:MaxTop())
    if Mode() == "page" then top = (PageOf(top) - 1) * LineCount() + 1 end
    return top
end

--- Where the first visible line goes for the voice on `line`, before Snap.
function Transcript:TargetFor(line)
    if Mode() == "page" then return line end
    local n = LineCount()
    -- Typed out, every line below the voice is still blank: keep it on the last row, with
    -- what has been read above it.
    local above = Config().Typewriter and n - 1 or math.floor((n - 1) / 2)
    return line - above
end

--- Whether the text can be drawn part-way between two lines: the frame must clip what
--- slides past its edges, or a half line would hang outside the captions.
function Transcript:CanGlide()
    return self.frame ~= nil and self.frame.SetClipsChildren ~= nil
end

function Transcript:ActiveSegment(progress)
    local index = IndexAt(self.segments, progress, self.totalWeight)
    return index and self.segments[index]
end

function Transcript:Render()
    if not self.labels then return end
    local cfg = Config()
    local progress = self:GetProgress()
    local segment = self:ActiveSegment(progress)
    local n, mode = LineCount(), Mode()
    local following = mode ~= "off" and not self.manualScroll
    if following then self.topTarget = segment and self:TargetFor(segment.line) or 1 end
    self.topTarget = self:Snap(self.topTarget or 1)
    -- Pages turn at once, and so does a far move: the glide is for following a voice.
    if mode == "page" or not self:CanGlide() or math.abs(self.topTarget - (self.top or 1)) > n then
        self.top = self.topTarget
    end
    local inSpeech = self:IsSpeaking(progress)
    local active = inSpeech and segment and segment.index or nil
    self.activeWord = active and segment.word or nil
    local highlighted = cfg.HighlightWord and self.activeWord or nil
    local neighbor
    if highlighted then
        -- The words at the page's two ends, past any empty line between paragraphs.
        local firstLine, lastLine = self.topTarget, math.min(#self.lines, self.topTarget + n - 1)
        while firstLine < lastLine and #self.lines[firstLine] == 0 do firstLine = firstLine + 1 end
        while lastLine > firstLine and #self.lines[lastLine] == 0 do lastLine = lastLine - 1 end
        local first, last = self.lines[firstLine], self.lines[lastLine]
        local firstWord = first and first[1] and first[1].word or 0
        local lastWord = last and last[#last] and last[#last].word or 0
        if highlighted < firstWord or highlighted > lastWord then
            highlighted = nil -- Manually reading a different page.
        elseif highlighted < lastWord then
            neighbor = highlighted + 1
        elseif highlighted > firstWord then
            -- Keep the last pair lit at a page boundary; do not advance the
            -- captions early just to show the next word.
            neighbor = highlighted - 1
        end
    end
    -- Typed out, as the subtitle is: the words up to the one being read, the rest still to
    -- come. Nothing before the voice starts; the whole line once it has finished.
    local typedTo, typedPiece, typedChars
    -- Only with a length to time it by: a clip with none shows its whole line, as before.
    if cfg.Typewriter and progress then
        if inSpeech then
            -- 0, not nil, before the first word starts: nil shows the whole line.
            typedTo = self.activeWord or 0
            -- By letter, the piece being read is typed only as far as the voice has got.
            if cfg.TypewriterBy ~= "word" and segment then
                typedPiece = segment.index
                typedChars = Transcript.TypedChars(progress, self.totalWeight, segment, CharacterCount(segment.text))
            end
        elseif not (progress and progress >= 1) then typedTo = 0 end
    end
    local first = math.floor(self.top)
    local key = format("%d:%d:%d:%d:%d:%d:%d", first, highlighted or 0, neighbor or 0, n, typedTo or -1,
        typedPiece or 0, typedChars or 0)
    if self.renderedKey ~= key then
        self.renderedKey = key
        local color = self.style and self.style.highlight or HIGHLIGHT
        -- One row past the page, for the line sliding in under it mid-glide.
        for row, label in ipairs(self.labels) do
            local line = row <= n + 1 and self.lines[first + row - 1]
            local parts = {}
            for _, piece in ipairs(line or {}) do
                if typedTo and piece.word > typedTo then break end
                if typedPiece and piece.index > typedPiece then break end
                local text = piece.index == typedPiece and Prefix(piece.text, typedChars) or piece.text
                parts[#parts + 1] = piece.prefix .. ((piece.word == highlighted or piece.word == neighbor)
                    and color .. text .. "|r" or text)
            end
            label:SetText(table.concat(parts))
        end
    end
    self:Place()
end

function Transcript:Place()
    if not self.labels then return end
    local top = self.top or 1
    local first = math.floor(top)
    local fraction = top - first
    local step = FontSize() + LineGap()
    local n = LineCount()
    local placed = format("%.4f:%d:%d:%d", top, step, n, #(self.lines or {}))
    if self.placedKey == placed then return end
    self.placedKey = placed
    -- Room over the first line (style.padTop): the DialogueUI window leaves a line's room over
    -- and under the words, which a line gliding out or in fades through before it reaches the edge.
    local padTop = self.style and self.style.padTop
    for row, label in ipairs(self.labels) do
        label:ClearAllPoints()
        label:SetPoint("TOPLEFT", 0, -((padTop or 0) + ((row - 1) - fraction) * step))
        local line = self.lines and self.lines[first + row - 1]
        label:SetShown(line ~= nil and (row <= n or (row == n + 1 and fraction > 0)))
        -- As much of the row as is inside the clipped frame, so a line half past an edge does not
        -- end on a hard cut.
        label:SetAlpha(row == 1 and 1 - fraction or row == n + 1 and fraction or 1)
    end
end

function Transcript:Glide(elapsed)
    local top, target = self.top, self.topTarget
    if not top or not target or top == target then return end
    local moved = top + (target - top) * (1 - math.exp(-elapsed / GLIDE))
    if math.abs(target - moved) < 0.01 then moved = target end
    self.top = moved
    if math.floor(moved) ~= math.floor(top) then
        self:Render()
    else
        self:Place()
    end
end

--- With following turned off, clicking the captions turns it back on, line by line.
function Transcript:Follow()
    if Mode() == "off" then Config().ScrollMode = "line" end
    self.manualScroll = false
    self:Update()
end

--- The wheel: a page at a time in page mode, otherwise most of a page, gliding.
function Transcript:TurnPage(delta)
    if delta == 0 then return end
    self.manualScroll = true
    local n = LineCount()
    local step = Mode() == "page" and n or math.max(1, n - 1)
    self.topTarget = self:Snap((self.topTarget or 1) + (delta > 0 and -step or step))
    self:Update()
end

function Transcript:ToggleExpanded()
    -- Keep a manually chosen passage in view when the page size changes.
    local firstLine = self.topTarget or 1
    Addon:Layout().CaptionsExpanded = not Expanded()
    self.topTarget, self.top = firstLine, firstLine
    self:RefreshConfig()
end

-- The player owns position, scale, border and controls. This module owns only
-- the caption text and its reading position.
function Transcript:HeightForClip(clip)
    -- Subtitles stand apart from the player, which then keeps its compact height.
    if not Addon:ShowsNarrator(clip) or Addon:DisplayStyle() == "subtitle" or not clip or self:TextFor(clip) == "" then return 0 end
    return LineCount() * (FontSize() + LineGap())
end

--- `keepAnchor`: for a window at an addon's place, which growing downwards would take it off.
function Transcript:ResizePlayer(frame, height, minWidth, maxWidth, keepAnchor)
    local oldHeight = frame:GetHeight()
    local point, relative, relativePoint, x, y = frame:GetPoint(1)
    if frame.SetResizeBounds then
        frame:SetResizeBounds(minWidth, height, maxWidth, height)
    else
        frame:SetMinResize(minWidth, height)
        frame:SetMaxResize(maxWidth, height)
    end
    if oldHeight == height then return end
    frame:SetHeight(height)
    if point and not keepAnchor then
        -- Keep the portrait in place and grow downwards. The saved anchor may
        -- be TOPLEFT after a drag, BOTTOM by default, or CENTER after UI restore.
        local shift = point:find("TOP") and 0 or point:find("BOTTOM") and 1 or .5
        frame:ClearAllPoints()
        frame:SetPoint(point, relative, relativePoint, x, y - (height - oldHeight) * shift)
    end
end

function Transcript:Dock(parent, anchor, point, x, y, width, height)
    if not self.frame then return end
    local changed = self.frame:GetParent() ~= parent or self.frame:GetWidth() ~= width
        or self.frame:GetHeight() ~= height
    self.frame:SetParent(parent)
    self.frame:SetFrameLevel(anchor:GetFrameLevel() + 1)
    self.frame:ClearAllPoints()
    self.frame:SetPoint("TOPLEFT", anchor, point, x, y)
    self.frame:SetSize(width, height)
    self.frame:SetShown(height > 0)
    if changed then self:Reflow() end
end

function Transcript:Update()
    if not self.frame or self.held then return end
    self:Render()
    self.frame:SetShown(Addon:ShowsNarrator(self.clip) and Addon:DisplayStyle() ~= "subtitle" and self.clip ~= nil
        and self.text ~= "")
    Subtitle:Update()
end

function Transcript:Reset()
    local cfg = Config()
    -- Back to the defaults a first install has (Core.lua). The style stays, as Enabled does: it
    -- is the choice of where captions go, not a tweak.
    local defaults = Defaults.profile.Transcript
    for _, key in ipairs({ "Lines", "FontSize", "ScrollMode", "HighlightWord", "Typewriter", "TypewriterBy",
        "SubtitleShadow", "SubtitleScale", "SubtitleProgress", "SubtitleName", "SubtitleScroll",
        "SubtitleSentences" }) do
        cfg[key] = defaults[key]
    end
    Subtitle:Reset()
    Addon:Layout().CaptionsExpanded = false
    self.manualScroll = false
    self:RefreshConfig()
    Addon:OptionsWritten()
end

function Transcript:SetEnabled(enabled)
    Config().Enabled = enabled and true or false
    if PlayerFrame.frame then PlayerFrame:Update() end
    self:Update()
end

local function SameStyle(a, b)
    if a == b then return true end
    if not a or not b then return false end
    if a.font ~= b.font or a.shadow ~= b.shadow or a.highlight ~= b.highlight or a.lines ~= b.lines
        or a.size ~= b.size or a.lineGap ~= b.lineGap or a.paragraphs ~= b.paragraphs
        or a.padTop ~= b.padTop then return false end
    local ca, cb = a.color or {}, b.color or {}
    return ca[1] == cb[1] and ca[2] == cb[2] and ca[3] == cb[3]
end

--- How a skin wants the captions drawn, or nil for the player's own look:
---   { font = face?, size = n?, lineGap = n?, paragraphs = true?, color = { r, g, b }?,
---     shadow = false?, highlight = "|cff..."?, lines = n? }
--- `paragraphs` puts an empty line between paragraphs. `lines` fixes the page size and hides
--- the expand button, so the account-wide expanded flag is not changed under the skin's panel.
function Transcript:SetStyle(style)
    -- Compared by content: a skin hands over a fresh table on every refresh.
    if SameStyle(self.style, style) then return end
    self.style = style
    self.renderedKey = nil
    self:RefreshConfig()
end

--- The look another addon gives the captions it shows (Spoken:ShowCaptions), what it knows of it
--- copied, or nil for Spoken's own. Only while a narrator is the one on screen: on Spoken's own windows
--- it would stay after the addon is done. Kept, so a settings refresh gives it back.
function Transcript:SetGuestStyle(style)
    local guest
    if style and PlayerFrame:Skin() == Narrators then
        local color = style.color
        guest = {
            color = type(color) == "table" and { tonumber(color[1]) or 1, tonumber(color[2]) or 1, tonumber(color[3]) or 1 } or nil,
            font = type(style.font) == "string" and style.font or nil,
            size = tonumber(style.size), lineGap = tonumber(style.lineGap),
            lines = tonumber(style.lines) and math.max(1, math.floor(tonumber(style.lines))) or nil,
            highlight = type(style.highlight) == "string" and style.highlight or nil,
        }
        -- Not `and false or nil`, which is always nil: the shadow stayed on.
        if style.shadow == false then guest.shadow = false end
    end
    -- Only a look given here is taken back here.
    if not guest and not self.guestStyle then return end
    self.guestStyle = guest
    self:SetStyle(guest)
end

function Transcript:RefreshConfig()
    if not self.frame then return end
    local size = FontSize()
    local style = self.style or {}
    local color = style.color or { .88, .84, .76 }
    local glyph = [[Interface\Buttons\UI-]] .. (Expanded() and "Minus" or "Plus")
    self.expand:SetNormalTexture(glyph .. "Button-Up")
    self.expand:SetPushedTexture(glyph .. "Button-Down")
    self.expand:SetShown(style.lines == nil)
    -- A skin's page may be taller than the expanded eight lines; one label more than the
    -- page, for the line sliding in mid-glide.
    for row = #self.labels + 1, LineCount() + 1 do self.labels[row] = Label(self.frame) end
    self.face = nil -- the labels just made are in the default face
    self:ApplyFont()
    for row, label in ipairs(self.labels) do
        label:SetTextColor(color[1], color[2], color[3])
        label:SetShadowColor(0, 0, 0, style.shadow == false and 0 or 1)
        label:SetHeight(size + LineGap())
    end
    if PlayerFrame.frame then PlayerFrame:Update() end
    self:Reflow()
    self:Update()
end

--- A clip's `present.font` wins over a skin's face: the clip names it for glyphs other faces
--- lack. The size stays the skin's or the player's.
function Transcript:ApplyFont()
    local present = self.clip and self.clip.present
    -- EllesmereUI's font in its look, but on the DialogueUI window, which keeps DialogueUI's.
    local game = GameFontNormal:GetFont()
    local own = (Addon:DisplayStyle() ~= "dialogueui" and Ellesmere:Font()) or (self.style or {}).font or game
    local face, size = present and present.font or own, FontSize()
    if face == self.face and size == self.faceSize then return end
    -- A face the client cannot load: false on current clients, no face reported on older ones.
    local function Loads() return self.measure:SetFont(face, size, "") ~= false and self.measure:GetFont() ~= nil end
    if not Loads() then
        face = own
        -- A style's own face may be the one that does not load.
        if not Loads() then face = game; Loads() end
    end
    self.face, self.faceSize = face, size
    for _, label in ipairs(self.labels) do label:SetFont(face, size, "") end
    self.renderedKey = nil
end

function Label(parent)
    local label = parent:CreateFontString(nil, "OVERLAY")
    label:SetFont(GameFontNormal:GetFont(), 16, "")
    label:SetTextColor(.88, .84, .76)
    label:SetShadowColor(0, 0, 0, 1)
    label:SetShadowOffset(1, -1)
    label:SetJustifyH("LEFT")
    label:SetJustifyV("TOP")
    label:SetWordWrap(false)
    return label
end

--- Whether the pointer moved further than DRAG since the right button went down on the words.
local DRAG = 8
local function Dragged(self)
    local at = self.pressedAt
    self.pressedAt = nil
    if not at then return false end
    local x, y = GetCursorPosition()
    return math.abs(x - at[1]) + math.abs(y - at[2]) > DRAG
end

function Transcript:Initialize()
    if self.frame then return end
    local frame = CreateFrame("Button", "SpokenTranscriptFrame", PlayerFrame.frame)
    self.frame = frame
    self.lines, self.words, self.segments = {}, {}, {}
    frame:Hide()
    frame:EnableMouseWheel(true)
    frame:RegisterForClicks("LeftButtonUp", "RightButtonUp")
    -- The frame it is docked in may take the wheel first (the DialogueUI panel, with Ctrl).
    frame:SetScript("OnMouseWheel", function(_, delta)
        local owner = frame:GetParent()
        if owner and owner.spokenWheel and owner.spokenWheel(delta) then return end
        self:TurnPage(delta)
    end)
    frame:SetScript("OnClick", function(_, button)
        if button ~= "RightButton" then
            self:Follow()
        elseif IsShiftKeyDown and IsShiftKeyDown() then
            if MinimalPlayer:IsEnabled() then MinimalPlayer:ToggleMenu() else Options:Open() end
        -- Only the line whose words these are: while a window fades out, the next already plays.
        elseif not Dragged(self) and not self.held and self.clip and self.clip == SoundQueue:GetCurrentSound() then
            Actions.Skip()
        end
    end)
    -- A right-drag that starts on the words, as to turn the camera, is not a click.
    frame:SetScript("OnMouseDown", function(_, button)
        self.pressedAt = button == "RightButton" and { GetCursorPosition() } or nil
    end)
    frame:SetScript("OnEnter", function()
        GameTooltip:SetOwner(frame, "ANCHOR_RIGHT")
        GameTooltip:SetText(L.TRANSCRIPT)
        GameTooltip:AddLine(L.TRANSCRIPT_HINT, 1, .82, 0, true)
        GameTooltip:AddLine(MinimalPlayer:IsEnabled() and L.TRANSCRIPT_MENU_HINT or L.TRANSCRIPT_SETTINGS_HINT,
            1, .82, 0, true)
        GameTooltip:Show()
    end)
    local function HideTooltip() Actions.HideTipFor(frame) end
    frame:SetScript("OnLeave", HideTooltip)
    frame:SetScript("OnHide", HideTooltip)
    self.expand = CreateFrame("Button", nil, frame)
    self.expand:SetSize(BUTTON_SIZE, BUTTON_SIZE)
    self.expand:SetPoint("TOPRIGHT", 0, -1)
    self.expand:SetHighlightTexture([[Interface\Buttons\UI-PlusButton-Hilight]], "ADD")
    self.expand:SetScript("OnClick", function()
        self:ToggleExpanded()
        GameTooltip_Hide()
    end)
    self.expand:SetScript("OnEnter", function(button)
        GameTooltip:SetOwner(button, "ANCHOR_RIGHT")
        GameTooltip:SetText(Expanded() and L.TRANSCRIPT_COLLAPSE or L.TRANSCRIPT_EXPAND)
        GameTooltip:Show()
    end)
    local function HideExpandTooltip() Actions.HideTipFor(self.expand) end
    self.expand:SetScript("OnLeave", HideExpandTooltip)
    self.expand:SetScript("OnHide", HideExpandTooltip)
    self.labels = {}
    -- One more than a page holds, for the line sliding in mid-glide; what slides past the
    -- edges is cut there. Without clipping the text steps a line at a time instead.
    if frame.SetClipsChildren then frame:SetClipsChildren(true) end
    for row = 1, EXPANDED_LINES + 1 do self.labels[row] = Label(frame) end
    self.measure = Label(frame)
    self.measure:Hide() -- No width/anchors: measure the actual unwrapped glyphs.
    frame:SetScript("OnSizeChanged", function() self:Reflow() end)
    local accumulated = 0
    frame:SetScript("OnUpdate", function(_, elapsed)
        if self.held then return end
        self:Glide(elapsed)
        accumulated = accumulated + elapsed
        if accumulated >= 0.05 then accumulated = 0; self:Update() end
    end)
    Callbacks:Register("CLIP_STARTED", function(clip) self:Started(clip) end)
    Callbacks:Register("AUDIO_CHANGED", function() self:Sync() end)
    Callbacks:Register("VOICE_DELAYED", function(clip, seconds) self:Delayed(clip, seconds) end)
    self:RefreshConfig()
    self:Sync()
end

function Transcript:Describe()
    return format("transcript=%s visible=%s lines=%d scroll=%s top=%.2f/%d page=%d/%d word=%s estimated=%s; %s",
        tostring(Config().Enabled), tostring(self.frame and self.frame:IsVisible()),
        LineCount(), Mode(), self.top or 1, self:MaxTop(), self:Page(), self:PageCount(),
        tostring(self.activeWord), tostring(not self.timed), Subtitle:Describe())
end

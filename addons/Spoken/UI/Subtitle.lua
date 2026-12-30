setfenv(1, SpokenEnv)

-- Captions as a subtitle, after LoreTeller Forever's subtitle style, with the picture and the grey
-- title after the name from shorley's Spoken Subtitles.
--
-- One of the narrator styles (Addon:PlayerStyle), the one with no window: the two windows
-- hide while it is chosen. This file owns only its frame and how the text is revealed. The
-- clip, its cleaned text and how far the voice has got all come from Transcript, so pause,
-- restart, skip and Stop behave exactly as they do in the windows.
Subtitle = {}

-- Stop's section is the page of sentences the subtitle shows (Sentences at Once).
SoundQueue:AddSectionFinder(function(clip, elapsed)
    if Addon:DisplayStyle() ~= "subtitle" or Subtitle.clip ~= clip or Subtitle.sample or not Subtitle.pages then
        return nil
    end
    local start
    for _, page in ipairs(Subtitle.pages) do
        if page.start <= elapsed + 1e-6 then start = page.start end
    end
    return start
end)

-- The widest a line runs, padding included. LoreTeller matched Plumber's talking head.
local WIDTH = 512
local PAD, TOP_PAD, TITLE_GAP, BOTTOM_PAD, LINE_GAP = 16, 12, 8, 12, 2
-- The player's SubtitleSentences, 1 to 4. A page also never runs past MAX_LINES lines.
local MAX_LINES, MAX_SENTENCES = 4, 4
local function PageSentences()
    local sentences = tonumber(Addon:Profile("Transcript").SubtitleSentences) or 3
    return math.max(1, math.min(MAX_SENTENCES, math.floor(sentences)))
end
local FADE_IN, FADE_OUT = .6, .5
-- Until it is dragged: the top edge, in UI units up from the bottom of the screen.
local DEFAULT_TOP = 336
-- Spoken Subtitles' band shade (shorley, MIT), stretched over the subtitle and 40 past the words
-- either side.
local SHADOW = [[Interface\AddOns\Spoken\Textures\SubtitleBand]]
local SHADOW_REACH = 40
-- A page fades out before the next fades in; the shadow eases to the new page's size.
local PAGE_OUT, PAGE_IN = .18, .28
-- Line by line, how fast the words glide up to the next line.
local GLIDE = 0.09
local PAUSED_FADE = .25
local PICTURE, PICTURE_GAP, LABEL_GAP = 36, 8, 6
-- The progress line spans this share of the band.
local PROGRESS_SHARE = 0.45
local SIZE_EASE = 10
local CONTROL_SIZE, CONTROL_GAP, CONTROL_OFFSET = 24, 4, 2
local CONTROLS_FADE = .15
-- A right button held longer, or that turned the character further (in radians), turned the camera.
local CLICK_SECONDS, CLICK_TURN = .25, .05
local UTF8_CHAR = "[%z\1-\127\194-\244][\128-\191]*"

local function Config()
    return Addon:Profile("Transcript")
end
-- A host owns the subtitle's position; its grabber must not move it.
local function Locked()
    return Addon:IsFrameLocked() or Addon.playerHost ~= nil
end
local function Characters(text)
    local _, count = text:gsub(UTF8_CHAR, "")
    return count
end
-- Auto-Scroll line by line: the words glide up through Lines Shown lines instead of turning pages.
local function Rolling() return Config().SubtitleScroll == "line" end
local function Shown() return math.max(1, tonumber(Config().Lines) or 2) end

local function WordsFont()
    local font = _G.QuestFont
    if not (font and font.GetFont) then return nil end
    local path, size = font:GetFont()
    if not (path and size) then return nil end
    return Ellesmere:Font() or path, math.max(6, math.floor(size * (tonumber(Config().FontSize) or 16) / 16 + .5))
end
local function Pictured() return not Addon:Profile("Frame").HidePortrait end
-- The words' face on the measuring string, so wrapping and paging measure at Text Size.
local function Measure(subtitle)
    local path, size = WordsFont()
    if path then subtitle.measure:SetFont(path, size, "") end
    return path, size
end

local Prefix = Transcript.Prefix

--- Pages and wrapped rows can both cut through a word, so `walk` carries the cut to the next call.
local function Walk(words, walk, n, visit)
    while n > 0 do
        local word = words[walk.index]
        local count = math.min(n, word.count - walk.used)
        visit(word, walk.used, count)
        n, walk.used = n - count, walk.used + count
        if walk.used == word.count then walk.index, walk.used = walk.index + 1, 0 end
    end
end

local HIGHLIGHT = Transcript.HIGHLIGHT
-- `text` with its characters `from` (after that many) through `to` lit.
local function Light(text, from, to)
    local head = Prefix(text, math.max(0, from))
    local through = Prefix(text, to)
    return head .. HIGHLIGHT .. through:sub(#head + 1) .. "|r" .. text:sub(#through + 1)
end

-- Sentences with their trailing space kept, so joining them gives back the text exactly.
-- LoreTeller trimmed them and then measured what was left over against the untrimmed text,
-- which repeated the tail of any line with spaces in it.
-- Chinese and Japanese end a sentence with a full-width mark and no space after it: a piece is
-- cut after each, so text with no spaces still has sentence ends to page at.
local WIDE_ENDS = { "\227\128\130", "\239\188\129", "\239\188\159" } -- 。！？
local function SplitWide(piece, into)
    while true do
        local cut
        for _, mark in ipairs(WIDE_ENDS) do
            local _, finish = string.find(piece, mark, 1, true)
            if finish and (not cut or finish < cut) then cut = finish end
        end
        if not cut or cut >= string.len(piece) then break end
        into[#into + 1] = string.sub(piece, 1, cut)
        piece = string.sub(piece, cut + 1)
    end
    into[#into + 1] = piece
end
local function Sentences(text)
    local sentences = {}
    local start, search = 1, 1
    while true do
        -- A closing quote or bracket after the stop belongs to the sentence it closes.
        local stop, finish = text:find("[%.!?]+[\"')%]]*%s*", search)
        if not stop then break end
        -- Three dots are a pause, not a sentence end. A fourth dot still ends the sentence.
        local afterEllipsis = text:match("^%.[ \t]*%.[ \t]*%.()", stop)
        if afterEllipsis and text:sub(afterEllipsis, afterEllipsis) ~= "." then
            search = afterEllipsis
        else
            SplitWide(text:sub(start, finish), sentences)
            start = finish + 1
            search = start
        end
    end
    local tail = text:sub(start)
    if tail:find("%S") then SplitWide(tail, sentences) end
    return sentences
end

-- A phrase ends after a comma, semicolon, colon or dash, Latin or CJK. A closing quote or bracket,
-- and the space after, stay with it.
local PHRASE_ENDS = { [","] = true, [";"] = true, [":"] = true, ["\226\128\148"] = true, ["\226\128\147"] = true,
    ["\239\188\140"] = true, ["\227\128\129"] = true, ["\239\188\155"] = true, ["\239\188\154"] = true }
local PHRASE_CLOSERS = { ['"'] = true, ["'"] = true, [")"] = true, ["]"] = true, ["\226\128\157"] = true,
    ["\226\128\153"] = true, ["\227\128\141"] = true, ["\227\128\143"] = true, ["\239\188\137"] = true }
local function Phrases(sentence)
    local chars = {}
    for char in sentence:gmatch(UTF8_CHAR) do chars[#chars + 1] = char end
    local phrases, current, i = {}, "", 1
    while i <= #chars do
        local char = chars[i]
        current = current .. char
        -- "--", as the lore writes a dash in plain text.
        local dash = char == "-" and chars[i + 1] == "-"
        if dash then
            i = i + 1
            current = current .. chars[i]
        end
        if PHRASE_ENDS[char] or dash then
            while chars[i + 1] and PHRASE_CLOSERS[chars[i + 1]] do
                i = i + 1
                current = current .. chars[i]
            end
            while chars[i + 1] and chars[i + 1]:find("^%s$") do
                i = i + 1
                current = current .. chars[i]
            end
            phrases[#phrases + 1] = current
            current = ""
        end
        i = i + 1
    end
    if current:find("%S") then phrases[#phrases + 1] = current end
    return phrases
end

function Subtitle:Width(text)
    self.measure:SetText(text)
    return self.measure:GetStringWidth()
end

function Subtitle:Wrap(text)
    local limit, lines, line = WIDTH - PAD * 2, {}, ""
    local function Add(piece, joiner)
        local trial = line == "" and piece or line .. joiner .. piece
        if line == "" or self:Width(trial) <= limit then
            line = trial
        else
            lines[#lines + 1] = line
            line = piece
        end
    end
    for word in text:gmatch("%S+") do
        if self:Width(word) <= limit then
            Add(word, " ")
        else
            -- A word wider than a line, a long name or text written without spaces, breaks
            -- between characters, as the docked captions do.
            local joiner = " "
            for char in word:gmatch(UTF8_CHAR) do
                Add(char, joiner)
                joiner = ""
            end
        end
    end
    if line ~= "" then lines[#lines + 1] = line end
    return lines
end

--- Pages of whole sentences, at most PageSentences() and MAX_LINES lines each. A longer sentence turns
--- at its phrases, and only a longer phrase between words. Joined, the pages give back the text's
--- words in order, which page timing relies on.
function Subtitle:Paginate(text)
    local most = PageSentences()
    self.pageSentences = most
    local function Fits(candidate) return #self:Wrap(candidate) <= MAX_LINES end
    local sentences = Sentences(text)
    if #sentences <= most and Fits(text) then return { text } end
    local pages, page, count = {}, "", 0
    local function Close()
        if page:find("%S") then pages[#pages + 1] = (page:gsub("%s+$", "")) end
        page, count = "", 0
    end
    -- A phrase longer than MAX_LINES, cut between words into runs that fit.
    local function Cut(piece)
        local runs, run = {}, ""
        for word, space in piece:gmatch("(%S+)(%s*)") do
            if run ~= "" and not Fits(run .. word) then
                runs[#runs + 1] = run
                run = ""
            end
            if Fits(word) then
                run = run .. word .. space
            else
                -- An unbroken run longer than a page, as in text without spaces, is cut between characters.
                for char in word:gmatch(UTF8_CHAR) do
                    if run ~= "" and not Fits(run .. char) then
                        runs[#runs + 1] = run
                        run = ""
                    end
                    run = run .. char
                end
                run = run .. space
            end
        end
        if run:find("%S") then runs[#runs + 1] = run end
        return runs
    end
    for _, sentence in ipairs(sentences) do
        if Fits(sentence) then
            if count >= most or (page ~= "" and not Fits(page .. sentence)) then Close() end
            page, count = page .. sentence, count + 1
        else
            Close()
            for _, phrase in ipairs(Phrases(sentence)) do
                for _, part in ipairs(Fits(phrase) and { phrase } or Cut(phrase)) do
                    if page ~= "" and not Fits(page .. part) then Close() end
                    page = page .. part
                end
            end
            Close()
        end
    end
    Close()
    return pages
end

function Subtitle:Build()
    local frame = CreateFrame("Frame", "SpokenSubtitleFrame", UIParent)
    self.frame = frame
    frame:SetSize(WIDTH, 100)
    -- Low, under every panel: the map, the quest log or Lore of Azeroth opened over a line in
    -- progress covers the words, rather than the words lying across the window.
    frame:SetFrameStrata("LOW")
    -- The strata Addon:ApplyHost restores when the host lets go.
    frame.spokenBaseStrata = "LOW"
    frame:SetClampedToScreen(true)
    -- A subtitle mid-screen would swallow clicks on the world and the camera's right-drag.
    frame:EnableMouse(false)
    frame:EnableMouseWheel(false)
    frame:SetScript("OnUpdate", function(_, elapsed) self:Tick(elapsed) end)
    frame:RegisterEvent("GLOBAL_MOUSE_DOWN")
    frame:RegisterEvent("GLOBAL_MOUSE_UP")
    frame:SetScript("OnEvent", function(_, event, button)
        if event == "GLOBAL_MOUSE_DOWN" then self:Pressed(button) else self:Released(button) end
    end)
    frame:Hide()
    self:Place()

    self.shadow = frame:CreateTexture(nil, "BACKGROUND")
    self.shadow:SetTexture(SHADOW)
    -- Hung from the top, so an eased height grows downward.
    self.shadow:SetPoint("TOP", frame, "TOP", 0, 0)
    -- Sized before the buttons' row hangs from it: a texture sized later places the row but not the
    -- buttons in it, and the first line would show none.
    self.shadow:SetSize(WIDTH, 100)
    self:BuildControls()

    -- One frame for the row over the words, so Show Name and Title hides it whole.
    local row = CreateFrame("Frame", nil, frame)
    row:SetAllPoints()
    self.nameRow = row
    self.title = row:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    self.title:SetJustifyH("LEFT")
    self.title:SetTextColor(1, .82, 0)
    self.title:SetShadowColor(0, 0, 0, 1)
    self.title:SetShadowOffset(1, -1)
    self.dot = row:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    self.dot:SetTextColor(.62, .62, .62)
    self.dot:SetShadowColor(0, 0, 0, 1)
    self.dot:SetShadowOffset(1, -1)
    self.dot:SetText(SEPARATOR)
    -- Cut short with an ellipsis where the row would run too wide.
    self.label = row:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    self.label:SetJustifyH("LEFT")
    self.label:SetWordWrap(false)
    self.label:SetTextColor(.62, .62, .62)
    self.label:SetShadowColor(0, 0, 0, 1)
    self.label:SetShadowOffset(1, -1)
    -- No window shows the stop, so "(paused)" takes the label's place, fading across.
    self.pausedLabel = row:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    self.pausedLabel:SetJustifyH("LEFT")
    self.pausedLabel:SetTextColor(.62, .62, .62)
    self.pausedLabel:SetShadowColor(0, 0, 0, 1)
    self.pausedLabel:SetShadowOffset(1, -1)
    self.pausedLabel:SetText(format("(%s)", L.SUBTITLE_STOPPED))
    self.pausedLabel:Hide()
    self.pausedAlpha = 0
    self:BuildPicture()

    -- Guarded as a whole: a progress bar that fails to build leaves the subtitle without one, and
    -- says why in chat once, rather than leaving the subtitle half built and erroring every frame.
    local built, why = pcall(self.BuildProgress, self)
    if not built then
        print("|cff66bbffSpoken:|r progress bar: " .. tostring(why))
        self.track = CreateFrame("Frame", nil, frame)
        self.fill = self.track:CreateTexture(nil, "ARTWORK")
        self.spark = self.track:CreateTexture(nil, "OVERLAY")
        self.fillRoom, self.progressHeight, self.progressBroken = 0, 0, true
    end

    -- Why the line has not started, "• (Waiting for combat to end.)", and the lines waiting, "• +2".
    self.heldDot = row:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    self.held = row:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    self.moreDot = row:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    self.more = row:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    for _, part in ipairs({ self.heldDot, self.held, self.moreDot, self.more }) do
        part:SetTextColor(.62, .62, .62)
        part:SetShadowColor(0, 0, 0, 1)
        part:SetShadowOffset(1, -1)
    end
    -- The speaker's name white, as on EllesmereUI's windows.
    Ellesmere:Refont(self.title, true)
    for _, part in ipairs({ self.dot, self.label, self.pausedLabel, self.heldDot, self.held, self.moreDot, self.more }) do
        Ellesmere:Refont(part)
    end
    self.heldDot:SetText(SEPARATOR)
    self.moreDot:SetText(SEPARATOR)
    self.moreHover = Actions.WaitingHover(self.more)
    self.morePulse = Actions.Pulse(self.more)
    self.waiting = 0

    -- Clips the words, so a line gliding past an edge is cut there, not drawn over the name row or
    -- the progress line.
    self.words = CreateFrame("Frame", nil, frame)
    if self.words.SetClipsChildren then self.words:SetClipsChildren(true) end

    -- Unwrapped, so its width is the true width of a candidate line.
    self.measure = frame:CreateFontString(nil, "OVERLAY", "QuestFont")
    self.measure:SetWordWrap(false)
    self.measure:Hide()
    self.lines = {}
end

--- `self.track` is the frame the fill runs along; `self.fillRoom`, how far in from each end it runs.
function Subtitle:BuildProgress()
    local bar = Actions.ProgressBar(self.frame)
    -- Hung from the background's foot, so the bar follows it as it eases.
    bar.track:SetPoint("BOTTOM", self.shadow, "BOTTOM", 0, BOTTOM_PAD)
    self.track, self.fill, self.spark = bar.track, bar.fill, bar.spark
    self.fillRoom, self.progressHeight = bar.room, bar.height
end

-- The Small Window's face, PICTURE across. Its badge is drawn at the face's own scale, a little
-- over, not grown to the least a page's face has: at 36 that would cover half the face.
function Subtitle:BuildPicture()
    local face = Face.Build(self.nameRow, PICTURE, nil, PICTURE * 16 / 90 + 2)
    self.picture, self.viewport, self.badge, self.ring = face, face.viewport, face.badge, face.ring
end

--- The speaker's face where one was captured, else the clip's own picture, with its badge.
function Subtitle:ConfigurePicture(clip)
    Face.Show(self.picture, clip)
end

function Subtitle:NameShown()
    return Config().SubtitleName ~= false
end

function Subtitle:RowHeight()
    if not self:NameShown() then
        return (self.shownPaused or self.heldText) and (self.pausedLabel:GetStringHeight() or 0) or 0
    end
    return math.max(Pictured() and PICTURE or 0, self.title:GetStringHeight() or 0)
end

--- Whether "+N" shows: with Show Name off, only behind a stop.
function Subtitle:CountShown(paused)
    return (self:NameShown() or paused) and (self.waiting or 0) > 0
end

function Subtitle:CountWidth()
    return LABEL_GAP + (self.moreDot:GetStringWidth() or 0) + LABEL_GAP + (self.more:GetStringWidth() or 0)
end

--- The row's visible width, so it centres on what shows. The title is cut to keep it within WIDTH.
function Subtitle:RowWidth(paused)
    -- Show Name off still shows Stopped, why the line waits and, behind a stop, the count: each says
    -- why nothing is being read.
    if not self:NameShown() then
        local width = paused and (self.pausedLabel:GetStringWidth() or 0) or 0
        if self.heldText then
            if paused then width = width + LABEL_GAP + (self.heldDot:GetStringWidth() or 0) + LABEL_GAP end
            width = width + (self.held:GetStringWidth() or 0)
        end
        if self:CountShown(paused) then width = width + self:CountWidth() end
        return width
    end
    local start = (Pictured() and PICTURE + PICTURE_GAP or 0) + (self.title:GetStringWidth() or 0)
    -- Why it waits and the waiting count, their room taken first so a long title is cut rather
    -- than they.
    local more = 0
    if self.heldText then
        more = LABEL_GAP + (self.heldDot:GetStringWidth() or 0) + LABEL_GAP + (self.held:GetStringWidth() or 0)
    end
    if self:CountShown(paused) then more = more + self:CountWidth() end
    if self.labelText then
        local lead = LABEL_GAP + (self.dot:GetStringWidth() or 0) + LABEL_GAP
        self.label:SetWidth(0)
        local label = math.min(self.label:GetStringWidth() or 0, math.max(0, WIDTH - PAD * 2 - start - lead - more))
        self.label:SetWidth(math.max(1, label))
        return start + lead + (paused and (self.pausedLabel:GetStringWidth() or 0) or label) + more
    end
    -- With no label, Stopped follows a dot of its own.
    local dot = LABEL_GAP + (self.dot:GetStringWidth() or 0) + LABEL_GAP
    return start + (paused and dot + (self.pausedLabel:GetStringWidth() or 0) or 0) + more
end

-- Hidden at 0: an addon that recolours the text sets its alpha back.
local function Fade(text, alpha)
    text:SetAlpha(alpha)
    text:SetShown(alpha > 0)
end

--- The label and Stopped, one fading out as the other fades in.
function Subtitle:PaintStopped()
    local named, stopped = self:NameShown(), self.pausedAlpha
    -- With no label the dot is Stopped's, fading with it.
    Fade(self.dot, named and (self.labelText and 1 or stopped) or 0)
    Fade(self.label, named and 1 - stopped or 0)
    Fade(self.pausedLabel, stopped)
end

function Subtitle:PlaceRow(left)
    left = math.floor(left + .5)
    local textY = -TOP_PAD - math.floor((self:RowHeight() - (self.title:GetStringHeight() or 0)) / 2)
    local named, pictured = self:NameShown(), Pictured()
    self.picture:SetShown(pictured and named)
    self.title:SetShown(named)
    self:PaintStopped()
    self.picture:ClearAllPoints()
    self.picture:SetPoint("TOPLEFT", self.frame, "TOP", left, -TOP_PAD)
    self.title:ClearAllPoints()
    self.title:SetPoint("TOPLEFT", self.frame, "TOP", left + (pictured and PICTURE + PICTURE_GAP or 0), textY)
    self.dot:ClearAllPoints()
    self.dot:SetPoint("LEFT", self.title, "RIGHT", LABEL_GAP, 0)
    self.label:ClearAllPoints()
    self.label:SetPoint("LEFT", self.dot, "RIGHT", LABEL_GAP, 0)
    self.pausedLabel:ClearAllPoints()
    if named then
        self.pausedLabel:SetPoint("LEFT", self.dot, "RIGHT", LABEL_GAP, 0)
    else
        self.pausedLabel:SetPoint("TOPLEFT", self.frame, "TOP", left, textY)
    end
    -- Then why it waits and the count, each after a dot; with Show Name off and nothing before it,
    -- why it waits starts the row, and the count shows only behind a stop.
    local last = self.shownPaused and self.pausedLabel or (named and (self.labelText and self.label or self.title))
    local parts = { { self.heldDot, self.held, self.heldText ~= nil },
        { self.moreDot, self.more, self:CountShown(self.shownPaused) } }
    for _, part in ipairs(parts) do
        local dot, text, shown = part[1], part[2], part[3]
        dot:SetShown(shown and last and true or false)
        text:SetShown(shown)
        if text == self.more then self.moreHover:SetShown(shown) end
        if shown then
            text:ClearAllPoints()
            if last then
                dot:ClearAllPoints()
                dot:SetPoint("LEFT", last, "RIGHT", LABEL_GAP, 0)
                text:SetPoint("LEFT", dot, "RIGHT", LABEL_GAP, 0)
            else
                text:SetPoint("TOPLEFT", self.frame, "TOP", left, textY)
            end
            last = text
        end
    end
end

-- The centre and the top edge, not a corner: the frame is as wide as its longest line, so
-- it has to grow out from its middle and down from its top to stay where it was put.
-- Its top edge in the screen's units, divided by the subtitle's own size when placed: an
-- anchor's offsets are counted in the frame's scale, so resizing it would otherwise move it.
-- Its middle stays where it was put, so the frame grows out from there as lines change.
function Subtitle:Top()
    local saved = Addon:Layout().Subtitle
    return type(saved) == "table" and tonumber(saved.top) or DEFAULT_TOP
end

--- How far its middle is right of the screen's, in UI units: 0 until it is dragged sideways.
function Subtitle:Across()
    local saved = Addon:Layout().Subtitle
    return type(saved) == "table" and tonumber(saved.x) or 0
end

function Subtitle:Place(top, across)
    -- The size the player chose, not the frame's scale: over a host that scale makes up for
    -- the host's, and the offset is counted in the effective scale, which hosting keeps.
    local scale = self.frame.spokenBaseScale or self.frame:GetScale() or 1
    self.frame:ClearAllPoints()
    self.frame:SetPoint("TOP", UIParent, "BOTTOM", (across or self:Across()) / scale, (top or self:Top()) / scale)
end

--- Put where a drag has brought it: its top edge and its middle, kept as its place.
function Subtitle:Drop(left, top, width)
    local across = left + width / 2 - UIParent:GetWidth() / 2
    Addon:Layout().Subtitle = { top = top, x = across }
    self:Place(top, across)
end

function Subtitle:Line(index)
    local line = self.lines[index]
    if line then return line end
    line = self.words:CreateFontString(nil, "OVERLAY", "QuestFont")
    line:SetJustifyH("LEFT")
    line:SetJustifyV("TOP")
    line:SetWordWrap(false)
    line:SetTextColor(1, 1, 1)
    line:SetShadowColor(0, 0, 0, 1)
    line:SetShadowOffset(1, -1)
    self.lines[index] = line
    return line
end

-- Each line gets a slot of its finished width, centred, and its letters are typed in from
-- the left of it: the text fills in without re-centring or wobbling as it grows.
function Subtitle:Layout(page)
    local path, size = Measure(self)
    -- Measure puts the words' face back; a clip's own goes over it, or lines are cut to the
    -- wrong width.
    Addon:ClipFont(self.measure, self.clip)
    self.measure:SetText("Ag")
    local lineHeight = self.measure:GetStringHeight()
    local named = self:NameShown()
    self.nameRow:SetShown(named or self.shownPaused or self.heldText ~= nil)
    local titleHeight, widest = self:RowHeight(), self:RowWidth(self.shownPaused)
    local titleGap = titleHeight > 0 and TITLE_GAP or 0
    self.rows = {}
    for index, wrapped in ipairs(self:Wrap(page.text)) do
        local width = self:Width(wrapped)
        widest = math.max(widest, width)
        self.rows[index] = { text = wrapped, count = Characters(wrapped) }
        local line = self:Line(index)
        if path then line:SetFont(path, size, "") end
        Addon:ClipFont(line, self.clip)
        line:SetWidth(width + 2)
        line:SetText("")
    end
    for index = #self.rows + 1, #self.lines do
        self.lines[index]:SetText("")
        self.lines[index]:Hide()
    end
    self.shownRows = Rolling() and math.min(#self.rows, Shown()) or #self.rows
    self.lineStep, self.wordsTop = lineHeight + LINE_GAP, TOP_PAD + titleHeight + titleGap
    self.rollTop, self.rollTarget = 1, 1
    local wordsHeight = self.shownRows * self.lineStep - LINE_GAP
    -- Line by line, the clip reaches a line past the words each way, over the gaps to the name and
    -- the progress line, so a line gliding out or in has faded to nothing before the edge cuts it.
    -- Otherwise a few pixels, for the letters' tops and tails.
    local room = Rolling() and self.lineStep or 4
    self.words:ClearAllPoints()
    self.words:SetPoint("TOPLEFT", self.frame, "TOPLEFT", 0, -(self.wordsTop - room))
    self.words:SetPoint("TOPRIGHT", self.frame, "TOPRIGHT", 0, -(self.wordsTop - room))
    self.words:SetHeight(wordsHeight + 2 * room)
    self:PlaceLines()
    local wordsBottom = self.wordsTop + wordsHeight
    self.progressShown = self:ProgressWanted()
    for _, part in ipairs({ self.track, self.fill, self.spark }) do part:SetShown(self.progressShown) end
    -- As far under the words as the words are under the name: the name sits in the middle of the
    -- picture's height, so its gap is the row's spare half and TITLE_GAP.
    local gap = TITLE_GAP + (named and math.floor((titleHeight - (self.title:GetStringHeight() or 0)) / 2) or 0)
    self.progressGap = gap
    if self.progressShown then wordsBottom = wordsBottom + gap + self.progressHeight end
    self.rowsWidest, self.rowsHeight = widest, wordsBottom + BOTTOM_PAD
    self:Fit()
    -- Wrapping drops spaces and can split words, so word offsets have to cross rows.
    local walk, offset, chars = { index = 1, used = 0 }, 0, 0
    local function Mark(word, used, count)
        if used == 0 then word.textStart = chars end
        chars = chars + count
        if used + count == word.count then word.textEnd = chars end
    end
    for _, row in ipairs(self.rows) do
        local nextByte = 1
        chars = offset
        for first, after in row.text:gmatch("()%S+()") do
            chars = chars + Characters(row.text:sub(nextByte, first - 1))
            Walk(page.words, walk, Characters(row.text:sub(first, after - 1)), Mark)
            nextByte = after
        end
        offset = offset + row.count
    end
    self.revealed = nil
end

--- The page on screen laid out again where it has scrolled to.
function Subtitle:Relayout()
    local top, target = self.rollTop, self.rollTarget
    self:Layout(self.pages[self.page])
    self.rollTop, self.rollTarget = top, target
end

--- Line by line, the row leaving at the top fades out as it glides up and the one coming in fades
--- in; rows outside the window are hidden. The page's own fade multiplies over that.
function Subtitle:PlaceLines()
    local top = self.rollTop or 1
    local first = math.floor(top)
    local fraction = top - first
    local shown, step, fade = self.shownRows or 0, self.lineStep or 0, self.lineAlpha or 1
    for index, line in ipairs(self.lines) do
        local row = index - first
        local visible = self.rows and index <= #self.rows and row >= 0
            and (row < shown or (row == shown and fraction > 0))
        if visible then
            line:ClearAllPoints()
            line:SetPoint("TOP", self.frame, "TOP", 0, -(self.wordsTop + (row - fraction) * step))
            line:SetAlpha(fade * (row == 0 and 1 - fraction or row == shown and fraction or 1))
        end
        line:SetShown(visible and true or false)
    end
end

--- The row holding the page's character `n`, counted from 0.
function Subtitle:RowOf(n)
    local total = 0
    for index, row in ipairs(self.rows or {}) do
        total = total + row.count
        if n < total then return index end
    end
    return math.max(1, #(self.rows or {}))
end

--- Line by line, scrolls so the row holding character `at` sits at the window's foot, never past
--- the last row.
function Subtitle:Follow(at)
    if not Rolling() then return end
    local rows, shown = #(self.rows or {}), self.shownRows or 1
    local row = self:RowOf(math.max(0, at))
    self.rollTarget = math.max(1, math.min(row - shown + 1, rows - shown + 1))
end

function Subtitle:Fit()
    if not self.rowsWidest then return end
    local row = self:RowWidth(self.shownPaused)
    local widest = math.max(self.rowsWidest, row)
    -- A new line starts in place; a pause slides the row to its new middle.
    self.rowWant = -row / 2
    if not self.rowLeft then self.rowLeft = self.rowWant end
    self:PlaceRow(self.rowLeft)
    local height = self.rowsHeight
    self.shadowWant = { w = widest + SHADOW_REACH * 2, h = math.max(48, height) }
    if not self.shadowSize then
        self.shadowSize = { w = self.shadowWant.w, h = self.shadowWant.h }
        self.shadow:SetSize(self.shadowSize.w, self.shadowSize.h)
    end
    self.frame:SetWidth(math.max(widest + PAD * 2, self.controls:GetWidth()))
    self:FitHeight()
end

--- Tall enough for the words and the controls under them, so the clamp keeps the grabber on the
--- screen, the shadow's larger size while it eases between pages included.
function Subtitle:FitHeight()
    self.frame:SetHeight(math.max(self.shadowWant.h, self.shadowSize.h) + CONTROL_OFFSET + CONTROL_SIZE)
end

--- The rows as the typing has them: each holds the letters typed so far, so nothing yet to come
--- is ever on screen. Only the part of `lit` already typed can be lit.
function Subtitle:Reveal(count, lit)
    if count == self.revealed and lit == self.revealedLit then return end
    self.revealed, self.revealedLit = count, lit
    local from, to
    if lit then
        from, to = lit.textStart, math.min(lit.textEnd, count)
        if to <= from then from, to = nil, nil end
    end
    local offset = 0
    for index, row in ipairs(self.rows) do
        local text = count >= row.count and row.text or Prefix(row.text, count)
        if from and to > offset and from < offset + row.count then
            text = Light(text, from - offset, to - offset)
        end
        self.lines[index]:SetText(text)
        count = math.max(0, count - row.count)
        offset = offset + row.count
    end
end

--- Every setting Prepare and Layout read, as one string: when it changes, Update lays the line out
--- again.
function Subtitle:LayoutKey()
    local _, size = WordsFont()
    return PageSentences() .. ":" .. tostring(Rolling()) .. ":" .. Shown() .. ":" .. tostring(size)
        .. ":" .. tostring(self:NameShown()) .. ":" .. tostring(Pictured()) .. ":" .. tostring(self:ProgressWanted())
end

function Subtitle:Prepare(clip, text)
    Measure(self)
    self.layoutKey = self:LayoutKey()
    self.clip, self.page = clip, nil
    self.pageFade, self.shadowSize = nil, nil
    for _, line in ipairs(self.lines or {}) do line:SetAlpha(1) end
    local title, label = Actions.Speaker(clip), Actions.Label(clip)
    if title == "" then title, label = label, nil end
    self.titleText, self.labelText, self.shownPaused = title, label, nil
    -- The waiting count as it is now, so a line that follows a skip lays its row out once, with
    -- the count already in, rather than sliding as if lines had just been added.
    self.rowLeft, self.share = nil, 0
    self:SetWaiting(self:Waiting())
    self:SetHeld(self:Held())
    -- The measure too: pages are cut by the width of the text in the face it is drawn in.
    for _, text in ipairs({ self.title, self.label, self.measure }) do Addon:ClipFont(text, clip) end
    self.title:SetText(title)
    self.label:SetText(label or "")
    self:PaintStopped()
    self:ConfigurePicture(clip)
    -- A clip with no usable length still pages and types at a reading pace.
    local duration = tonumber(clip.length)
    if not duration or duration <= 0 then duration = math.max(3, Characters(text) * .072) end
    local words, weight = Transcript.words, Transcript.totalWeight
    local timed = Transcript.timed
    if Transcript.clip ~= clip or Transcript.text ~= text then
        words, weight = Transcript:Split(text)
        timed = false
    end
    self.duration, self.totalWeight = duration, weight
    self.pages = {}
    local walk = { index = 1, used = 0 }
    local shift
    for _, part in ipairs(Rolling() and { text } or self:Paginate(text)) do
        local page = { text = part, count = Characters(part), words = {}, start = 0 }
        -- Pagination preserves non-space characters, even where a page cuts through a word.
        Walk(words, walk, Characters((part:gsub("%s+", ""))), function(word, used, count)
            local start, finish = Transcript.SliceTime(word, used, count)
            page.words[#page.words + 1] = { count = count, start = start, finish = finish }
        end)
        if #self.pages > 0 then
            page.start = page.words[1].start / weight * duration
            -- An estimate can turn a short first page while the line is still fading in; a real
            -- time turns with the voice. Every later page moves too, or two short ones land on
            -- the same second and the first is skipped.
            if not timed then
                shift = shift or math.max(0, 1 - page.start)
                page.start = page.start + shift
            end
        end
        self.pages[#self.pages + 1] = page
    end
end

function Subtitle:Render()
    -- With no window there is no paused portrait to say so; the title says it instead.
    local paused = SoundQueue:IsPaused() and not self.sample
    if paused then
        local word = format("(%s)", Actions.HaltWord())
        if self.pausedLabel:GetText() ~= word then
            self.pausedLabel:SetText(word)
            self.shownPaused = nil
        end
    end
    if paused ~= self.shownPaused then
        self.shownPaused = paused
        -- With Show Name off the row is there only while stopped, so the words move for it.
        if self:NameShown() or not self.page then self:Fit() else self:Relayout() end
    end
    local elapsed = self.sample and 0 or Transcript:AudioElapsed()
    local index = 1
    for i, page in ipairs(self.pages) do
        if elapsed >= page.start then index = i end
    end
    if index ~= self.page then
        if self.page and self.pages[self.page] and not self.sample then
            -- The page on screen fades out first; Animate lays the next one out once it has gone.
            -- A fade already going out just heads for the newer page; one coming in turns back
            -- from the opacity it has reached rather than jumping to full.
            local fade = self.pageFade
            if fade and fade.phase == "out" then
                fade.to = index
            elseif not (fade and fade.to == index) then
                local from = fade and fade.alpha or 1
                self.pageFade = { to = index, t = (1 - from) * PAGE_OUT, phase = "out" }
            end
            index = self.page
        else
            self.page = index
            self:Layout(self.pages[index])
        end
    end
    local page = self.pages[index]
    local cfg = Config()
    -- Keep the old page readable if a replay moves the audio back during a fade.
    if self.sample or (self.pageFade and self.pageFade.phase == "out") then
        self:Reveal(page.count)
        return
    end
    local progress = elapsed / self.duration
    local at = progress * self.totalWeight
    local typed, active = 0, nil
    if Transcript.hasStarted then
        typed = page.count
        for _, word in ipairs(page.words) do
            if at < word.start then typed = word.textStart break end
            if at < word.finish then
                active = word
                typed = cfg.TypewriterBy == "word" and word.textEnd
                    or word.textStart + Transcript.TypedChars(progress, self.totalWeight, word, word.count)
                break
            end
        end
    end
    local follow = typed - 1
    if not cfg.Typewriter and active then follow = active.textStart end
    self:Follow(follow)
    self:Reveal(cfg.Typewriter and typed or page.count, cfg.HighlightWord and active or nil)
end

-- Shown once the audio has begun: the typing is paced to the voice, and before it starts there
-- is nothing to type. A stopped queue and a line held back are the exceptions. With no window on
-- screen, a subtitle saying "Stopped" or why the line waits (a fight, the NPC's own greeting) is
-- the only sign of why nothing is being read. Not while Immersion's window shows the line.
function Subtitle:Wanted()
    return Addon:ShowsNarrator(Transcript.clip) and Addon:DisplayStyle() == "subtitle" and Transcript.clip ~= nil
        and Transcript.text ~= "" and not Actions.ImmersionOpen() and (Transcript.hasStarted or SoundQueue:IsPaused()
        or SoundQueue:GetHeldReason(Transcript.clip) ~= nil)
end

function Subtitle:SetWanted(wanted)
    if self.wanted == wanted then return end
    self.wanted = wanted
    self.fadeFrom = self.frame:IsShown() and self.frame:GetAlpha() or 0
    self.fadeTime = 0
    if wanted then
        self.frame:SetAlpha(self.fadeFrom)
        self.frame:Show()
    end
end

function Subtitle:Update()
    if not Addon.db then return end
    -- A real line always takes the place of the sample.
    local speaking = self:Wanted() and true or false
    if speaking then self.sample = nil end
    local wanted = speaking or self.sample ~= nil
    if not self.frame then
        if not wanted then return end
        self:Build()
        -- Before it first shows, so other addons hear of that too.
        Addon:WatchPlayerFrames()
    end
    self.shadow:SetAlpha(Config().SubtitleShadow or .5)
    self:UpdateControls()
    local scale = Config().SubtitleScale or 1
    -- Within a hair: the client keeps the scale as a float, and the setting is a double.
    if math.abs((self.frame.spokenBaseScale or 0) - scale) > .001 then
        self.frame.spokenBaseScale = scale
        self.frame:SetScale(scale)
        -- Built or resized while hosted: onto the host, scaled to match.
        Addon:ApplyHost(self.frame)
        self:Place()
    end
    local clip = speaking and Transcript.clip or self.sample
    if clip and clip == self.clip and self.pages and self.layoutKey ~= self:LayoutKey() then
        self:Prepare(self.clip, self.sample and L.SUBTITLE_SAMPLE_TEXT or Transcript.text)
    end
    if wanted and clip ~= self.clip then
        -- A line still on screen fades out first, as when it ends, and the new one fades in after it.
        if speaking and self.clip and self.frame:IsShown() and self.frame:GetAlpha() > 0 then
            self.switching = true
            self:SetWanted(false)
            return
        end
        self.switching = nil
        self:Prepare(clip, speaking and Transcript.text or L.SUBTITLE_SAMPLE_TEXT)
        -- Every new line fades in from nothing, the way LoreTeller showed each narration.
        self.wanted, self.fadeFrom, self.fadeTime = true, 0, 0
        self.frame:SetAlpha(0)
        self.frame:Show()
    end
    self:SetWanted(wanted)
    -- Report stays while the subtitle fades out, and goes with it (Tick).
    if speaking or self.sample then self:Corner(speaking and Transcript.clip or nil) end
    if self.wanted then
        self.revealed = nil
        self:Render()
    end
end

function Subtitle:Corner(clip)
    local action = Actions:CornerAction(clip)
    local button = self.reportButton
    button.action, button.clip = action, clip
    if action then
        button.glyph:SetTexture(action.icon)
        button:Show()
        self.report = button
    else
        button:Hide()
        self.report = nil
    end
    self:LayOutControls()
end

--- The grabber only while the subtitle can move, the playback buttons (Pause only for a line kept
--- as pieces), then Report if the line has it. Preview can be positioned without exposing playback actions for an unrelated queue.
function Subtitle:LayOutControls()
    local row = {}
    local movable = not Locked()
    self.mover:SetShown(movable)
    if movable then row[1] = self.mover end
    local playback = not self.sample
    local resumes = playback and SoundQueue:Resumes(self.clip)
    self.pauseButton:SetShown(resumes)
    for _, control in ipairs({ self.previous, self.pauseButton, self.pause, self.skip, self.eject }) do
        local shown = playback and (control ~= self.pauseButton or resumes)
        control:SetShown(shown)
        if shown then row[#row + 1] = control end
    end
    if self.report then row[#row + 1] = self.report end
    Actions.LayOutRow(self.controls, row, CONTROL_GAP)
    self:Fit()
end

--- They fade in while the pointer is over the subtitle or them, and out after it leaves (Tick).
function Subtitle:BuildControls()
    local frame = self.frame
    local controls = CreateFrame("Frame", nil, frame)
    controls:SetSize(CONTROL_SIZE * 7 + CONTROL_GAP * 6, CONTROL_SIZE)
    -- Hung from the background's foot, so the buttons follow it as it eases to a new size.
    controls:SetPoint("TOP", self.shadow, "BOTTOM", 0, -CONTROL_OFFSET)
    controls:SetFrameLevel(frame:GetFrameLevel() + 2)
    controls:SetAlpha(0)
    controls:Hide()
    self.controls, self.controlsAlpha = controls, 0
    controls:SetScript("OnMouseWheel", function(_, delta) self:Wheel(delta) end)

    local mover = Actions.RoundButton(controls, 16)
    mover:SetPoint("LEFT", controls, "LEFT", 0, 0)
    Actions.Glyph(mover.glyph, "move")
    mover:RegisterForDrag("LeftButton")
    mover:SetScript("OnDragStart", function()
        if Locked() then return end
        Actions.HideTipFor(mover)
        Snap.Start(frame, { locked = Locked, place = function(left, top, width) self:Drop(left, top, width) end })
    end)
    mover:SetScript("OnDragStop", function() self:StopMoving() end)
    mover:HookScript("OnEnter", function()
        SetCursor([[Interface\Cursor\UI-Cursor-Move]])
        GameTooltip:SetOwner(mover, "ANCHOR_TOP")
        GameTooltip:SetText(L.SUBTITLE_MOVE)
        GameTooltip:Show()
    end)
    mover:HookScript("OnLeave", function() SetCursor(nil) end)
    self.mover = mover
    local function HideControls()
        self:StopMoving()
        Actions.DropWheel(controls)
        Actions.HideTipFor(mover)
    end
    controls:SetScript("OnHide", HideControls)
    frame:SetScript("OnHide", HideControls)

    -- self.pause is Stop/Replay; Pause/Resume is self.pauseButton.
    self.pauseButton = Actions.PauseButton(controls, nil, function() self:UpdateControls() end)
    self.pauseButton:Hide()
    local pause = Actions.StopButton(controls, nil, function() self:UpdateControls() end)
    local previous = Actions.PreviousButton(controls)
    previous:SetPoint("LEFT", mover, "RIGHT", CONTROL_GAP, 0)
    self.previous = previous

    pause:SetPoint("LEFT", previous, "RIGHT", CONTROL_GAP, 0)
    self.pause = pause

    local skip = Actions.SkipButton(controls)
    skip:SetPoint("LEFT", pause, "RIGHT", CONTROL_GAP, 0)
    self.skip = skip
    local eject = Actions.EjectButton(controls)
    eject:SetPoint("LEFT", skip, "RIGHT", CONTROL_GAP, 0)
    self.eject = eject
    self:UpdateControls()

    -- Report, in the same ring, with the action's own bug icon: what the windows show in their
    -- corner, and what it does is the action's, as there.
    local report = Actions.RoundButton(controls)
    report:SetPoint("LEFT", eject, "RIGHT", CONTROL_GAP, 0)
    report:SetScript("OnClick", function()
        if report.action and report.action.onClick then report.action.onClick(report.clip) end
    end)
    report:SetScript("OnEnter", function()
        report.glyph:SetAlpha(1)
        if report.action and report.action.tooltip then
            GameTooltip:SetOwner(report, "ANCHOR_TOP")
            report.action.tooltip(GameTooltip)
            GameTooltip:Show()
        end
    end)
    Actions.OfferLogMenu(report)
    report:Hide()
    self.reportButton = report
end

--- The subtitle is under every panel, and a right-click on a map over it is the map's. "+N" covers
--- it too: the client does not say what a click there goes through to.
local function Uncovered()
    local focus
    if GetMouseFoci then focus = GetMouseFoci()[1] elseif GetMouseFocus then focus = GetMouseFocus() end
    return focus == nil or focus == WorldFrame
end

--- The client tells no facing in instances.
local function Turned(from)
    local facing = GetPlayerFacing()
    if not (from and facing) then return false end
    local turn = math.abs(facing - from)
    return math.min(turn, 2 * math.pi - turn) > CLICK_TURN
end

--- Any other button drops the press: both held walk the character. Only a line being spoken counts:
--- skipping a stopped one starts the voice again, and a waiting one would go unheard.
function Subtitle:Pressed(button)
    self.press = nil
    if button ~= "RightButton" or not Config().SubtitleRightClickSkip then return end
    if not self.wanted or not SoundQueue:IsPlaying(self.clip) then return end
    if IsMouseButtonDown and IsMouseButtonDown("LeftButton") then return end
    if self.frame:IsVisible() and Actions.PointerOver(self.shadow, SHADOW_REACH) and Uncovered() then
        self.press = { clip = self.clip, time = GetTime(), at = { GetCursorPosition() }, facing = GetPlayerFacing() }
    end
end

--- The client can hold the cursor still while the camera turns, so time and facing count too.
function Subtitle:Released(button)
    local press = self.press
    if button ~= "RightButton" or not press then return end
    self.press = nil
    -- The line can end or be stopped while the button is down.
    if not SoundQueue:IsPlaying(press.clip) then return end
    if GetTime() - press.time > CLICK_SECONDS or Actions.Dragged(press.at) or Turned(press.facing) then return end
    Actions.Skip()
end

--- Ctrl-wheel steps Subtitle Size, Ctrl-Shift-wheel Text Size (Actions.WheelSize). Its top stays
--- where it is: Place counts it in the screen's units.
function Subtitle:Wheel(delta)
    if Locked() then return end
    local text = Actions.WheelSize(delta, "SubtitleScale")
    if text then Actions.WheelTip(self.controls, text) end
end

function Subtitle:UpdateControls()
    Actions.SetPlayGlyph(self.pause, Actions.HeadState())
    Actions.SetPauseGlyph(self.pauseButton)
    Actions.SetPausable({ self.pauseButton, self.pause, self.previous, self.skip, self.eject })
    if self.pauseButton:IsShown() ~= (not self.sample and SoundQueue:Resumes(self.clip)) then
        self:LayOutControls()
    end
    if self.mover:IsShown() == Locked() then
        self:StopMoving()
        self:LayOutControls()
    end
end

function Subtitle:StopMoving()
    if Snap.Active() ~= self.frame then return end
    Snap.Stop()
    SetCursor(nil)
end

--- It takes the wheel only while Ctrl is held over it, unlocked: otherwise the wheel zooms the
--- camera. Asked every frame, since Ctrl goes down only just before the wheel turns.
function Subtitle:TakeWheel()
    Actions.TakeWheel(self.controls, Locked() or not self.frame:IsShown())
end

-- Shown through a drag, which can outrun the pointer; hidden once faded, so unseen buttons
-- take no clicks.
function Subtitle:FadeControls(elapsed)
    local controls = self.controls
    local over = Snap.Active() == self.frame or Actions.PointerOver(self.frame) or Actions.PointerOver(controls)
    if over and not controls:IsShown() then controls:Show() end
    local target = over and 1 or 0
    local step = (elapsed or 0) / CONTROLS_FADE
    local alpha = self.controlsAlpha
    if alpha < target then alpha = math.min(target, alpha + step) elseif alpha > target then alpha = math.max(target, alpha - step) end
    self.controlsAlpha = alpha
    controls:SetAlpha(alpha)
    if alpha == 0 and controls:IsShown() then controls:Hide() end
end

function Subtitle:Tick(elapsed)
    if self.fadeTime then
        self.fadeTime = self.fadeTime + elapsed
        local t = math.min(1, self.fadeTime / (self.wanted and FADE_IN or FADE_OUT))
        -- Eased out on the way in and in on the way out, as LoreTeller's animations were.
        local eased = self.wanted and 1 - (1 - t) * (1 - t) or t * t
        self.frame:SetAlpha(self.fadeFrom + ((self.wanted and 1 or 0) - self.fadeFrom) * eased)
        if t == 1 then
            self.fadeTime = nil
            if not self.wanted then
                self.frame:Hide()
                self.clip = nil
                self:Corner(nil)
                -- Faded out to make way for the next line: bring it in.
                if self.switching then self.switching = nil; self:Update() end
                return
            end
        end
    end
    if self.wanted and self.pages then self:Render() end
    if self.wanted and self.pages then self:CountWaiting() end
    -- A creature the client had not cached shows the book until its face comes.
    if self.wanted and self.clip and StaticPortrait:Resolved() then self:ConfigurePicture(self.clip) end
    self:ShowProgress()
    self:Animate(elapsed)
    self.morePulse:Step(elapsed)
    self:FadeControls(elapsed)
    self:TakeWheel()
    self.poll = (self.poll or 0) + elapsed
    if self.poll >= .2 then
        self.poll = 0
        self:UpdateControls()
    end
end

--- Held where the voice stopped while the queue is stopped, as the words are.
function Subtitle:ShowProgress()
    if not self.progressShown then return end
    -- Read only while this line speaks, so the bar fades out where the voice left it.
    local length = self.clip and tonumber(self.clip.length) or 0
    if self.wanted and not self.sample and length > 0 and Transcript.clip == self.clip then
        self.share = SoundQueue:Share(self.clip, Transcript:AudioElapsed())
    end
    local size = self.shadowSize or self.shadowWant
    local width = size and math.floor(size.w * PROGRESS_SHARE)
    if width then self.track:SetWidth(width) else width = self.track:GetWidth() or 0 end
    local room = math.max(0, width - 2 * self.fillRoom)
    self.fill:SetWidth(math.max(0.01, room * (self.share or 0)))
end

--- Lines waiting behind the one on screen, shown as "+2".
function Subtitle:Waiting()
    if self.sample or not self.clip or Transcript.clip ~= self.clip then return 0 end
    return math.max(0, SoundQueue:GetQueueSize() - 1)
end

function Subtitle:SetWaiting(waiting)
    self.waiting = waiting
    self.more:SetText(waiting > 0 and ("+" .. waiting) or "")
end

function Subtitle:CountWaiting()
    local waiting = self:Waiting()
    local held = self:Held()
    if waiting ~= self.waiting or held ~= self.heldText then
        -- The count swells when it grew behind a stop. Not from Prepare: a new line on screen is
        -- not one queued.
        if waiting > (self.waiting or 0) and SoundQueue:IsPaused() then self.morePulse:Start() end
        -- With Show Name off the row is there only while there is something to say, so the words
        -- move for it.
        local counted = self:CountShown(self.shownPaused)
        self:SetWaiting(waiting)
        local moves = (held ~= self.heldText or counted ~= self:CountShown(self.shownPaused)) and not self:NameShown()
        self:SetHeld(held)
        if moves and self.page then self:Relayout() else self:Fit() end
    end
end

--- Why the line on screen has not started, or nil. In words for a brief wait too: the subtitles
--- have no tooltip to say it in.
function Subtitle:Held()
    if self.sample or not self.clip or Transcript.clip ~= self.clip then return nil end
    return SoundQueue:GetHeldReason(self.clip)
end

function Subtitle:SetHeld(reason)
    self.heldText = reason
    self.held:SetText(reason and format("(%s)", reason) or "")
end

--- Whether the progress line is wanted: the setting on, and the bar built.
function Subtitle:ProgressWanted()
    return Config().SubtitleProgress ~= false and not self.progressBroken
end

--- The page's fade between pages, and the shadow easing to a new page's size.
function Subtitle:Animate(elapsed)
    local alpha = 1
    local fade = self.pageFade
    if fade then
        fade.t = fade.t + elapsed
        if fade.phase == "out" then
            alpha = 1 - math.min(1, fade.t / PAGE_OUT)
            if fade.t >= PAGE_OUT then
                self.page = fade.to
                self:Layout(self.pages[fade.to])
                fade.phase, fade.t, alpha = "in", 0, 0
                self:Render()
            end
        else
            local t = math.min(1, fade.t / PAGE_IN)
            alpha = 1 - (1 - t) * (1 - t)
            if t >= 1 then self.pageFade = nil end
        end
    end
    if self.pageFade then self.pageFade.alpha = alpha end
    local wantPaused = self.shownPaused and 1 or 0
    if self.pausedAlpha ~= wantPaused then
        local step = elapsed / PAUSED_FADE
        self.pausedAlpha = wantPaused > self.pausedAlpha and math.min(1, self.pausedAlpha + step)
            or math.max(0, self.pausedAlpha - step)
        self:PaintStopped()
    end
    if self.rowWant and self.rowLeft and self.rowLeft ~= self.rowWant then
        local k = math.min(1, elapsed * SIZE_EASE)
        self.rowLeft = self.rowLeft + (self.rowWant - self.rowLeft) * k
        if math.abs(self.rowLeft - self.rowWant) < .5 then self.rowLeft = self.rowWant end
        self:PlaceRow(self.rowLeft)
    end
    local top, target = self.rollTop, self.rollTarget
    if top and target and top ~= target then
        local moved = top + (target - top) * (1 - math.exp(-elapsed / GLIDE))
        if math.abs(target - moved) < 0.01 then moved = target end
        self.rollTop = moved
    end
    self.lineAlpha = alpha
    self:PlaceLines()

    local want, size = self.shadowWant, self.shadowSize
    if want and size and (size.w ~= want.w or size.h ~= want.h) then
        local k = math.min(1, elapsed * SIZE_EASE)
        size.w = size.w + (want.w - size.w) * k
        size.h = size.h + (want.h - size.h) * k
        if math.abs(size.w - want.w) < .5 and math.abs(size.h - want.h) < .5 then
            size.w, size.h = want.w, want.h
        end
        self.shadow:SetSize(size.w, size.h)
        self:FitHeight()
    end

end

--- A stand-in line, shown from the settings so the subtitle can be placed and sized without
--- waiting for someone to speak. The first real line replaces it; the settings hide it as
--- they close.
function Subtitle:ShowSample(shown)
    self.sample = shown and { present = { header = L.SUBTITLE_SAMPLE_TITLE }, length = 0 } or nil
    self:Update()
end

function Subtitle:IsShowingSample()
    return self.sample ~= nil
end

--- Back to the default spot, for a subtitle dragged somewhere it is no longer wanted.
function Subtitle:Reset()
    if Addon.db then Addon:Layout().Subtitle = nil end
    if self.frame then self:Place() end
end

function Subtitle:Describe()
    return format("subtitle player=%s visible=%s page=%d/%d typewriter=%s report=%s",
        tostring(Addon.db and Addon:PlayerStyle()), tostring(self.frame and self.frame:IsVisible()),
        self.page or 0, self.pages and #self.pages or 0, tostring(Config().Typewriter), self:ReportState())
end

--- Why the Report icon is or is not beside the subtitle, for /spoken diagnostics.
function Subtitle:ReportState()
    local clip = Transcript.clip
    if not clip then return "no-line" end
    local actions = clip.present and clip.present.actions
    if not actions then return "line-has-no-actions" end
    local hidden = Addon:Profile("Frame").HiddenActions or {}
    if hidden.report then return "hidden-by-setting" end
    if not self.report then return "not-built" end
    return format("built parent=%s shown=%s", self.report:GetParent() == self.controls and "controls" or "other",
        tostring(self.report:IsShown()))
end

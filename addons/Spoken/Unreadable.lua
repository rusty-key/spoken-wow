setfenv(1, SpokenEnv)

-- A page or a greeting in a language the character does not know. The client shows it in made-up
-- words and says nowhere that it did, so it is told by the words: they all come from the client's
-- own lists (Data/LanguageWords.lua). Such a text is never read or gathered; a notice is read
-- in its place.
Unreadable = {}

-- Measured on every text players sent and every line stored: no real one of five words has more
-- than 72% of them on the lists. "Do we have business?" has, so a shorter text is taken as real.
local MIN_WORDS = 5
local MIN_SHARE = .72
-- In a language with accents the client cuts its words short ("fus'obe" for "fus'obeah"). Shorter
-- starts than this are real words too often.
local MIN_PREFIX = 4

-- Bytes past ASCII are kept, so a word in another alphabet stays whole. Hyphens part words, on the
-- lists ("ahz-dagum") as on screen.
local WORD = "[%a'\128-\255]+"

local known

local function Known()
    if known then return known end
    known = {}
    for word in string.gmatch(SpokenLanguageWords, WORD) do
        for length = MIN_PREFIX, string.len(word) - 1 do
            known[string.sub(word, 1, length)] = true
        end
        known[word] = true
    end
    return known
end

local function Share(text)
    local words = Known()
    text = string.gsub(text, "\226\128\153", "'")
    -- Punctuation past ASCII, which would join the words either side of it: Latin (U+0080-00BF),
    -- general (U+2000-207F), Chinese (U+3000-303F) and full-width.
    text = string.gsub(text, "\194[\128-\191]", " ")
    text = string.gsub(text, "\226[\128\129][\128-\191]", " ")
    text = string.gsub(text, "\227\128[\128-\191]", " ")
    text = string.gsub(text, "\239\188[\128-\191]", " ")
    local count, found = 0, 0
    local function Take(word)
        -- Every letter is on some list, and says nothing: "S-M-R-T!".
        if string.len(word) == 1 then return end
        count = count + 1
        if words[string.lower(word)] then found = found + 1 end
    end
    for word in string.gmatch(text, WORD) do
        if words[string.lower(word)] then
            Take(word)
        else
            -- Written without spaces, as a Chinese text is: "SmaddaDeh".
            for part in string.gmatch(string.gsub(word, "(%l)(%u)", "%1 %2"), "%S+") do Take(part) end
        end
    end
    return count, count > 0 and found / count or 0
end

-- The window's text is asked about several times as it opens, by the reader and each of its buttons.
local lastText, lastAnswer

--- Whether `text`, as the client shows it, is one this character cannot read.
---@param text string|nil
---@return boolean
function Unreadable:Is(text)
    if type(text) ~= "string" then return false end
    if text ~= lastText then
        local count, share = Share(text)
        lastText, lastAnswer = text, count >= MIN_WORDS and share > MIN_SHARE
    end
    return lastAnswer
end

-- The notices are pages of the readables corpus that no book in the world holds, so they are
-- translated, voiced and packed as any page is. Frozen ids, as every page's.
local NOTICES = {
    written = { page = "nfe8dab2f-7a36-4f80-a676-424bfe154a8c", words = "UNREADABLE_WRITTEN" },
    spoken = { page = "n1faf24bb-708d-4a81-99d0-82a5cb6559e6", words = "UNREADABLE_SPOKEN" },
}
-- How long the words stay up where no voice pack reads them.
local WORDS_SECONDS = 4

--- What to play in place of an unreadable text: "written" on a page or an object, or "spoken" by an
--- NPC, for the part `source`. Nil where no pack has the recording and the part's narrator is
--- hidden, so there is nothing to hear or see.
---@param kind string
---@param source string
---@return table|nil notice { key, text, length, path?, pieces?, language?, packFolder?, voice?, textOnly? }
function Unreadable:Notice(kind, source)
    local notice = NOTICES[kind]
    local key, readables = "unreadable:" .. kind, _G.SpokenReadables
    local recording = readables and readables.Recording and readables:Recording(notice.page)
    if recording then
        recording.key, recording.text = key, L[notice.words]
        -- A pack may hold no length for an imported take, and the queue cannot end a line without one.
        recording.length = recording.length or WORDS_SECONDS
        return recording
    end
    if not Spoken:ShowsNarratorFor(source) then return nil end
    return { key = key, text = L[notice.words], length = WORDS_SECONDS, textOnly = true }
end

function Spoken:IsUnreadable(text) return Unreadable:Is(text) end
function Spoken:UnreadableNotice(kind, source) return Unreadable:Notice(kind, source) end

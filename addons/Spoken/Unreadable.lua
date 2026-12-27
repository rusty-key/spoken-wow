setfenv(1, SpokenEnv)

-- The client shows a text in a language the character does not know in made-up words and says
-- nowhere that it did. They all come from its own lists (Data/LanguageWords.lua), which tell it.
Unreadable = {}

-- Measured on every text players sent and every line stored: no real one of five words has more
-- than 72% of them on the lists. "Do we have business?" has, so a shorter text is taken as real.
local MIN_WORDS = 5
local MIN_SHARE = .72
-- In a language with accents the client cuts its words short ("fus'obe" for "fus'obeah"), and a
-- shorter start than this is often a real word.
local MIN_PREFIX = 4

-- Bytes past ASCII are kept, so a word in another alphabet stays whole.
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
    -- Punctuation past ASCII would join the words either side of it: U+0080-00BF, U+2000-207F,
    -- U+3000-303F and the full-width forms.
    text = string.gsub(text, "\194[\128-\191]", " ")
    text = string.gsub(text, "\226[\128\129][\128-\191]", " ")
    text = string.gsub(text, "\227\128[\128-\191]", " ")
    text = string.gsub(text, "\239\188[\128-\191]", " ")
    local count, found = 0, 0
    for word in string.gmatch(text, WORD) do
        -- Written without spaces, as a Chinese text is: "SmaddaDeh".
        if not words[string.lower(word)] then word = string.gsub(word, "(%l)(%u)", "%1 %2") end
        for part in string.gmatch(word, "%S+") do
            -- Every letter is on some list, and says nothing: "S-M-R-T!".
            if string.len(part) > 1 then
                count = count + 1
                if words[string.lower(part)] then found = found + 1 end
            end
        end
    end
    return count, count > 0 and found / count or 0
end

-- The same text is asked about several times as its window opens.
local lastText, lastAnswer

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

-- Pages of the readables corpus that no book in the world holds, so they are translated, voiced and
-- packed as any page is. The ids are frozen.
local NOTICES = {
    written = { page = "nfe8dab2f-7a36-4f80-a676-424bfe154a8c", words = "UNREADABLE_WRITTEN" },
    spoken = { page = "n1faf24bb-708d-4a81-99d0-82a5cb6559e6", words = "UNREADABLE_SPOKEN" },
}
local WORDS_SECONDS = 4

--- Nil where no pack has the recording and the narrator of `source` is hidden, so there is nothing
--- to hear or see.
---@param kind "written"|"spoken"
---@param source string
---@param owner string|nil whose text it is: the queue drops a second notice of the same key
---@return table|nil notice { key, text, length, path?, pieces?, language?, packFolder?, voice?, textOnly? }
function Unreadable:Notice(kind, source, owner)
    local notice = NOTICES[kind]
    local key, readables = "unreadable:" .. kind .. ":" .. tostring(owner), Sources:Get("readables")
    local recording = readables and readables.recording and readables.recording(notice.page)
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
function Spoken:UnreadableNotice(kind, source, owner) return Unreadable:Notice(kind, source, owner) end

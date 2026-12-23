setfenv(1, VoiceOver)

--- A line written with $r or $c was voiced once, with "traveler" or "adventurer" in its place. A
--- pack can also hold the phrase around that word said for each race and class, and the one that is
--- this player's is played in place of the phrase's piece.
---
--- A line's row in SoundVariantsByFileName, fields apart by tabs:
---
---     3  4                                 the pieces that carry on the sentence of the one before
---     p  <piece>  then for each replaced span <first word> <words> <start> <end>
---     v  r5  <id>  <seconds>  then for each span <seconds> <what it says>
---
--- The `v` rows belong to the `p` above them, and name their reader by the client's own race and
--- class ids: r5, c1 or r5c1, which is also the end of the file's name ("03-r5.ogg").
Variants = {}

local function Fields(row)
    local fields = {}
    for field in (row .. "\t"):gmatch("([^\t]*)\t") do fields[#fields + 1] = field end
    return fields
end

--- The ways this player can be named in a phrase, the closest first.
local function Readers()
    local _, _, race = UnitRace("player")
    local _, _, class = UnitClass("player")
    local readers = {}
    if race and class then readers[1] = "r" .. race .. "c" .. class end
    if race then readers[#readers + 1] = "r" .. race end
    if class then readers[#readers + 1] = "c" .. class end
    return readers
end

local function Parse(packed)
    local joined, phrases = {}, {}
    local first = true
    for row in (packed .. "\n"):gmatch("([^\n]*)\n") do
        local fields = Fields(row)
        if first then
            first = false
            for _, piece in ipairs(fields) do
                if tonumber(piece) then joined[tonumber(piece)] = true end
            end
        elseif fields[1] == "p" then
            local spans = {}
            for i = 3, #fields - 3, 4 do
                spans[#spans + 1] = { first = tonumber(fields[i]), count = tonumber(fields[i + 1]),
                    start = tonumber(fields[i + 2]), finish = tonumber(fields[i + 3]) }
            end
            phrases[#phrases + 1] = { piece = tonumber(fields[2]), spans = spans, by = {} }
        elseif fields[1] == "v" then
            phrases[#phrases].by[fields[2]] = fields
        end
    end
    return joined, phrases
end

local function List(packed)
    local list = {}
    for value in packed:gmatch("%S+") do list[#list + 1] = tonumber(value) end
    return list
end

--- The captions follow the voice: `edits` are the spans said differently, in the line's order.
local function Recaption(soundData, edits)
    local times = soundData.timings and List(soundData.timings)
    local text = soundData.packText
    if text then
        local starts, ends = {}, {}
        for from, to in text:gmatch("()%S+()") do
            starts[#starts + 1], ends[#ends + 1] = from, to
        end
        -- Words the pack counts otherwise than the client cannot be found by their number.
        if times and #times ~= #starts then return end
        -- The last first, so the places of the words before it still hold.
        for i = #edits, 1, -1 do
            local edit = edits[i]
            local from, to = starts[edit.first], ends[edit.first + edit.count - 1]
            if not from or not to then return end
            text = text:sub(1, from - 1) .. edit.words .. text:sub(to)
        end
        soundData.packText = text
    end
    if not times then return end

    local list, moved, word = {}, 0, 1
    for _, edit in ipairs(edits) do
        while word < edit.first and times[word] do
            list[#list + 1] = times[word] + moved
            word = word + 1
        end
        local _, count = edit.words:gsub("%S+", "")
        for i = 0, count - 1 do
            list[#list + 1] = edit.start + moved + edit.seconds * i / count
        end
        word = edit.first + edit.count
        moved = moved + edit.seconds - (edit.finish - edit.start)
    end
    while times[word] do
        list[#list + 1] = times[word] + moved
        word = word + 1
    end
    soundData.timings = list
end

--- Leaves the line as its pack first voiced it.
function Variants:Clear(soundData)
    soundData.joined, soundData.takes, soundData.base, soundData.variants = nil, nil, nil, nil
end

--- Points a resolved line at this player's recordings, and its captions at what they say.
--- `packed` is the line's row in its pack, or nil.
---@param soundData SoundData
---@param packed string|nil
function Variants:Apply(soundData, packed)
    self:Clear(soundData)
    if not packed then return end
    local joined, phrases = Parse(packed)
    -- Whatever is played: a phrase cut out of its sentence is not a sentence of its own.
    soundData.joined = joined
    if not Addon.db.profile.Audio.SayRaceAndClass then return end

    local pieces = soundData.pieces and List(soundData.pieces)
    local readers, edits, ids = Readers(), {}, {}
    for _, phrase in ipairs(phrases) do
        local variant
        for _, reader in ipairs(readers) do
            variant = variant or phrase.by[reader]
        end
        if variant then
            local file, seconds = format("%02d-%s", phrase.piece, variant[2]), tonumber(variant[4])
            if pieces then
                soundData.takes = soundData.takes or {}
                soundData.takes[phrase.piece] = { file = file, base = pieces[phrase.piece] }
                pieces[phrase.piece] = seconds
            else
                soundData.base = { path = soundData.filePath, length = soundData.length }
                soundData.filePath = soundData.filePath:gsub("%.(%w+)$", function(extension)
                    return "\\" .. file .. "." .. extension
                end)
                soundData.length = seconds
            end
            ids[#ids + 1] = variant[3]
            for i, span in ipairs(phrase.spans) do
                edits[#edits + 1] = { first = span.first, count = span.count, start = span.start, finish = span.finish,
                    seconds = tonumber(variant[3 + 2 * i]), words = variant[4 + 2 * i] }
            end
        end
    end
    if #ids == 0 then return end
    if pieces then
        soundData.pieces, soundData.length = pieces, 0
        for _, seconds in ipairs(pieces) do soundData.length = soundData.length + seconds end
    end
    soundData.variants = table.concat(ids, ",")
    Recaption(soundData, edits)
end

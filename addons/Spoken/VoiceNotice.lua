setfenv(1, SpokenEnv)

-- A team's voice plays only from the player's list, so a pack installed and never added stays
-- silent and looks broken. Named once in chat; the list is the player's and is never changed.
VoiceNotice = {}

-- Seconds after entering the world, after Feedback's line, so the two do not arrive as one.
local DELAY = 12

function VoiceNotice:Unlisted(told)
    local listed = {}
    for _, code in ipairs(Spoken:GetVoiceOrder() or {}) do listed[code] = true end
    local found = {}
    for _, voice in ipairs(Languages:Voices()) do
        if voice.team and not listed[voice.code] and not told[voice.code] then
            table.insert(found, voice.code)
        end
    end
    return found
end

function VoiceNotice:Message(code)
    return Chat:Line(format(L.VOICE_NOT_LISTED_FMT, Spoken:VoiceName(code), Chat:Link("voices", L.OPT_LANGUAGE_TITLE)))
end

function VoiceNotice:Announce()
    local told = Addon.db.global.ToldVoices
    if type(told) ~= "table" then
        told = {}
        Addon.db.global.ToldVoices = told
    end
    for _, code in ipairs(self:Unlisted(told)) do
        DEFAULT_CHAT_FRAME:AddMessage(self:Message(code))
        told[code] = true
    end
end

-- The sources already named this session. Not kept longer: the line is easy to miss in a dungeon's
-- chat, and a player who never saw it takes the silence for a bug.
local missing = {}

--- A line shown as words alone, by a part that would voice it, because no voice pack of that part is
--- installed: said in chat with a link to the part's page, which has the download.
function VoiceNotice:MissingPack(clip)
    local source = clip.source
    if not clip.textOnly or source.textOnly or missing[source.key] or Options:PackCount(source) ~= 0 then return end
    missing[source.key] = true
    local id = "pack-" .. source.key
    Chat:OnLink(id, function() Options:OpenPage(source.order) end)
    DEFAULT_CHAT_FRAME:AddMessage(Chat:Line(format(L.VOICE_PACK_MISSING_FMT, source.title, Chat:Link(id, source.title))))
end

Callbacks:Register("CLIP_STARTED", function(clip) VoiceNotice:MissingPack(clip) end)
Chat:OnLink("voices", function() Spoken:OpenSettings() end)
Chat:AfterLogin(DELAY, function() VoiceNotice:Announce() end)

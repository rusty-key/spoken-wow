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

Chat:OnLink("voices", function() Spoken:OpenSettings() end)
Chat:AfterLogin(DELAY, function() VoiceNotice:Announce() end)

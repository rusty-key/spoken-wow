setfenv(1, SpokenEnv)

-- A chat line, once per voice, when a team's voice pack is installed that the player's list of
-- voices does not have. Spoken plays a team's voice only from that list, so without it a community
-- pack installed and never added stays silent and looks broken. The list is the player's, so it is
-- only pointed at, never changed.
VoiceNotice = {}

-- Seconds after entering the world, after Feedback's line, so the two do not arrive as one.
local DELAY = 12

--- The installed team voices the player's list leaves out and `told` does not have, in Voices
--- order.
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

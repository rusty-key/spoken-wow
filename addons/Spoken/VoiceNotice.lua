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

-- Not saved: the line is easy to miss in a dungeon's chat, and a player who missed it takes the
-- silence for a bug.
local missing = {}

--- The queue marks every line of a textOnly source textOnly, so only the source tells a missing
--- voice from a line that never has one.
function VoiceNotice:MissingPack(clip)
    local source = clip.source
    if not clip.textOnly or source.textOnly or missing[source.key] or Options:PackCount(source) ~= 0 then return end
    missing[source.key] = true
    local id = "pack-" .. source.key
    Chat:OnLink(id, function() Options:OpenPage(source.order) end)
    DEFAULT_CHAT_FRAME:AddMessage(Chat:Line(format(L.VOICE_PACK_MISSING_FMT, source.title, Chat:Link(id, source.title))))
end

-- Not saved, for the same reason; a player who keeps the sound off on purpose hides it for good.
local toldSoundOff = false

--- The game's sound settings leave `source` without a voice.
function VoiceNotice:SoundOff(source)
    -- World Chatter speaks by itself all the time, and the game shows its words.
    if toldSoundOff or source.noNarrator or Addon.db.global.HideSoundOff then return end
    toldSoundOff = true
    local _, volume = SoundQueue:WhyGameSilent(source)
    local text = volume and format(L.SOUND_VOLUME_OFF_FMT, L["OPT_CHANNEL_" .. volume:upper()]) or L.SOUND_OFF
    DEFAULT_CHAT_FRAME:AddMessage(Chat:Line(text .. " " .. Chat:Link("sound-off-hide", L.SLOW_RELOAD_HIDE)))
end

--- The queue refused a line of `source` for `why`: nothing is on screen, so only chat can tell.
function VoiceNotice:Refused(source, why)
    if why == SoundQueue:WhyGameSilent(source) then self:SoundOff(source) end
end

function VoiceNotice:Started(clip)
    self:MissingPack(clip)
    if clip.silent and not clip.textOnly and not SoundQueue:IsMuted() then self:SoundOff(clip.source) end
end

Callbacks:Register("CLIP_STARTED", function(clip) VoiceNotice:Started(clip) end)
Chat:OnLink("sound-off-hide", function() Addon.db.global.HideSoundOff = true end)
Chat:OnLink("voices", function() Spoken:OpenSettings() end)
Chat:AfterLogin(DELAY, function() VoiceNotice:Announce() end)

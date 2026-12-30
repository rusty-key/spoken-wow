setfenv(1, SpokenEnv)

-- The bottom of the playback stack: whether sound can be heard, and starting and stopping
-- one file. Everything above this deals in clips; only this file calls PlaySoundFile.
--
-- The audibility check looks at the volumes as well as the toggles, and Master bypasses the
-- per-channel toggles.
SoundUtils = {}

-- A channel this player switched off on a source's behalf: the quests addon mutes
-- Dialog while its line speaks so the NPC's bark does not talk over it. The queue
-- treats such a channel as audible at admission and lifts the mute before playing on
-- it -- the alternative is refusing every places clip that arrives during a quest line.
local CHANNEL_CVARS = { SFX = "Sound_EnableSFX", Music = "Sound_EnableMusic", Ambience = "Sound_EnableAmbience", Dialog = "Sound_EnableDialog" }
local mutedByPlayer = {}

-- A fadeOut mute steps the Dialog volume down, switches the channel off, then restores the volume,
-- so the player's own setting never changes. Unmuting mid-fade or logging out restores it at once.
local DIALOG_FADE, FADE_STEP = 0.5, 0.05
local fade
local function EndFade()
    if not fade then return end
    Addon:CancelTimer(fade.timer)
    if fade.volume then SetCVar("Sound_DialogVolume", fade.volume) end
    fade = nil
end
-- OtherSounds fades the Dialog volume itself when it lowers NPC voices. Two fades on one volume
-- undo each other, so then the mute only switches the channel off.
local function OthersLowerDialog()
    local audio = Addon.db and Addon.db.profile.Audio
    local lower = audio and audio.LowerOthers
    return lower and lower.Enabled and (lower.Dialog or 1) < 1 and OtherSounds and OtherSounds:IsAvailable()
end

---@param channel string
---@param muted boolean
---@param fadeOut boolean? fade the Dialog channel out rather than cut it
function SoundUtils:MuteChannel(channel, muted, fadeOut)
    local cvar = CHANNEL_CVARS[channel]
    if not cvar then
        return
    end
    if (mutedByPlayer[channel] or false) == (muted or false) then
        -- A channel still fading out can be heard, and a cut asked for meanwhile cannot wait it out.
        if muted and not fadeOut and fade and channel == "Dialog" then
            SetCVar(cvar, 0)
            EndFade()
        end
        return
    end
    -- Lifting a mute switches the channel on, so holding one the player had off would turn
    -- their switched-off NPC voices back on once the line ends.
    if muted and tonumber(GetCVar(cvar)) ~= 1 then
        Developer:Log("player", "%s channel already off, not muted", channel)
        return
    end
    mutedByPlayer[channel] = muted or nil
    -- Why an NPC was or was not heard over a line, in the debug log.
    Developer:Log("player", "%s channel %s", channel, muted and "muted" or "restored")
    if channel == "Dialog" then EndFade() end
    if muted and fadeOut and channel == "Dialog" then
        local volume = tonumber(GetCVar("Sound_DialogVolume")) or 1
        local ours = not OthersLowerDialog()
        local started = GetTime()
        fade = { volume = ours and volume or nil }
        fade.timer = Addon:ScheduleRepeatingTimer(function()
            local k = (GetTime() - started) / DIALOG_FADE
            if k >= 1 then
                SetCVar(cvar, 0)
                EndFade()
            elseif ours then
                SetCVar("Sound_DialogVolume", volume * (1 - k))
            end
        end, FADE_STEP)
        return
    end
    SetCVar(cvar, muted and 0 or 1)
end

--- The player switched the channels themself, with the game's Toggle Sound key: a mute held now
--- is theirs, and lifting it when the line ends would switch their NPC voices back on.
function SoundUtils:ReleaseChannels()
    EndFade()
    mutedByPlayer = {}
end

function SoundUtils:IsMutedByPlayer(channel)
    return mutedByPlayer[channel] or false
end

-- The CVar is saved with the client's settings and the record of muting it is not: a
-- logout or /reload mid-line left Dialog off in every later session, with nothing in
-- the new one knowing to lift it. PLAYER_LOGOUT fires on /reload too.
local restoreFrame = CreateFrame("Frame")
restoreFrame:RegisterEvent("PLAYER_LOGOUT")
restoreFrame:SetScript("OnEvent", function()
    for channel in pairs(mutedByPlayer) do
        SoundUtils:MuteChannel(channel, false)
    end
end)

--- Why sound on the given channel cannot be heard right now, or nil when it can.
--- PlaySoundFile returns false both for a missing file and for a muted channel, so
--- without asking first those two are indistinguishable -- and they want opposite
--- responses from whoever is reading the message.
---@param channel string "Master" | "SFX" | "Music" | "Ambience" | "Dialog"
---@return string|nil reason
---@return string|nil volume  The volume at fault, a channel's or "Master"; nil with all sound off.
function SoundUtils:WhyInaudible(channel)
    if tonumber(GetCVar("Sound_EnableAllSound")) ~= 1 then
        return "all sound is disabled"
    end
    if (tonumber(GetCVar("Sound_MasterVolume")) or 1) <= 0 then
        return "the master volume is 0", "Master"
    end
    if channel == "Master" then
        return nil
    end
    if tonumber(GetCVar(format("Sound_Enable%s", channel))) ~= 1 then
        return format("the %s sound channel is disabled", channel), channel
    end
    if (tonumber(GetCVar(format("Sound_%sVolume", channel))) or 1) <= 0 then
        return format("the %s sound channel volume is 0", channel), channel
    end
    return nil
end

-- Spoken Manager, or the player by hand, can keep a voice pack's audio in Sound\Spoken\<pack>\ instead
-- of the pack's own folder: the client looks through every file in AddOns on each /reload, which
-- freezes the game for seconds once a few packs are installed. It does not look through Sound\.
local PACK_FILE = "^Interface\\AddOns\\(Spoken%a-Audio[^\\]*\\.+)$"

--- AddOns is tried first: a clip in both places
--- means another addon manager has put a newer pack there, and the one outside is the old recording.
local function PlayFile(path, channel)
    local willPlay, handle = PlaySoundFile(path, channel)
    local packFile = not willPlay and path:match(PACK_FILE)
    if packFile then
        return PlaySoundFile("Sound\\Spoken\\" .. packFile, channel)
    end
    return willPlay, handle
end

--- Plays the file and stops it at once, to learn whether it exists. Also false when the
--- channel is muted; ask WhyInaudible first to tell the two apart. The probe has to go
--- out on the channel the clip will play on: without one the client uses SFX, and a
--- player with effects switched off gets every file reported missing.
---@param clip { path: string }
---@param channel string
---@return boolean exists
function SoundUtils:TestSound(clip, channel)
    local willPlay, handle = PlayFile(clip.path, channel)
    if willPlay then
        StopSound(handle)
    end
    return willPlay
end

--- Starts the clip on the channel and records the handle on it, which is the only way to
--- stop it again. Returns whether the client accepted the file.
---@param clip { path: string, handle: number? }
---@param channel string
---@return boolean willPlay
---@return number|nil handle
function SoundUtils:PlaySound(clip, channel)
    local willPlay, handle = PlayFile(clip.path, channel)
    clip.handle = handle
    return willPlay, handle
end

--- The game's own quest-log-close sound, played between two items in the queue. A kit
--- sound rather than a file we ship: it is one every player already reads as "done".
---@param channel string
function SoundUtils:PlayCue(channel)
    PlaySound(SOUNDKIT.IG_QUEST_LOG_CLOSE, channel)
end

--- Whether a pack's file is in its own folder: Spoken Manager can keep a pack's voice files outside
--- AddOns, and the pack's .toc says the same either way. With sound off
--- this is always false.
---@param folder string
---@param file string
---@return boolean
function SoundUtils:InAddOns(folder, file)
    local willPlay, handle = PlaySoundFile("Interface\\AddOns\\" .. folder .. "\\" .. file, "Master")
    if willPlay then
        StopSound(handle)
    end
    return willPlay
end

---@param clip { handle: number? }
--- `fadeMs`, where given, fades the voice out over that many milliseconds rather than cutting
--- it: the client's StopSound takes one.
function SoundUtils:StopSound(clip, fadeMs)
    if clip.handle then
        if fadeMs then StopSound(clip.handle, fadeMs) else StopSound(clip.handle) end
    end
    clip.handle = nil
end

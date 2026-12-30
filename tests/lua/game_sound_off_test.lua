-- With the game's sound off, a voiced line still shows its words, chat says why there is no voice,
-- and the voice comes in once the sound is back. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print, world = stub.print, stub.world
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

-- The client refuses every file while its sound is off, as it does a missing one.
local playFile = _G.PlaySoundFile
function _G.PlaySoundFile(path, channel)
    if GetCVar("Sound_EnableAllSound") == "0" or GetCVar("Sound_Enable" .. channel) == "0" then return false end
    return playFile(path, channel)
end

local env, quests, places, Q, rec
local function Fresh()
    env, quests, places = H.Fresh(stub, SPOKEN)
    env.Addon.db.global.HideSoundOff = nil
    env.Addon.db.profile.Transcript.Enabled = true
    Q, rec, stub.chat = env.SoundQueue, H.Recorder(env), {}
end
local function Set(cvar, value) _G.SetCVar(cvar, value); stub.Advance(0.05) end
local function Said(text) return table.concat(stub.chat, "\n"):find(text, 1, true) ~= nil end

---------------------------------------------------------------- shown, and counted
Fresh()
Set("Sound_EnableAllSound", 0)
local heard = false
places.testBeforeQueue = true
local story = H.Clip({ length = 3, startCallback = function() heard = true end })
Expect("with all sound off a line is taken", places:Enqueue(story), story)
Expect("...and starts", rec:Has("CLIP_STARTED " .. story.key), true)
Expect("...with no file played", #world.played, 0)
Expect("...and counts as heard", heard, true)
Expect("...the game's dialogue left alone", GetCVar("Sound_EnableDialog"), "1")
Expect("chat says the sound is off", Said("The game's sound is off"), true)
Expect("Spoken's own mute stays off", Q:IsMuted(), false)
stub.Advance(3.1)
Expect("the line ends on its own time", Q:IsEmpty(), true)
quests:Enqueue(H.Clip())
Expect("the notice comes once a session", #stub.chat, 1)

---------------------------------------------------------------- the sound comes back
Fresh()
Set("Sound_EnableAllSound", 0)
local late = H.Clip({ length = 5 })
quests:Enqueue(late)
stub.Advance(1)
Set("Sound_EnableAllSound", 1)
Expect("sound back on mid-line brings the voice in", world.played[1], late.path)
stub.Advance(1)
Set("Sound_EnableAllSound", 0)
Expect("sound off mid-line leaves the line on screen", Q:IsPlaying(late), true)
Expect("...and does not stop the queue", Q:IsPaused(), false)
stub.Advance(4.2)
Expect("...to its end", Q:IsEmpty(), true)

---------------------------------------------------------------- with Spoken muted too
Fresh()
Set("Sound_EnableAllSound", 0)
local both = H.Clip({ length = 5 })
quests:Enqueue(both)
Q:SetMuted(true)
Set("Sound_EnableAllSound", 1)
Expect("the game's sound back on leaves Spoken's mute in force", #world.played, 0)
Q:SetMuted(false)
Expect("...until it is lifted", world.played[1], both.path)

Fresh()
Q:SetMuted(true)
Set("Sound_EnableAllSound", 0)
quests:Enqueue(H.Clip())
Expect("a player who muted Spoken is told nothing", #stub.chat, 0)

---------------------------------------------------------------- the client's cut noticed first
Fresh()
_G.C_Sound = { IsPlaying = function() return false end }
local cut = H.Clip({ length = 5 })
quests:Enqueue(cut)
world.cvars.Sound_EnableAllSound = "0"
stub.Advance(1)
Expect("a voice the sound setting cut goes on as words", Q:IsPlaying(cut) and not Q:IsPaused(), true)
_G.C_Sound = nil

---------------------------------------------------------------- which volume
Fresh()
Set("Sound_MasterVolume", 0)
quests:Enqueue(H.Clip())
Expect("at Master Volume 0 chat names it", Said("Master Volume is off or at 0"), true)

Fresh()
env.Addon.db.profile.Audio.SoundChannel = "Ambience"
Set("Sound_EnableAmbience", 0)
quests:Enqueue(H.Clip())
Expect("the channel the voices follow is named", Said("Ambience Volume is off or at 0"), true)

---------------------------------------------------------------- hidden for good
Fresh()
Set("Sound_EnableAllSound", 0)
env.Addon.db.global.HideSoundOff = true
quests:Enqueue(H.Clip())
Expect("Don't Show Again keeps chat quiet", #stub.chat, 0)

---------------------------------------------------------------- nothing on screen
Fresh()
Set("Sound_EnableAllSound", 0)
env.Addon.db.profile.Transcript.Enabled = false
Expect("with the narrator hidden too the line is refused", (quests:Enqueue(H.Clip())), nil)
Expect("...and chat says why", Said("The game's sound is off"), true)

Fresh()
Set("Sound_EnableAllSound", 0)
local chatter = env.Sources:Register("chatter", { title = "World Chatter", addon = "X", noNarrator = true })
Expect("World Chatter is refused", (chatter:Enqueue(H.Clip())), nil)
Expect("...with nothing said", #stub.chat, 0)

Expect("nothing went wrong in a callback", #env.Callbacks.errors, 0)
os.exit(Failures() == 0 and 0 or 1)

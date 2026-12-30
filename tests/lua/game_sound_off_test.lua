-- With the game's sound off, a voiced line still shows its words, chat says why there is no voice,
-- and the voice comes in once the sound is back. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print, world = stub.print, stub.world
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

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

---------------------------------------------------------------- off while a hidden line waits
Fresh()
env.Addon.db.profile.Transcript.Enabled = false
local first, waited = H.Clip({ length = 2 }), false
quests:Enqueue(first)
local waiting = H.Clip({ length = 5, startCallback = function() waited = true end })
places:Enqueue(waiting)
Set("Sound_EnableAllSound", 0)
stub.Advance(4)
Expect("sound off before a waiting hidden line starts: it is dropped", rec:Has("CLIP_DROPPED " .. waiting.key .. " inaudible"), true)
Expect("...and does not count as heard", waited, false)

Fresh()
env.Addon.db.profile.Transcript.Enabled = false
_G.C_Sound = { IsPlaying = function() return GetCVar("Sound_EnableAllSound") ~= "0" end }
quests:Enqueue(H.Clip({ length = 5 }))
Set("Sound_EnableAllSound", 0)
stub.Advance(1)
Expect("a hidden line whose voice the client cut leaves the queue", Q:IsEmpty(), true)
_G.C_Sound = nil

---------------------------------------------------------------- a volume dragged through 0
Fresh()
local dragged = H.Clip({ length = 5 })
quests:Enqueue(dragged)
stub.Advance(1)
Set("Sound_MasterVolume", 0)
Set("Sound_MasterVolume", 1)
Expect("a volume dragged to 0 and back does not restart the line", #world.played, 1)
Expect("...nor stop its voice", #world.stopped, 0)

---------------------------------------------------------------- off between two pieces
Fresh()
local pieced = H.Clip({ length = 4, pieces = "2 2" })
quests:Enqueue(pieced)
stub.Advance(1)
Set("Sound_EnableAllSound", 0)
stub.Advance(1.5)
Expect("sound off, a line of pieces goes on to its next one", Q:IsPlaying(pieced) and pieced.piece, 2)

---------------------------------------------------------------- back on while a gate is closed
Fresh()
Set("Sound_EnableAllSound", 0)
local closed = false
quests:AddGate(function() return closed and "combat" or nil end)
local held, other = H.Clip({ length = 5 }), H.Clip()
quests:Enqueue(held)
places:Enqueue(other)
closed = true
Set("Sound_EnableAllSound", 1)
Expect("sound back on while the line would be held: it runs on", Q:IsPlaying(held), true)

---------------------------------------------------------------- the greeting's mute ahead
Fresh()
env.Addon.db.profile.Audio.AutoToggleDialog = true
Set("Sound_EnableAllSound", 0)
Expect("all sound off, the mute a late greeting waits under is still taken", _G.Spoken:MuteGameDialogueAhead(quests), true)
Fresh()
env.Addon.db.profile.Audio.AutoToggleDialog = true
env.Addon.db.profile.Audio.SoundChannel = "Ambience"
Set("Sound_EnableAmbience", 0)
Expect("only Spoken's channel off, the NPC keeps its greeting", _G.Spoken:MuteGameDialogueAhead(quests), false)
env.Addon.db.profile.Audio.AutoToggleDialog = false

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

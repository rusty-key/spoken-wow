-- The game's Toggle Sound key (Ctrl+S) silences Spoken too, and the next press brings it back.
-- Run with `make test-player`.
-- The key switches effects, ambience and dialog and leaves Master, where Spoken speaks by default.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local world = stub.world
local SPOKEN = here .. "/../../addons/Spoken/"

local env, quests = H.Fresh(stub, SPOKEN)
local Q = env.SoundQueue

local function Press() _G.Sound_ToggleSound() end
local function Clear() Q:RemoveAllSoundsFromQueue(); stub.Advance(5) end

---------------------------------------------------------------- mid-line
local clip = H.Clip({ length = 5 })
quests:Enqueue(clip)
stub.Advance(0.5)
local handle = clip.handle
Press()
Expect("Ctrl+S mutes Spoken", Q:IsMuted(), true)
Expect("...and stops the line speaking", world.stopped[#world.stopped], handle)
Press()
Expect("pressed again, Spoken speaks again", Q:IsMuted(), false)
Clear()

---------------------------------------------------------------- the player's own mute
Q:SetMuted(true)
Press()
Press()
Expect("a player who muted Spoken themselves stays muted through both presses", Q:IsMuted(), true)
Q:SetMuted(false)

Press()
Q:SetMuted(false)
Press()
Expect("unmuted by hand while the game's sound is off, the next press does not mute", Q:IsMuted(), false)

---------------------------------------------------------------- the game's dialogue
-- A quest line on Master mutes NPC voices while it speaks and switches them back on after.
quests:Enqueue(H.Clip({ length = 3 }))
stub.Advance(0.6)
Expect("the game's sound is on before the line", world.cvars.Sound_EnableSFX, "1")
Expect("a line mutes the game's dialogue", world.cvars.Sound_EnableDialog, "0")
Press()
stub.Advance(5)
Expect("Ctrl+S mid-line, the game's dialogue stays off", world.cvars.Sound_EnableDialog, "0")
Press()
Expect("...until it is pressed again", world.cvars.Sound_EnableDialog, "1")
Clear()

---------------------------------------------------------------- sound back on elsewhere
-- Another character, or the game's settings, turns the account's sound back on.
Press()
world.cvars.Sound_EnableSFX = "1"
stub.FireEvent("PLAYER_LOGIN")
Expect("back on a character the key muted, with the game's sound on, Spoken speaks", Q:IsMuted(), false)
Press()
world.cvars.Sound_EnableSFX = "1"
stub.FireEvent("CVAR_UPDATE", "Sound_EnableSFX", "1")
Expect("effects turned on in the game's settings, Spoken speaks", Q:IsMuted(), false)
Q:SetMuted(true)
stub.FireEvent("PLAYER_LOGIN")
Expect("...and a mute the player set stays at login", Q:IsMuted(), true)
Q:SetMuted(false)
world.cvars.Sound_EnableAmbience, world.cvars.Sound_EnableDialog = "1", "1"

---------------------------------------------------------------- other channels
-- Another addon mutes Music through Spoken; the key does not touch Music.
env.SoundUtils:MuteChannel("Music", true)
Press()
Press()
env.SoundUtils:MuteChannel("Music", false)
Expect("a Music mute held across the key is still lifted", world.cvars.Sound_EnableMusic, "1")

---------------------------------------------------------------- all sound off
world.cvars.Sound_EnableAllSound = "0"
Press()
Expect("with all sound off the key changes nothing, nor does Spoken", Q:IsMuted(), false)
world.cvars.Sound_EnableAllSound = "1"

Expect("nothing went wrong in a callback", #env.Callbacks.errors, 0)

os.exit(Failures() == 0 and 0 or 1)

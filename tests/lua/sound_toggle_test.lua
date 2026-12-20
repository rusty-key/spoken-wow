-- With Mute With the Game's Sound on, switching the game's Sound Effects off silences Spoken too,
-- by the Toggle Sound key (Ctrl+S) or in the game's settings, and switching them on brings it
-- back. Off by default. Run with `make test-player`.
--
-- The switch leaves Master alone, which is where Spoken speaks by default: a player who
-- silenced the game still heard every line.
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

local audio = env.Addon.db.profile.Audio

---------------------------------------------------------------- off by default
Expect("the setting is off by default", audio.MuteWithToggleSound, false)
Press()
Expect("off, the key leaves Spoken speaking", Q:IsMuted(), false)
Press()

---------------------------------------------------------------- a mute taken before the setting went off
audio.MuteWithToggleSound = true
Press()
audio.MuteWithToggleSound = false
Press()
Expect("turned off while the key's mute holds, the next press still lifts it", Q:IsMuted(), false)

audio.MuteWithToggleSound = true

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

---------------------------------------------------------------- the switch, not the key
-- A player who rebound the key, or switches Sound Effects in the game's Sound settings.
_G.SetCVar("Sound_EnableSFX", 0)
Expect("Sound Effects switched off in the game's settings mutes Spoken", Q:IsMuted(), true)
_G.SetCVar("Sound_EnableSFX", 1)
Expect("...and switched on again brings Spoken back", Q:IsMuted(), false)

audio.MuteWithToggleSound = false
_G.SetCVar("Sound_EnableSFX", 0)
Expect("off, the switch leaves Spoken speaking", Q:IsMuted(), false)
_G.SetCVar("Sound_EnableSFX", 1)
audio.MuteWithToggleSound = true

audio.MuteWithToggleSound = false
_G.SetCVar("Sound_EnableSFX", 0)
audio.MuteWithToggleSound = true
Q:FollowGameSound()
Expect("turned on while the game's sound is off, Spoken is muted at once", Q:IsMuted(), true)
_G.SetCVar("Sound_EnableSFX", 1)
Expect("...and comes back with it", Q:IsMuted(), false)

---------------------------------------------------------------- all sound off
world.cvars.Sound_EnableAllSound = "0"
Press()
Expect("with all sound off the key changes nothing, nor does Spoken", Q:IsMuted(), false)
world.cvars.Sound_EnableAllSound = "1"

Expect("nothing went wrong in a callback", #env.Callbacks.errors, 0)

os.exit(Failures() == 0 and 0 or 1)

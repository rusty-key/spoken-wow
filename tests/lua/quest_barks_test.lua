-- NPC barks: with a pack that carries them, the game's greeting, farewell and pissed clips are
-- muted and ours play at the same moments, one at a time, and Spoken's line waits for our greeting.
-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local SPOKEN = here .. "/../../addons/Spoken/"
local world = stub.world

local muted = {}
_G.MuteSoundFile = function(file) muted[file] = true end
_G.UnmuteSoundFile = function(file) muted[file] = nil end

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
_G.SpokenQuestsSettings = nil
local VO = stub.LoadQuests(QUESTS, SPOKEN)
VO.Addon:OnInitialize()
VO.DataModules:Register("TestPack", {
    SoundLengthLookupByFileName = { ["gossip-hash"] = 3, ["n1-orc-v1"] = 1.5, ["n2-orc-v1"] = 1,
        ["n3-orc-v1"] = 1, ["n5-orc-v1"] = 1 },
    GossipLookupByNPCID = { [3052] = { ["Hail."] = "gossip-hash" } },
    BarkPoolsByType = { ["orc-female-standard"] = { greeting = { "n1-orc-v1" }, shop = { "n5-orc-v1" },
        farewell = { "n2-orc-v1" }, pissed = { "n3-orc-v1" } } },
    BarkMuteFiles = { 557764, 557771 },
    BarkTypeByNPCID = { [3052] = "orc-female-standard" },
    BarkDefaultFlavor = { ["orc-female"] = "standard" },
    GetSoundPath = function(_, fileName, event)
        return (event == VO.Enums.SoundEvent.NPCBark and "barks/" or "") .. fileName .. ".ogg"
    end,
})
_G.SpokenEnv.Callbacks:Fire("VOICE_PACKS_LOADED")
stub.Advance(2)
local Spoken = _G.Spoken
world.npcName, world.npcGUID = "Innkeeper Jayka", "Creature-0-0-0-0-3052-0"

local function Bark(file)
    for _, path in ipairs(world.played) do
        if path:find("barks/" .. file, 1, true) then return true end
    end
    return false
end
local function Reset() for i = #world.played, 1, -1 do world.played[i] = nil end end
local function CloseAll(event)
    stub.HidePanels()
    stub.FireEvent(event or "GOSSIP_CLOSED")
    stub.Advance(0.2)
end

Expect("the game's clips are muted at login", muted[557764] and muted[557771], true)

stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.05)
Expect("the NPC greets in our voice as its window opens", Bark("n1-orc-v1"), true)
stub.Advance(0.8)
local line = Spoken:GetCurrent()
Expect("Spoken's line waits for our greeting", line and Spoken:GetHeldReason(line), VO.L.QUEUE_HELD_GREETING)
stub.Advance(1)
local function Played(file)
    for _, path in ipairs(world.played) do
        if path:find(file, 1, true) then return true end
    end
    return false
end
Expect("...and starts once it is over", Played("gossip-hash"), true)
Reset()
world.questID = 7
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(0.1)
Expect("a quest picked from the gossip does not greet again", Bark("n1-orc-v1"), false)
Spoken:StopAll()
CloseAll("QUEST_FINISHED")
Expect("the NPC says goodbye when the last window closes", Bark("n2-orc-v1"), true)
stub.Advance(1)

Reset()
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.1)
Spoken:StopAll()
CloseAll()
Expect("a window shut at once: only the greeting is heard", Bark("n1-orc-v1") and not Bark("n2-orc-v1"), true)
stub.Advance(2)

Reset()
world.npcPresent = true
stub.FireEvent("MERCHANT_SHOW")
stub.Advance(0.1)
Expect("a third visit in a row: the NPC is annoyed", Bark("n3-orc-v1"), true)
CloseAll("MERCHANT_CLOSED")
stub.Advance(15)

Reset()
VO.Barks.Random = function() return 2 end
world.npcPresent = true
stub.FireEvent("MERCHANT_SHOW")
stub.Advance(0.1)
Expect("a shop greets from its shopkeeper's lines too", Bark("n5-orc-v1"), true)
CloseAll("MERCHANT_CLOSED")
stub.Advance(15)

Reset()
local noted = false
VO.Contribute.SeeSpeaker = function() noted = true end
world.npcName, world.npcGUID = "Someone", "Creature-0-0-0-0-9999-0"
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.1)
Expect("an NPC of no type we know stays the game's", Bark("n"), false)
Expect("...and is noted for the contribution log", noted, true)
Spoken:StopAll()
CloseAll()

VO.Addon.db.profile.Audio.Barks = false
VO.Barks:Apply()
Expect("turned off, the game's clips come back", muted[557764], nil)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end

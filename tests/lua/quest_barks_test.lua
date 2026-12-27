-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local SPOKEN = here .. "/../../addons/Spoken/"
local world = stub.world

-- The client plays nothing on a channel switched off; Spoken switches Dialog off while it reads.
local playSoundFile = _G.PlaySoundFile
_G.PlaySoundFile = function(path, channel)
    if channel == "Dialog" and GetCVar("Sound_EnableDialog") == "0" then
        return false
    end
    return playSoundFile(path, channel)
end

local muted = {}
_G.MuteSoundFile = function(file) muted[file] = true end
_G.UnmuteSoundFile = function(file) muted[file] = nil end

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
_G.SpokenQuestsSettings = nil
local VO = stub.LoadQuests(QUESTS, SPOKEN)
local offered = {}
local suggest = _G.Spoken.SuggestOption
_G.Spoken.SuggestOption = function(self, id, offer)
    offered[id] = offer
    return suggest(self, id, offer)
end
VO.Addon:OnInitialize()
VO.DataModules:Register("TestPack", {
    SoundLengthLookupByFileName = { ["gossip-hash"] = 3, ["n1-orc-v1"] = 1.5, ["n2-orc-v1"] = 1,
        ["n3-orc-v1"] = 1, ["n5-orc-v1"] = 1, ["n1-nathrezim-v1"] = 1 },
    GossipLookupByNPCID = { [3052] = { ["Hail."] = "gossip-hash" } },
    BarkPoolsBySet = { [124] = { greeting = { "n1-orc-v1", "n5-orc-v1" }, farewell = { "n2-orc-v1" },
        pissed = { "n3-orc-v1" } },
        -- An NPC of its own type in set 124 plays that type's barks of the set's clips.
        ["124:nathrezim-male"] = { greeting = { "n1-nathrezim-v1" }, farewell = {}, pissed = {} } },
    -- Jayka plays a shopkeeper's set; 3776 is a named NPC's own, never muted.
    BarkSetByNPCID = { [3052] = 124, [4100] = 3776, [2425] = "124:nathrezim-male" },
    BarkPoolsByType = { ["orc-female-standard"] = { greeting = { "n1-orc-v1" }, shop = { "n5-orc-v1" },
        farewell = { "n2-orc-v1" }, pissed = { "n3-orc-v1" } } },
    BarkMuteFiles = { 557764, 557771 },
    BarkLevels = { "mid", "far" },
    BarkTypeByNPCID = {},
    BarkDefaultFlavor = { ["orc-female"] = "standard" },
    BodyByModelFileID = { [9001] = "orc-female" },
    GetSoundPath = function(_, fileName, event, level)
        return (event == VO.Enums.SoundEvent.NPCBark and "barks" .. (level and "-" .. level or "") .. "/" or "") .. fileName .. ".ogg"
    end,
})
_G.SpokenEnv.Callbacks:Fire("VOICE_PACKS_LOADED")
stub.Advance(2)
local Spoken = _G.Spoken
VO.Barks.Random = function() return 1 end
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
    stub.Advance(0.8)
end

Expect("barks are off until the player turns them on", muted[557764] or VO.Barks:Active() ~= nil, false)
local offer = offered.barks or {}
Expect("barks are offered once a pack carries them", offer.isAvailable and offer.isAvailable(), true)
if offer.set then offer.set(true) end
Expect("accepting mutes the game's clips at once", muted[557764] and muted[557771], true)
Expect("...and reads as on", offer.isOn and offer.isOn(), true)
_G.SpokenEnv.Sources:SetTurnedOff("gossip", true)
Expect("they are not offered while Gossip is turned off", offer.isAvailable and offer.isAvailable(), false)
Expect("...and give the game's clips back with it", muted[557764] or VO.Barks:Active() ~= nil, false)
_G.SpokenEnv.Sources:SetTurnedOff("gossip", false)
Expect("...until it is turned on again", muted[557764] and VO.Barks:Active() ~= nil, true)
VO.DataModules:GetModule("TestPack").METADATA.Language = "deDE"
Expect("...nor from a pack not in the voice language", offer.isAvailable and offer.isAvailable(), false)
VO.DataModules:GetModule("TestPack").METADATA.Language = nil

-- With NPC Voice Before Reading off, as by default, Spoken cuts the NPC's greeting to read its
-- line at once, and ours with it.
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.05)
Expect("a window Spoken reads from does not greet in our voice", Bark("n"), false)
stub.Advance(0.3)
local function Played(file)
    for _, path in ipairs(world.played) do
        if path:find(file, 1, true) then return true end
    end
    return false
end
Expect("...and Spoken's line does not wait", Played("gossip-hash"), true)
-- The game's NPC voices are silent while Spoken reads, and ours are among them.
CloseAll()
Expect("a goodbye while Spoken still reads is not heard", Bark("n2-orc-v1"), false)
world.npcFriendly = true
_G.CheckInteractDistance = function() return true end
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("...nor a greeting from selecting the NPC", Bark("n"), false)
world.npcFriendly = false
Spoken:StopAll()
stub.Advance(15)

Reset()
world.npcFriendly = true
_G.CheckInteractDistance = function() return true end
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
-- The stub's handle is the sound's place in world.played.
local barkHandle
for i, path in ipairs(world.played) do
    if path:find("barks/", 1, true) then barkHandle = i end
end
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.4)
Expect("a greeting begun on selecting the NPC is cut as Spoken starts reading",
    barkHandle and world.playedChannels[barkHandle] == "Dialog" and GetCVar("Sound_EnableDialog") == "0", true)
Spoken:StopAll()
CloseAll()
world.npcFriendly = false
stub.Advance(15)

-- With it on, the NPC greets first and Spoken reads after.
VO.Addon.db.profile.Audio.GreetingFirst = true
Reset()
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.05)
Expect("the NPC greets in our voice as its window opens", Bark("n1-orc-v1"), true)
stub.Advance(0.8)
local line = Spoken:GetCurrent()
Expect("Spoken's line waits for our greeting", line and Spoken:GetHeldReason(line), VO.L.QUEUE_HELD_GREETING)
stub.Advance(1)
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
Expect("a shopkeeper greets from its own set's shop lines too", Bark("n5-orc-v1"), true)
CloseAll("MERCHANT_CLOSED")
VO.Barks.Random = function() return 1 end
stub.Advance(15)

-- A quest turned in closes its window, and the gossip comes back from the server a moment later.
Reset()
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(2)
stub.HidePanels()
stub.FireEvent("QUEST_FINISHED")
stub.Advance(0.3)
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(1)
Expect("a window back from the server is the same visit: no goodbye", Bark("n2-orc-v1"), false)
Expect("...and no second greeting", #world.played > 0 and select(2, table.concat(world.played, " "):gsub("n1%-orc", "")) or 0, 1)
Spoken:StopAll()
CloseAll()
stub.Advance(15)

-- A turn-in opens straight on its progress page, with no gossip first.
Reset()
world.npcPresent = true
world.questID = 8
stub.ShowPanel("QuestFrameProgressPanel")
stub.FireEvent("QUEST_PROGRESS")
stub.Advance(0.1)
Expect("a quest's progress page greets too", Bark("n1-orc-v1"), true)
Spoken:StopAll()
CloseAll("QUEST_FINISHED")
stub.Advance(15)

-- A dialog addon fading out keeps its frame on screen a moment after the close.
Reset()
_G.ImmersionFrame = { IsVisible = function() return true end }
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(2)
Spoken:StopAll()
stub.HidePanels()
stub.FireEvent("GOSSIP_CLOSED")
stub.Advance(0.5)
_G.ImmersionFrame = { IsVisible = function() return false end }
stub.Advance(1)
Expect("a fading dialog still ends the visit with a goodbye", Bark("n2-orc-v1"), true)
_G.ImmersionFrame = nil
stub.Advance(15)

-- An NPC whose type differs from its set's greets in its own type's voice.
Reset()
world.npcName, world.npcGUID = "Varimathras", "Creature-0-0-0-0-2425-0"
VO.Addon.db.profile.Audio.GreetingFirst = true
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.1)
Expect("an NPC of its own type plays its own type's bark", Bark("n1-nathrezim-v1"), true)
VO.Addon.db.profile.Audio.GreetingFirst = false
Spoken:StopAll()
CloseAll()
stub.Advance(15)

-- A named NPC greets in a set of its own, which is never muted.
Reset()
world.npcName, world.npcGUID = "Thrall", "Creature-0-0-0-0-4100-0"
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.1)
Expect("an NPC with a voice of its own keeps the game's", Bark("n"), false)
Spoken:StopAll()
CloseAll()

-- A vendor the pack does not know greets once its model says what it is.
Reset()
world.npcName, world.npcGUID = "Vendor", "Creature-0-0-0-0-4200-0"
world.modelFileID = 9001
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.05)
stub.FinishModelLoad()
stub.Advance(0.1)
Expect("an NPC the pack lacks greets by its model's race once it loads", Bark("n1-orc-v1"), true)
Spoken:StopAll()
CloseAll()
world.modelFileID = nil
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

-- The game greets as an NPC is selected, window or not; its window right after is the same greeting.
Reset()
local inRange = true
_G.CheckInteractDistance = function() return inRange end
world.npcFriendly = true
world.npcName, world.npcGUID = "Innkeeper Jayka", "Creature-0-0-0-0-3052-0"
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("selecting an NPC greets, before any window", Bark("n1-orc-v1"), true)
stub.Advance(2)
Reset()
world.npcPresent = true
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.1)
Expect("...and its window a moment later does not greet again", Bark("n"), false)
Spoken:StopAll()
CloseAll()
stub.Advance(15)

-- An addon's sound has no position: a farther NPC plays a quieter copy the pack carries.
local yards = 20
_G.CheckInteractDistance = function(_, index) return yards <= (index == 3 and 10 or 28) end
Reset()
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("an NPC selected from 20 yards plays the quieter copy", table.concat(world.played, " "):find("barks-mid/", 1, true) ~= nil, true)
stub.Advance(15)
Reset()
yards = 40
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("...and from 40 yards none, where the game's would have faded out", Played("barks"), false)
stub.Advance(15)
-- A window closed by walking off says goodbye from where the NPC stands.
VO.Addon.db.profile.Audio.GossipFrequency = VO.Enums.GossipFrequency.Always
VO.Addon.db.profile.Audio.GreetingFirst = false
yards = 5
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.1)
Spoken:StopAll()
Reset()
yards = 30
CloseAll()
Expect("a goodbye to an NPC left 30 yards behind is the quietest copy",
    table.concat(world.played, " "):find("barks-far/n2", 1, true) ~= nil, true)
stub.Advance(15)
_G.CheckInteractDistance = function() return inRange end
inRange = true
world.npcFriendly = false
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("an NPC the player can fight does not greet on being selected", Bark("n"), false)
stub.Advance(15)

world.npcFriendly = true
for _, case in ipairs({ { "npcDead", "a dead NPC" }, { "npcControlled", "the player's own summon" } }) do
    Reset()
    world[case[1]] = true
    stub.FireEvent("PLAYER_TARGET_CHANGED")
    stub.Advance(0.1)
    Expect(case[2] .. " does not greet on being selected", Bark("n"), false)
    world[case[1]] = nil
    stub.Advance(15)
end

-- In combat Forever hides what kind of unit it is, and testing a hidden answer is an error.
Reset()
stub.Secrets(false)
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("an NPC whose kind the client hides does not greet", Bark("n"), false)
stub.Secrets()
stub.Advance(15)

-- A model is loaded only for a creature that may greet, not every mob the cursor passes over.
world.npcFriendly = false
Expect("a creature the player can fight needs no model for its barks", VO.Barks:NeedsModel(4300, "target"), false)
world.npcFriendly = true
Expect("...one the pack knows only by its body does", VO.Barks:NeedsModel(4300, "target"), true)

-- A selected NPC the pack knows only by its body loads its model from the target, not a window.
local primedWith
local prime = VO.NPCModel.Prime
VO.NPCModel.Prime = function(self, guid, unit) primedWith = unit; return prime(self, guid, unit) end
world.npcName, world.npcGUID = "Vendor", "Creature-0-0-0-0-4300-0"
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("a selected NPC's model is loaded from the target", primedWith, "target")
VO.NPCModel.Prime = prime
world.npcName, world.npcGUID = "Innkeeper Jayka", "Creature-0-0-0-0-3052-0"
stub.Advance(15)

-- Visits Spoken reads over count towards the NPC's annoyance, as the game's do.
world.npcFriendly = false
for _ = 1, 2 do
    stub.ShowGossip("Hail.")
    stub.FireEvent("GOSSIP_SHOW")
    stub.Advance(0.4)
    Spoken:StopAll()
    CloseAll()
    stub.Advance(2)
end
Reset()
world.npcFriendly = true
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("a selection after two visits Spoken read over is the third: the NPC is annoyed", Bark("n3-orc-v1"), true)
stub.Advance(15)

-- A greeting Spoken cuts no longer holds the next bark back.
Reset()
world.npcName, world.npcGUID = "Innkeeper Jayka", "Creature-0-0-0-0-3052-1"
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.4)
Spoken:StopAll()
CloseAll()
Expect("a goodbye right after a greeting Spoken cut is heard", Bark("n2-orc-v1"), true)
stub.Advance(15)

-- NPC voices turned all the way down: nothing to wait for.
VO.Addon.db.profile.Audio.GreetingFirst = true
world.cvars.Sound_DialogVolume = "0"
world.npcFriendly = false
Reset()
stub.ShowGossip("Hail.")
stub.FireEvent("GOSSIP_SHOW")
stub.Advance(0.05)
Expect("with NPC voices at no volume, no greeting plays for Spoken's line to wait on",
    Bark("n") or VO.Barks:IsWaiting(), false)
world.cvars.Sound_DialogVolume = nil
VO.Addon.db.profile.Audio.GreetingFirst = false
Spoken:StopAll()
CloseAll()
stub.Advance(15)

-- The game greets each time the selected NPC is clicked, not only as it is selected.
local function ClickWorld(button, held)
    for _, hook in ipairs(WorldFrame.hooks.OnMouseDown or {}) do hook(WorldFrame, button) end
    stub.Advance(held or 0.1)
    for _, hook in ipairs(WorldFrame.hooks.OnMouseUp or {}) do hook(WorldFrame, button) end
end
world.npcFriendly = true
_G.CheckInteractDistance = function() return true end
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(2)
Reset()
ClickWorld("LeftButton")
stub.Advance(0.1)
Expect("clicking the NPC already selected greets again", Bark("n1-orc-v1"), true)
stub.Advance(15)
Reset()
-- Turning the camera or running with the mouse presses on whatever is under the cursor.
ClickWorld("LeftButton", 1)
stub.Advance(0.1)
Expect("...but holding a mouse button on it to steer does not", Bark("n"), false)
stub.Advance(15)
Reset()
world.mouseoverGUID = "Creature-0-0-0-0-9999-0"
ClickWorld("LeftButton")
stub.Advance(0.1)
Expect("...and a click on another NPC greets only once it is selected", Bark("n"), false)
world.mouseoverGUID = nil
stub.Advance(15)

-- A blocked call raises no Lua error for pcall to catch, so the stub counts them.
local combat, blocked = true, 0
_G.InCombatLockdown = function() return combat end
_G.CheckInteractDistance = function()
    if combat then
        blocked = blocked + 1
        return nil
    end
    return true
end
Reset()
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
ClickWorld("LeftButton")
stub.Advance(0.1)
Expect("an NPC selected in combat, at a distance unknown, does not greet", Played("barks"), false)
world.npcPresent = true
stub.FireEvent("MERCHANT_SHOW")
stub.Advance(0.1)
Expect("...but greets at full volume as its window opens", Played("barks/n1-orc-v1"), true)
stub.Advance(2)
Reset()
CloseAll("MERCHANT_CLOSED")
Expect("...and says goodbye at full volume", Played("barks/n2-orc-v1"), true)
Expect("...without a call the client blocks", blocked, 0)
stub.Advance(15)
VO.Addon.db.profile.Audio.Barks = false
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("...nor with barks turned off", blocked, 0)
VO.Addon.db.profile.Audio.Barks = true
stub.Advance(15)
Reset()
combat = false
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Advance(0.1)
Expect("selecting it after combat greets again", Bark("n1-orc-v1"), true)
_G.InCombatLockdown = nil
_G.CheckInteractDistance = function() return true end
world.npcFriendly = false
stub.Advance(15)

local pack = VO.DataModules:GetModule("TestPack")
-- A change of voice language gives the old pack's clips back by the next NPC.
pack.METADATA.Language = "deDE"
stub.FireEvent("PLAYER_TARGET_CHANGED")
Expect("a voice language the pack is not in gives the game's clips back", muted[557764], nil)
pack.METADATA.Language = nil
stub.FireEvent("PLAYER_TARGET_CHANGED")
Expect("...and back in its language, they are muted again", muted[557764], true)
stub.Advance(15)

pack.METADATA.Language = "deDE"
Expect("a pack in another language than the voice does not replace the game's greetings",
    VO.Barks:IsAvailable(), false)
pack.METADATA.Language = nil

VO.Addon.db.profile.Audio.Barks = false
VO.Barks:Apply()
Expect("turned off, the game's clips come back", muted[557764], nil)

-- A mute outlives /reload; the setting turned off before it must still give the clips back.
muted[557764], muted[557771] = true, true
pack.METADATA.Language = "deDE"
VO.Barks:Apply()
pack.METADATA.Language = nil
Expect("off after a reload, the clips muted before it come back too, even from a pack not in the voice language", muted[557764] or muted[557771], nil)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end

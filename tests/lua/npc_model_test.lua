-- The model probe, shared by contributions and the body lookups. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

stub.SetClient("11509")
local VO = stub.LoadQuests(QUESTS, SPOKEN)
local world = stub.world
local GUID = "Creature-0-0-0-0-15906-0"

world.modelFileID = 119159
VO.NPCModel:Prime(GUID, "npc")
Expect("a load in flight is loading", VO.NPCModel:IsLoading(), true)
stub.FinishModelLoad()
Expect("once loaded, the model is cached per guid", VO.NPCModel:Get(GUID), 119159)
Expect("a finished load is no longer loading", VO.NPCModel:IsLoading(), false)
local calls = stub.SetUnitCount()
VO.NPCModel:Prime(GUID, "npc")
Expect("a cached guid is never loaded twice", stub.SetUnitCount(), calls)

local heard
table.insert(VO.NPCModel.onLoaded, function(guid) heard = guid end)
local OTHER = "Creature-0-0-0-0-68-0"
world.modelFileID = 119940
VO.NPCModel:Prime(OTHER, "target")
Expect("the unit asked for is the one probed", stub.playerModel.unit, "target")
stub.FinishModelLoad()
Expect("a finished load tells whoever listens", heard, OTHER)

local THIRD = "Creature-0-0-0-0-69-0"
VO.NPCModel:Prime(THIRD, "npc")
VO.NPCModel:Abandon()
Expect("an abandoned load is not loading", VO.NPCModel:IsLoading(), false)
Expect("...and is not cached", VO.NPCModel:Get(THIRD), nil)

-- Priming twice while the first load is still in flight asks the probe once.
local FOURTH = "Creature-0-0-0-0-70-0"
world.modelFileID = 118355
world.modelStillLoading = true
calls = stub.SetUnitCount()
VO.NPCModel:Prime(FOURTH, "npc")
VO.NPCModel:Prime(FOURTH, "npc")
Expect("a guid still loading is asked for once", stub.SetUnitCount(), calls + 1)
Expect("...and is still loading", VO.NPCModel:IsLoading(), true)
-- The probe answers before any callback says so: Get reads it for the guid still loading.
world.modelStillLoading = false
Expect("the loading guid's model is read straight off the probe", VO.NPCModel:Get(FOURTH), 118355)
Expect("...which finishes the load", VO.NPCModel:IsLoading(), false)

-- Targeting or pointing at a split creature asks for its model before its dialog opens;
-- anything else is never asked for.
stub.SetClient("11509")
_G.SpokenQuestsSettings = nil
stub.SetAddOns({ { folder = "Pack", meta = { ["X-SpokenQuests-DataModule-Version"] = "1",
    Version = "1.0.0", Title = "Pack" } } })
VO = stub.LoadQuests(QUESTS, SPOKEN)
VO.Addon:OnInitialize()
VO.DataModules:EnumerateAddons(false)
local pack = {
    SoundLengthLookupByFileName = {},
    GossipFileLookupByNPCBody = { [15906] = { ["gnome-male"] = {} } },
    GetSoundPath = function(_, fileName) return fileName end,
}
VO.DataModules:Register("Pack", pack)
world.modelFileID = 119159
world.npcGUID = "Creature-0-0-0-0-15906-7"
calls = stub.SetUnitCount()
stub.FireEvent("PLAYER_TARGET_CHANGED")
Expect("targeting a split creature asks for its model", stub.SetUnitCount(), calls + 1)
Expect("...through the target", stub.playerModel.unit, "target")
stub.FireEvent("UPDATE_MOUSEOVER_UNIT")
Expect("pointing at it after is no second load", stub.SetUnitCount(), calls + 1)
stub.FinishModelLoad()
Expect("its model is in for the greeting", VO.NPCModel:Get("Creature-0-0-0-0-15906-7"), 119159)
world.npcGUID = "Creature-0-0-0-0-1-7"
calls = stub.SetUnitCount()
stub.FireEvent("UPDATE_MOUSEOVER_UNIT")
Expect("pointing at an unsplit creature asks for nothing", stub.SetUnitCount(), calls)
-- A creature that only gives quests is split by the bodies its pack lists.
pack.NPCBodiesByNPCID = { [4947] = { ["human-male"] = true, ["human-female"] = true },
    [2] = { ["human-male"] = true } }
world.npcGUID = "Creature-0-0-0-0-4947-7"
calls = stub.SetUnitCount()
stub.FireEvent("PLAYER_TARGET_CHANGED")
Expect("targeting a split quest giver asks for its model", stub.SetUnitCount(), calls + 1)
stub.FinishModelLoad()
world.npcGUID = "Creature-0-0-0-0-2-7"
calls = stub.SetUnitCount()
stub.FireEvent("PLAYER_TARGET_CHANGED")
Expect("targeting one voiced as a single body asks for nothing", stub.SetUnitCount(), calls)

-- Targeted with no dialog after, and a client that never says the model is in: the probe is
-- still put away within two seconds, having asked once.
stub.ResetTimers()
world.npcGUID = "Creature-0-0-0-0-15906-8"
world.modelStillLoading = true
calls = stub.SetUnitCount()
stub.FireEvent("PLAYER_TARGET_CHANGED")
Expect("a target with no dialog is loading", VO.NPCModel:IsLoading("Creature-0-0-0-0-15906-8"), true)
Expect("...with the probe shown", stub.playerModel.shown, true)
stub.Advance(2.1)
Expect("two seconds on, it is finished", VO.NPCModel:IsLoading(), false)
Expect("...and the probe put away", stub.playerModel.shown, false)
Expect("...having asked once", stub.SetUnitCount(), calls + 1)
world.modelStillLoading = false

-- A cursor swept over a crowd starts a load for each creature it passes and leaves it before
-- the model is in. That is no answer: the creature left is loaded again when next asked.
stub.ResetTimers()
local A, B = "Creature-0-0-0-0-15906-20", "Creature-0-0-0-0-15906-21"
world.modelFileID, world.modelStillLoading = 119159, true
calls = stub.SetUnitCount()
VO.NPCModel:Prime(A, "mouseover")
VO.NPCModel:Prime(B, "mouseover")
Expect("swept on before its model is in, a creature is not loading", VO.NPCModel:IsLoading(A), false)
Expect("...the next one is", VO.NPCModel:IsLoading(B), true)
VO.NPCModel:Prime(A, "target")
Expect("...and the one left is loaded again when asked", stub.SetUnitCount(), calls + 3)
world.modelStillLoading = false
stub.FinishModelLoad()
Expect("...whose model is then in", VO.NPCModel:Get(A), 119159)

-- Swept back and forth, each creature is loaded twice at most.
local E, F = "Creature-0-0-0-0-15906-22", "Creature-0-0-0-0-15906-23"
world.modelStillLoading = true
calls = stub.SetUnitCount()
VO.NPCModel:Prime(E, "mouseover")
VO.NPCModel:Prime(F, "mouseover")
VO.NPCModel:Prime(E, "mouseover")
VO.NPCModel:Prime(F, "mouseover")
VO.NPCModel:Prime(E, "mouseover")
Expect("a creature swept over a third time loads nothing", stub.SetUnitCount(), calls + 4)
Expect("...and nothing is left loading", VO.NPCModel:IsLoading(), false)
Expect("...with the probe put away", stub.playerModel.shown, false)

-- A load that times out is one attempt, not a miss for good, until the attempts run out.
stub.ResetTimers()
local D = "Creature-0-0-0-0-15906-24"
calls = stub.SetUnitCount()
VO.NPCModel:Prime(D, "npc")
stub.Advance(2.1)
Expect("a timed-out load is not loading", VO.NPCModel:IsLoading(D), false)
VO.NPCModel:Prime(D, "npc")
Expect("...and is loaded again when asked", stub.SetUnitCount(), calls + 2)
stub.Advance(2.1)
VO.NPCModel:Prime(D, "npc")
Expect("timed out twice, it is loaded no more", stub.SetUnitCount(), calls + 2)
Expect("...nor the probe shown", stub.playerModel.shown, false)
world.modelStillLoading = false
world.npcGUID = "Creature-0-0-0-0-1234-0"; world.modelFileID = nil

world.npcGUID = "Creature-0-0-0-0-15906-99"
calls = stub.SetUnitCount()
stub.Secrets(world.npcGUID)
stub.FireEvent("PLAYER_TARGET_CHANGED")
stub.Secrets()
Expect("a secret GUID raises nothing and asks for nothing", stub.SetUnitCount(), calls)
world.npcGUID = "Creature-0-0-0-0-1234-0"

-- The portrait is a 3D model where the look of the NPC met is certain, and their captured face where
-- it is not: an id alone draws any of its looks. The looks' bodies are the shipped list's.
do
    dofile(QUESTS .. "Data/NPCLooks.lua")
    local HUMAN_WOMAN, HUMAN_MAN, MAN, WOMAN = 119563, 119940, 3167, 5446
    pack.BodyByModelFileID = { [HUMAN_MAN] = "human-male", [HUMAN_WOMAN] = "human-female" }
    local otherMan, unlisted = nil, 999999
    for look, body in pairs(_G.SpokenNPCLooks) do
        if body == "human-male" and look ~= MAN then otherMan = look; break end
    end
    world.ownDisplay = 49
    _G.SpokenEnv.Addon:SetPlayerStyle("classic")
    local spawn = 0
    local function Shown(creature, displays, modelFile)
        spawn = spawn + 1
        local guid = "Creature-0-1-0-1-" .. creature .. "-00000000" .. (10 + spawn)
        world.creatureDisplays[creature] = displays
        world.modelFileID = modelFile
        if modelFile then VO.NPCModel:Prime(guid, "npc"); stub.FinishModelLoad() end
        calls = stub.SetUnitCount()
        local clip = { event = VO.Enums.SoundEvent.Gossip, unitGUID = guid, name = "Guard", text = "Hail." }
        VO.Player:Prepare(clip)
        Expect("...with no 3D load of its own", stub.SetUnitCount(), calls)
        return clip.present.portrait.displayID
    end
    Expect("a guard met as a man is drawn as the man", Shown(9068, { MAN, WOMAN }, HUMAN_MAN), MAN)
    Expect("...and one met as a woman as the woman", Shown(9068, { MAN, WOMAN }, HUMAN_WOMAN), WOMAN)
    Expect("one whose model is not read has no certain look", Shown(9068, { MAN, WOMAN }), nil)
    Expect("two men it could be are no certain look", Shown(9069, { MAN, otherMan, WOMAN }, HUMAN_MAN), nil)
    Expect("nor is one beside a look of no known body", Shown(9073, { MAN, unlisted }, HUMAN_MAN), nil)
    Expect("a creature of one look needs no model read", Shown(9070, { WOMAN }), WOMAN)
    Expect("the only look seen is not theirs where their body is another's", Shown(9075, { MAN }, HUMAN_WOMAN), nil)
    Expect("...and the looks are asked for again, the rare one seen now", Shown(9075, { MAN, WOMAN }, HUMAN_WOMAN), WOMAN)
    world.displaysUncached = true
    Expect("a creature the client has not cached has none yet", Shown(9071, { WOMAN }), nil)
    world.displaysUncached = false
    Expect("...and has it once cached", Shown(9071, { WOMAN }), WOMAN)
    Expect("a look left from the creature before is not taken for this one's", Shown(9074, { WOMAN }), nil)
    Expect("...however often it is asked", Shown(9074, { WOMAN }), nil)
    Expect("a stand-in, the player's own look, is not taken for the creature's", Shown(9072, { 49 }), nil)
    _G.SpokenEnv.Addon:SetPlayerStyle("minimal")
    local rolls = stub.SetCreatureCount()
    Expect("a style that draws no model asks for no look", Shown(9076, { WOMAN }), nil)
    Expect("...nor rolls for one", stub.SetCreatureCount(), rolls)
    world.ownDisplay, world.modelFileID = nil, nil
end

os.exit(Failures() == 0 and 0 or 1)

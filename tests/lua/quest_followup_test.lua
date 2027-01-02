-- The lines an NPC says in chat after a quest: armed by this player's own accept or turn-in,
-- matched exactly, played once. Run with `make test-player`.
--
-- The failure this guards against is the busy zone: the NPC's line reaches everybody standing
-- near it, so a matcher that listened without being armed, or matched loosely, would read
-- every other player's turn-in aloud.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local world = stub.world
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

local SPEAKER = 500
local SPEAKER_GUID = "Creature-0-0-0-0-500-0"
local GOSSIP_HASH = "0123456789abcdef0123456789abcdef"
-- Where a pack built since follow-up lines were recorded ships them: what its GetSoundPath
-- answers for the QuestFollowup event.
local FOLLOWUP_DIR = [[generated\sounds\followup\]]

-- The shape FollowupLines.lua is generated in; a fixture rather than the real export, so a
-- regenerated export cannot change what these scenarios mean.
local FIXTURE = {
    ["end"] = {
        [300] = {
            { id = 1, step = 1, speaker = SPEAKER, delay = 2, chat = "say", male = "Thanks, $n!", female = "Thanks, $n!" },
            { id = 2, step = 2, speaker = SPEAKER, delay = 6, chat = "say",
                male = "Well done.  $GHe : She; is a fine $r $c.", female = "Well done.  $GHe : She; is a fine $r $c." },
        },
        -- A script step picking one of several texts at random: siblings of one step.
        [302] = {
            { id = 10, step = 1, speaker = SPEAKER, delay = 2, chat = "say", male = "Onward!", female = "Onward!" },
            { id = 11, step = 1, speaker = SPEAKER, delay = 2, chat = "say", male = "Forward!", female = "Forward!" },
            { id = 12, step = 2, speaker = SPEAKER, delay = 5, chat = "yell", male = "Victory!", female = "Victory!" },
        },
        -- Scarlet Subterfuge's shape: one creature entry, several of its spawns each saying
        -- their own line in the same second. Separate steps, so every one of them plays.
        [305] = {
            { id = 50, step = 1, speaker = SPEAKER, delay = 0, chat = "say", male = "Sir?", female = "Sir?" },
            { id = 51, step = 2, speaker = SPEAKER, delay = 0, chat = "say", male = "What the...", female = "What the..." },
            { id = 52, step = 3, speaker = SPEAKER, delay = 6, chat = "say", male = "Do something!", female = "Do something!" },
        },
        -- An export from before steps: random siblings are told by speaker and delay alone.
        [306] = {
            { id = 60, speaker = SPEAKER, delay = 2, chat = "say", male = "Onward!", female = "Onward!" },
            { id = 61, speaker = SPEAKER, delay = 2, chat = "say", male = "Forward!", female = "Forward!" },
            { id = 62, speaker = SPEAKER, delay = 5, chat = "yell", male = "Victory!", female = "Victory!" },
        },
        -- Mok'Morokk's shape: a creature's $r, which the server writes with a capital.
        [308] = {
            { id = 80, step = 1, speaker = SPEAKER, delay = 0, chat = "say",
                male = "Puny $r wanna fight Overlord Mok'Morokk?", female = "Puny $r wanna fight Overlord Mok'Morokk?" },
        },
        -- Another speaker, whose line queues behind the turn-in's own voiceover.
        [303] = {
            { id = 20, step = 1, speaker = 777, delay = 0, chat = "say", male = "Done.", female = "Done." },
        },
    },
    ["start"] = {
        [301] = {
            { id = 30, step = 1, speaker = SPEAKER, delay = 1, chat = "say", male = "Go, $n.", female = "Go, $n." },
        },
        -- Lucius's shape: the giver whispers the player a reminder.
        [307] = {
            { id = 70, step = 1, speaker = SPEAKER, delay = 1, chat = "whisper",
                male = "Take the tools, $n.", female = "Take the tools, $n." },
        },
    },
}

local lookup = { [GOSSIP_HASH] = 2 }
for _, q in ipairs({ 300, 301, 302, 303, 305, 306, 307, 308 }) do
    lookup[q .. "-accept"] = 2; lookup[q .. "-complete"] = 2
end

local VO, Spoken

--- A data module in the shape build.py writes. `lookup` is FollowupLookup, `files` the lengths
--- of what the pack actually holds: every pack carries the full lookup, not all the audio.
local function FollowupPack(lookup, files, gossip)
    return {
        FollowupLookup = lookup,
        SoundLengthLookupByFileName = files,
        GossipLookupByNPCID = gossip,
        GetSoundPath = function(_, fileName, event)
            if event == VO.Enums.SoundEvent.QuestFollowup then
                return FOLLOWUP_DIR .. fileName .. ".ogg"
            end
            return fileName .. ".ogg"
        end,
    }
end

-- The pack most scenarios run on: every fixture line recorded as "line-<id>", so the queue
-- key names which line played.
local ALL_LINES = { [SPEAKER] = {}, [777] = {} }
local allFiles = {}
for name, length in pairs(lookup) do allFiles[name] = length end
for _, byQuest in pairs(FIXTURE) do
    for _, lines in pairs(byQuest) do
        for _, line in ipairs(lines) do
            ALL_LINES[line.speaker][line.id] = "line-" .. line.id
            allFiles["line-" .. line.id] = 2
        end
    end
end
local RECORDED_PACK = { folder = "TestPack", module = FollowupPack(ALL_LINES, allFiles) }

-- A pack built before follow-up lines were recorded: no FollowupLookup, so no line has a
-- recording - though the speaker has gossip and the quest its own clips to borrow.
local OLD_PACK = {
    folder = "OldPack",
    module = {
        SoundLengthLookupByFileName = lookup,
        GetSoundPath = function(_, fileName) return fileName .. ".ogg" end,
        GossipLookupByNPCID = { [SPEAKER] = { ["Hail."] = GOSSIP_HASH } },
    },
}

local queued = {}
local booted
--- Load the addon with `packs` installed (default: RECORDED_PACK). Each entry is
--- { folder, language (nil = declares none), module = the data module it registers }.
local function Boot(packs, locale)
    -- The last boot's frames still hear every event this harness fires, and its Followup
    -- would match and play the same chat through its own packs.
    if booted and booted.Followup.frame then
        booted.Followup.frame:UnregisterAllEvents()
    end
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers()
    stub.ldbObjects = {}; stub.dbIcons = {}
    world.questID = 0; stub.ShowPanel(nil); world.gossipText = nil; world.greetingText = nil
    world.playerName = "Tester"; world.unitSex = 2
    world.playerRace = "Dwarf"; world.playerClass = "Paladin"
    stub.SetLocale(locale or "enUS")
    packs = packs or { RECORDED_PACK }
    local addons = {}
    for _, pack in ipairs(packs) do
        local meta = { ["X-VoiceOver-DataModule-Version"] = "1", Version = "1.2.1", Title = pack.folder }
        if pack.language then meta["X-SpokenQuests-Language"] = pack.language end
        table.insert(addons, { folder = pack.folder, meta = meta })
    end
    stub.SetAddOns(addons)
    -- The saved variables outlive a reload in this harness, so a scenario that changed the
    -- fallback language would otherwise hand it to the next one.
    _G.SpokenQuestsSettings = nil
    local VO, env = stub.LoadQuests(QUESTS, SPOKEN)
    VO.FollowupLines = FIXTURE
    dofile(QUESTS .. "Followup.lua")
    VO.Addon:OnInitialize()
    for _, pack in ipairs(packs) do
        VO.DataModules:Register(pack.folder, pack.module)
    end
    stub.Advance(2)   -- the deferred pack load
    _G.Spoken:RegisterCallback("CLIP_QUEUED", function(clip)
        if clip.source == VO.Player.source then table.insert(queued, clip) end
    end)
    booted = VO
    return VO, _G.Spoken
end

VO, Spoken = Boot()

local function Reset()
    for i = #queued, 1, -1 do queued[i] = nil end
    Spoken:StopAll()
    VO.Followup.armed, VO.Followup.recent = {}, {}
    stub.SetLocale("enUS")
    stub.Advance(1)
end

local function Say(text, guid, sender, event, target)
    stub.FireEvent(event or "CHAT_MSG_MONSTER_SAY", text, sender or "Marshal Test", "", "", target or "", "", 0, 0, "", 0, 1,
        guid)
end

--- Chat from before a quest's event is taken up once the event's handlers have run.
local function QuestEvent(event, ...)
    stub.FireEvent(event, ...)
    stub.Advance(0.05)
end

local function Keys()
    local keys = {}
    for _, clip in ipairs(queued) do table.insert(keys, clip.key) end
    return table.concat(keys, ", ")
end

---------------------------------------------------------------- unarmed
Reset()
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("a line nobody armed is ignored", Keys(), "")
Expect("...and arms nothing", #VO.Followup.armed, 0)

---------------------------------------------------------------- arm, match, consume
Reset()
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Expect("the player's own turn-in arms the quest's lines", #VO.Followup.armed, 2)
stub.Advance(2)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("the matching line plays", Keys(), "line-1")
local clip = queued[1]
Expect("...as a follow-up, not a quest or gossip line", clip and clip.event, VO.Enums.SoundEvent.QuestFollowup)
Expect("...at normal priority, so the turn-in's own gossip rule does not drop it", clip and clip.priority, "normal")
Expect("...headed by the NPC who said it", clip and clip.present.header, "Marshal Test")
Expect("...carrying what was said", clip and clip.text, "Thanks, Tester!")
Expect("...on the line's own recording", clip and clip.path,
    [[Interface\AddOns\TestPack\]] .. FOLLOWUP_DIR .. "line-1.ogg")
Expect("...and is consumed", #VO.Followup.armed, 1)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("the same line said again does not replay", Keys(), "line-1")

-- Double spaces collapsed, gender and race/class tokens filled for this player: $r and $c in
-- lower case, as the client writes them.
Say("Well done. He is a fine dwarf paladin.", SPEAKER_GUID)
Expect("tokens and whitespace are normalised before comparing", Keys(), "line-1, line-2")
Expect("...and nothing is left armed", #VO.Followup.armed, 0)

-- The server writes a creature's $r with a capital; letter case is not compared.
Reset()
stub.FireEvent("QUEST_TURNED_IN", 308, 0, 0)
Say("Puny Dwarf wanna fight Overlord Mok'Morokk?", SPEAKER_GUID)
Expect("a line whose race arrives capitalised still matches", Keys(), "line-80")

---------------------------------------------------------------- another player's turn-in
Reset()
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Someone!", SPEAKER_GUID)
Expect("a line naming another player does not match", Keys(), "")
Expect("...and does not use up ours", #VO.Followup.armed, 2)

---------------------------------------------------------------- the wrong speaker
Say("Thanks, Tester!", "Creature-0-0-0-0-999-0")
Expect("the right words from a different NPC do not match", Keys(), "")
Say("Thanks, Tester!", nil)
Expect("...but a client with no GUID falls back on the text", Keys(), "line-1")

---------------------------------------------------------------- expiry
Reset()
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
stub.Advance(6 + 10 + 1)   -- the last line's delay, the slack, and a second more
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("an armed line expires after its script could have run", Keys(), "")
Expect("...and is dropped", #VO.Followup.armed, 0)

---------------------------------------------------------------- accept
Reset()
stub.FireEvent("QUEST_ACCEPTED", 4, 301)
Say("Go, Tester.", SPEAKER_GUID)
Expect("accepting a quest arms its start lines (Classic's index, questID)", Keys(), "line-30")
Reset()
stub.FireEvent("QUEST_ACCEPTED", 301)
Say("Go, Tester.", SPEAKER_GUID)
Expect("...and mainline's questID alone", Keys(), "line-30")

---------------------------------------------------------------- said before the client hears of the accept
Reset()
Say("Go, Tester.", nil)
Expect("a line said before the accept arrives waits for it", Keys(), "")
stub.Advance(0.2)
QuestEvent("QUEST_ACCEPTED", 301)
Expect("...and plays once it does", Keys(), "line-30")
Expect("...consumed", #VO.Followup.armed, 0)
QuestEvent("QUEST_ACCEPTED", 301)
Expect("...and no second accept plays it again", Keys(), "line-30")

Reset()
Say("Thanks, Tester!", nil)
QuestEvent("QUEST_TURNED_IN", 300, 0, 0)
Expect("the same before a turn-in", Keys(), "line-1")
QuestEvent("QUEST_TURNED_IN", 300, 0, 0)
Expect("...and a line already played is not played for the next", Keys(), "line-1")

Reset()
Say("Go, Someone.", nil)
QuestEvent("QUEST_ACCEPTED", 301)
Expect("words said to another player just before do not match", Keys(), "")

Reset()
Say("Go, Tester.", nil)
stub.Advance(3)
QuestEvent("QUEST_ACCEPTED", 301)
Expect("nor does a line from well before the accept", Keys(), "")

-- Read After Accepting holds the quest's text until the same event.
Reset()
VO.Addon.db.profile.Audio.ReadAfterAccept = true
local guidBefore = world.npcGUID
world.questID, world.npcGUID = 301, SPEAKER_GUID
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(3)
world.questID = 0
stub.ShowPanel(nil)
stub.FireEvent("QUEST_FINISHED")
Say("Go, Tester.", nil)
QuestEvent("QUEST_ACCEPTED", 301)
Expect("a line said before the accept plays after the quest's held text", Keys(), "301-accept, line-30")
VO.Addon.db.profile.Audio.ReadAfterAccept = false
world.npcGUID = guidBefore

---------------------------------------------------------------- random-text siblings
Reset()
stub.FireEvent("QUEST_TURNED_IN", 302, 0, 0)
Say("Forward!", SPEAKER_GUID)
Expect("one of a step's random texts plays", Keys(), "line-11")
Expect("...and its siblings at that step are consumed with it", #VO.Followup.armed, 1)
Expect("...leaving the next step", VO.Followup.armed[1] and VO.Followup.armed[1].line.id, 12)

Reset()
stub.SetLocale("deDE")
stub.FireEvent("QUEST_TURNED_IN", 302, 0, 0)
Say("Vorwärts!", SPEAKER_GUID)
Expect("a translated client matches by speaker, earliest step first", Keys(), "line-10")
Say("Sieg!", SPEAKER_GUID, nil, "CHAT_MSG_MONSTER_YELL")
Expect("...and the next line is the next step, not the other random text", Keys(), "line-10, line-12")
Say("Sieg!", SPEAKER_GUID)
Expect("...with nothing after the last one", Keys(), "line-10, line-12")

Reset()
stub.SetLocale("deDE")
stub.FireEvent("QUEST_TURNED_IN", 302, 0, 0)
Say("Vorwärts!", nil)
Expect("a translated client with no speaker to go on plays nothing", Keys(), "")
Say("Vorwärts!", "Creature-0-0-0-0-999-0")
Expect("...nor from a different NPC", Keys(), "")

---------------------------------------------------------------- one speaker, several steps at once
Reset()
stub.FireEvent("QUEST_TURNED_IN", 305, 0, 0)
Say("What the...", SPEAKER_GUID)
Say("Sir?", SPEAKER_GUID)
Expect("two lines from one speaker at one delay are separate steps, and both play", Keys(),
    "line-51, line-50")
Expect("...leaving the step after them", VO.Followup.armed[1] and VO.Followup.armed[1].line.id, 52)

Reset()
stub.SetLocale("deDE")
stub.FireEvent("QUEST_TURNED_IN", 305, 0, 0)
Say("Herr?", SPEAKER_GUID)
Say("Was zum...", SPEAKER_GUID)
Say("Tut etwas!", SPEAKER_GUID)
Expect("a translated client takes them step by step, not one line per delay", Keys(),
    "line-50, line-51, line-52")

---------------------------------------------------------------- whispers
Reset()
stub.FireEvent("CHAT_MSG_MONSTER_WHISPER", "Take the tools, Tester.", "Marshal Test", "", "", "", "", 0, 0, "",
    0, 1, SPEAKER_GUID)
Expect("a whisper nobody armed is ignored, though it was addressed to us", Keys(), "")
stub.Advance(3)
stub.FireEvent("QUEST_ACCEPTED", 307)
Say("Take the tools, Tester.", SPEAKER_GUID, nil, "CHAT_MSG_MONSTER_WHISPER")
Expect("an armed whisper matches and plays", Keys(), "line-70")
Expect("...and is consumed", #VO.Followup.armed, 0)

Reset()
stub.FireEvent("QUEST_ACCEPTED", 307)
Say("Take the tools, Tester.", SPEAKER_GUID, nil, "CHAT_MSG_RAID_BOSS_WHISPER")
Expect("...and so does a boss whisper", Keys(), "line-70")

Reset()
VO.Followup:Simulate("307 start")
stub.Advance(1)
Expect("/spq followup replays a whisper as a whisper", Keys(), "line-70")

---------------------------------------------------------------- an export from before steps
Reset()
stub.FireEvent("QUEST_TURNED_IN", 306, 0, 0)
Say("Forward!", SPEAKER_GUID)
Expect("with no steps, one random text plays", Keys(), "line-61")
Expect("...and its siblings are told by speaker and delay", #VO.Followup.armed, 1)
Expect("...leaving the next line", VO.Followup.armed[1] and VO.Followup.armed[1].line.id, 62)

---------------------------------------------------------------- queueing
Reset()
world.questID = 303; world.title = "Test Quest"; world.rewardText = "Done."
stub.ShowPanel("QuestFrameRewardPanel")
VO.Addon:QUEST_COMPLETE()
world.questID = 0; stub.ShowPanel(nil)
stub.FireEvent("QUEST_TURNED_IN", 303, 0, 0)
Say("Done.", "Creature-0-0-0-0-777-0")
Expect("a follow-up queues behind the turn-in's voiceover", Keys(), "303-complete, line-20")

---------------------------------------------------------------- /spq followup
-- The in-game test: arms the quest and replays its chat through the real matcher, one
-- line per random-text group, on the script's own delays.
Reset()
VO.Followup:Simulate("302")
Expect("/spq followup arms the quest", #VO.Followup.armed, 3)
stub.Advance(6)
Expect("...and plays one line per step, not every random alternative", Keys(), "line-10, line-12")

Reset()
VO.Followup:Simulate("305")
stub.Advance(6)
Expect("...and every step of one speaker's at one delay", Keys(), "line-50, line-51, line-52")

---------------------------------------------------------------- switched off
Reset()
VO.Addon.db.profile.Audio.FollowupLines = false
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Expect("the option off arms nothing", #VO.Followup.armed, 0)
VO.Addon.db.profile.Audio.FollowupLines = true
VO.Addon:SetAutoplay(false)
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Expect("...nor does autoplay off", #VO.Followup.armed, 0)
VO.Addon:SetAutoplay(true)

---------------------------------------------------------------- no recording
-- A line with no recording is silent: a borrowed clip - the speaker's gossip, the quest's
-- own accept or complete - would say other words in the NPC's voice under this line's text.
for i = #queued, 1, -1 do queued[i] = nil end
VO, Spoken = Boot({ OLD_PACK })
Reset()
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("a pack from before follow-up lines plays nothing, not the speaker's gossip", Keys(), "")
Expect("...and says which line had no recording", VO.Debug.runtime.stage, "followup-no-recording")
Expect("...naming it", VO.Debug.runtime.message:find("line 1 ", 1, true) ~= nil, true)
Expect("...and the line is still consumed", #VO.Followup.armed, 1)
Reset()
stub.FireEvent("QUEST_TURNED_IN", 303, 0, 0)
Say("Done.", "Creature-0-0-0-0-777-0")
Expect("...nor the quest's own complete clip", Keys(), "")

Reset()
local said = {}
local addMessage = _G.DEFAULT_CHAT_FRAME.AddMessage
_G.DEFAULT_CHAT_FRAME.AddMessage = function(_, message) table.insert(said, message) end
VO.Followup:Simulate("300")
_G.DEFAULT_CHAT_FRAME.AddMessage = addMessage
stub.Advance(6)
Expect("/spq followup plays nothing for a line with no recording", Keys(), "")
Expect("...and says so beside it", said[1] and said[1]:find("(no recording yet — silent)", 1, true) ~= nil, true)

---------------------------------------------------------------- the line's own recording
-- Each line's file is named by speaker and broadcast text id, and only the pack that holds
-- the audio answers for it.
local STEM = "1-dwarf-male-standard"
local LOOKUP = {
    [SPEAKER] = { [1] = STEM, [2] = "2-dwarf-male-standard", [10] = "10-dwarf-male-standard" },
    -- Line 40 has no speaker in the export; the chat GUID's NPC is the only key there is.
    [888] = { [40] = "40-human-male-standard" },
}
FIXTURE["end"][304] = { { id = 40, delay = 0, chat = "say", male = "Hm.", female = "Hm." } }

for i = #queued, 1, -1 do queued[i] = nil end
VO, Spoken = Boot({ { folder = "NewPack", module = FollowupPack(LOOKUP,
    { [STEM] = 3, ["10-dwarf-male-standard"] = 2, ["40-human-male-standard"] = 1, [GOSSIP_HASH] = 2 },
    { [SPEAKER] = { ["Hail."] = GOSSIP_HASH } }) } })
VO.DataModules:GetModule("NewPack").WordTimesByFileName = { [STEM] = "0 .8" }
VO.DataModules:GetModule("NewPack").TextByFileName = { [STEM] = "Pack words." }
VO.DataModules:GetModule("NewPack").SoundPiecesByFileName = { [STEM] = "1.4 1.6" }
Reset()
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("a pack's FollowupLookup plays the line's own recording", Keys(), STEM)
Expect("...timed by its word times", queued[1] and queued[1].present.timings, "0 .8")
Expect("...captioned with the pack's words", queued[1] and queued[1].present.transcript, "Pack words.")
Expect("...the clip's text staying what was said", queued[1] and queued[1].text, "Thanks, Tester!")
Expect("...from the pack's follow-up folder", queued[1] and queued[1].path,
    [[Interface\AddOns\NewPack\]] .. FOLLOWUP_DIR .. STEM .. ".ogg")
Expect("...with the pack's length for it", queued[1] and queued[1].length, 3)
Expect("...and its sentence pieces", queued[1] and queued[1].pieces and table.concat(queued[1].pieces, " "), "1.4 1.6")
Expect("...played from the first", world.played[#world.played],
    [[Interface\AddOns\NewPack\]] .. FOLLOWUP_DIR .. STEM .. [[\01.ogg]])
Say("Well done. He is a fine dwarf paladin.", SPEAKER_GUID)
Expect("a line the lookup names but the pack has no audio for is silent", Keys(), STEM)
Expect("...and recorded as having no recording", VO.Debug.runtime.stage, "followup-no-recording")

Reset()
stub.FireEvent("QUEST_TURNED_IN", 304, 0, 0)
Say("Hm.", "Creature-0-0-0-0-888-0")
Expect("a line with no speaker in the export is looked up under the chat GUID's NPC", Keys(),
    "40-human-male-standard")

Reset()
VO.Followup:Simulate("302")
stub.Advance(6)
Expect("/spq followup plays the recording where a pack has one, and nothing where not",
    Keys(), "10-dwarf-male-standard")

---------------------------------------------------------------- the player's gender
-- The m-/f- variant is the same one quest lines use, and is preferred when the pack has it.
for i = #queued, 1, -1 do queued[i] = nil end
VO, Spoken = Boot({ { folder = "NewPack", module = FollowupPack(LOOKUP,
    { [STEM] = 3, ["m-" .. STEM] = 4 }) } })
Reset()
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("a male player hears the m- variant of a line that has one", queued[1] and queued[1].path,
    [[Interface\AddOns\NewPack\]] .. FOLLOWUP_DIR .. "m-" .. STEM .. ".ogg")
Expect("...at its own length", queued[1] and queued[1].length, 4)
Reset()
world.unitSex = 3
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("...and a female player, with no f- variant, the plain file", queued[1] and queued[1].path,
    [[Interface\AddOns\NewPack\]] .. FOLLOWUP_DIR .. STEM .. ".ogg")
world.unitSex = 2

---------------------------------------------------------------- the language order
-- Line 1 is recorded in German and English, line 2 in English alone. A German player hears
-- line 1 in German, and line 2 in English only while English is their fallback.
local LANGUAGE_PACKS = {
    { folder = "EnglishPack", module = FollowupPack(LOOKUP, { [STEM] = 3, ["2-dwarf-male-standard"] = 3 }) },
    { folder = "GermanPack", language = "deDE", module = FollowupPack(LOOKUP, { [STEM] = 5, [GOSSIP_HASH] = 2 },
        { [SPEAKER] = { ["Sei gegrüßt."] = GOSSIP_HASH } }) },
}
for i = #queued, 1, -1 do queued[i] = nil end
VO, Spoken = Boot(LANGUAGE_PACKS, "deDE")
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Danke, Tester!", SPEAKER_GUID)
Expect("the selected language's pack answers first", queued[1] and queued[1].path,
    [[Interface\AddOns\GermanPack\]] .. FOLLOWUP_DIR .. STEM .. ".ogg")
Say("Gut gemacht.", SPEAKER_GUID)
Expect("...and a line only the fallback language has falls back to it", queued[2] and queued[2].path,
    [[Interface\AddOns\EnglishPack\]] .. FOLLOWUP_DIR .. "2-dwarf-male-standard.ogg")
Expect("...recording the language it was answered in", queued[2] and queued[2].language, "enUS")

for i = #queued, 1, -1 do queued[i] = nil end
VO, Spoken = Boot(LANGUAGE_PACKS, "deDE")
VO.Addon.db.profile.Audio.FallbackLanguage = "none"
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Danke, Tester!", SPEAKER_GUID)
Say("Gut gemacht.", SPEAKER_GUID)
Expect("with no fallback, the English recording is not played, nor the German gossip in its place",
    Keys(), STEM)
Expect("...and the line is recorded as having no recording", VO.Debug.runtime.stage, "followup-no-recording")

---------------------------------------------------------------- an NPC split by sex
-- A guard drawn as a man or a woman: the woman's file plays while her sex can be read off a
-- unit the player has up, the man's when it cannot.
local SPLIT_PACK = { folder = "SplitPack", module = FollowupPack({ [SPEAKER] = { [1] = "line-1" } },
    { ["line-1"] = 2, ["line-1-f"] = 2 }) }
SPLIT_PACK.module.FollowupLookupByNPCSex = { [SPEAKER] = { [1] = { [2] = "line-1", [3] = "line-1-f" } } }
for i = #queued, 1, -1 do queued[i] = nil end
VO, Spoken = Boot({ SPLIT_PACK })
local npcGUID = world.npcGUID
world.npcGUID = SPEAKER_GUID; world.unitSex = 3
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("a split NPC seen as a woman says her own follow-up", Keys(), "line-1-f")
Reset()
world.npcGUID = npcGUID
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("...and the man's while no unit tells her sex", Keys(), "line-1")
world.unitSex = 2

---------------------------------------------------------------- an NPC split by body
-- A Reveler drawn as a dwarf or a gnome: the gnome's file plays once its model has loaded, the
-- sex's before.
local BODY_PACK = { folder = "BodyPack", module = FollowupPack({ [SPEAKER] = { [1] = "line-1" } },
    { ["line-1"] = 2, ["line-1-g"] = 2 }) }
BODY_PACK.module.FollowupLookupByNPCSex = { [SPEAKER] = { [1] = { [2] = "line-1" } } }
BODY_PACK.module.FollowupLookupByNPCBody = { [SPEAKER] = { [1] = { ["dwarf-male"] = "line-1", ["gnome-male"] = "line-1-g" } } }
BODY_PACK.module.BodyByModelFileID = { [119159] = "gnome-male" }
for i = #queued, 1, -1 do queued[i] = nil end
VO, Spoken = Boot({ BODY_PACK })
world.npcGUID = SPEAKER_GUID; world.unitSex = 2
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("a split speaker whose model is not in says its sex's follow-up", Keys(), "line-1")
Reset()
world.modelFileID = 119159
VO.NPCModel:Prime(SPEAKER_GUID, "npc"); stub.FinishModelLoad()
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Say("Thanks, Tester!", SPEAKER_GUID)
Expect("a gnome speaker's follow-up is the gnome's file", Keys(), "line-1-g")
world.npcGUID = npcGUID; world.modelFileID = nil

---------------------------------------------------------------- gathering what the corpus lacks
VO, Spoken = Boot()
local Gather = Spoken.Gather

--- Accept or turn in `quest` in its NPC's window, then close the window, as the client does before
--- the NPC speaks.
--- `before` runs between the two, for what reaches the client ahead of the quest's event.
local function Finish(quest, event, npcID, locale, before)
    Reset()
    stub.Advance(31)   -- past the last quest's
    stub.SetLocale(locale or "enUS")
    world.questID, world.title = quest, "A Test Quest"
    world.npcGUID, world.npcName = "Creature-0-0-0-0-" .. (npcID or SPEAKER) .. "-0", "Marshal Test"
    stub.ShowPanel(event == "QUEST_ACCEPTED" and "QuestFrameDetailPanel" or "QuestFrameRewardPanel")
    stub.FireEvent(event == "QUEST_ACCEPTED" and "QUEST_DETAIL" or "QUEST_COMPLETE")
    world.questID = 0
    stub.ShowPanel(nil)
    world.npcGUID, world.npcName = nil, nil
    Gather:Clear()
    if before then before() end
    QuestEvent(event, quest)
end

local function Gathered()
    local envelopes = {}
    for _, line in ipairs(Gather:Lines()) do table.insert(envelopes, line.envelope) end
    return envelopes
end

Finish(900, "QUEST_TURNED_IN")
Say("The Light go with you, Tester.", nil)
local sent = Gathered()[1] or ""
Expect("what the quest's NPC says after a turn-in is kept, with no GUID in the event", #Gathered(), 1)
Expect("...as a follow-up of the quest, not its complete text",
    sent:match("\nquest=900\nfollowup=complete\n") ~= nil and sent:find("\nevent=", 1, true) == nil, true)
Expect("...with the NPC of the window", sent:match("\nnpc=500 Marshal Test\nkind=creature\n") ~= nil, true)
Expect("...the quest's title", sent:match("\ntitle=A Test Quest\n") ~= nil, true)
Expect("...the words, and who read them", sent:match("\nshown=1\nreader=Tester\n") ~= nil
    and sent:find("The Light go with you, Tester.", 1, true) ~= nil, true)
H.WriteCapturedFixture(here, "quests-followup", sent)
Say("The Light go with you, Tester.", nil)
Expect("the same words again are the same line", #Gathered(), 1)
Say("Now, back to work.", nil)
Expect("...and other words another", #Gathered(), 2)

Finish(901, "QUEST_ACCEPTED")
Say("Be careful out there.", nil)
Expect("an accept is kept as one", (Gathered()[1] or ""):match("\nfollowup=accept\n") ~= nil, true)

Finish(901, "QUEST_ACCEPTED", nil, nil, function()
    Say("Be careful out there.", nil)
    Say("Fresh bread!", nil, "Thomas Miller")
    Expect("words said before the accept arrives are not kept yet", #Gathered(), 0)
    stub.Advance(0.2)
end)
Expect("...and are once it does, the quest's NPC's alone", #Gathered(), 1)
Expect("...under that quest", (Gathered()[1] or ""):match("\nquest=901\nfollowup=accept\n") ~= nil, true)

--- Open `quest`'s window at the same NPC while an earlier quest is still listened for.
local function Offer(quest)
    world.questID, world.npcGUID, world.npcName = quest, SPEAKER_GUID, "Marshal Test"
    stub.ShowPanel("QuestFrameDetailPanel")
    stub.FireEvent("QUEST_DETAIL")
    world.questID, world.npcGUID, world.npcName = 0, nil, nil
    stub.ShowPanel(nil)
end

Finish(900, "QUEST_TURNED_IN")
Offer(901)
stub.Advance(1)
Say("Be careful out there.", nil)
QuestEvent("QUEST_ACCEPTED", 901)
Expect("a line ahead of the NPC's next quest is that quest's", (Gathered()[1] or ""):match("\nquest=(%d+)\n"), "901")
Expect("...and no longer the last one's", #Gathered(), 1)

Finish(900, "QUEST_TURNED_IN")
Say("The Light go with you, Tester.", nil)
stub.Advance(0.5)
Offer(901)
QuestEvent("QUEST_ACCEPTED", 901)
Expect("a line from before the next quest's window stays the last one's",
    (Gathered()[1] or ""):match("\nquest=(%d+)\n"), "900")

Finish(900, "QUEST_TURNED_IN")
Say("Fresh bread!", nil, "Thomas Miller")
Expect("an NPC of another name is not the quest's", #Gathered(), 0)
Say("Fresh bread!", "Creature-0-0-0-0-999-0")
Expect("...nor one of its name whose GUID says otherwise", #Gathered(), 0)
stub.Advance(31)
Say("Fresh bread!", nil)
Expect("nor is what it says later on", #Gathered(), 0)

Finish(300, "QUEST_TURNED_IN")
Say("Thanks, Tester!", nil)
Expect("a line the export has is not kept", #Gathered(), 0)
Say("Forward!", nil)
Expect("...nor another quest's of the same NPC", #Gathered(), 0)
VO.ChatterLines = { [SPEAKER] = { name = "Marshal Test", { id = 9, text = "Move along." } } }
Say("Move along.", nil)
Expect("...nor its World Chatter", #Gathered(), 0)
VO.ChatterLines = nil

Finish(300, "QUEST_TURNED_IN", nil, "deDE")
Say("Danke, Tester!", nil)
Expect("a translated client keeps one the export has only in English", #Gathered(), 1)
Expect("...in its own language", (Gathered()[1] or ""):match("\nlocale=deDE\n") ~= nil, true)

Finish(900, "QUEST_TURNED_IN")
Gather:SetEnabled(false)
Say("The Light go with you, Tester.", nil)
Gather:SetEnabled(true)
Expect("nothing is kept with collecting off", #Gathered(), 0)

Reset()
stub.Advance(31)
Gather:Clear()
stub.FireEvent("QUEST_TURNED_IN", 902, 0, 0)
Say("The Light go with you, Tester.", nil)
Expect("nor after a quest whose window was never seen", #Gathered(), 0)

VO.Addon.db.profile.Audio.FollowupLines = false
Finish(900, "QUEST_TURNED_IN")
Say("The Light go with you, Tester.", nil)
Expect("a player who turned follow-up lines off still collects them", #Gathered(), 1)
VO.Addon.db.profile.Audio.FollowupLines = true

---------------------------------------------------------------- said to somebody else
Finish(900, "QUEST_TURNED_IN")
Say("Thanks, Bobby!", nil)
Say("Thanks, Valaas Dawnsight!", nil)
Expect("a known line is not kept with another player's name in it", #Gathered(), 0)
Say("Well done. She is a fine night elf Hunter.", nil)
Expect("...nor with another's sex, race and class", #Gathered(), 0)
Say("Thanks, Bobby, and farewell!", nil)
Expect("...but other words around the name are another line", #Gathered(), 1)

Finish(900, "QUEST_TURNED_IN")
Say("Rest now, Bobby.", nil, nil, nil, "Bobby")
Expect("a line the event says went to another player is not kept", #Gathered(), 0)
Say("Rest now, Tester.", nil, nil, nil, "Tester")
Expect("...and one to this player is", #Gathered(), 1)
Finish(900, "QUEST_TURNED_IN")
Say("Rest now, Tester.", nil, nil, nil, "Tester-Some Realm")
Expect("...with the realm after the name too", #Gathered(), 1)
Say("Sleep well, Bobby.", nil, nil, nil, "Bobby-Some Realm")
Expect("...and another player's realm makes them no less another", #Gathered(), 1)
Finish(901, "QUEST_ACCEPTED", nil, nil, function() Say("Rest now, Bobby.", nil, nil, nil, "Bobby") end)
Expect("...the same for a line ahead of the accept", #Gathered(), 0)

Finish(900, "QUEST_TURNED_IN")
Say(stub.Secrets("Hidden words."), nil)
Expect("secret words are not kept", #Gathered(), 0)
Say("Plain words.", nil, stub.Secrets("Marshal Test"))
Expect("...nor words of a secret speaker", #Gathered(), 0)
Say("Plain words.", nil, nil, nil, stub.Secrets("Bobby"))
Expect("...and a secret listener tells nothing", #Gathered(), 1)
stub.Secrets()

---------------------------------------------------------------- the window's quest ID comes late
--- Open `quest`'s window while GetQuestID still answers `stale`, then close it and accept.
local function AcceptLate(quest, stale)
    world.questID, world.npcGUID, world.npcName = stale, SPEAKER_GUID, "Marshal Test"
    stub.ShowPanel("QuestFrameDetailPanel")
    world.questText = "Words of quest " .. quest
    stub.FireEvent("QUEST_DETAIL")
    VO.Contribute:CurrentText()   -- as the Contribute button reads the page on the same event
    stub.Advance(0.1)
    world.questID = quest
    stub.Advance(0.5)
    world.questID, world.npcGUID, world.npcName = 0, nil, nil
    stub.ShowPanel(nil)
    QuestEvent("QUEST_ACCEPTED", quest)
end
Finish(900, "QUEST_TURNED_IN", 777)
stub.Advance(31)
AcceptLate(901, 0)
Say("Be careful out there.", nil)
Expect("a window opened before its quest ID is known is still the quest's", #Gathered(), 1)
Gather:Clear()
stub.Advance(31)
AcceptLate(902, 900)
Say("Be careful out there.", nil)
Expect("...and one opened with the last quest's ID", (Gathered()[1] or ""):match("\nquest=(%d+)\n"), "902")
Gather:Clear()
stub.Advance(31)
stub.FireEvent("QUEST_TURNED_IN", 900)
Say("Be careful out there.", "Creature-0-0-0-0-777-0")
Expect("...which leaves that quest its own NPC", (Gathered()[1] or ""):match("\nnpc=(%d+) "), "777")

--- Open `quest`'s window while GetQuestID still answers `stale`, and act on it `after` seconds.
local function ActOnStale(quest, stale, event, after, npcID)
    local accept = event == "QUEST_ACCEPTED"
    stub.Advance(31)
    Gather:Clear()
    world.questID, world.npcGUID, world.npcName = stale, "Creature-0-0-0-0-" .. npcID .. "-0", "Marshal Test"
    stub.ShowPanel(accept and "QuestFrameDetailPanel" or "QuestFrameRewardPanel")
    stub.FireEvent(accept and "QUEST_DETAIL" or "QUEST_COMPLETE")
    if after > 0 then
        stub.Advance(0.1)
        world.questID = quest
        stub.Advance(after)
    end
    world.questID, world.npcGUID, world.npcName = 0, nil, nil
    stub.ShowPanel(nil)
    QuestEvent(event, quest)
    Say("Be careful out there.", nil)
    local sent = Gathered()[1] or ""
    return (sent:match("\nquest=(%d+)\n") or "none") .. " " .. (sent:match("\nnpc=(%d+) ") or "none")
end
Expect("an addon accepting at once, before the quest ID is known, keeps the NPC",
    ActOnStale(910, 0, "QUEST_ACCEPTED", 0, 501), "910 501")
Expect("...or while it is the last quest's",
    ActOnStale(911, 910, "QUEST_ACCEPTED", 0, 502), "911 502")
Expect("a reward window opened with the last quest's ID is the turn-in's, not the giver's",
    ActOnStale(910, 911, "QUEST_TURNED_IN", 3, 503), "910 503")

--- Turn in 960 from a reward page that answers 961, with 961 offered before the turn-in arrives.
stub.Advance(31)
Gather:Clear()
world.questID, world.npcGUID, world.npcName = 961, SPEAKER_GUID, "Marshal Test"
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
stub.Advance(3)
Offer(961)
QuestEvent("QUEST_TURNED_IN", 960)
Say("Be careful out there.", nil)
Expect("a reward window that answers the next quest's ID is the turn-in's",
    (Gathered()[1] or ""):match("\nquest=(%d+)\n"), "960")
world.questID, world.npcGUID, world.npcName = 940, SPEAKER_GUID, "Marshal Test"
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
stub.Advance(1)
world.questID, world.npcGUID, world.npcName = 0, nil, nil
stub.ShowPanel(nil)
stub.Advance(31)
Gather:Clear()
QuestEvent("QUEST_ACCEPTED", 912)
Say("Be careful out there.", nil)
Expect("a quest accepted with no window does not take a declined offer's NPC", #Gathered(), 0)
Offer(913)
Offer(914)
QuestEvent("QUEST_ACCEPTED", 914)
Say("Be careful out there.", nil)
Expect("two windows in a row leave the accept the newest", (Gathered()[1] or ""):match("\nquest=(%d+)\n"), "914")

---------------------------------------------------------------- after several quests of one NPC
Finish(900, "QUEST_TURNED_IN")
Say("The Light go with you, Tester.", nil)
Expect("a line after one quest names no other", (Gathered()[1] or ""):find("\nalsoAfter=", 1, true), nil)
Offer(901)
stub.FireEvent("QUEST_ACCEPTED", 901)
Say("Be careful out there.", nil)
Expect("a line that may follow either of two quests names both",
    (Gathered()[2] or ""):match("\nquest=901\nfollowup=accept\nalsoAfter=900:complete\n") ~= nil, true)

---------------------------------------------------------------- told by the words in the client's language
local MINTED = "fkoKR-0123456789abcdef0123456789abcdef"
local WORDS = {
    [SPEAKER] = {
        -- Quest 300's first line, with its broadcast text id.
        { id = 1, quest = 300, text = "고맙네, $n!" },
        -- Said after a quest the export has no script for, in words of its own.
        { id = MINTED, quest = 900, text = "빛이 함께하길, $C|1이여;여;." },
    },
}
ALL_LINES[SPEAKER][MINTED] = MINTED
allFiles[MINTED] = 2

local function BootWith(words, locale)
    VO, Spoken = Boot(nil, locale)
    VO.FollowupText = words
    Gather = Spoken.Gather
end
local function After(event, quest)
    Reset()
    Gather:Clear()
    stub.SetLocale("koKR")
    stub.FireEvent(event, quest)
end

BootWith(WORDS, "koKR")
world.playerClass = "성기사"
After("QUEST_TURNED_IN", 300)
Say("고맙네, Tester!", nil, "마셜 테스트")
Expect("a Korean client tells a line by its Korean words, with no GUID", Keys(), "line-1")
Expect("...and consumes it", #VO.Followup.armed, 1)

After("QUEST_TURNED_IN", 300)
Say("고맙네, Someone!", nil, "마셜 테스트")
Expect("words said to another player do not match", Keys(), "")
Say("고맙네, Someone!", SPEAKER_GUID, "마셜 테스트")
Expect("...nor pass as a line whose words are known, on a client with GUIDs", Keys(), "line-2")

After("QUEST_TURNED_IN", 900)
Say("빛이 함께하길, 성기사여.", nil, "마셜 테스트")
Expect("a line no export has plays by its words, whichever form its particle takes", Keys(), MINTED)
After("QUEST_ACCEPTED", 900)
Say("빛이 함께하길, 성기사|1이여;여;.", nil, "마셜 테스트")
Expect("...or with the particle as the server sends it, after the accept too", Keys(), MINTED)
After("QUEST_TURNED_IN", 900)
Say("빛이 함께하길, 성기사님.", nil, "마셜 테스트")
Expect("...but not with other words", Keys(), "")
After("QUEST_TURNED_IN", 900)
Say("빛이 함께하길, 성기사여.", "Creature-0-0-0-0-999-0", "마셜 테스트")
Expect("...nor from another NPC", Keys(), "")
After("QUEST_TURNED_IN", 301)
Say("빛이 함께하길, 성기사여.", nil, "마셜 테스트")
Expect("...nor after another NPC's quest", Keys(), "")
Finish(901, "QUEST_TURNED_IN", nil, "koKR")
Say("빛이 함께하길, 성기사여.", nil)
Expect("...but after any quest of the same NPC", Keys(), MINTED)
Expect("...where it is not collected again", #Gathered(), 0)

After("QUEST_ACCEPTED", 900)
stub.FireEvent("QUEST_TURNED_IN", 900)
Say("빛이 함께하길, 성기사여.", nil, "마셜 테스트")
stub.Advance(5)
Say("빛이 함께하길, 성기사여.", nil, "마셜 테스트")
Expect("a line heard once is not listened for after the other moment", Keys(), MINTED)


Finish(900, "QUEST_TURNED_IN", nil, "koKR")
Say("빛이 함께하길, 성기사여.", nil)
Expect("words the addon has are not collected again", #Gathered(), 0)
Say("잘 가게.", nil)
Expect("...and words it lacks are", #Gathered(), 1)

-- A line sent in with no broadcast text id says what one of the export's lines says: hearing it
-- leaves nothing of that step to be told by the speaker alone.
BootWith({ [SPEAKER] = { { id = MINTED, quest = 300, text = "고맙네!" } } }, "koKR")
After("QUEST_TURNED_IN", 300)
Say("고맙네!", SPEAKER_GUID)
Say("잘했네.", SPEAKER_GUID)
Expect("a line told by its words uses up the speaker's turn", Keys(), MINTED .. ", line-2")
ALL_LINES[SPEAKER][777], allFiles["line-777"] = "line-777", 2
BootWith({ [SPEAKER] = { { id = 777, quest = 300, text = "쉬게." } } }, "koKR")
After("QUEST_TURNED_IN", 300)
Say("쉬게.", SPEAKER_GUID)
Say("고맙네!", SPEAKER_GUID)
Expect("...but one with a broadcast text id of its own does not", Keys(), "line-777, line-1")

BootWith({ [SPEAKER] = { { id = MINTED, quest = 300, text = "고맙네!" } } }, "koKR")
After("QUEST_TURNED_IN", 300)
stub.Advance(20)
Say("잘했네.", SPEAKER_GUID)
Expect("a script's lines expire with the script", Keys(), "")
Say("고맙네!", SPEAKER_GUID)
Expect("...and the NPC's other lines later", Keys(), MINTED)

BootWith({}, "koKR")
Reset()
stub.SetLocale("koKR")
Say("다른 말", SPEAKER_GUID)
stub.Advance(1)
QuestEvent("QUEST_TURNED_IN", 300)
Expect("words from before the turn-in are not taken for the script's by the speaker alone", Keys(), "")
Say("고맙네!", SPEAKER_GUID)
Expect("...which leaves them for the script's first line", Keys(), "line-1")

BootWith({ [SPEAKER] = { { id = 10, quest = 302, text = "Onward!" }, { id = 30, quest = 301, text = "Go on." } } })
Finish(900, "QUEST_TURNED_IN")
Say("Onward!", nil)
Expect("a line of another quest's script is another player's", Keys(), "")
Finish(301, "QUEST_TURNED_IN")
Say("Go on.", nil)
Expect("...and so is one of the quest's other moment", Keys():find("line-30", 1, true), nil)

BootWith({ [SPEAKER] = { { id = 40, quest = 300, text = "谢谢，$n！" } } }, "zhCN")
Finish(900, "QUEST_TURNED_IN", nil, "zhCN")
Say("谢谢，风木！", nil)
Expect("a Chinese name passes for the player's", #Gathered(), 0)
Say("谢谢，你的帮助我们永远不会忘记！", nil)
Expect("...and a sentence does not", #Gathered(), 1)
Say("谢谢，朋友，再见！", nil)
Expect("...nor words with a comma between", #Gathered(), 2)

world.playerRace = "Elfo de la noche"
BootWith({ [SPEAKER] = { { id = 40, quest = 300, text = "Adiós, $r." } } }, "esES")
world.playerRace = "Elfo de la noche"
Finish(900, "QUEST_TURNED_IN", nil, "esES")
Say("Adiós, elfo de la noche.", nil)
Expect("this player's race counts whatever its length", #Gathered(), 0)
world.playerRace = "Dwarf"

-- One quest's script has the line, and the NPC's next quest listens for it by its words.
BootWith(WORDS, "koKR")
After("QUEST_TURNED_IN", 300)
Offer(901)
stub.FireEvent("QUEST_ACCEPTED", 901)
Say("고맙네, Tester!", nil)
Say("고맙네, Tester!", nil)
Expect("a line two quests listen for plays once", Keys(), "line-1")

BootWith({ [SPEAKER] = { { id = 1, quest = 300, text = "Thanks, $n!" }, { id = MINTED, quest = 300, text = "Rest now." } } })
Reset()
stub.FireEvent("QUEST_TURNED_IN", 300, 0, 0)
Expect("an English line both exports have is armed once", #VO.Followup.armed, 3)
Say("Thanks, Tester!", nil)
Say("Rest now.", nil)
Expect("...and one only the words have plays too", Keys(), "line-1, " .. MINTED)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll quest follow-up tests passed")

-- A line that names the player's race or class, said for this player where a pack holds it, with
-- captions that follow the voice. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local world = stub.world
local Expect, Failures = H.Expecter(stub.print)
local VO, env = stub.LoadQuests(here .. "/../../addons/Spoken_Quests/", here .. "/../../addons/Spoken/")
VO.Addon:OnInitialize()
stub.Advance(2)

local function Row(...) return table.concat({ ... }, "\t") end
local function Rows(...) return table.concat({ ... }, "\n") end

VO.DataModules:Register("TestPack", {
    SoundLengthLookupByFileName = { ["1-accept"] = 6, ["2-accept"] = 2, ["3-accept"] = 5, ["4-accept"] = 3, ["5-accept"] = 6 },
    SoundPiecesByFileName = { ["1-accept"] = "1 2 1 2", ["3-accept"] = "1 2 2", ["5-accept"] = "1 2 1 2" },
    WordTimesByFileName = {
        ["1-accept"] = "0 1 1.5 2 3 4 5", ["2-accept"] = "0 .5 1", ["3-accept"] = "0 1 1.5 3", ["4-accept"] = "0 1 2",
    },
    TextByFileName = {
        ["1-accept"] = "Hail,\nfriend, a traveler. My adventurer friend.",
        ["2-accept"] = "Hail, good traveler!",
        ["3-accept"] = "Hail, traveler adventurer. Go.",
        ["4-accept"] = "One word too many",
    },
    SoundVariantsByFileName = {
        ["1-accept"] = Rows(Row("3"),
            Row("p", "2", "3", "2", "1.5", "2.5"),
            Row("v", "r2", "11", "2.5", "1.5", "an orc."),
            Row("v", "r4", "12", "3", "2", "a night elf."),
            Row("p", "4", "6", "1", "4", "4.8"),
            Row("v", "c1", "13", "1.8", "0.6", "warrior")),
        ["2-accept"] = Rows("", Row("p", "1", "3", "1", "1", "2"), Row("v", "r2", "21", "1.5", "0.5", "orc!")),
        ["3-accept"] = Rows("", Row("p", "2", "2", "1", "1", "1.5", "3", "1", "1.5", "2.5"),
            Row("v", "r2c1", "31", "2.2", "0.6", "orc", "1.1", "warrior.")),
        ["4-accept"] = Rows("", Row("p", "1", "2", "1", "1", "2"), Row("v", "r2", "41", "2.5", "0.5", "orc")),
    },
    GetSoundPath = function(_, fileName) return "quests\\" .. fileName .. ".ogg" end,
})

local BASE = [[Interface\AddOns\TestPack\quests\]]
local function Resolve(questID, race, class)
    world.playerRace, world.playerRaceFile, world.playerRaceID = race and "R", race and "R", race
    world.playerClass, world.playerClassFile, world.playerClassID = class and "C", class and "C", class
    local soundData = { event = VO.Enums.SoundEvent.QuestAccept, questID = questID }
    VO.DataModules:PrepareSound(soundData)
    return soundData
end
local function List(values)
    if type(values) ~= "table" then return values end
    local out = {}
    for i, value in ipairs(values) do out[i] = string.format("%.4g", value) end
    return table.concat(out, " ")
end

local line = Resolve(1, 2, 1)
Expect("the race's phrase is this player's", line.takes[2].file, "02-r2")
Expect("...and so is the class's, in a phrase of its own", line.takes[4].file, "04-c1")
Expect("the pieces' lengths are the ones played", List(line.pieces), "1 2.5 1 1.8")
Expect("...and the line's is their sum", line.length, 6.3)
Expect("a phrase carries on its sentence", line.joined[3], true)
Expect("the captions say what the voice does", line.packText, "Hail,\nfriend, an orc. My warrior friend.")
Expect("...at the voice's times", List(line.timings), "0 1 1.5 2.25 3.5 4.5 5.3")
Expect("a report can name the recordings heard", line.variants, "11,13")

line = Resolve(1, 4, 5)
Expect("a class the pack lacks leaves its phrase as it was", line.takes[4], nil)
Expect("a race of two words is two in the captions", line.packText, "Hail,\nfriend, a night elf. My adventurer friend.")
Expect("...each with a time", List(line.timings), "0 1 1.5 2.167 2.833 4 5 6")

line = Resolve(1, 95, 5)
Expect("with neither, the line plays as first voiced", line.takes, nil)
Expect("...in its pack's words", line.packText, "Hail,\nfriend, a traveler. My adventurer friend.")
Expect("...still without taking a phrase for a sentence", line.joined[3], true)
Expect("...and no recording to report", line.variants, nil)

line = Resolve(2, 2, 1)
Expect("a line of one file is replaced whole", line.filePath, BASE .. [[2-accept\01-r2.ogg]])
Expect("...with its length", line.length, 1.5)
Expect("...and what it stood in for kept", line.base.path .. " " .. line.base.length, BASE .. "2-accept.ogg 2")
Expect("...and its captions", line.packText, "Hail, good orc!")

line = Resolve(3, 2, 1)
Expect("a phrase naming both is one recording", line.takes[2].file, "02-r2c1")
Expect("...and both words follow it", line.packText, "Hail, orc warrior. Go.")
Expect("...in time", List(line.timings), "0 1 1.6 3.2")

line = Resolve(4, 2, 1)
Expect("words counted otherwise keep the pack's captions", line.packText, "One word too many")
Expect("...while the voice is still the player's", line.filePath, BASE .. [[4-accept\01-r2.ogg]])

line = Resolve(5, 2, 1)
Expect("a pack without variants plays as it always did", line.pieces, "1 2 1 2")
Expect("...every piece a sentence", line.joined, nil)

VO.Addon.db.profile.Audio.SayRaceAndClass = false
line = Resolve(1, 2, 1)
Expect("switched off, the line plays as first voiced", line.takes, nil)
Expect("...and still not as more sentences than it has", line.joined[3], true)
VO.Addon.db.profile.Audio.SayRaceAndClass = true

world.questID = 1
stub.ShowPanel("QuestFrameDetailPanel")
Resolve(1, 2, 1)
VO.Addon:QUEST_DETAIL()
local clip = _G.Spoken:GetCurrent()
stub.Advance(1.05)
Expect("a quest plays the player's own", world.played[#world.played], BASE .. [[1-accept\02-r2.ogg]])
Expect("...under the line's own key", clip.key, "1-accept")
Expect("a report's address carries them", VO.ReportButton:Link("quest/1/accept", "enUS", clip.fileName, clip.variants),
    "https://spoken.quest/quests/r/quest/1/accept?file=1-accept&variants=11%2C13")

os.exit(Failures() == 0 and 0 or 1)

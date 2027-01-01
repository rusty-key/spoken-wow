-- Spoken Stories: a lore story told line by line in /say and played in the teller's race and sex, for the
-- teller and for the players near. Run with `make test-player`.
--
-- The failure this guards against is a stranger making Spoken talk: anyone can type a story line, in any
-- order, as often as they like, so what a listener's client refuses matters as much as what it plays.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local world = stub.world
local ADDONS = here .. "/../../addons/"
local Expect, Failures = H.Expecter(stub.print)

local ME, ORC, UNDEAD = "Player-1-0001", "Player-1-0002", "Player-1-0003"
local DUROTAR, BARRENS, ORGRIMMAR = 1411, 1413, 1454

-- The shape Data/Stories.lua is generated in; a fixture rather than the real export. A line's
-- key is no sign of its place: wolf0007 was written in later.
local FIXTURE = {
    wolf = { teller = "horde", races = { "orc" }, kind = "local", length = "short",
        zones = { DUROTAR, BARRENS }, sources = { { "Wolf", "https://example.org" } },
        text = { enUS = { title = "The Wolf", teaser = "A wolf by the road.", parts = {
            { title = "Dusk", lines = {
                { "wolf0001", emote = "looks at the fire." },
                { "wolf0002", say = "There was a wolf by the road." },
                { "wolf0007", say = "It was old, and it was grey." },
                { "wolf0003", say = "Run!" },
            } },
            { title = "Dawn", lines = {
                { "wolf0004", say = "Nobody ran.", was = { "Not one of us ran." } },
                { "wolf0005", emote = "nods." },
                { "wolf0006", say = "So the wolf sat down with us." },
            } },
        } } } },
    horn = { teller = "alliance", races = { "human" }, kind = "history", length = "medium", zones = { ORGRIMMAR }, sources = {},
        text = { enUS = { title = "The Horn", teaser = "A horn at the gate.", parts = {
            { title = "The Gate", lines = {
                { "horn0001", emote = "raises a horn." },
                { "horn0002", say = "They blew it once." },
                { "horn0003", emote = "covers an ear." },
                { "horn0004", yell = "To the gate!" },
                { "horn0005", say = "And nobody came." },
            } },
        } } } },
    axe = { teller = "any", kind = "legend", length = "short", zones = {}, sources = {},
        text = { enUS = { title = "An Axe", teaser = "An axe in a stone.", parts = {
            { title = "The Stone", lines = {
                { "axe00001", say = "Run!" },
                { "axe00002", say = "The axe is still there." },
                { "axe00003", say = "Nobody has pulled it out, and nobody has tried it twice." },
            } },
        } } } },
}

local SAVED = FIXTURE

local function Voices(...)
    local out = {}
    for _, entry in ipairs({ ... }) do out[entry[1]] = { file = entry[2], len = entry[3], times = entry[4] } end
    return out
end
local PACK = { version = 1, format = "ogg", language = "enUS", stories = { wolf = {
    wolf0002 = Voices({ "orc-male", "wolf\\wolf0002-orc-male", 4, "0 .2 .4 .6 .8 1 1.2" }, { "scourge-female", "wolf\\wolf0002-scourge-female", 4 }),
    wolf0007 = Voices({ "orc-male", "wolf\\wolf0007-orc-male", 4 }),
    wolf0003 = Voices({ "orc-male", "wolf\\wolf0003-orc-male", 4 }),
    wolf0004 = Voices({ "orc-male", "wolf\\wolf0004-orc-male", 4 }),
    wolf0006 = Voices({ "orc-male", "wolf\\wolf0006-orc-male", 4 }),
} } }

_G.hooksecurefunc = _G.hooksecurefunc or function() end
_G.UISpecialFrames = _G.UISpecialFrames or {}
_G.tinsert = _G.tinsert or table.insert
_G.GameFontHighlight = _G.GameFontHighlight or { GetFont = function() return "font.ttf", 12 end }
local baseCreateFrame = _G.CreateFrame
-- The window's portrait frame, with the parts the client's template gives it.
_G.CreateFrame = function(kind, name, parent, template)
    local frame = baseCreateFrame(kind, name, parent, template)
    if template == "PortraitFrameTemplate" then
        function frame:SetTitle(text) self.title = text end
        function frame:SetPortraitToAsset(path) self.portrait = path end
        frame.CloseButton = baseCreateFrame("Button", nil, frame)
    elseif template == "MaximizeMinimizeButtonFrameTemplate" then
        frame.MinimizeButton, frame.MaximizeButton = baseCreateFrame("Button", nil, frame), baseCreateFrame("Button", nil, frame)
    end
    return frame
end

local Stories, Spoken, L
local queued = {}
local others

_G.UnitFactionGroup = function() return "Horde", "Horde" end
world.playerRace, world.playerRaceFile = "Orc", "Orc"

--- Spoken and the module, loaded as the client loads them, with `pack` installed. `late` runs
--- once the module has loaded, as the addons after it do.
-- The stub has no reload: the copy of the module loaded before would go on hearing chat beside the new one.
local made = {}
local function Boot(pack, late)
    for _, frame in ipairs(made) do frame:UnregisterAllEvents() end
    made = {}
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames(); stub.SetLocale("enUS")
    stub.Secrets()
    world.playerName, world.playerGUID = "Teller", ME
    world.players = { [ME] = { "Orc", 2 }, [ORC] = { "Orc", 2 }, [UNDEAD] = { "Scourge", 3 } }
    world.playerMapID, world.inCombat, world.inInstance, world.chatBlocked = DUROTAR, false, false, false
    stub.LoadSpoken(ADDONS .. "Spoken/").Addon:Enable()
    Spoken = _G.Spoken
    _G.SpokenStoriesAudioPacks = pack and { SpokenStoriesAudio = pack } or nil
    _G.SpokenStories = FIXTURE
    Stories = {}
    local create = _G.CreateFrame
    _G.CreateFrame = function(...)
        local frame = create(...)
        table.insert(made, frame)
        return frame
    end
    local toc = assert(io.open(ADDONS .. "Spoken_Stories/Spoken_Stories.toc")):read("*a")
    for file in toc:gmatch("[^\r\n]+") do
        if file:find("^%w.*%.lua$") and file ~= "Data/Stories.lua" then
            assert(loadfile(ADDONS .. "Spoken_Stories/" .. file))("Spoken_Stories", Stories)
        end
    end
    _G.CreateFrame = create
    L = Stories.L
    stub.FireEvent("ADDON_LOADED", "Spoken_Stories")
    if late then late() end
    stub.FireEvent("PLAYER_ENTERING_WORLD")
    others = Spoken:RegisterSource("quests", { title = "Quests" })
    Spoken:RegisterCallback("CLIP_QUEUED", function(clip) table.insert(queued, clip) end)
end

--- Everybody has left the fire and nothing is read.
local function Reset()
    Spoken:StopAll()
    stub.Advance(1)
    Stories.turns, Stories.sent, Stories.late, Stories.pause = nil, nil, nil, nil
    world.playerMapID, world.inCombat, world.inInstance, world.instanceType, world.ties = DUROTAR, false, false, nil, {}
    for i = #queued, 1, -1 do queued[i] = nil end
end

local function Say(text, guid, name, event)
    stub.FireEvent(event or "CHAT_MSG_SAY", text, (name or "Grubnak") .. "-Realm", "", "", "", "", 0, 0, "", 0, 1, guid or ORC)
end

local function Keys()
    local keys = {}
    for _, clip in ipairs(queued) do table.insert(keys, clip.key) end
    return table.concat(keys, " ")
end

Boot(PACK)

---------------------------------------------------------------- the part
local source = Spoken:GetSource("stories")
Expect("the stories are a part of Spoken's own", source ~= nil and source.title, "Stories")
Expect("...that counts its packs", table.concat(source.packs(), ","), "SpokenStoriesAudio")
Expect("...with a tab after the bosses'", SpokenCompendium:Tab("stories").order, 4)

---------------------------------------------------------------- a listener hears a story
Reset()
Say("There was a wolf by the road.")
local clip = queued[1]
Expect("a story line said near the player is played", Keys(), "st:wolf:wolf0002")
Expect("...in the teller's race and sex", clip.path, [[Interface\AddOns\SpokenStoriesAudio\Sounds\wolf\wolf0002-orc-male.ogg]])
Expect("...for the recording's length, in its word times", clip.length .. "|" .. clip.present.timings, "4|0 .2 .4 .6 .8 1 1.2")
Expect("...under the teller's name, without the realm, and the story's title", clip.present.header .. "|" .. clip.present.label, "Grubnak|The Wolf")
Expect("...at low priority", clip.priority, "low")
Expect("...and it speaks at once", Spoken:IsPlaying(clip), true)
stub.Advance(5)
Say("It was old, and it was grey.")
Expect("the next line follows, by its own key", Keys(), "st:wolf:wolf0002 st:wolf:wolf0007")
Reset()
Say("There was a wolf by the road.", UNDEAD)
Expect("the undead are the client's Scourge", queued[1].path, [[Interface\AddOns\SpokenStoriesAudio\Sounds\wolf\wolf0002-scourge-female.ogg]])

---------------------------------------------------------------- the exact text
Reset()
Say("There was a wolf")
Say("There was a wolf by the road. And a bear.")
Say("looks at the fire.")
Expect("words that are not a whole said line play nothing", Keys(), "")
Say("looks at the fire.", ORC, "Grubnak", "CHAT_MSG_EMOTE")
Expect("...nor does an emote", Keys(), "")
Say("there  was a WOLF, by the road...")
Expect("letter case, punctuation and spaces are not compared", Keys(), "st:wolf:wolf0002")
stub.Advance(5)
Say("Run!")
stub.Advance(5)
Say("Not one of us ran.")
Expect("an older wording is the same line, played in the words said now", Keys() .. "|" .. queued[3].present.transcript,
    "st:wolf:wolf0002 st:wolf:wolf0003 st:wolf:wolf0004|Nobody ran.")

-- Two players may have two releases' wordings of one line.
Reset()
Say("Nobody has pulled it out, and nobody ever tried it twice.")
Expect("a line with a word changed begins no story", Keys(), "")
Say("The axe is still there.")
stub.Advance(5)
Say("Nobody has pulled it out, and nobody ever tried it twice.")
Expect("...but where it is the next line, it is played, in the words its clip says", Keys() .. "|" .. queued[2].present.transcript,
    "st:axe:axe00002 st:axe:axe00003|Nobody has pulled it out, and nobody has tried it twice.")
Reset()
Say("The axe is still there.")
stub.Advance(5)
Say("Nobody has pulled me out, but somebody did try it twice.")
Expect("...with more than two changed it is another line", Keys(), "st:axe:axe00002")
Reset()
Say("There was a wolf by the road.")
stub.Advance(5)
Say("It was old, and it was good.")
Expect("...as with one in a short line", Keys(), "st:wolf:wolf0002")

---------------------------------------------------------------- lines in order
Reset()
Say("Run!")
Expect("words two stories share start neither", Keys(), "")
Say("The axe is still there.")
stub.Advance(10)
Say("The axe is still there.")
Say("Run!")
Expect("a line does not play twice, nor an earlier one", Keys(), "st:axe:axe00002")
Reset()
Say("There was a wolf by the road.")
stub.Advance(5)
Say("Nobody ran.")
Expect("a story goes on after two missed lines", Keys(), "st:wolf:wolf0002 st:wolf:wolf0004")
Reset()
Say("There was a wolf by the road.")
stub.Advance(5)
Say("So the wolf sat down with us.")
Expect("...not after three", Keys(), "st:wolf:wolf0002")
Reset()
Say("So the wolf sat down with us.")
for _ = 1, 5 do
    stub.Advance(10)
    Say("So the wolf sat down with us.")
end
Expect("a story's last line cannot be played over and over", Keys(), "st:wolf:wolf0006")
stub.Advance(20)
Say("There was a wolf by the road.")
Expect("...and after a minute's rest its teller may start again", Keys(), "st:wolf:wolf0006 st:wolf:wolf0002")

Reset()
Say("There was a wolf by the road.")
stub.Advance(70)
Say("There was a wolf by the road.")
Say("The axe is still there.", UNDEAD, "Morta")
Expect("a line heard in the last ten minutes stays silent, and does not keep others from telling", Keys(),
    "st:wolf:wolf0002 st:axe:axe00002")
stub.Advance(70)
Say("There was a wolf by the road.", UNDEAD, "Morta")
Expect("...from the same teller only", Keys(), "st:wolf:wolf0002 st:axe:axe00002 st:wolf:wolf0002")
stub.Advance(465)
Say("There was a wolf by the road.")
Expect("...and is heard again after them", Keys(), "st:wolf:wolf0002 st:axe:axe00002 st:wolf:wolf0002 st:wolf:wolf0002")

---------------------------------------------------------------- the pace of the voice
Reset()
Say("There was a wolf by the road.")
stub.Advance(1)
Say("It was old, and it was grey.")
Say("Run!")
Expect("lines said over the one before wait their turn", Keys() .. "|" .. tostring(Spoken:IsPlaying(queued[2])),
    "st:wolf:wolf0002 st:wolf:wolf0007 st:wolf:wolf0003|false")
stub.Advance(4)
Expect("...and is played after it", Spoken:IsPlaying(queued[2]), true)

Reset()
Say("There was a wolf by the road.")
Spoken:Pause()
for _, text in ipairs({ "It was old, and it was grey.", "Run!", "Nobody ran." }) do
    stub.Advance(5)
    Say(text)
end
Expect("a stopped queue keeps the lines for later", Spoken:GetQueueSize() .. "|" .. Spoken:GetCurrent().key, "4|st:wolf:wolf0002")
Spoken:Resume()

Reset()
Say("So the wolf sat down with us.")
stub.Advance(1)
Say("The axe is still there.", UNDEAD, "Morta")
Expect("a listener whose clips run longer still hears the next teller", Keys(), "st:wolf:wolf0006 st:axe:axe00002")

Reset()
Say("It was old, and it was grey.")
for _, text in ipairs({ "Run!", "Nobody ran." }) do Say(text) end
stub.Advance(61)
Say("There was a wolf by the road.")
Expect("...and a teller who begins again after a minute, whatever their own queue still holds", queued[#queued].key, "st:wolf:wolf0002")

---------------------------------------------------------------- a story told again
Reset()
Say("It was old, and it was grey.")
stub.Advance(5)
Say("Run!")
stub.Advance(5)
Say("Nobody ran.")
stub.Advance(5)
Say("So the wolf sat down with us.")
stub.Advance(70)
for i = #queued, 1, -1 do queued[i] = nil end
table.insert(FIXTURE.wolf.text.enUS.parts[2].lines, { "wolf0008", say = "And then it was morning." })
Stories.turns.index = Stories.Match.Index(Stories:Tellings())
for _, text in ipairs({ "There was a wolf by the road.", "It was old, and it was grey.", "Run!", "Nobody ran.",
    "So the wolf sat down with us.", "And then it was morning." }) do
    Say(text)
    stub.Advance(5)
end
Expect("the lines heard before are passed over, and the new ones after them heard", Keys(), "st:wolf:wolf0002 st:wolf:wolf0008")
table.remove(FIXTURE.wolf.text.enUS.parts[2].lines)

Reset()
Say("There was a wolf by the road.")
stub.Advance(1)
Say("It was old, and it was grey.")
others:Enqueue({ key = "q:1:accept", path = "quest.ogg", length = 3 })
stub.Advance(70)
for i = #queued, 1, -1 do queued[i] = nil end
Say("It was old, and it was grey.")
Expect("a line taken out of the queue unheard is heard when told again", Keys(), "st:wolf:wolf0007")

Reset()
SpokenStoriesSettings.hear = "nobody"
for _, text in ipairs({ "There was a wolf by the road.", "It was old, and it was grey." }) do
    Say(text)
    stub.Advance(5)
end
SpokenStoriesSettings.hear = nil
stub.Advance(65)
Say("There was a wolf by the road.")
Expect("a story that was not played is heard when told again", Keys(), "st:wolf:wolf0002")
Reset()
SpokenStoriesSettings.hear = "nobody"
Say("There was a wolf by the road.")
stub.Advance(70)
Say("There was a wolf by the road.")
SpokenStoriesSettings.hear = nil
Say("The axe is still there.", UNDEAD, "Morta")
Expect("...but one opening line over and over keeps nobody else silent", Keys(), "st:axe:axe00002")

---------------------------------------------------------------- one teller at a time
Reset()
Say("There was a wolf by the road.")
stub.Advance(5)
Say("The axe is still there.", UNDEAD, "Morta")
Say("It was old, and it was grey.", UNDEAD, "Morta")
Expect("while one player tells, another is not heard, in any story", Keys(), "st:wolf:wolf0002")
stub.Advance(58)
Say("The axe is still there.", UNDEAD, "Morta")
Expect("...until a minute of silence", Keys(), "st:wolf:wolf0002 st:axe:axe00002")
Reset()
Say("So the wolf sat down with us.")
stub.Advance(4)
Say("The axe is still there.", UNDEAD, "Morta")
Expect("...or the end of the story", Keys(), "st:wolf:wolf0006 st:axe:axe00002")

---------------------------------------------------------------- where no story is heard
local BestMap = C_Map.GetBestMapForUnit
Reset()
world.playerMapID = ORGRIMMAR
Say("There was a wolf by the road.")
Expect("no story is heard in a city", Keys(), "")
world.playerMapID, world.inCombat = DUROTAR, true
Say("There was a wolf by the road.")
Expect("...nor in combat", Keys(), "")
world.inCombat, world.inInstance = false, true
for _, kind in ipairs({ "party", "raid", "pvp", "arena", "scenario" }) do
    world.instanceType = kind
    Say("There was a wolf by the road.")
end
Expect("...nor in any instance", Keys(), "")
local profile = _G.SpokenEnv.Addon.db.profile
for _, case in ipairs({ { "dungeons", "party" }, { "raids", "raid" }, { "battlegrounds", "pvp" } }) do
    Reset()
    SpokenStoriesSettings[case[1]] = true
    for _, kind in ipairs({ "party", "raid", "pvp", "arena", "scenario" }) do
        world.inInstance, world.instanceType = true, kind
        Stories.turns = nil
        Say("There was a wolf by the road.")
        stub.Advance(5)
        Expect("with " .. case[1] .. " on, a story in: " .. kind, #queued > 0, kind == case[2])
        for i = #queued, 1, -1 do queued[i] = nil end
    end
    world.instanceType = case[2]
    C_Map.GetBestMapForUnit, Stories.turns = function() return nil end, nil
    Say("There was a wolf by the road.")
    C_Map.GetBestMapForUnit = nil
    Expect("...where the game has no map of it", #queued, 1)
    C_Map.GetBestMapForUnit = BestMap
    SpokenStoriesSettings[case[1]] = nil
end
Reset()
SpokenStoriesSettings.battlegrounds, profile.Audio.ReadInBattlegrounds = true, false
world.inInstance, world.instanceType = true, "pvp"
Say("There was a wolf by the road.")
Expect("Read in Battlegrounds off keeps stories out too", Keys(), "")
SpokenStoriesSettings.battlegrounds, profile.Audio.ReadInBattlegrounds = nil, true
world.instanceType = nil
world.inInstance = false
local bestMap = C_Map.GetBestMapForUnit
C_Map.GetBestMapForUnit = function() return nil end
Say("There was a wolf by the road.")
C_Map.GetBestMapForUnit = bestMap
Expect("...nor where the game does not say what place it is", Keys(), "")
Say("There was a wolf by the road.")
stub.FireEvent("PLAYER_REGEN_DISABLED")
Expect("a story stops when a fight starts", Keys() .. "|" .. Spoken:GetQueueSize(), "st:wolf:wolf0002|0")
Reset()
_G.SpokenEnv.Sources:SetTurnedOff("stories", true)
Say("There was a wolf by the road.")
Expect("nothing is heard with the part off", Keys(), "")
Expect("...and its tab is gone", SpokenCompendium:Tab("stories").enabled(), false)
_G.SpokenEnv.Sources:SetTurnedOff("stories", false)

---------------------------------------------------------------- whom the player hears
Reset()
Say("There was a wolf by the road.")
local action = queued[1].present.actions[1]
Expect("another player's line has a button to mute them", action.id .. "|" .. action.label, "mute|" .. L.MUTE)
Say("It was old, and it was grey.")
local printed = {}
local addMessage = DEFAULT_CHAT_FRAME.AddMessage
DEFAULT_CHAT_FRAME.AddMessage = function(_, message) table.insert(printed, message) end
action.onClick(queued[1])
DEFAULT_CHAT_FRAME.AddMessage = addMessage
Expect("...which stops the line and frees the fire", Spoken:GetQueueSize() .. "|" .. tostring(Stories:Turns():Floor(GetTime())), "0|nil")
stub.Advance(700)
Say("There was a wolf by the road.")
Expect("...and they are not heard again", #queued, 2)
Say("The axe is still there.", UNDEAD, "Morta")
Expect("...others are", queued[3].key, "st:axe:axe00002")
Expect("...the mute is kept by who they are, and shown by name", SpokenStoriesSettings.muted[ORC], "Grubnak")
Stories:Unmute(ORC)
Reset()
Say("There was a wolf by the road.")
Expect("...until unmuted", Keys(), "st:wolf:wolf0002")
Reset()
world.ties = { [ORC] = "ignored" }
Say("There was a wolf by the road.")
Say("The axe is still there.", UNDEAD, "Morta")
Expect("a player on the game's ignore list is not heard, nor waited for", Keys(), "st:axe:axe00002")

SpokenStoriesSettings.hear = "friends"
for _, tie in ipairs({ "friend", "battlenet", "guild", "group" }) do
    Reset()
    world.ties = { [ORC] = tie }
    Say("There was a wolf by the road.")
    Expect("of friends, guild and group, heard by: " .. tie, Keys(), "st:wolf:wolf0002")
end
Reset()
world.ties = { [ORC] = "stranger" }
Say("There was a wolf by the road.")
Expect("...and a stranger is not", Keys(), "")
Expect("...though the player's own story waits for theirs, as others hear it", Stories:Turns():Floor(GetTime()).name, "Grubnak")
SpokenStoriesSettings.hear = "nobody"
Reset()
world.ties = { [ORC] = "friend" }
Say("There was a wolf by the road.")
Expect("hearing nobody, not even a friend", Keys(), "")
Reset()
Say("There was a wolf by the road.", ME, "Teller")
Expect("...but the player's own story", Keys(), "st:wolf:wolf0002")
Expect("...with no button to mute themselves", queued[1].present.actions, nil)
SpokenStoriesSettings.hear = nil

---------------------------------------------------------------- what the game hides
-- Marked by value, so each hidden thing is a value nothing else here has.
Reset()
Say(stub.Secrets("Nobody has pulled it out, and nobody has tried it twice."))
Expect("a hidden text is left alone", Keys(), "")
stub.Secrets(ORC)
Say("There was a wolf by the road.")
Expect("...and a hidden speaker", Keys(), "")
stub.Secrets("Orc")
Say("There was a wolf by the road.")
Expect("a hidden race gives no voice: the line is words alone", tostring(queued[1].path) .. "|" .. tostring(queued[1].textOnly), "nil|true")
stub.Secrets()
Reset()
world.players[ORC] = nil
Say("There was a wolf by the road.")
world.players[ORC] = { "Orc", 2 }
Expect("...as does a speaker the game does not know", queued[1].textOnly, true)

---------------------------------------------------------------- a line with no recording
Reset()
Say("The axe is still there.")
Expect("a line no pack has is words alone, for the time to read it", tostring(queued[1].textOnly) .. "|" .. queued[1].length, "true|3")
Reset()
local transcript = _G.SpokenEnv.Addon.db.profile.Transcript
transcript.Enabled = false
Say("The axe is still there.")
Expect("...and is not queued with the narrator hidden", Keys(), "")
stub.Advance(5)
Say("Nobody has pulled it out, and nobody has tried it twice.")
Expect("...though the story is followed", Stories.turns.floor.order, 3)
transcript.Enabled = true

---------------------------------------------------------------- an emote that closes a story
local parts = FIXTURE.horn.text.enUS.parts[1].lines
table.insert(parts, { "horn0006", emote = "lowers the horn." })
Reset()
Say("And nobody came.")
stub.Advance(5)
Say("lowers the horn.", ORC, "Grubnak", "CHAT_MSG_EMOTE")
Expect("an emote that closes a story is shown", Keys(), "st:horn:horn0005 st:horn:horn0006")
stub.Advance(5)
Say("The axe is still there.", UNDEAD, "Morta")
Expect("...and then another may tell", Keys(), "st:horn:horn0005 st:horn:horn0006 st:axe:axe00002")
Reset()
Stories:Choose("horn")
Stories:Move(4)
Stories:Tell()
stub.Advance(5)
Expect("its teller need not rest before it", Stories:TellState(GetTime()).ready, true)
Stories:Tell()
stub.Advance(5)
Stories:Tell()
Expect("...but after it", Stories:TellState(GetTime()).ready, false)
table.remove(parts)
Stories.chosen = nil

---------------------------------------------------------------- the player's own lines come first
Reset()
Say("There was a wolf by the road.")
local quest = { key = "q:1:accept", path = "x.ogg", length = 3, present = {} }
others:Enqueue(quest)
Expect("a quest line cuts another player's story", Spoken:GetCurrent() == quest and Spoken:IsPlaying(quest), true)
stub.Advance(1)
Say("It was old, and it was grey.")
Expect("...which does not come back while it is read", Spoken:GetQueueSize(), 1)

Reset()
Say("There was a wolf by the road.")
local gossip = { key = "g:1", path = "g.ogg", length = 3, priority = "low", present = {} }
others:Enqueue(gossip)
Expect("gossip cuts it too, low as it is", Spoken:GetCurrent() == gossip and Spoken:IsPlaying(gossip), true)
stub.Advance(2.5)
Say("It was old, and it was grey.")
Expect("...and no line waits behind it", Spoken:GetQueueSize(), 1)
stub.Advance(4)
Say("Run!")
Expect("...though the story is followed", Spoken:GetCurrent().key, "st:wolf:wolf0003")

---------------------------------------------------------------- telling
local function State() return Stories:TellState(GetTime()) end
Reset()
world.chatSent = {}
Stories:Choose("wolf")
Expect("a chosen story is ready to tell", tostring(State().ready) .. "|" .. State().hint, "true|" .. L.READY_FIRST)
Expect("...and the button names what is next", State().kind, "emote")
Stories:Tell()
Expect("Tell sends the first line, an emote", table.concat(world.chatSent, "|"), "EMOTE:looks at the fire.")
Expect("...and waits for it to come back", State().hint, L.WAIT_ECHO)
stub.Advance(0.2)
Expect("the emote back, it is shown as chat has it, with no voice",
    Keys() .. "|" .. queued[1].present.transcript .. "|" .. tostring(queued[1].textOnly), "st:wolf:wolf0001|Teller looks at the fire.|true")
Expect("...and the next line waits for it to be seen", tostring(State().ready) .. "|" .. State().hint, "false|" .. L.WAIT_LINE)
Expect("...as the bar under Tell shows", Stories:PausePassed(GetTime()) < 0.2, true)
stub.Advance(2)
Expect("...then is ready, the bar gone", tostring(State().ready) .. "|" .. tostring(Stories:PausePassed(GetTime())), "true|nil")
queued[1] = nil
Stories:Tell()
Expect("the clip is not played on the click", world.chatSent[2] .. "|" .. Keys(), "SAY:There was a wolf by the road.|")
Stories:Tell()
Expect("...and a second click sends nothing", #world.chatSent, 2)
stub.Advance(0.2)
Expect("the line back from chat, it plays once, in the teller's own voice", Keys() .. "|" .. queued[1].path,
    [[st:wolf:wolf0002|Interface\AddOns\SpokenStoriesAudio\Sounds\wolf\wolf0002-orc-male.ogg]])
Expect("...at normal priority", queued[1].priority, "normal")
Expect("Tell waits for the clip", State().hint, L.WAIT_LINE)
stub.Advance(2)
Expect("...the bar halfway through it", math.abs(Stories:PausePassed(GetTime()) - 0.5) < 0.05, true)
stub.Advance(2)
Expect("...and is ready when it ends", tostring(State().ready) .. "|" .. State().hint, "true|" .. L.READY_NEXT)

others:Enqueue({ key = "q:2:accept", path = "y.ogg", length = 3, present = {} })
Expect("Tell waits while Spoken reads something else", State().hint, L.WAIT_BUSY)
stub.Advance(4)
world.inCombat = true
Expect("...in combat", State().hint, L.NOT_IN_COMBAT)
world.inCombat, world.playerMapID = false, ORGRIMMAR
Expect("...and in a city", State().hint, L.NOT_IN_CITY)
world.playerMapID = DUROTAR
Stories:Choose("axe")
Expect("...and with a story half told, before another", State().hint, L.WAIT_OTHER_FMT:format("The Wolf"))
Stories:Choose("wolf")

world.chatBlocked = true
Stories:Tell()
stub.Advance(3)
Expect("a line that never reaches chat is said to be blocked", State().problem, L.TELL_BLOCKED)
Expect("...and is still the next one", State().ready and select(2, Stories:Telling()), 3)
world.chatBlocked = false

Stories:Move(-1)
world.chatSent = {}
Stories:Tell()
Expect("a line told again waits, as listeners would not hear it", #world.chatSent .. "|" .. State().hint, "0|" .. L.WAIT_ORDER)
Stories:Move(4)
Stories:Tell()
Expect("...as does one too far ahead", #world.chatSent .. "|" .. State().hint, "0|" .. L.WAIT_ORDER)
Stories:Move(-3)
Expect("...but not the next one", State().ready, true)
Stories:Move(-1)
stub.Advance(61)
Expect("...nor any, after a minute of silence", State().ready, true)

Reset()
world.chatSent, world.chatLockdown = {}, true
Stories:Tell()
Expect("nothing is told where the game hides chat", #world.chatSent .. "|" .. State().hint, "0|" .. L.NOT_IN_LOCKDOWN)
world.chatLockdown = false

Reset()
Stories:StartOver()
Stories:Move(1)
world.chatChanged = function(text) return (text:gsub("s", "sh")) .. " ...hic!" end
Stories:Tell()
stub.Advance(5)
world.chatChanged = nil
Expect("a line the game slurs is still the teller's own", Keys() .. "|" .. tostring(State().problem) .. "|" .. select(2, Stories:Telling()),
    "st:wolf:wolf0002|nil|3")
Stories:Tell()
stub.Advance(1)
Spoken:Pause()
stub.Advance(5)
Expect("with the queue stopped the story goes on", State().ready, true)
Stories:Tell()
stub.Advance(1)
Expect("...and its lines wait in the queue", Spoken:GetQueueSize(), 2)
Spoken:Resume()

Reset()
world.chatSent = {}
Stories:Choose("axe")
Stories:Tell()
stub.Advance(0.2)
Expect("words two stories share are said and not voiced", Keys() .. "|" .. State().problem, "|" .. L.TELL_SILENT)
Stories:Move(-1)
Stories:Tell()
Expect("...and Back does not lift the pause after them", #world.chatSent, 1)
Stories:Choose("wolf")
Stories:Choose("axe")
Stories:Tell()
Expect("...nor does choosing the story again", #world.chatSent, 1)
Stories:Choose("wolf")
Stories:StartOver()
Stories:Move(2)

Reset()
Stories:StartOver()
Stories:Move(1)
world.chatBlocked = true
Stories:Tell()
stub.Advance(2.5)
world.chatBlocked = false
Expect("a line slow to come back is taken for blocked", State().problem, L.TELL_BLOCKED)
Say("There was a wolf by the road.", ME, "Teller")
Expect("...until it comes, and the story goes on", Keys() .. "|" .. tostring(State().problem) .. "|" .. select(2, Stories:Telling()),
    "st:wolf:wolf0002|nil|3")
Reset()
world.chatBlocked = true
Stories:Tell()
stub.Advance(2.5)
world.chatBlocked = false
Stories:Move(-2)
Say("It was old, and it was grey.", ME, "Teller")
Expect("...but it does not move a teller who has gone elsewhere", select(2, Stories:Telling()), 1)
Stories:Move(2)

Reset()
Say("The axe is still there.", UNDEAD, "Morta")
Expect("Tell waits while another player tells", State().hint, L.WAIT_FLOOR_FMT:format("Morta"))
Reset()
Stories:Move(3)
Stories:Move(1)
Expect("Skip reaches the last line and no further", select(2, Stories:Telling()), 7)
Stories:Tell()
stub.Advance(5)
Expect("after the last line the story is told", tostring(State().told) .. "|" .. State().hint, "true|" .. L.THANKS)
Expect("...once more", Stories:TimesTold("wolf"), 1)
Stories:Tell()
Expect("Tell It Again goes back to the first line, and says nothing", select(2, Stories:Telling()) .. "|" .. Keys(), "1|st:wolf:wolf0006")
Expect("...and the teller rests first", State().hint, L.WAIT_REST_FMT:format(56))
stub.Advance(56)
Expect("...for a minute", State().ready, true)

Reset()
Stories:Move(6)
Stories:Tell()
stub.Advance(0.2)
Stories:Tell()
Expect("a double click on the last line does not start the story over", select(2, Stories:Telling()), 8)
stub.Advance(1)
Expect("...and a second later the button may", State().ready, true)

Reset()
Stories:StartOver()
Stories:Move(3)
Stories:Tell()
stub.Advance(1.2)
Expect("a part's last line is followed by a breath", State().hint, L.WAIT_PART)
stub.Advance(3.5)
Expect("...after its clip", tostring(State().ready) .. "|" .. State().hint, "false|" .. L.WAIT_PART)
stub.Advance(1.5)
Expect("...and then the next part", tostring(State().ready) .. "|" .. State().hint, "true|" .. L.READY_PART_FMT:format(2))

Reset()
Stories:StartOver()
Stories:Move(1)
Stories:Tell()
stub.Advance(65)
Stories:StartOver()
Expect("a story told again within ten minutes says who will not hear it", State().hint, L.READY_REPEATED_FMT:format(9))
Stories:Move(1)
Stories:Tell()
stub.Advance(0.2)
Expect("...and its teller hears it", Keys(), "st:wolf:wolf0002 st:wolf:wolf0002")
stub.Advance(700)
Stories:StartOver()
Expect("...and after them nothing", State().hint, L.READY_FIRST)

Reset()
world.chatSent = {}
Stories:Choose("wolf")
_G.SpokenEnv.Sources:SetTurnedOff("stories", true)
SpokenStoriesAddon:Tell()
_G.SpokenEnv.Sources:SetTurnedOff("stories", false)
Stories.chosen = nil
SpokenStoriesAddon:Tell()
Expect("the key does nothing with the part off, nor with no story chosen", #world.chatSent, 0)
Stories:Choose("wolf")
local bindings = assert(io.open(ADDONS .. "Spoken_Stories/Bindings.xml")):read("*a")
local bound = assert(bindings:match('name="SPOKEN_STORIES_TELL" category="BINDING_HEADER_SPOKEN">(.-)</Binding>'))
assert(loadstring(bound))()
Expect("...with one, it tells the next line", world.chatSent[1], "EMOTE:looks at the fire.")
stub.Advance(5)
Expect("...and has a name, and no key of its own", tostring(BINDING_NAME_SPOKEN_STORIES_TELL) .. "|" .. tostring(bindings:find("default=")),
    L.BIND_TELL .. "|nil")

---------------------------------------------------------------- yells and emotes
Reset()
world.chatSent = {}
Stories:Choose("horn")
Stories:Move(1)
Stories:Tell()
stub.Advance(5)
Stories:Tell()
stub.Advance(5)
Expect("a yelled line's button says so", State().kind, "yell")
Stories:Tell()
stub.Advance(5)
Expect("...and it is yelled", table.concat(world.chatSent, "|"), "SAY:They blew it once.|EMOTE:covers an ear.|YELL:To the gate!")
Expect("...each shown or played in its turn", Keys(), "st:horn:horn0002 st:horn:horn0003 st:horn:horn0004")
Expect("...with nothing gone wrong", State().problem, nil)

Reset()
world.chatSent = {}
Stories:StartOver()
Stories:Move(1)
Stories:Tell()
stub.Advance(61)
Stories:Move(1)
Stories:Tell()
Expect("after a minute's silence a yell waits, as it begins no story", #world.chatSent .. "|" .. State().hint, "1|" .. L.WAIT_YELL)
Stories:Move(1)
Stories:Tell()
Expect("...and the said line after it does begin one", world.chatSent[2], "SAY:And nobody came.")
stub.Advance(5)

Reset()
Say("To the gate!", ORC, "Grubnak", "CHAT_MSG_YELL")
Expect("a yell begins no story: it carries across the zone", Keys(), "")
Say("They blew it once.", ORC, "Grubnak", "CHAT_MSG_YELL")
Expect("...nor does a said line yelled", Keys(), "")
Say("They blew it once.")
stub.Advance(5)
Say("covers an ear.", UNDEAD, "Morta", "CHAT_MSG_EMOTE")
Expect("another player's emote is not the teller's", Keys(), "st:horn:horn0002")
Say("covers an ear.", ORC, "Grubnak", "CHAT_MSG_EMOTE")
Expect("the teller's emote is shown to those who hear the story", Keys() .. "|" .. queued[2].present.transcript,
    "st:horn:horn0002 st:horn:horn0003|Grubnak covers an ear.")
Expect("...at low priority", queued[2].priority, "low")
stub.Advance(5)
Say("covers an ear.", ORC, "Grubnak", "CHAT_MSG_EMOTE")
Expect("...once", Keys(), "st:horn:horn0002 st:horn:horn0003")
Say("To the gate!")
Expect("a yelled line only said is not played", Keys(), "st:horn:horn0002 st:horn:horn0003")
Say("To the gate!", ORC, "Grubnak", "CHAT_MSG_YELL")
Expect("...and yelled, it is, to those who heard the story begin", Keys(), "st:horn:horn0002 st:horn:horn0003 st:horn:horn0004")
stub.Advance(5)
Say("covers an ear.", ORC, "Grubnak", "CHAT_MSG_EMOTE")
Say("And nobody came.")
Expect("the story goes on after it", Keys(), "st:horn:horn0002 st:horn:horn0003 st:horn:horn0004 st:horn:horn0005")

---------------------------------------------------------------- the tab
Reset()
Stories.chosen = nil
SpokenStoriesSettings.progress, SpokenStoriesSettings.told = {}, {}
local panel = SpokenCompendium:Open("stories")
local list, page, foot = panel.list, panel.page, panel.foot
local function Shown()
    local out = {}
    for _, row in ipairs(list.rows) do
        if row.row and row.shown ~= false then
            local item = row.row
            table.insert(out, string.rep(">", (item.nest or -1) + 1) .. item.label .. (item.total and (" " .. item.count .. "/" .. item.total) or ""))
        end
    end
    return table.concat(out, ", ")
end
local function Row(label)
    for _, row in ipairs(list.rows) do
        if row.row and row.row.label == label then return row end
    end
    return nil
end
local function Press(label) local row = Row(label); row.scripts.OnClick(row) end
local function Filter(label)
    for _, section in ipairs(list.filterSections) do
        for _, entry in ipairs(section) do
            if entry.label == label then entry.set() return entry.get() end
        end
    end
    error("no filter " .. label)
end
local Name = SpokenCompendium.MapName
local HERE, KALIMDOR = L.GROUP_HERE_FMT:format(Name(DUROTAR)), Name(1414)
Expect("the stories of where the player stands come first, then each continent's zones, folded, then the others", Shown(),
    ("%s 0/1, >The Wolf, %s 0/1, >%s 0/1, >%s 0/1, Anywhere 0/1, >An Axe"):format(HERE, KALIMDOR, unpack(
        Name(DUROTAR) < Name(BARRENS) and { Name(DUROTAR), Name(BARRENS) } or { Name(BARRENS), Name(DUROTAR) })))
Press(Name(BARRENS))
Expect("a zone opens on its stories", Row(Name(BARRENS)).row.open, true)
Press(Name(BARRENS))
Press(HERE)
Expect("a section folds", Row(HERE).row.open and Shown() or "folded", "folded")
Press(HERE)

Expect("the other faction's tales are hidden", Shown():find("The Horn", 1, true), nil)
Filter("Hide Alliance Tales")
Expect("...until asked for, a city's inside the zone around it", Row(Name(DUROTAR)).row.total, 2)
Press(Name(DUROTAR))
Press(Name(ORGRIMMAR))
Expect("...on a line of its own", Row("The Horn").row.nest, 2)
Expect("a row has the story's length and its teller's crest", Row("The Horn").story.minutes:GetText() .. "|" .. Row("The Horn").story.crest:GetTexture(),
    [[3-5 min|Interface\FriendsFrame\PlusManz-Alliance]])
Expect("...and none where anyone can tell it", Row("An Axe").story.crest.shown, false)
Filter("Legends")
Expect("a kind can be left out", Row("An Axe"), nil)
Filter("Legends")
Filter("Medium (3-5 min)")
Expect("...and a length", Row("The Horn"), nil)
Filter("Medium (3-5 min)")
Filter("Only Orc Tales")
Expect("...and every story not about the player's race", tostring(Row("The Horn")) .. tostring(Row("An Axe")) .. tostring(Row("The Wolf") ~= nil), "nilniltrue")
Filter("Only Orc Tales")
Expect("the kinds, the lengths and the tellers are parted in the menu", #list.filterSections, 3)

list.opts.onSearch("horn")
Expect("a search opens what it finds", Shown(), ("%s 0/2, >%s 0/2, >>%s 0/1, >>>The Horn"):format(KALIMDOR, Name(DUROTAR), Name(ORGRIMMAR)))
list.opts.onSearch("")

local star = Row("The Horn").story.star
star.scripts.OnMouseUp(star)
Expect("a star lists the story first, and leaves it in its place", Shown():match("^Favorites 0/1, >The Horn") ~= nil and Row(Name(ORGRIMMAR)).row.total, 1)
Expect("...and is lit", Row("The Horn").story.star.icon.atlas, "auctionhouse-icon-favorite")

Press("The Wolf")
Expect("a click opens the story", page.title:GetText(), "The Wolf")
Expect("...with its kind, length and places", page.sub.text:GetText(),
    table.concat({ "Local tale", "Short, 1-2 min", Name(DUROTAR) .. ", " .. Name(BARRENS) }, " " .. Spoken.SEPARATOR .. " "))
Expect("...its teaser, part and line", table.concat({ page.strip.teaser:GetText(), page.strip.caption:GetText(),
    page.strip.heading:GetText(), page.strip.where:GetText() }, "|"), "A wolf by the road.|Part 1 of 2|Dusk|Line 1 of 4")
local function Bars()
    local out = {}
    for _, bar in ipairs(page.bars) do if bar.shown ~= false then table.insert(out, bar.share) end end
    return table.concat(out, " ")
end
local function Words()
    local out = {}
    for _, part in ipairs(page.body.lastParts) do table.insert(out, part.heading .. ": " .. part.text:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")) end
    return table.concat(out, " / ")
end
Expect("...a bar for each part", Bars(), "0 0")
Expect("...and the next line as chat will show it", Words(), "Next: Teller looks at the fire.")
Expect("the button says what it does", foot.tell.text, "Emote")
foot.skip:Click()
Expect("Skip fills the part's bar, an emote counting as a line", Bars() .. "|" .. page.strip.where:GetText(), "0.25 0|Line 2 of 4")
Expect("...and keeps the line before in sight", Words(), "Just Said: Teller looks at the fire. / Next: Teller says: There was a wolf by the road.")
Expect("...under a button that says it", foot.tell.text, "Say")
Expect("a story begun shows how far in the list", Row("The Wolf").story.minutes:GetText(), "1/7")
Expect("...and in its tooltip", list.opts.hint(Row("The Wolf").row):find("Told up to part 1 of 2 (1 of 7 lines)", 1, true) ~= nil, true)
for _ = 1, 3 do foot.skip:Click() end
Expect("a new part is announced", Bars() .. "|" .. Words(), "1 0|Just Said: Teller says: Run! / Next: Part 2 Begins: Teller says: Nobody ran.")
foot.back:Click()
Expect("Back takes a line back", Bars(), "0.75 0")
Boot(PACK)
panel = SpokenCompendium:Open("stories")
list, page, foot = panel.list, panel.page, panel.foot
Expect("after a reload the story is where it was left", page.title:GetText() .. "|" .. Bars(), "The Wolf|0.75 0")
Expect("...and the favorites and filters are kept", Shown():match("^Favorites 0/1, >The Horn") ~= nil, true)
page.startOver:Click()
Expect("Start Over goes back to the first line", Bars(), "0 0")
for _ = 1, 6 do foot.skip:Click() end
foot.tell:Click()
Expect("Tell is off until the line comes back", foot.tell:IsEnabled(), false)
stub.Advance(0.2)
foot.scripts.OnUpdate(foot, 1)
Expect("the story told, every bar is full", Bars() .. "|" .. page.strip.where:GetText() .. "|" .. foot.tell.text, "1 1|7 lines told|Tell It Again")
Expect("...and ticked in the list", tostring(Row("The Wolf").row.done) .. "|" .. Row(Name(BARRENS)).row.count, "true|1")
Expect("...and only skipped to the end it would not be", Stories:TimesTold("horn"), 0)
Press("An Axe")
world.chatBlocked = true
stub.Advance(70)
foot.scripts.OnUpdate(foot, 1)
foot.tell:Click()
stub.Advance(3)
foot.scripts.OnUpdate(foot, 1)
Expect("a blocked line is said in its own words", foot.problem:GetText(), L.TELL_BLOCKED)
world.chatBlocked = false

---------------------------------------------------------------- the small window
Boot(PACK)
Reset()
SpokenStoriesSettings.progress, SpokenStoriesSettings.chosen, Stories.chosen = {}, nil, nil
panel = SpokenCompendium:Open("stories")
local function Minimize()
    for _, child in ipairs(SpokenCompendium.window.children) do
        if type(child.MinimizeButton) == "table" then child.MinimizeButton:Click() return end
    end
    error("no minimize button")
end
Minimize()
Expect("with no story chosen the Compendium folds to its list, as on another tab",
    tostring(SpokenCompendium:IsOpen()) .. "|" .. tostring(panel.pageInset:IsShown()) .. "|" .. tostring(Stories:IsSmall()), "true|false|false")
SpokenCompendium:Expand()
_G.GetUnitName = function() return "Teller Alder" end
Stories:Choose("wolf")
Minimize()
local small = Stories.small
Expect("...which keeps its place from then on", tostring(SpokenStoriesSettings.small.left ~= nil), "true")
Expect("with one, it folds to the small window", tostring(SpokenCompendium:IsOpen()) .. "|" .. tostring(Stories:IsSmall()), "false|true")
local function Small()
    local shares = {}
    for _, bar in ipairs(small.bars) do if bar.shown ~= false then table.insert(shares, bar.share) end end
    return table.concat({ small.title:GetText(), small.where:GetText(), table.concat(shares, " "), small.words:GetText(), small.foot.tell.text }, "|")
end
local DOT = " " .. Spoken.SEPARATOR .. " "
Expect("...with the story, how far it is and the next line, by the teller's whole name", Small(),
    "The Wolf|Part 1 of 2" .. DOT .. "Line 1 of 4|0 0|Teller Alder looks at the fire.|Emote")
world.chatSent = {}
small.foot.tell:Click()
stub.Advance(3)
small.foot.scripts.OnUpdate(small.foot, 1)
Expect("a line is told from it, and it goes on to the next", table.concat(world.chatSent, "|") .. "|" .. Small(),
    "EMOTE:looks at the fire.|The Wolf|Part 1 of 2" .. DOT .. "Line 2 of 4|0.25 0|Teller Alder says: There was a wolf by the road.|Say")
small.foot.skip:Click()
Expect("Skip and Back work in it", small.where:GetText(), "Part 1 of 2" .. DOT .. "Line 3 of 4")
small.foot.back:Click()
Expect("...both", small.where:GetText(), "Part 1 of 2" .. DOT .. "Line 2 of 4")
world.chatBlocked = true
small.foot.tell:Click()
stub.Advance(3)
small.foot.scripts.OnUpdate(small.foot, 1)
Expect("a problem takes the hint's place", small.foot.problem:GetText() .. "|" .. tostring(small.foot.hint:IsShown()), L.TELL_BLOCKED .. "|false")
world.chatBlocked = false
Stories:Toggle()
Expect("the minimap menu closes it", tostring(Stories:IsSmall()) .. "|" .. tostring(SpokenCompendium:IsOpen()), "false|false")
Stories:Toggle()
Expect("...and opens it again, not the tab", tostring(Stories:IsSmall()) .. "|" .. tostring(SpokenCompendium:IsOpen()), "true|false")
Stories:Toggle()
SpokenCompendium:Open("stories")
-- The stub's Show runs only hooks, not the window's own OnShow.
SpokenCompendium.window.scripts.OnShow(SpokenCompendium.window)
SpokenCompendium:Toggle()
Stories:Toggle()
Expect("the tab opened by another way is what the menu opens next", tostring(Stories:IsSmall()) .. "|" .. tostring(SpokenCompendium:IsOpen("stories")), "false|true")
Stories:ShowSmall()
SpokenCompendium:Toggle()
small.expand:Click()
Expect("its other button opens the tab", tostring(Stories:IsSmall()) .. "|" .. tostring(SpokenCompendium:IsOpen("stories")), "false|true")
Stories:Toggle()
Stories:Toggle()
Expect("...which the minimap menu then opens", tostring(Stories:IsSmall()) .. "|" .. tostring(SpokenCompendium:IsOpen("stories")), "false|true")
Minimize()
SpokenCompendium:Open("stories")
-- The stub's Show runs only hooks, not the window's own OnShow.
SpokenCompendium.window.scripts.OnShow(SpokenCompendium.window)
Expect("the two are never open together", Stories:IsSmall(), false)
Minimize()
Spoken:SetPartOn("stories", false)
Expect("the stories switched off, it closes", Stories:IsSmall(), false)
Spoken:SetPartOn("stories", true)
_G.GetUnitName = nil
SpokenStoriesSettings.small = nil
SpokenCompendium:Hide()

---------------------------------------------------------------- the minimap menu
local function Menu()
    local entries, words = {}, {}
    for _, entry in ipairs(_G.SpokenEnv.Minimap:BuildMenu()) do
        if entry.text == L.MENU_STORIES or entry.text == L.MENU_SETTINGS then
            entries[entry.id] = entry
            table.insert(words, entry.text)
        end
    end
    return entries, table.concat(words, "|")
end
local entries, words = Menu()
Expect("Spoken's own button opens the stories and their settings", words, "Campfire Stories|Stories Settings")
if SpokenCompendium:IsOpen("stories") then SpokenCompendium:Toggle() end
entries.stories.onClick()
Expect("...the stories at a click", SpokenCompendium:IsOpen("stories"), true)
entries.stories.onClick()
Expect("...and closes them at the next", SpokenCompendium:IsOpen("stories"), false)
SpokenCompendium:Register("other", { label = "Other", order = 1, build = function() end })
SpokenCompendium:Open("other")
entries.stories.onClick()
Expect("with another part's tab open it turns to the stories", SpokenCompendium:IsOpen("stories"), true)
Spoken:SetPartOn("stories", false)
Expect("the stories switched off, they leave the menu", select(2, Menu()), "")
Spoken:SetPartOn("stories", true)

---------------------------------------------------------------- the settings page
Boot(PACK)
Reset()
local options = Stories.optionsPanel
local settings = SpokenStoriesSettings
settings.hear, settings.muted = nil, {}
Expect("the page is after the bosses'", Stories.optionsPage.order .. "|" .. Stories.optionsPage.name, "5.25|Stories")
local function Control(label)
    for _, entry in ipairs(options.layout.entries) do
        if entry.label == label then return entry.frame, entry end
    end
    error("no control " .. label)
end
local dungeons = Control(L.OPT_dungeons)
Expect("dungeons, raids and battlegrounds are off", tostring(dungeons:GetChecked()) .. tostring(Control(L.OPT_raids):GetChecked())
    .. tostring(Control(L.OPT_battlegrounds):GetChecked()), "falsefalsefalse")
dungeons:SetChecked(true)
dungeons.scripts.OnClick(dungeons)
Expect("...and ticked one by one", tostring(settings.dungeons) .. tostring(settings.raids), "truenil")
local function Shows(control) return control.layoutRow.visible ~= false and control:IsShown() end
options.layout:Refresh()
Expect("nobody muted, there is nobody to unmute", Shows(options.unmute), false)
Say("There was a wolf by the road.")
Stories:Mute(ORC, "Grubnak")
Expect("somebody muted, there is, on the open page too", Shows(options.unmute), true)
options.unmute.scripts.OnClick(options.unmute)
Expect("...and is", tostring(settings.muted[ORC]) .. "|" .. tostring(Shows(options.unmute)), "nil|false")

---------------------------------------------------------------- no pack at all
Boot(nil)
Reset()
printed = {}
DEFAULT_CHAT_FRAME.AddMessage = function(_, message) table.insert(printed, message) end
Say("There was a wolf by the road.")
DEFAULT_CHAT_FRAME.AddMessage = addMessage
Expect("with no pack the line is words alone", Keys() .. "|" .. tostring(queued[1].textOnly), "st:wolf:wolf0002|true")
Expect("...and chat names no pack to download", #printed, 0)

---------------------------------------------------------------- a pack that loads after the module
Boot(nil, function() _G.SpokenStoriesAudioPacks = { SpokenStoriesAudio_Late = PACK } end)
Reset()
Say("There was a wolf by the road.")
Expect("a pack that loads after the module is heard", queued[1].textOnly, false)

---------------------------------------------------------------- no stories in the data
FIXTURE = {}
Boot(nil)
Reset()
Expect("an export of no stories adds no part, no tab and no menu entry", tostring(Spoken:GetSource("stories")) .. tostring(SpokenCompendium:Tab("stories"))
    .. select(2, Menu()), "nilnil")
Say("There was a wolf by the road.")
stub.FireEvent("PLAYER_REGEN_DISABLED")
stub.FireEvent("ZONE_CHANGED_NEW_AREA")
SpokenStoriesAddon:Tell()
Expect("...and hears nothing", Keys(), "")

---------------------------------------------------------------- voices
FIXTURE = SAVED
local function Pack(language, bitrate) return { version = 1, format = "ogg", language = language, bitrate = bitrate,
    stories = { wolf = { wolf0002 = Voices({ "orc-male", "wolf\\wolf0002-orc-male", 4 }) } } } end
Boot(nil)
_G.SpokenStoriesAudioPacks = { Plain = Pack("enUS", 192), Team = Pack("enUS", 64), German = Pack("deDE", 320) }
local voiceOf, voiceOrder = Spoken.VoiceOf, Spoken.VoiceOrder
Spoken.VoiceOf = function(_, folder, language) return folder == "Team" and language .. "_team" or language end
Reset()
Say("There was a wolf by the road.")
Expect("the plain voice of the language said, before a team's", queued[1].path:match("AddOns\\(%w+)"), "Plain")
Spoken.VoiceOrder = function() return { "deDE", "enUS_team", "enUS" } end
Reset()
Say("There was a wolf by the road.")
Expect("...unless the player put the team's first", queued[1].path:match("AddOns\\(%w+)"), "Team")
Spoken.VoiceOf, Spoken.VoiceOrder = voiceOf, voiceOrder

if Failures() > 0 then stub.print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
stub.print("\nAll story tests passed")

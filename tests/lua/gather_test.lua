-- Contributing in the background: the store, the first-click choice, and what the quests and
-- readables addons keep while the player simply plays. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local world = stub.world
local SPOKEN = here .. "/../../addons/Spoken/"
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local READABLES = here .. "/../../addons/Spoken_Readables/"
local Expect, Failures = H.Expecter(print)

stub.SetClient("16001")
stub.SetAddOns({
    { folder = "Spoken_Quests", meta = { Version = "9.9.9" } },
    { folder = "TestPack", meta = { ["X-VoiceOver-DataModule-Version"] = "1", Version = "1.2.1", Title = "TestPack" } },
})
local VoiceOver = stub.LoadQuests(QUESTS, SPOKEN)
local Spoken = SpokenEnv.Spoken
local Gather = Spoken.Gather

------------------------------------------------------------------------------- the store
Expect("gathering is on until the player opts out", Gather:IsEnabled(), true)
SlashCmdList.SPOKEN("collect")
Expect("/sp collect turns it off", Gather:IsEnabled(), false)
SlashCmdList.SPOKEN("collect")
Expect("...and on again", Gather:IsEnabled(), true)
Gather:SetEnabled(false)
Expect("...so opting out keeps nothing", Gather:Add("q:1:accept:2", "!SPOKEN1 quests\n"), false)
Expect("...and nothing is counted", Gather:Count(), 0)

Gather:SetEnabled(true)
Expect("once on, Add keeps a line", Gather:Add("q:1:accept:2", "first"), true)
Gather:Add("q:1:accept:2", "second")
Expect("the same key is kept once", Gather:Count(), 1)
Expect("...holding the newer capture", _G.SpokenContributionsDB.Lines[1].envelope, "second")
Expect("an empty key is refused", Gather:Add("", "x"), false)
Expect("an empty envelope is refused", Gather:Add("k", ""), false)

Expect("a sighting is kept beside the lines", Gather:See("creature:1", { 1 }, "!SPOKEN1 seen\n"), true)
Expect("...not among them", Gather:Count(), 1)
Gather:See("creature:1", { 1, 2 }, "!SPOKEN1 seen\nzones=1,2\nname=Thork\n", "Thork")
Expect("...once per NPC, holding the newer one", Gather:SeenCount(), 1)
local kept, zones, name = Gather:GetSeen("creature:1")
Expect("...read back by its NPC", kept, "!SPOKEN1 seen\nzones=1,2\nname=Thork\n")
Expect("...with the zones it names", table.concat(zones, ","), "1,2")
Expect("...and the name it carries", name, "Thork")
Gather:SetEnabled(false)
Expect("...and opting out keeps none", Gather:See("creature:2", { 1 }, "!SPOKEN1 seen\n"), false)
Gather:SetEnabled(true)

for i = 1, Gather.CAP + 5 do
    Gather:Add("cap:" .. i, "e" .. i)
end
local lines = _G.SpokenContributionsDB.Lines
Expect("the store never grows past its cap", Gather:Count(), Gather.CAP)
Expect("...dropping the oldest first", lines[1].key, "cap:6")
Expect("...and keeping the newest", lines[#lines].key, "cap:" .. (Gather.CAP + 5))
Gather:Clear()
Expect("Clear forgets everything", Gather:Count(), 0)
Expect("...the sightings too", Gather:SeenCount(), 0)

-- The same envelope and mark as apps/manager/tests/share.test.ts's, so the two sides cannot drift apart.
local cafe = "!SPOKEN1 quests\ntext<<\nCafé.\n>>\nsum=42\n"
Expect("a sent line is marked by its sum and its length in bytes", Gather:SentMark(cafe), "42:40")
Expect("...and a string with no sum is not marked", Gather:SentMark("!SPOKEN1 quests\n"), nil)
Gather:Add("sent", cafe)
Gather:Add("kept", "!SPOKEN1 quests\nsum=7\n")
Gather:Add("bare", "no sum")
Gather:See("creature:9", { 1 }, "!SPOKEN1 seen\nsum=42\n")
Expect("DropSent does nothing without Sent.lua", Gather:DropSent(), 0)
_G.SpokenContributionsSent = { ["42:40"] = true, ["7:99"] = true }
Expect("...and drops the lines the Manager sent", Gather:DropSent(), 1)
Expect("...and keeps the rest, in order", _G.SpokenContributionsDB.Lines[1].key .. "," .. _G.SpokenContributionsDB.Lines[2].key, "kept,bare")
Expect("...and the sightings", Gather:SeenCount(), 1)
_G.SpokenContributionsSent = nil
Gather:Clear()
Gather:SetEnabled(false)

------------------------------------------------------------------------------- quests
dofile(QUESTS .. "UI/ContributeButton.lua")
VoiceOver.Addon:OnInitialize()
stub.Advance(2)

world.questID = 9123
world.title = "A Rough Start"
world.questText = "Kill six of them.\nThen come back."
world.npcName = "Deathguard Linnea"
world.npcGUID = "Creature-0-0-0-0-12345-0"
stub.ShowPanel("QuestFrameDetailPanel")

stub.FireEvent("QUEST_DETAIL")
Expect("a missing line is not gathered while gathering is off", Gather:Count(), 0)

Gather:SetEnabled(true)
SpokenEnv.Addon.db.profile.Contribute.HideButtons = true
stub.FireEvent("QUEST_DETAIL")
Expect("with gathering on, a missing quest line is kept even with the buttons hidden", Gather:Count(), 1)
local kept = _G.SpokenContributionsDB.Lines[1]
Expect("...keyed on the quest, the moment and the speaker", kept.key, "q:9123:accept:12345")
Expect("...holding the same envelope a click would send",
    kept.envelope, (VoiceOver.Contribute:Capture()))
SpokenEnv.Addon.db.profile.Contribute.HideButtons = false

stub.FireEvent("QUEST_DETAIL")
stub.Advance(2)
Expect("the same panel again keeps it once", Gather:Count(), 1)

world.rewardText = "Here is your reward."
stub.ShowPanel("QuestFrameRewardPanel")
stub.FireEvent("QUEST_COMPLETE")
Expect("the turn-in is a line of its own", Gather:Count(), 2)
Expect("...keyed as the complete moment", _G.SpokenContributionsDB.Lines[2].key, "q:9123:complete:12345")

stub.HidePanels()
stub.ShowGossip("We stand ready.")
stub.FireEvent("GOSSIP_SHOW")
Expect("gossip is gathered too", Gather:Count(), 3)
Expect("...keyed on the speaker and the words",
    _G.SpokenContributionsDB.Lines[3].key,
    "g:12345:" .. Spoken.Contribute:Checksum("We stand ready."))

-- A line a pack already voices is not a gap, and is not kept.
VoiceOver.DataModules:Register("TestPack", {
    SoundLengthLookupByFileName = { ["9124-accept"] = 1 },
})
world.questID = 9124
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
Expect("a line some pack voices is not gathered", Gather:Count(), 3)

-- A line that plays in words other than the ones its corpus text has is kept, for the site to
-- correct: Blizzard changed it, or the corpus copy carries some player's name. Tokens, breaks,
-- case and spacing are not a difference.
local pack = VoiceOver.DataModules.registeredModules.TestPack
local questText = _G.SpokenQuestsText
_G.SpokenQuestsText = { [9124] = { accept = "Kill six of them, $N.  $B$BThen come $gback:back;." } }
world.questText = "Kill six of them, Tester.\n\nThen come back."
stub.FireEvent("QUEST_DETAIL")
Expect("a voiced line saying what its text says is not gathered", Gather:Count(), 3)
world.questText = "Kill seven of them, Tester.\n\nThen come back."
do
    local asked, isTextKnown = 0, VoiceOver.DataModules.IsTextKnown
    VoiceOver.DataModules.IsTextKnown = function(...) asked = asked + 1; return isTextKnown(...) end
    VoiceOver.Contribute:HasGap()
    VoiceOver.DataModules.IsTextKnown = isTextKnown
    Expect("a changed line is compared once, by the pass that gathers it", asked, 1)
end
stub.FireEvent("QUEST_DETAIL")
Expect("a voiced line in other words is gathered", Gather:Count(), 4)
Expect("...as shown, with who read it beside it, for the site to put the token back",
    ((_G.SpokenContributionsDB.Lines[4] or {}).envelope or ""):find("\nreader=Tester\n.*Kill seven of them, Tester%.") ~= nil, true)
Expect("...and offers no Contribute button, since it plays", VoiceOver.ContributeButton.button:IsShown(), false)
_G.SpokenQuestsText[9124].accept = "<She nods.>$B$BWelcome."
local function KnownInEnglish(text)
    return VoiceOver.DataModules:IsTextKnown({ event = VoiceOver.Enums.SoundEvent.QuestAccept, questID = 9124, text = text })
end
Expect("an English stage direction as shipped is known", KnownInEnglish("<She nods.>\n\nWelcome."), true)
Expect("...and in other words is changed, since it is voiced", KnownInEnglish("<She looks away.>\n\nWelcome."), false)
_G.SpokenQuestsText = questText

-- A client in another language compares with the text Spoken ships in it, progress text included.
do
    local shipped = {
        ["q:9124:accept"] = "그대가 힐스브래드에서 싸웠기에, $n, 이 훈장을 썼네.$B$B자랑스럽게 가게, $C.",
        ["q:9124:progress"] = "무슨 일인가?",
    }
    local locale, class, race = stub.locale, world.playerClass, world.playerRace
    local clientLanguage = VoiceOver.Language.GetClientLanguage
    local client, isShipped = "koKR", true
    stub.SetLocale(client)
    world.playerClass = "사제"
    VoiceOver.Language.GetClientLanguage = function() return client end
    local shippedText = Spoken.ShippedText
    Spoken.ShippedText = function(_, code, section)
        if code == client and section == "quests" and isShipped then return { lines = shipped } end
    end
    local function Known(event, text)
        return VoiceOver.DataModules:IsTextKnown({ event = VoiceOver.Enums.SoundEvent[event], questID = 9124, text = text })
    end

    world.questText = "그대가 힐스브래드에서 싸웠기에, Tester, 이 훈장을 썼네.\n\n자랑스럽게 가게, 사제."
    Expect("a Korean line saying what its text says is known", Known("QuestAccept", world.questText), true)
    world.questText = "힐스브래드 전투에서 보여준 용기에 대해 추천서를 작성해 두었네."
    Expect("...and one in other words is changed", Known("QuestAccept", world.questText), false)
    Gather:Remove("q:9124:accept:12345")
    local before = Gather:Count()
    stub.FireEvent("QUEST_DETAIL")
    Expect("...so it is gathered", Gather:Count(), before + 1)
    Expect("...with its words", ((Gather:Get("q:9124:accept:12345")) or ""):find(world.questText, 1, true) ~= nil, true)
    Expect("progress text is compared too", Known("QuestProgress", "무슨 일인가?"), true)
    Expect("...and found changed", Known("QuestProgress", "무엇을 원하는가?"), false)
    Expect("a moment with no text in the language has nothing to compare with", Known("QuestComplete", "잘했네."), nil)

    shipped["q:9124:accept:m"], shipped["q:9124:accept:f"] = "잘 왔네, 형제여.", "잘 왔네, 자매여."
    local sex = world.unitSex
    world.unitSex = 3
    Expect("a line split by the reader's sex is compared with the reader's side", Known("QuestAccept", "잘 왔네, 자매여."), true)
    Expect("...not the other", Known("QuestAccept", "잘 왔네, 형제여."), false)
    world.unitSex = sex
    shipped["q:9124:accept:m"], shipped["q:9124:accept:f"] = nil, nil

    -- Numbers are shared across languages, so a language can have :w2 and no :w1.
    local oneWording = shipped
    shipped = { ["q:9124:complete"] = "잘했네.", ["q:9124:complete:w2"] = "벌써 돌아왔군, $n.",
        ["q:91240:complete:w1"] = "다른 퀘스트일세." }
    Expect("a moment's other wording is known", Known("QuestComplete", "벌써 돌아왔군, Tester."), true)
    Expect("...as its first is", Known("QuestComplete", "잘했네."), true)
    Expect("...and words that are neither are changed", Known("QuestComplete", "다른 퀘스트일세."), false)
    shipped["q:9124:complete"] = nil
    Expect("a moment with only another wording is compared with it", Known("QuestComplete", "벌써 돌아왔군, Tester."), true)
    shipped = oneWording

    isShipped = false
    Expect("a text pack's words are its translators', not the game's", Known("QuestAccept", world.questText), nil)
    isShipped = true

    shipped["q:9124:accept"] = "어서 오게, $C|1이여;여;."
    Expect("a line whose particle the client picks is not called changed", Known("QuestAccept", "어서 오게, 사제여."), nil)
    Expect("...and is known where the client leaves the code in", Known("QuestAccept", "어서 오게, 사제|1이여;여;."), true)

    Expect("...but other words around the particle are changed", Known("QuestAccept", "잘 가게, 사제여."), false)
    Expect("...and so are words added after it", Known("QuestAccept", "어서 오게, 사제여. 기다리고 있었네."), false)
    shipped["q:9124:accept"] = "$N|1이여;여, 물자|1을;를; 모아 오게."
    Expect("two particles, one without its closing mark", Known("QuestAccept", "Tester여, 물자를 모아 오게."), nil)
    Expect("...and other words between them", Known("QuestAccept", "Tester여, 무기를 모아 오게."), false)

    client = "frFR"
    shipped["q:9124:accept"] = "Un groupe |2 $R arrive."
    world.playerRace = "Orc"
    Expect("a French de the client elides", Known("QuestAccept", "Un groupe d'orc arrive."), nil)
    Expect("...in other words", Known("QuestAccept", "Une armée d'orc arrive."), false)

    client, world.playerClass = "ruRU", "Жрец"
    shipped["q:9124:accept"] = "Привет тебе, |3-6($C). Садись."
    Expect("a Russian class in another case", Known("QuestAccept", "Привет тебе, жрецом. Садись."), nil)
    Expect("...in other words", Known("QuestAccept", "Прощай, жрецом. Садись."), false)
    shipped["q:9124:accept"] = "Возьми |4порцию:порции:порций; зелья."
    Expect("a Russian plural", Known("QuestAccept", "Возьми порции зелья."), nil)
    shipped["q:9124:accept"] = "Привет, $c."
    Expect("nor a Russian class the client writes in lower case", Known("QuestAccept", "Привет, жрец."), nil)
    Expect("...though other words around it are changed", Known("QuestAccept", "Прощай, жрец."), false)
    shipped["q:9124:accept"] = "Привет, $C."
    Expect("...but one written as it stands is compared", Known("QuestAccept", "Прощай, Жрец."), false)

    -- A Skyborne's client answers the race's long name, and the game's lines say the short one.
    local raceID = world.playerRaceID
    for _, case in ipairs({
        { "koKR", 96, "바람구체자 스카이본", "잘 왔네, $R. 앉게.", "잘 왔네, 스카이본. 앉게.", "잘 왔네, 친구여. 앉게." },
        { "zhCN", 95, "高阶会天裔", "你好，$R。", "你好，天裔。", "你好，朋友。" },
        { "zhTW", 96, "塑風者天裔精靈", "你好，$R。", "你好，天裔精靈。", "你好，朋友。" },
        { "esES", 96, "Cielonato Formavientos", "Hola, $r. Ven.", "Hola, cielonata. Ven.", "Hola, amiga. Ven." },
        { "esMX", 96, "Cielonato Formavientos", "Hola, $r. Ven.", "Hola, cielonato. Ven.", "Hola, amigo. Ven." },
        { "ptBR", 95, "Celonata da Alta Ordem", "Vem, $r. Anda.", "Vem, celonata. Anda.", "Vem, amiga. Anda." },
        { "frFR", 95, "Éolide de l’Ordre suprême", "Salut, $r. Viens.", "Salut, éolide. Viens.", "Salut, ami. Viens." },
        { "ruRU", 96, "Небеснорожденный из Ваятелей ветра", "Привет, $R. Садись.", "Привет, Небеснорожденный. Садись.", "Привет, друг. Садись." },
    }) do
        local text, short, other
        client, world.playerRaceID, world.playerRace, text, short, other = unpack(case)
        shipped["q:9124:accept"] = text
        Expect(client .. ": a Skyborne reader's short race name is known", Known("QuestAccept", short), true)
        Expect("...as the whole name is", Known("QuestAccept", VoiceOver.Utils:FillPlayerTokens(text)), true)
        Expect("...and another word in its place is changed", Known("QuestAccept", other), false)
        world.playerRaceID = 2
        Expect("...as the short name is for another race", Known("QuestAccept", short), false)
    end
    client, world.playerRaceID, world.playerRace = "koKR", 96, "바람구체자 스카이본"
    shipped["q:9124:accept"] = "$R|1이;가; 왔군."
    Expect("a Skyborne's short name before a particle", Known("QuestAccept", "스카이본이 왔군."), nil)
    world.playerRaceID, world.playerRace = raceID, "Orc"

    -- Korean text keeps the stage directions and voices them, so a change in one counts.
    shipped["q:9124:accept"] = "<고개를 끄덕인다.>\n\n어서 오게."
    Expect("a Korean stage direction as shipped", Known("QuestAccept", "<고개를 끄덕인다.>\n\n어서 오게."), true)
    Expect("...in other words is changed", Known("QuestAccept", "<고개를 젓는다.>\n\n어서 오게."), false)
    Expect("...and so is one gone", Known("QuestAccept", "어서 오게."), false)
    shipped["q:9124:accept"] = "어서 오게."
    Expect("...or one the text lacks", Known("QuestAccept", "<고개를 끄덕인다.>\n\n어서 오게."), false)

    client = "deDE"
    shipped["q:9124:accept"] = "Willkommen."
    Expect("elsewhere a stage direction the text lacks is no change", Known("QuestAccept", "<Er nickt.>\n\nWillkommen."), true)
    Expect("...though other words beside it are", Known("QuestAccept", "<Er nickt.>\n\nVerschwinde."), false)
    shipped["q:9124:accept"] = "<Er nickt.>\n\nWillkommen."
    Expect("...nor is one in other words", Known("QuestAccept", "<Er lacht.>\n\nWillkommen."), true)
    shipped["q:9124:accept"] = "<Er nickt.>"
    Expect("a text that is all stage direction is compared whole", Known("QuestAccept", "<Er lacht.>"), false)
    shipped["q:9124:accept"] = "Er nickt."
    Expect("...its brackets aside", Known("QuestAccept", "<Er nickt.>"), true)
    client = "frFR"
    shipped["q:9124:accept"] = "Un groupe |2 $R arrive."
    Expect("a stage direction beside a form the client writes", Known("QuestAccept", "<Il rit.> Un groupe d'orc arrive."), nil)

    client = "esMX"
    shipped["q:9124:accept"] = "Hola, amigo.\nVete."
    Expect("a line break the client writes as |n is no change", Known("QuestAccept", "Hola, amigo.|nVete.|n"), true)

    Spoken.ShippedText = shippedText
    VoiceOver.Language.GetClientLanguage = clientLanguage
    stub.SetLocale(locale)
    world.playerClass, world.playerRace = class, race
end
world.questText = "Kill six of them.\nThen come back."
world.questID = 9123

stub.HidePanels()
local before = Gather:Count()
pack.SoundLengthLookupByFileName["gossip-roads"] = 1
pack.GossipLookupByNPCID = { [12345] = { ["Well met, $N. The roads are safe tonight."] = "gossip-roads" } }
stub.ShowGossip("Well met, Tester. The roads are safe tonight.")
stub.FireEvent("GOSSIP_SHOW")
Expect("gossip saying what its text says is not gathered", Gather:Count(), before)
stub.ShowGossip("Well met, Tester. The roads are not safe tonight.")
local reworded = { event = VoiceOver.Enums.SoundEvent.Gossip, unitGUID = world.npcGUID, name = world.npcName,
    text = "Well met, Tester. The roads are not safe tonight." }
Expect("(the reworded gossip plays the old line)",
    VoiceOver.DataModules:PrepareSound(reworded) and reworded.fileName, "gossip-roads")
stub.FireEvent("GOSSIP_SHOW")
Expect("gossip in other words, close enough to play the old line, is gathered", Gather:Count(), before + 1)
-- One line with a particle says nothing about the speaker's others.
pack.GossipLookupByNPCID = { [12345] = {
    ["Well met, $N. The roads are safe tonight."] = "gossip-roads", ["Hail, $C|1이여;여;."] = "gossip-hail" } }
Expect("gossip in other words is changed though another line has a particle",
    VoiceOver.DataModules:IsTextKnown(reworded), false)
pack.GossipLookupByNPCID = nil

-- The NPC's model loads after the panel opens. The line is kept at once, without it, and
-- taken again under the same key the moment the load finishes.
Gather:Clear()
world.questID = 9125
world.npcGUID = "Creature-0-0-0-0-777-0"
world.modelFileID = 123456
world.modelStillLoading = true
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
local early = _G.SpokenContributionsDB.Lines[1]
Expect("a line whose model is still loading is kept at once", Gather:Count(), 1)
Expect("...without the model", early and early.envelope:match("\nmodel=") == nil, true)
world.modelStillLoading = false
stub.FinishModelLoad()
Expect("...and replaced, not added to, once the model is in", Gather:Count(), 1)
Expect("...now carrying it", _G.SpokenContributionsDB.Lines[1].envelope:match("\nmodel=123456\n") ~= nil, true)
world.questID, world.npcGUID, world.modelFileID = 9123, "Creature-0-0-0-0-12345-0", nil

-- The window closing: QUEST_FINISHED refreshes while the panel's text still reads and the NPC
-- is already gone. That is the line just kept, less its speaker, and it is not kept again.
Gather:Clear()
stub.ShowPanel("QuestFrameDetailPanel")
stub.FireEvent("QUEST_DETAIL")
Expect("a quest line is kept with its speaker", Gather:Count(), 1)
world.npcGUID, world.npcName = nil, nil
stub.FireEvent("QUEST_FINISHED")
Expect("the window closing does not keep it a second time without its speaker", Gather:Count(), 1)
Expect("...the one kept names the speaker", _G.SpokenContributionsDB.Lines[1].key, "q:9123:accept:12345")

local function Keys()
    local keys = {}
    for _, line in ipairs(_G.SpokenContributionsDB.Lines) do
        keys[#keys + 1] = line.key
    end
    return table.concat(keys, " ")
end
world.questID = 9126
stub.FireEvent("QUEST_DETAIL")
Expect("a quest line with no speaker on screen at all is still kept", Keys(), "q:9123:accept:12345 q:9126:accept:")
world.npcGUID, world.npcName = "Creature-0-0-0-0-12345-0", "Deathguard Linnea"
stub.FireEvent("QUEST_DETAIL")
Expect("...and its speaker's copy, once seen, takes its place", Keys(), "q:9123:accept:12345 q:9126:accept:12345")
world.questID = 9123

-- The client can answer with the next quest's ID while the last one's reward page is still up.
do
    local npcGUID, npcName, rewardText = world.npcGUID, world.npcName, world.rewardText
    local function HandIn()
        Gather:Clear()
        world.npcGUID, world.npcName = "GameObject-0-0-0-0-1627-0", "Dalaran Crate"
        world.questID, world.title, world.rewardText = 477, "Border Crossings", "You pry open the lid."
        stub.ShowPanel("QuestFrameRewardPanel")
        stub.FireEvent("QUEST_COMPLETE")
    end
    for _, event in ipairs({ "QUEST_FINISHED", "QUEST_DETAIL" }) do
        HandIn()
        Expect("the hand-in is kept under its own quest", Keys(), "q:477:complete:1627")
        world.questID, world.title = 478, "Maps and Runes"
        stub.FireEvent(event)
        Expect("..." .. event .. " does not keep its words under the next quest", Keys(), "q:477:complete:1627")
    end
    stub.ShowPanel("QuestFrameDetailPanel")
    stub.FireEvent("QUEST_DETAIL")
    Expect("...and the next quest's own offer is kept", Keys(), "q:477:complete:1627 q:478:accept:1627")

    HandIn()
    world.questID = 478
    stub.FireEvent("QUEST_COMPLETE")
    Expect("a next quest whose hand-in has the same words is kept", Keys(), "q:477:complete:1627 q:478:complete:1627")

    -- QUEST_COMPLETE can arrive before the client has the new quest's ID.
    Gather:Clear()
    world.questID = 0
    stub.FireEvent("QUEST_COMPLETE")
    world.questID = 477
    stub.FireEvent("QUEST_FINISHED")
    world.questID = 478
    stub.FireEvent("QUEST_DETAIL")
    Expect("a page that opened before its ID was known is kept once it is, not under the next quest", Keys(), "q:0:complete:1627 q:477:complete:1627")

    -- DialogueUI shows its window only after the page's event, with the game's panels hidden.
    local dialoguePage
    local DialogueUIPage = VoiceOver.Utils.DialogueUIPage
    VoiceOver.Utils.DialogueUIPage = function() return dialoguePage end
    Gather:Clear()
    stub.ShowPanel(nil)
    world.questID, world.rewardText = 477, "You pry open the lid again."
    stub.FireEvent("QUEST_COMPLETE")
    dialoguePage = "QUEST_COMPLETE"
    VoiceOver.Contribute:HasGap()
    Expect("a page DialogueUI shows after its event is kept", Keys(), "q:477:complete:1627")
    world.questID = 478
    VoiceOver.Contribute:HasGap()
    Expect("...and not under the next quest", Keys(), "q:477:complete:1627")
    VoiceOver.Utils.DialogueUIPage = DialogueUIPage

    world.npcGUID, world.npcName, world.rewardText = npcGUID, npcName, rewardText
    world.questID, world.title = 9123, "A Rough Start"
    stub.ShowPanel("QuestFrameDetailPanel")
    Gather:Clear()
end

-- Gathering reads no kept line to do it: a store full of speakerless lines costs no more to add to.
do
    local fill = {}
    for n = 1, 400 do
        fill[n] = { key = "q:" .. (5000 + n) .. ":accept:", envelope = Spoken.Contribute:Envelope("quests", { { "quest", "x" } }, "Line " .. n) }
    end
    _G.SpokenContributionsDB.Lines = fill
    local parse, reads = Spoken.Contribute.Parse, 0
    Spoken.Contribute.Parse = function(...) reads = reads + 1; return parse(...) end
    world.questID = 9127
    world.npcGUID, world.npcName = "Creature-0-0-0-0-12345-0", "Deathguard Linnea"
    stub.ShowPanel("QuestFrameDetailPanel")
    stub.FireEvent("QUEST_DETAIL")
    world.npcGUID, world.npcName = nil, nil
    stub.FireEvent("QUEST_FINISHED")
    Spoken.Contribute.Parse = parse
    Expect("a quest line is kept beside them", _G.SpokenContributionsDB.Lines[401].key, "q:9127:accept:12345")
    Expect("...once, the window closing not keeping it again", Gather:Count(), 401)
    Expect("...with no kept line read to do it", reads, 0)
    world.npcGUID, world.npcName, world.questID = "Creature-0-0-0-0-12345-0", "Deathguard Linnea", 9123
end

-- A speakerless copy saying something else stays when its speaker's copy comes in: it is the only
-- record of those words.
do
    Gather:Clear()
    _G.SpokenContributionsDB.Lines = {
        { key = "q:9128:accept:", envelope = Spoken.Contribute:Envelope("quests", { { "quest", "9128" } }, "Other words entirely.") },
    }
    world.questID = 9128
    stub.FireEvent("QUEST_DETAIL")
    Expect("a speakerless copy saying something else stays beside its speaker's", Keys(), "q:9128:accept: q:9128:accept:12345")
end

-- The window's closing copy and the speaker's say the same words whatever line endings the client
-- wrote them with.
do
    Gather:Clear()
    world.questID = 9129
    world.questText = "Kill six of them.\r\nThen come back."
    world.npcGUID, world.npcName = nil, nil
    stub.FireEvent("QUEST_DETAIL")
    Expect("a quest line with no speaker is kept", Keys(), "q:9129:accept:")
    world.npcGUID, world.npcName = "Creature-0-0-0-0-12345-0", "Deathguard Linnea"
    stub.FireEvent("QUEST_DETAIL")
    Expect("...and its speaker's copy takes its place when the words hold carriage returns", Keys(), "q:9129:accept:12345")
    world.questID, world.questText = 9123, "Kill six of them.\nThen come back."
end

-- Copies kept before this was fixed go at login. A speakerless copy saying something else, or
-- with no copy from a speaker beside it, stays: it is the only record of those words.
-- Lines kept by earlier versions are tidied once, so a login that stands for the first one clears the
-- file's mark first.
local function Login()
    _G.SpokenContributionsDB.Tidied = nil
    stub.FireEvent("PLAYER_LOGIN")
end
local function Kept(text)
    return Spoken.Contribute:Envelope("quests", { { "quest", "3117" } }, text)
end
_G.SpokenContributionsDB.Lines = {
    { key = "q:3117:progress:3596", envelope = Kept("You've arrived, $N.") },
    { key = "q:3117:progress:", envelope = Kept("You've arrived, $N.") },
    { key = "q:3117:complete:", envelope = Kept("Well done.") },
    { key = "q:3118:accept:", envelope = Kept("Other words.") },
    { key = "q:3118:accept:77", envelope = Kept("Different words.") },
}
Login()
Expect("login drops a speakerless copy of a line kept with its speaker, and nothing else", Keys(),
    "q:3117:progress:3596 q:3117:complete: q:3118:accept: q:3118:accept:77")
Expect("...and the file says the lines were tidied", Gather:IsTidied(), true)
do
    local parse, reads = Spoken.Contribute.Parse, 0
    Spoken.Contribute.Parse = function(...) reads = reads + 1; return parse(...) end
    _G.SpokenContributionsDB.Lines = {
        { key = "q:3117:progress:3596", envelope = Kept("You've arrived, $N.") },
        { key = "q:3117:progress:", envelope = Kept("You've arrived, $N.") },
    }
    stub.FireEvent("PLAYER_LOGIN")
    Spoken.Contribute.Parse = parse
    Expect("a later login reads no kept line", reads, 0)
    Expect("...and tidies none", Gather:Count(), 2)
end

-- This character's name in lines kept earlier is left where it is: the file is the account's, a
-- line another character kept may hold the same word as a name of its own ("The Light keeps
-- you."), and nothing here knows who kept which.
world.playerName = "Light"
local sum = Spoken.Contribute.Checksum
local function Said(text)
    return Spoken.Contribute:Envelope("quests", { { "npc", "12345 Linnea" } }, text)
end
local kept = {
    { key = "q:3117:accept:3596", envelope = Kept("Welcome, Light. A warrior's road.") },
    { key = "g:12345:" .. sum(nil, "The Light keeps you.") .. ":f", envelope = Said("The Light keeps you.") },
    { key = "g:12345:" .. sum(nil, "LIGHT, stay a while.") .. ":f", envelope = Said("LIGHT, stay a while.") },
}
_G.SpokenContributionsDB.Lines = {}
for i, line in ipairs(kept) do _G.SpokenContributionsDB.Lines[i] = { key = line.key, envelope = line.envelope } end
Login()
local unchanged = Gather:Count() == #kept
for i, line in ipairs(kept) do
    local now = _G.SpokenContributionsDB.Lines[i]
    unchanged = unchanged and now and now.key == line.key and now.envelope == line.envelope
end
Expect("login leaves a kept line holding this character's name as it was, key and words", unchanged, true)

-- A line that does not read back (its checksum is wrong) is left as it is, whatever it holds.
local damaged = Said("Take this."):gsub("npc=12345 Linnea", "npc=Sharingfriend")
_G.SpokenContributionsDB.Lines = { { key = "q:3120:accept:", envelope = damaged } }
Login()
Expect("login leaves an envelope that does not read back as it was", _G.SpokenContributionsDB.Lines[1].envelope, damaged)

-- A quest another player shared was kept with their name as its npc, no id and no kind, and their
-- look as the speaker's. After login the name and the look are gone; an NPC's stay, whatever its
-- name, with an id or a kind, or two words.
local function From(...)
    local fields = { { "quest", "3119" } }
    for _, field in ipairs({ ... }) do fields[#fields + 1] = field end
    return Spoken.Contribute:Envelope("quests", fields, "Take this.")
end
_G.SpokenContributionsDB.Lines = {
    { key = "q:3119:accept:", envelope = From({ "npc", "Sharingfriend" }, { "model", "777" }, { "displays", "1,2" },
        { "sex", "3" }, { "creature", "Humanoid" }, { "title", "A Task" }) },
    { key = "q:3119:progress:", envelope = From({ "npc", "Deathguard Linnea" }, { "sex", "3" }) },
    { key = "q:3119:complete:", envelope = From({ "npc", "Hearthstone" }, { "kind", "item" }) },
    { key = "q:3119:turnin:4242", envelope = From({ "npc", "4242 Linnea" }, { "sex", "3" }) },
    { key = "q:3119:abandon:", envelope = From({ "npc", "4242" }, { "model", "888" }) },
}
Login()
local lines = _G.SpokenContributionsDB.Lines
Expect("login takes another player's name and look out of a quest they shared",
    lines[1].envelope, From({ "npc", "" }, { "title", "A Task" }))
Expect("...and leaves an NPC's, named in two words,", lines[2].envelope, From({ "npc", "Deathguard Linnea" }, { "sex", "3" }))
Expect("...an item's,", lines[3].envelope, From({ "npc", "Hearthstone" }, { "kind", "item" }))
Expect("...and one with its id as it was", lines[4].envelope, From({ "npc", "4242 Linnea" }, { "sex", "3" }))
Expect("...and one with only its id", lines[5].envelope, From({ "npc", "4242" }, { "model", "888" }))
Expect("...every line kept", Gather:Count(), 5)
world.playerName = nil
Gather:Clear()

-------------------------------------------------------------------- the first click
Gather:Clear()
Gather:SetEnabled(false)
stub.ShowPanel("QuestFrameDetailPanel")
VoiceOver.Contribute:Show()
local box = Spoken.ContributeBox
Expect("the first click offers a choice instead of a link", box.justThis:IsShown(), true)
Expect("...between this line and gathering", box.gather:IsShown(), true)
Expect("...explaining both", box.body:GetText(), SpokenEnv.L.CONTRIBUTE_INTRO)
Expect("...with no payload to copy yet", box.scroll:IsShown(), false)

box.justThis:Click()
Expect("choosing one line shows the link", box.editBox:GetText():match("^https://spoken%.quest/contribute#e1=") ~= nil, true)
Expect("...and hides the choice", box.gather:IsShown(), false)
Expect("...without turning gathering on", Gather:IsEnabled(), false)

VoiceOver.Contribute:Show()
Expect("the choice is offered once, not on every click", box.gather:IsShown(), false)

_G.SpokenContributionsDB.Introduced = false
VoiceOver.Contribute:Show()
box.gather:Click()
Expect("choosing to gather turns gathering on", Gather:IsEnabled(), true)
Expect("...keeps the line that was clicked", Gather:Count(), 1)
Expect("...and says how to send the file",
    box.body:GetText():match("SavedVariables\\SpokenContributions%.lua") ~= nil, true)
Expect("...counting what is kept", box.body:GetText():match("1 line") ~= nil, true)

--------------------------------------------------------------------------- readables
local SpokenReadables = {}
for _, file in ipairs({ "Locale/enUS", "Checksum", "Core", "Language", "Reader", "Audio", "Contribute" }) do
    assert(loadfile(READABLES .. file .. ".lua"))("Spoken_Readables", SpokenReadables)
end
SpokenReadables:InitDB()
dofile(READABLES .. "Data/Books.lua")

Gather:Clear()
local UNKNOWN = "A page no corpus has ever held.\n\nWritten for this test alone."
stub.ShowPage({ title = "Ledger of Nothing", number = 2, text = UNKNOWN })
Expect("an unknown page is gathered", SpokenReadables:GatherContribution(), true)
Expect("...keyed on its checksum", _G.SpokenContributionsDB.Lines[1].key, "b:" .. SpokenReadables:ChecksumOf(UNKNOWN))
SpokenReadables:GatherContribution()
Expect("...once", Gather:Count(), 1)

stub.ShowPage({ title = "A letter", number = 1, text = "Private words.", creator = "Somebody" })
Expect("mail is never gathered", SpokenReadables:GatherContribution(), false)

Gather:SetEnabled(false)
stub.ShowPage({ title = "Another", number = 1, text = "Another unknown page, for the switch." })
Expect("nothing is gathered once the player opts out", SpokenReadables:GatherContribution(), false)

os.exit(Failures() == 0 and 0 or 1)

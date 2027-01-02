-- A voice pack's own quests in Azeroth's Compendium (SpokenPackContent, docs/contributors/CONTENT-PACKS.md):
-- a quest only a pack in the Text Language has is listed, titled and worded as the pack has it; one
-- from a pack in another language is not. A client's own words are shown only where they are in
-- the Text Language. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local Expect, Failures = H.Expecter(print)
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local SPOKEN = here .. "/../../addons/Spoken/"

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
stub.world.questID = 0; stub.ShowPanel(nil)

local MAPS = { [947] = { "Azeroth" }, [1415] = { "Eastern Kingdoms", 947 }, [1429] = { "Elwynn Forest", 1415 } }
_G.C_Map.GetMapInfo = function(id)
    local map = MAPS[id]
    return { mapType = 3, name = map and map[1] or ("Map " .. id), parentMapID = map and map[2] or nil }
end
_G.C_Texture = { GetAtlasInfo = function() return nil end }
_G.UISpecialFrames = _G.UISpecialFrames or {}
H.StubCompendiumFrames()
_G.UnitRace = function() return "Human", "Human", 1 end
_G.UnitClass = function() return "Mage", "MAGE", 8 end
_G.GetQuestsCompleted = function() return {} end

local KOBOLDS, REPORT, BERICHT, LATE = 7, 98001, 98002, 98003

local function Entry(addon, language, id, title, words)
    return { addon = addon, language = language, section = "quests",
        data = { quests = { [id] = { title, zones = { 1429 } } }, text = { [id] = { accept = words } } } }
end

-- Spoken and Spoken Quests loaded afresh on a client in `locale`, reading `text` (nil for Auto),
-- with the voice packs' content already registered, as packs the game loaded first.
local function Load(locale, text, entries)
    stub.SetLocale(locale)
    _G.SpokenPackContent = entries
    local VO = stub.LoadQuests(QUESTS, SPOKEN)
    H.ReadText(text)
    for _, file in ipairs({ "Data/Compendium", "Data/QuestText", "UI/QuestsTab" }) do
        assert(loadfile(QUESTS .. file .. ".lua"))("Spoken_Quests", {})
    end
    VO.Addon:OnInitialize()
    VO.QuestsTab:Setup()
    VO.Addon.db.global.Compendium = { FoundOnly = false, UnlockUnfound = true }
    return VO
end

---------------------------------------------------------------- a pack's quests, in the Text Language
local VO = Load("esMX", nil, {
    Entry("SpokenQuestsAudioAlliance_esMX", "esMX", REPORT, "Informe de Gretchen", "Hola, $N."),
    Entry("SpokenQuestsAudioAlliance_deDE", "deDE", BERICHT, "Gretchens Bericht", "Hallo, $N."),
})
local Tab = VO.QuestsTab
Expect("a quest only a pack in the Text Language has is listed", Tab:Lists(REPORT), true)
Expect("...by the pack's title", Tab:Title(REPORT), "Informe de Gretchen")
Expect("...and has words, the pack's", Tab:HasWords(REPORT), true)
Expect("a quest only a pack in another language has is not listed", Tab:Lists(BERICHT), false)
Expect("...nor worded", Tab:HasWords(BERICHT), false)
Expect("the addon's own quests are listed still", Tab:Lists(KOBOLDS), true)

-- A pack the game loads after the list was built: Spoken takes its content as it loads.
table.insert(SpokenPackContent, Entry("SpokenQuestsAudioShared_esMX", "esMX", LATE, "Llegó tarde",
    "_ancient_ [quietly] Hola, $N. _dryad_ Ven."))
stub.FireEvent("ADDON_LOADED", "SpokenQuestsAudioShared_esMX")
Expect("a pack loaded after the list was built has its quest listed", Tab:Lists(LATE), true)
Tab:Open(LATE)
Expect("a pack's own quest shows just the dialogue", Tab.panel.page.body.lastParts[1].text,
    "Hola, " .. UnitName("player") .. ". Ven.")

---------------------------------------------------------------- a pack's words on an English client
-- Spanish chosen on an English client: the pack's Spanish words are no English the window could have
-- changed from.
VO = Load("enUS", "esMX", { Entry("SpokenQuestsAudioAlliance_esMX", "esMX", REPORT, "Informe de Gretchen", "Hola, $N.") })
Expect("Spanish chosen on an English client, the Spanish pack's quest is listed", VO.QuestsTab:Lists(REPORT), true)
Expect("...and its Spanish words are not taken for English changed on screen",
    VO.DataModules:IsTextKnown({ event = VO.Enums.SoundEvent.QuestAccept, questID = REPORT, text = "Hello there." }), nil)

---------------------------------------------------------------- the client's words, read in another language
-- English chosen on a German client: what the German windows showed is German, which the player
-- does not read.
VO = Load("deDE", "enUS", nil)
VO.Addon.db.global.CompendiumText = { deDE = { [KOBOLDS] = { title = "Koboldlager säubern",
    accept = { text = "Eure erste Aufgabe.", sex = 2 } } } }
Expect("English chosen on a German client, a quest's German title from its window is not shown",
    VO.QuestsTab:Title(KOBOLDS), "Kobold Camp Cleanup")
VO = Load("deDE", nil, nil)
VO.Addon.db.global.CompendiumText = { deDE = { [KOBOLDS] = { title = "Koboldlager säubern" } } }
Expect("...but on Auto it is", VO.QuestsTab:Title(KOBOLDS), "Koboldlager säubern")

_G.SpokenPackContent = nil
if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll quests pack content tests passed")

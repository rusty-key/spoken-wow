-- A voice pack's own readables (SpokenPackContent): a book contributed in one language is listed
-- in the Compendium where that language is the Text Language, and nowhere else; a pack's structure
-- places pages only in the client's or the Text Language; and captions keep to the Text Language, then the
-- data's English, never the clip's. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local Expect, Failures = H.Expecter(print)
local READABLES = here .. "/../../addons/Spoken_Readables/"
local SPOKEN = here .. "/../../addons/Spoken/"

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
-- A Mexican Spanish client on Auto: Spanish is the client's language and the Text Language.
stub.SetLocale("esMX")
_G.C_Map.GetMapInfo = function(id) return { mapType = 3, name = "Map " .. id } end
_G.C_Texture = { GetAtlasInfo = stub.ListAtlas }
_G.UISpecialFrames = _G.UISpecialFrames or {}
H.StubCompendiumFrames()
_G.SPELLBOOK_FONT_COLOR = { GetRGB = function() return 0.2, 0.09, 0 end }

local env = stub.LoadSpoken(SPOKEN)
env.Addon:Enable()

local CRATES = 15
_G.SpokenReadablesData = { version = 1, index = {}, loose = {},
    pages = { [CRATES] = { book = CRATES, number = 1, text = "Three crates." } },
    books = { [CRATES] = { title = "Crate List", pages = { CRATES } } },
    owners = { item = {}, object = {} } }
_G.SpokenReadablesBookInfo = { version = 1, books = { [CRATES] = { kind = "carried", type = "note", zones = { 1429 } } } }

-- Mountaineer Gretchen's Report, contributed in Spanish alone, and a German letter: each pack's
-- content as lookup.mjs writes it.
local REPORT, REPORT_1, REPORT_2 = "nfc676562-fb40-4845-8cbe-6ddd8269c620", "n1c5a37a2-0000-4000-8000-000000000001",
    "n3eee442c-0000-4000-8000-000000000002"
local BRIEF, BRIEF_1 = "nd0000000-0000-4000-8000-00000000000d", "nd0000001-0000-4000-8000-00000000000d"
local REPORT_ITEM = 990001
_G.SpokenPackContent = {
    { addon = "SpokenReadablesAudio_esMX", language = "esMX", section = "readables", data = {
        pages = { [REPORT_1] = { book = REPORT, number = 1, text = "Informe sobre los wendigos." },
            [REPORT_2] = { book = REPORT, number = 2, text = "Más recursos, $N." } },
        books = { [REPORT] = { title = "Informe del montaraz Gretchen", pages = { REPORT_1, REPORT_2 } } },
        owners = { item = { [REPORT_ITEM] = REPORT }, object = {} },
        places = { [REPORT] = { type = "scroll" } },
    } },
    { addon = "SpokenReadablesAudio_deDE", language = "deDE", section = "readables", data = {
        pages = { [BRIEF_1] = { book = BRIEF, number = 1, text = "Ein Brief." } },
        books = { [BRIEF] = { title = "Brief", pages = { BRIEF_1 } } },
        places = { [BRIEF] = { type = "letter" } },
    } },
}

_G.SpokenReadablesSettings, _G.SpokenReadablesCharacter = nil, nil
local B = {}
for _, file in ipairs({ "Locale/enUS", "Checksum", "Core", "Language", "Reader", "Audio", "Playlist",
    "UI/Readables", "Events", "Commands" }) do
    assert(loadfile(READABLES .. file .. ".lua"))("Spoken_Readables", B)
end
stub.FireEvent("ADDON_LOADED", "Spoken_Readables")
SpokenReadablesSettings.compendiumFoundOnly = false
SpokenReadablesSettings.unlockUnfound = true
B:SetupSource()
B:SetupReadables()
local L = B.L
local panel

---------------------------------------------------------------- the Compendium
B:ShowReadables(REPORT)
panel = B.readables
Expect("a book only a pack in the Text Language has is in the Compendium", B:CompendiumHas(REPORT), true)
Expect("...under its title", panel.page.title.text, "Informe del montaraz Gretchen")
Expect("...where its origin is not known, as the pack places it", panel.page.sub.text.text, L.GROUP_UNKNOWN)
Expect("...with its words", panel.page.body.text.text, "Informe sobre los wendigos.\n\nMás recursos, " .. UnitName("player") .. ".")
Expect("a book only a pack in another language has is not", B:CompendiumHas(BRIEF), false)
Expect("...nor in the data", SpokenReadablesData.books[BRIEF], nil)

-- A pack that loads after the Compendium was first opened: its books are listed the next time it is.
local LATE, LATE_1, LATE_ITEM = "ne0000000-0000-4000-8000-00000000000e", "ne0000001-0000-4000-8000-00000000000e", 990003
Expect("an item no book is read from has none", B:ItemForBook(LATE), nil)
table.insert(SpokenPackContent, { addon = "SpokenCommunity_Readables_esMX", language = "esMX", section = "readables",
    data = { pages = { [LATE_1] = { book = LATE, number = 1, text = "Llegó tarde." } },
        books = { [LATE] = { title = "Nota tardía", pages = { LATE_1 } } },
        owners = { item = { [LATE_ITEM] = LATE } },
        places = { [LATE] = { kind = "carried", type = "note", zones = { 1429 } } } } })
stub.FireEvent("ADDON_LOADED", "SpokenCommunity_Readables_esMX")
Expect("a pack that loads later gives its book the item it is read from", B:ItemForBook(LATE), LATE_ITEM)
B:ShowReadables(LATE)
Expect("a pack's book that arrives after the Compendium was built is listed", B:CompendiumHas(LATE), true)
Expect("...where the pack places it", panel.page.title.text .. " | " .. panel.page.sub.text.text,
    "Nota tardía | " .. L.READABLES_IN_FMT:format("Map 1429"))

---------------------------------------------------------------- found by carrying it
_G.NUM_BAG_SLOTS = 0
_G.C_Container = {
    GetContainerNumSlots = function() return 1 end,
    GetContainerItemID = function() return REPORT_ITEM end,
}
B:FindCarriedReadables()
Expect("carrying the item a pack's book is read from finds it", B:IsBookFound(REPORT), true)
_G.C_Container = nil

---------------------------------------------------------------- captions
local function Caption(pageId, clipLanguage, clipText)
    local text, shown = B:CaptionText(pageId, clipLanguage, clipText)
    return tostring(text) .. " | " .. tostring(shown)
end
Expect("a page a pack added is captioned in its words, which are the Text Language's",
    Caption(REPORT_1, "esMX", nil), "Informe sobre los wendigos. | esMX")
Expect("...its tokens filled in for this character, under another language's voice",
    Caption(REPORT_2, "frFR", "Plus de ressources."), "Más recursos, " .. UnitName("player") .. ". | esMX")
Expect("a page the Text Language has no words for is captioned in English, not the clip's German",
    Caption(CRATES, "deDE", "Drei Kisten."), "Three crates. | enUS")

---------------------------------------------------------------- a pack's own pages, recognised
-- The legacy tables a pack's page index places its extra pages by: read from a pack in the client's
-- or the Text Language only.
local SPANISH_PAGE, GERMAN_PAGE = "nf0000001-0000-4000-8000-00000000000f", "nf0000002-0000-4000-8000-00000000000f"
_G.SpokenReadablesAudioPacks = {
    SpokenReadablesAudio_esMX = { version = 1, addon = "SpokenReadablesAudio_esMX", language = "esMX", pages = {},
        places = { [SPANISH_PAGE] = { book = "nfs", number = 1 } }, books = { nfs = { pages = { SPANISH_PAGE } } } },
    SpokenReadablesAudio_deDE = { version = 1, addon = "SpokenReadablesAudio_deDE", language = "deDE", pages = {},
        places = { [GERMAN_PAGE] = { book = CRATES, number = 2 } }, books = { [CRATES] = { pages = { GERMAN_PAGE } } } },
}
Expect("a pack in the client's language places a page only it has", B:PlaceOf(SPANISH_PAGE), "nfs")
Expect("...and reads it from its book", B:BookById("nfs") and B:BookById("nfs").pages[1], SPANISH_PAGE)
Expect("a pack in another language places nothing", B:PlaceOf(GERMAN_PAGE), nil)
Expect("...nor adds a page to a book", #B:BookById(CRATES).pages, 1)
local asked = 0
local packLanguage = B.PackLanguage
B.PackLanguage = function(self, pack) asked = asked + 1; return packLanguage(self, pack) end
B:PlaceOf(GERMAN_PAGE)
asked = 0
B:PlaceOf(GERMAN_PAGE)
B:BookById(CRATES)
Expect("the packs a page is placed from are kept while they and the languages are the same", asked, 0)
B.PackLanguage = packLanguage
H.ReadText("deDE")
Expect("a pack in the Text Language places a page only it has, on a client in another", B:PlaceOf(GERMAN_PAGE), CRATES)
Expect("...and adds it to its book", #B:BookById(CRATES).pages, 2)
H.ReadText(nil)

---------------------------------------------------------------- an addon with no places or owners
-- Spoken refuses a kind the module has no table for, so the module makes one.
env = stub.LoadSpoken(SPOKEN)
env.Addon:Enable()
_G.SpokenReadablesData = { version = 1, index = {}, loose = {}, pages = {}, books = {} }
_G.SpokenReadablesBookInfo = nil
_G.SpokenPackContent = { { addon = "SpokenReadablesAudio_esMX", language = "esMX", section = "readables", data = {
    books = { [REPORT] = { title = "Informe del montaraz Gretchen", pages = { REPORT_1 } } },
    owners = { item = { [REPORT_ITEM] = REPORT } },
    places = { [REPORT] = { type = "scroll" } },
} } }
local bare = {}
for _, file in ipairs({ "Locale/enUS", "Checksum", "Core", "Language", "Reader", "Audio", "Events" }) do
    assert(loadfile(READABLES .. file .. ".lua"))("Spoken_Readables", bare)
end
stub.FireEvent("ADDON_LOADED", "Spoken_Readables")
Expect("a pack's places reach an addon that had none", SpokenReadablesBookInfo and SpokenReadablesBookInfo.books[REPORT]
    and SpokenReadablesBookInfo.books[REPORT].type, "scroll")
Expect("...and its owners", SpokenReadablesData.owners and SpokenReadablesData.owners.item[REPORT_ITEM], REPORT)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll readables pack content tests passed")

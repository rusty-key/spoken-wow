-- Pages the site merged into another (Books.lua's `merged`): the progress, voice packs and text packs
-- a player already has name the old id, and must reach the page as it is now. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local Expect, Failures = H.Expecter(print)
local READABLES = here .. "/../../addons/Spoken_Readables/"
local SPOKEN = here .. "/../../addons/Spoken/"

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
stub.SetLocale("deDE")
local env = stub.LoadSpoken(SPOKEN)
env.Addon:Enable()

local LETTER, OLD_LETTER, OLD_LETTER_2, OLD_BOOK = 2432, "n0000000a", "n0000000b", "nb000000a"
local NEW_WORDS, OLD_WORDS = "A letter in code, set right.", "A letter in cod."
_G.SpokenReadablesData = { version = 1, index = {}, loose = {},
    pages = { [LETTER] = { book = LETTER, number = 1, text = NEW_WORDS } },
    books = { [LETTER] = { title = "Encrypted Letter", pages = { LETTER } } },
    owners = { item = {}, object = {} },
    merged = { pages = { [OLD_LETTER] = LETTER, [OLD_LETTER_2] = LETTER }, books = { [OLD_BOOK] = LETTER } } }
_G.SpokenReadablesBookInfo = { version = 1, books = { [LETTER] = { type = "letter" } } }
_G.SpokenReadablesSettings = nil
_G.SpokenReadablesCharacter = { read = { [OLD_BOOK] = true }, found = { [OLD_BOOK] = true, [7] = true } }

-- What a German pack built before the merge added: its own copy of the letter.
_G.SpokenPackContent = { { addon = "Old_deDE", language = "deDE", section = "readables", data = {
    pages = { [OLD_LETTER] = { book = OLD_BOOK, number = 1, text = "Ein Brief." } },
    books = { [OLD_BOOK] = { title = "Brief", pages = { OLD_LETTER } } },
    owners = { item = { [9555] = OLD_BOOK } },
    places = { [OLD_BOOK] = { type = "letter" } },
} } }

local B = {}
for _, file in ipairs({ "Locale/enUS", "Checksum", "Core", "Language", "Opener", "Reader", "Audio", "Playlist", "Events" }) do
    assert(loadfile(READABLES .. file .. ".lua"))("Spoken_Readables", B)
end
stub.FireEvent("ADDON_LOADED", "Spoken_Readables")
B:SetupSource()

Expect("a book found before the merge is found as the one it is part of", B:IsBookFound(LETTER), true)
Expect("...and read", B:HasReadBook(LETTER), true)
Expect("...the old id leaving the saved progress", SpokenReadablesCharacter.found[OLD_BOOK], nil)
Expect("...and the rest staying", SpokenReadablesCharacter.found[7], true)

Expect("a pack's own copy of a merged book is not listed", SpokenReadablesData.books[OLD_BOOK], nil)
Expect("...nor its page", SpokenReadablesData.pages[OLD_LETTER], nil)
Expect("...nor its place", SpokenReadablesBookInfo.books[OLD_BOOK], nil)
Expect("...and its item opens the book it is part of", SpokenReadablesData.owners.item[9555], LETTER)

local sum = B:ChecksumOf(OLD_WORDS)
local function Pack(pages)
    return { version = 1, format = "ogg", language = "deDE", pages = pages,
        extraIndex = { ["Alter Brief"] = { [1] = { [sum] = OLD_LETTER } } }, extraLoose = { [sum] = OLD_LETTER },
        places = { [OLD_LETTER] = { book = OLD_BOOK, number = 1 } }, books = { [OLD_BOOK] = { pages = { OLD_LETTER } } } }
end

_G.SpokenReadablesAudioPacks = { Old = Pack({ [OLD_LETTER_2] = { file = "second", len = 5 }, [OLD_LETTER] = { file = "first", len = 5 } }) }
Expect("a pack with the clip only under old ids has the page's voice", B:HasAudio(LETTER), true)
Expect("...the lowest id's, every session", B:ClipFor(LETTER).path:match("[^\\]+$"), "first.ogg")
Expect("...under the page's own key", B:ClipFor(LETTER).key, "b:" .. LETTER)
stub.ShowPage({ title = "Alter Brief", number = 1, text = OLD_WORDS })
Expect("the old words on screen are the page as it is now", B:PageOnScreen(), LETTER)
Expect("...which is one page long", #B:BookOf(LETTER).pages, 1)
Expect("...and its title is the pack's", B:PackTitleOf(LETTER, "deDE"), "Alter Brief")

_G.SpokenReadablesAudioPacks = { Both = Pack({ [OLD_LETTER] = { file = "old", len = 5 }, [LETTER] = { file = "new", len = 5 } }) }
Expect("a pack with both plays the page's own clip", B:ClipFor(LETTER).path:match("[^\\]+$"), "new.ogg")

local words = { [OLD_LETTER] = { "Alte Worte.", true } }
Spoken.TextIn = function(_, _, _, kind, id)
    local entry = kind == "pages" and words[id]
    if entry then return entry[1], entry[2] end
end
Expect("words shipped under an old id are the page's", (B:TextPackPage(LETTER, "deDE")), "Alte Worte.")
words[LETTER], words[OLD_LETTER_2] = { "Neue Worte.", true }, { "Paketworte.", false }
Expect("...after the page's own", (B:TextPackPage(LETTER, "deDE")), "Paketworte.")
words[OLD_LETTER_2] = nil
Expect("...and a text pack's come before Spoken's", (B:TextPackPage(LETTER, "deDE")), "Neue Worte.")

SpokenReadablesData.merged = nil
Expect("data with no merges renames nothing", next(B:MergedIds("pages")), nil)

os.exit(Failures() == 0 and 0 or 1)

-- The language axis of the Readables addon: which pack reads a page, which index finds it, and
-- where a report goes. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local READABLES = here .. "/../../addons/Spoken_Readables/"
local Expect, Failures = H.Expecter(print)

local PAGE, ONLY_ENGLISH = 15, 16

--- Load the addon on a client in `locale`, with the given packs installed.
local function Install(packs, locale, alone)
    -- Spoken's saved settings hold the module's, so they start empty with it.
    _G.Spoken, _G.SpokenEnv, _G.SpokenSettings = nil, nil, nil
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers()
    stub.SetLocale(locale or "enUS")
    _G.SpokenReadablesSettings = nil
    _G.SpokenReadablesAudioPacks = {}
    for _, pack in ipairs(packs) do
        _G.SpokenReadablesAudioPacks[pack.addon] = { version = 1, addon = pack.addon,
            language = pack.language, pages = pack.pages, index = pack.index, loose = pack.loose,
            extraIndex = pack.extraIndex, extraLoose = pack.extraLoose, places = pack.places,
            books = pack.books }
    end
    -- Spoken's registry is loaded first, as it is in the game: Language.lua reads the built-in
    -- list from it when it loads. `alone` is a hand install without it.
    if not alone then stub.LoadSpoken(here .. "/../../addons/Spoken/") end
    _G.SpokenReadablesData = {
        version = 1,
        index = { ["Registry"] = { [1] = {} } },
        loose = {},
        pages = { [PAGE] = { book = 1, number = 1, text = "English first page." },
            [ONLY_ENGLISH] = { book = 1, number = 2, text = "English second page." } },
        books = { [1] = { title = "Registry", pages = { PAGE, ONLY_ENGLISH } } },
    }
    local B = {}
    for _, file in ipairs({ "Locale/enUS", "Checksum", "Core", "Language", "Reader", "Audio" }) do
        assert(loadfile(READABLES .. file .. ".lua"))("Spoken_Readables", B)
    end
    B:InitDB()
    return B
end

local ENGLISH = { addon = "SpokenReadablesAudio", pages = {
    [PAGE] = { file = "15", len = 2 }, [ONLY_ENGLISH] = { file = "16", len = 2 } } }
local GERMAN = { addon = "SpokenReadablesAudio_deDE", language = "deDE", pages = {
    [PAGE] = { file = "15", len = 2 } } }

---------------------------------------------------------------- A. the install that exists today
local B = Install({ ENGLISH })
local clip = B:ClipFor(PAGE)
Expect("A. an English pack declaring nothing reads on an English client",
    clip and clip.path, [[Interface\AddOns\SpokenReadablesAudio\Sounds\15.mp3]])
Expect("A. ...as English", clip and clip.language, "enUS")
B = Install({ ENGLISH }, "deDE")
Expect("A. a German client with only English packs still hears English",
    B:ClipFor(PAGE) and B:ClipFor(PAGE).language, "enUS")

---------------------------------------------------------------- B. the voice language, then the fallback
B = Install({ ENGLISH, GERMAN }, "deDE")
Expect("B. a German client hears the German pack", B:ClipFor(PAGE).path,
    [[Interface\AddOns\SpokenReadablesAudio_deDE\Sounds\15.mp3]])
Expect("B. a page the German pack lacks falls back to English", B:ClipFor(ONLY_ENGLISH).language, "enUS")
SpokenReadablesSettings.fallbackLanguage = "none"
Expect("B. ...and is silent with no fallback", B:ClipFor(ONLY_ENGLISH), nil)

B = Install({ ENGLISH, GERMAN }, "enUS")
Expect("B. an English client hears English", B:ClipFor(PAGE).language, "enUS")
SpokenReadablesSettings.voiceLanguage = "deDE"
Expect("B. ...unless it chose German", B:ClipFor(PAGE).language, "deDE")

---------------------------------------------------------------- C. the language the packs speak
B = Install({ ENGLISH }, "deDE")
Expect("C. a German client with only English packs hears English", B:GetPackLanguage(), "enUS")
B = Install({ ENGLISH, GERMAN }, "deDE")
Expect("C. ...and German once a German pack is installed", B:GetPackLanguage(), "deDE")

---------------------------------------------------------------- D. the page on screen, in the client's words
local GERMAN_TEXT = "Das Register der Stadt Hillsbrad."
local GERMAN_INDEX = { ["Stadtregister"] = { [1] = { [B:ChecksumOf(GERMAN_TEXT)] = PAGE } } }
local INDEXED = { addon = "SpokenReadablesAudio_deDE", language = "deDE", pages = GERMAN.pages,
    index = GERMAN_INDEX, loose = {} }
B = Install({ ENGLISH }, "deDE")
stub.ShowPage({ title = "Stadtregister", number = 1, text = GERMAN_TEXT })
Expect("D. without a German pack a German page is not recognised", B:PageOnScreen(), nil)
B = Install({ ENGLISH, INDEXED }, "deDE")
Expect("D. before it is opened, a German page the pack has no words for is captioned and titled in English",
    B:ClipFor(PAGE).present.label, "Registry")
B = Install({ ENGLISH, { addon = "SpokenReadablesAudio_deDE", language = "deDE", pages = GERMAN.pages } }, "deDE")
Expect("D. ...and as the corpus is where the pack has no index", B:ClipFor(PAGE).present.label, "Registry")
B = Install({ ENGLISH, INDEXED }, "deDE")
stub.ShowPage({ title = "Stadtregister", number = 1, text = GERMAN_TEXT })
Expect("D. with one, it is found by the German title and words", B:PageOnScreen(), PAGE)
Expect("D. ...and then titled as the client shows it", B:ClipFor(PAGE).present.label, "Stadtregister")
Expect("D. ...while its English fallback page keeps the English title",
    B:ClipFor(ONLY_ENGLISH).present.label, "Registry")
Expect("D. older translated packs can caption the page opened in the client",
    B:ClipFor(PAGE).present.transcript, GERMAN_TEXT)
Expect("D. a fallback page uses English captions rather than the open German page",
    B:ClipFor(ONLY_ENGLISH).present.transcript, "English second page.")
-- The client showed that page this session, but the German pack has no recording of it: the clip is
-- English, and its words are the client's, as they are for any recording on this client.
B:RememberPageText(ONLY_ENGLISH, "deDE", "Die zweite Seite.")
Expect("D. ...but not where the client showed that page: the Text Language's words, over the fallback clip",
    B:ClipFor(ONLY_ENGLISH).present.transcript, "Die zweite Seite.")
Expect("D. ...which is still the English recording", B:ClipFor(ONLY_ENGLISH).language, "enUS")
SpokenReadablesSettings.voiceLanguage = "jaJP"
Expect("D. ...the same words whichever voice the fallback stands in for",
    B:ClipFor(ONLY_ENGLISH).present.transcript, "Die zweite Seite.")
Expect("D. ...and the same for the page the German pack records",
    B:ClipFor(PAGE).present.transcript, GERMAN_TEXT)
SpokenReadablesSettings.voiceLanguage = nil
local listed = B:GetAudioPacks()
Expect("D. the pack list is built once while the packs are the same", B:GetAudioPacks() == listed, true)
SpokenReadablesAudioPacks.SpokenReadablesAudio_fr = { version = 1, language = "frFR", pages = {} }
Expect("D. ...and again once a pack is added", #B:GetAudioPacks(), #listed + 1)
SpokenReadablesAudioPacks.SpokenReadablesAudio_fr = nil
Expect("D. ...and once it is removed", #B:GetAudioPacks(), #listed)
local replaced = { version = 1, addon = "SpokenReadablesAudio_deDE", language = "deDE", pages = GERMAN.pages }
SpokenReadablesAudioPacks.SpokenReadablesAudio_deDE = replaced
local after = B:GetAudioPacks()
local found = false
for _, pack in ipairs(after) do found = found or pack == replaced end
Expect("D. ...and once a pack is replaced by another of the same name", found, true)
SpokenReadablesAudioPacks.SpokenReadablesAudio_deDE = INDEXED
SpokenReadablesSettings.voiceLanguage = "enUS"
Expect("D. an English voice on a German client keeps the German words the client showed",
    B:ClipFor(PAGE).present.transcript, GERMAN_TEXT)
Expect("D. ...under the title the client showed", B:ClipFor(PAGE).present.label, "Stadtregister")
B = Install({ ENGLISH, INDEXED }, "enUS")
stub.ShowPage({ title = "Stadtregister", number = 1, text = GERMAN_TEXT })
Expect("D. ...and only on a German client", B:PageOnScreen(), nil)
B = Install({ ENGLISH, { addon = "SpokenReadablesAudio_deDE", language = "deDE", pages = GERMAN.pages,
    index = {}, loose = { [B:ChecksumOf(GERMAN_TEXT)] = PAGE } } }, "deDE")
stub.ShowPage({ title = "Ein anderer Titel", number = 1, text = GERMAN_TEXT })
Expect("D. a German checksum no other page shares is found under any title", B:PageOnScreen(), PAGE)
B = Install({ ENGLISH, { addon = "SpokenReadablesAudio_frFR", language = "frFR", pages = GERMAN.pages,
    index = GERMAN_INDEX, loose = {} } }, "deDE")
stub.ShowPage({ title = "Stadtregister", number = 1, text = GERMAN_TEXT })
Expect("D. a pack in another language is not asked", B:PageOnScreen(), nil)

---------------------------------------------------------------- E. reports
B = Install({ ENGLISH, GERMAN }, "deDE")
Expect("E. a page the Text Language has no words for is captioned in English, the data's own, under German audio",
    B:ClipFor(PAGE).present.transcript, "English first page.")
SpokenReadablesAudioPacks.SpokenReadablesAudio_deDE.pages = { [PAGE] = {
    file = "15", len = 2, text = "Gespeicherte deutsche Seite." } }
Expect("E. new packs provide captions before a page is opened",
    B:ClipFor(PAGE).present.transcript, "Gespeicherte deutsche Seite.")
SpokenReadablesSettings.voiceLanguage = "enUS"
Expect("E. ...and the German pack's words caption the English voice on a German client",
    tostring(B:ClipFor(PAGE).language) .. " " .. tostring(B:ClipFor(PAGE).present.transcript),
    "enUS Gespeicherte deutsche Seite.")
B = Install({ ENGLISH, GERMAN }, "enUS")
SpokenReadablesAudioPacks.SpokenReadablesAudio_deDE.pages = { [PAGE] = {
    file = "15", len = 2, text = "Gespeicherte deutsche Seite." } }
SpokenReadablesSettings.voiceLanguage = "deDE"
Expect("E. a German voice on an English client is captioned in English, the Text Language",
    B:ClipFor(PAGE).present.transcript, "English first page.")
SpokenReadablesData.pages[PAGE].text = nil
Expect("E. ...and not in the clip's German where English has no words for the page either",
    B:ClipFor(PAGE).present.transcript, nil)
-- Two packs in one language, the chosen clip's with no words: the first that has them gives them.
local TWO = Install({ { addon = "SpokenReadablesAudio_a", pages = { [PAGE] = { file = "15", len = 2 } } },
    { addon = "SpokenReadablesAudio_b", pages = { [PAGE] = { file = "15", len = 2, text = "Words of pack b." } } } })
Expect("E. the first pack of a language that has a page's words gives them",
    TWO:ClipFor(PAGE).present.transcript, "Words of pack b.")
B = Install({ ENGLISH }, "enUS", true)
Expect("E. with no Spoken there is nothing to report to", B:ReportURL(PAGE), nil)
-- The address is Spoken's to build (Spoken:ReportURL); this suite loads Readables alone.
stub.LoadSpoken(here .. "/../../addons/Spoken/")
Expect("E. an English report keeps its address", B:ReportURL(PAGE, "enUS"),
    "https://spoken.quest/readables/r/15")
Expect("E. ...as does one with no language", B:ReportURL(PAGE), "https://spoken.quest/readables/r/15")
Expect("E. a German report goes to the German page", B:ReportURL(PAGE, "deDE"),
    "https://spoken.quest/deDE/readables/r/15")
_G.Spoken, _G.SpokenEnv = nil, nil

---------------------------------------------------------------- F. a language no client runs in
-- Japanese has no index of its own: the page is found by the English client's and read from
-- the Japanese pack. Its captions are in the Text Language, English on an English client: Japanese
-- is read in Japanese by choosing it as the Text Language.
local JAPANESE = { addon = "SpokenReadablesAudio_jaJP", language = "jaJP", pages = {
    [PAGE] = { file = "15", len = 2, text = "Saisho no peji." } } }
B = Install({ ENGLISH, JAPANESE }, "enUS")
Expect("F. on Auto an English client hears English", B:GetVoiceLanguage(), "enUS")
SpokenReadablesSettings.voiceLanguage = "jaJP"
SpokenReadablesData.index["Registry"][1][B:ChecksumOf("English first page.")] = PAGE
stub.ShowPage({ title = "Registry", number = 1, text = "English first page." })
Expect("F. the English index finds the page", B:PageOnScreen(), PAGE)
Expect("F. ...and the Japanese pack reads it", B:ClipFor(PAGE).language, "jaJP")
Expect("F. ...captioned in English, the Text Language, not the clip's Japanese",
    B:ClipFor(PAGE).present.transcript, "English first page.")
JAPANESE.pages[PAGE].text = nil
B = Install({ ENGLISH, JAPANESE }, "enUS")
SpokenReadablesSettings.voiceLanguage = "jaJP"
Expect("F. ...and in English where the Japanese pack has no words for the page",
    B:ClipFor(PAGE).present.transcript, "English first page.")
B = Install({ ENGLISH, JAPANESE }, "jaJP")
Expect("F. a client claiming Japanese is not taken at its word", B:GetClientLanguage(), "enUS")
Expect("F. Japanese is not a client language", B:IsClientLanguage("jaJP"), false)

---------------------------------------------------------------- F1. the pack list
-- A pack registered before it is in this version's format is listed once it is.
B = Install({ ENGLISH })
local late = { addon = "SpokenReadablesAudio_late", pages = {} }
_G.SpokenReadablesAudioPacks.SpokenReadablesAudio_late = late
Expect("F1. a pack in no version's format is not listed", #B:GetAudioPacks(), 1)
late.version = 1
Expect("F1. ...and is once it is in this one's", #B:GetAudioPacks(), 2)

---------------------------------------------------------------- F2. a page the corpus has no words for
-- English is the Text Language, and its "" is no words: the recording's language does not stand in.
B = Install({ ENGLISH, { addon = "SpokenReadablesAudio_deDE", language = "deDE", pages = {
    [PAGE] = { file = "15", len = 2, text = "Deutsche Seite." } } } }, "enUS")
SpokenReadablesSettings.voiceLanguage = "deDE"
SpokenReadablesData.pages[PAGE].text = ""
Expect("F2. a page with no words in the corpus is not captioned in the recording's",
    B:ClipFor(PAGE).present.transcript, nil)

---------------------------------------------------------------- G. pages only a pack has
do
    local MINTED = "n0b8f4e2a-1c1d-4f7e-9a51-2a0c9d6c7e11"
    local TEXT = "Trotamundos."
    local sum = Install({}, "esES"):ChecksumOf(TEXT)
    local function Pack(extra)
        local pack = { addon = "SpokenReadablesAudio_esES", language = "esES",
            pages = { [MINTED] = { file = MINTED, len = 2, text = TEXT } },
            extraIndex = { ["Instrucciones"] = { [1] = { [sum] = MINTED } } },
            extraLoose = {},
            places = { [MINTED] = { book = "n1", number = 1 } },
            books = { ["n1"] = { pages = { MINTED } } } }
        for k, v in pairs(extra or {}) do pack[k] = v end
        return pack
    end

    B = Install({ Pack() }, "esES")
    stub.ShowPage({ title = "Instrucciones", number = 1, text = TEXT })
    Expect("G. a pack with only extra pages is still asked", B:PageOnScreen(), MINTED)
    Expect("G. ...and has its audio", B:HasAudio(MINTED), true)
    local minted = B:ClipFor(MINTED)
    Expect("G. ...read from the pack's own file", minted and minted.path,
        [[Interface\AddOns\SpokenReadablesAudio_esES\Sounds\]] .. MINTED .. ".mp3")
    Expect("G. ...queued under its lineId", minted and minted.key, "b:" .. MINTED)
    Expect("G. ...titled as the client shows it", (B:ClipFor(MINTED) or {}).present.label, "Instrucciones")
    Expect("G. ...placed in the pack's book", B:PlaceOf(MINTED), "n1")
    Expect("G. ...which reads from its page", B:BookOf(MINTED).pages[1], MINTED)
    stub.LoadSpoken(here .. "/../../addons/Spoken/")
    Expect("G. ...reported by its key", B:ReportURL(MINTED, "esES"),
        "https://spoken.quest/esES/readables/r/" .. MINTED)
    Expect("G. an English report of a minted page", B:ReportURL(MINTED),
        "https://spoken.quest/readables/r/" .. MINTED)
    Expect("G. a string that is not a minted key has no report", B:ReportURL("../x", "esES"), nil)
    _G.Spoken, _G.SpokenEnv = nil, nil

    B = Install({ Pack({ extraIndex = {}, extraLoose = { [sum] = MINTED } }) }, "esES")
    stub.ShowPage({ title = "Otro", number = 1, text = TEXT })
    Expect("G. the pack's loose table finds it under any title", B:PageOnScreen(), MINTED)

    B = Install({ Pack({ extraIndex = false, extraLoose = false, places = false, books = false }) }, "esES")
    stub.ShowPage({ title = "Instrucciones", number = 1, text = TEXT })
    Expect("G. a pack without the extra tables finds nothing, as an older addon would", B:PageOnScreen(), nil)
    Expect("G. ...and does not place the page", B:PlaceOf(MINTED), nil)
    Expect("G. ...nor read it", B:ClipFor(MINTED), nil)

    -- A book Books.lua has, with one more page only the pack carries.
    local both = Pack({ places = { [MINTED] = { book = 1, number = 3 } },
        books = { [1] = { pages = { MINTED } } } })
    B = Install({ ENGLISH, both }, "esES")
    local pages = B:BookOf(PAGE).pages
    Expect("G. an extracted book merges its pack pages in number order",
        table.concat(pages, ","), PAGE .. "," .. ONLY_ENGLISH .. "," .. MINTED)
    Expect("G. ...whichever page it is asked from", table.concat(B:BookOf(MINTED).pages, ","),
        PAGE .. "," .. ONLY_ENGLISH .. "," .. MINTED)
    Expect("G. ...with the corpus's title", B:BookOf(MINTED).title, "Registry")
    Expect("G. ...and the corpus's list left alone", #SpokenReadablesData.books[1].pages, 2)
    both.books[1].pages = { MINTED, ONLY_ENGLISH }
    Expect("G. a page both list is not repeated", #B:BookOf(PAGE).pages, 3)
end

--------------------------------------------------------------- the built-in list
B = Install({ ENGLISH }, "enUS", true)
local builtin = {}
for _, locale in ipairs(B.LOCALES) do table.insert(builtin, locale.code) end
Expect("the built-in list is English alone without Spoken", table.concat(builtin, " "), "enUS")
B = Install({ ENGLISH })
builtin = {}
for _, locale in ipairs(B.LOCALES) do table.insert(builtin, locale.code) end
Expect("the built-in list is the registry's", table.concat(builtin, " "),
    "enUS deDE esES esMX frFR ptBR ruRU koKR zhCN zhTW")

---------------------------------------------------------------- a language only a pack declares
-- Hebrew is in no list of this addon: its pack names it, and Readables tells Spoken's registry.
local HEBREW = { addon = "SpokenCommunity_Readables_heIL", language = "heIL", pages = {
    [PAGE] = { file = "15", len = 2 } } }
B = Install({ ENGLISH, HEBREW }, "enUS")
B:GetAudioPacks()
local codes = {}
for _, locale in ipairs(Spoken:InstalledLanguages()) do table.insert(codes, locale.code) end
Expect("a pack with no .toc key is declared to the registry when the packs are listed",
    table.concat(codes, " "), "enUS heIL")
Expect("...as heIL, with no names", Spoken:Language("heIL").folders[1], "SpokenCommunity_Readables_heIL")
SpokenReadablesSettings.voiceLanguage = "heIL"
Expect("a stored heIL is the voice", B:GetVoiceLanguage(), "heIL")
local heClip = B:ClipFor(PAGE)
Expect("a page plays from the heIL pack", heClip and heClip.path,
    [[Interface\AddOns\SpokenCommunity_Readables_heIL\Sounds\15.mp3]])
Expect("...in heIL", heClip and heClip.language, "heIL")
Expect("heIL is no client language", B:IsClientLanguage("heIL"), false)
Expect("heIL is shown by its courtesy name when its pack names nothing", B:GetLanguageName("heIL"), "עברית")
Expect("a page the pack lacks falls back to English", B:ClipFor(ONLY_ENGLISH).language, "enUS")
SpokenReadablesSettings.voiceLanguage = "auto"
Expect("Auto never lands on it", B:GetVoiceLanguage(), "enUS")

-- A pack released before the .toc key has only its Lua to say so, and loads after the addon: the
-- registry knows it once the player has logged in, before any menu lists the packs.
B = Install({ ENGLISH }, "enUS")
assert(loadfile(READABLES .. "Events.lua"))("Spoken_Readables", B)
stub.FireEvent("ADDON_LOADED", "Spoken_Readables")
_G.SpokenReadablesAudioPacks[HEBREW.addon] = { version = 1, addon = HEBREW.addon,
    language = "heIL", pages = HEBREW.pages }
codes = {}
for _, locale in ipairs(Spoken:InstalledLanguages()) do table.insert(codes, locale.code) end
Expect("a Lua-only pack is not known before the login", table.concat(codes, " "), "enUS")
stub.FireEvent("PLAYER_LOGIN")
codes = {}
for _, locale in ipairs(Spoken:InstalledLanguages()) do table.insert(codes, locale.code) end
Expect("a Lua-only pack's language is declared at login", table.concat(codes, " "), "enUS heIL")
B:BuildAudioPacks()
Expect("...and listing the packs again declares nothing twice", #Spoken:Language("heIL").folders, 1)

-- A voice whose pack was removed: the choice is kept, the page is read in the fallback.
B = Install({ ENGLISH }, "enUS")
SpokenReadablesSettings.voiceLanguage = "heIL"
SpokenReadablesSettings.fallbackLanguage = "enUS"
Expect("a stored voice with no pack is still the voice", B:GetVoiceLanguage(), "heIL")
Expect("...and the English pack reads", B:ClipFor(PAGE).language, "enUS")
Expect("...without rewriting the choice", SpokenReadablesSettings.voiceLanguage, "heIL")
SpokenReadablesSettings.fallbackLanguage = "none"
Expect("with no fallback it is silent", B:ClipFor(PAGE), nil)
SpokenReadablesSettings.fallbackLanguage = "hebrew"
Expect("a stored fallback that is no code is none", B:GetFallbackLanguage(), nil)
SpokenReadablesSettings.fallbackLanguage = "heIL"
Expect("a stored fallback code is returned as is", B:GetFallbackLanguage(), "heIL")
SpokenReadablesSettings.voiceLanguage = "hebrew"
Expect("a stored voice that is no code follows the client", B:GetVoiceLanguage(), "enUS")

-- Malformed and British codes, with and without the registry.
for _, malformed in ipairs({ "hebrew", "he", "HEil" }) do
    Expect("a malformed code (" .. malformed .. ") reads as English", B:NormalizeLanguage(malformed), "enUS")
end
Expect("enGB reads as English", B:NormalizeLanguage("enGB"), "enUS")
Expect("a well-formed code is that language", B:NormalizeLanguage("xxXX"), "xxXX")
B = Install({ ENGLISH }, "enUS", true)
Expect("alone, a well-formed code is kept", B:NormalizeLanguage("heIL"), "heIL")
Expect("alone, a word reads as English", B:NormalizeLanguage("hebrew"), "enUS")
Expect("alone, a pack is listed without a registry", #B:GetAudioPacks(), 1)

---------------------------------------------------------------- what the page is on
-- Read in the reading frame, a page shows what it is on: a book from the bags its own icon, a
-- stone tablet a tablet. Queued with no frame open, one missing from the Places data shows the
-- question mark the Compendium lists it under.
do
    stub.SetLocale("enUS")
    local Bk = Install({ ENGLISH })
    Expect("a page queued with no frame open and no kind shows the Compendium's question mark",
        Bk:ClipFor(PAGE).present.portrait.texture, [[Interface\Icons\INV_Misc_QuestionMark]])
    -- Open as the item text events say, not as the game's frame shows: DialogueUI hides that frame
    -- and draws its own.
    Bk.lastPage = PAGE
    _G.ItemTextGetItem = function() return "Worn Tablet" end
    _G.ItemTextGetMaterial = function() return "Stone" end
    Expect("...one on stone shows a stone tablet", Bk:ClipFor(PAGE).present.portrait.texture, Bk.MATERIALS.Stone)
    -- The bags are Spoken's to search (Spoken:BagItemIcon); this test loads Readables alone.
    local spoken = _G.Spoken
    _G.Spoken = { BagItemIcon = function(_, name) return name == "Worn Tablet" and 133741 or nil, { 0, 1, 0, 1 } end,
        ClipFont = function() return nil end }
    Expect("...and a book from the bags its own icon", Bk:ClipFor(PAGE).present.portrait.texture, 133741)
    -- The next page of the open book is built while another is open (the one before it ends, or
    -- DialogueUI has left the game on the last): it keeps the book's picture.
    Expect("a later page of the open book keeps its icon", Bk:ClipFor(ONLY_ENGLISH).present.portrait.texture, 133741)
    Expect("...and its material", Bk:ClipFor(ONLY_ENGLISH).present.material, "Stone")
    _G.Spoken = spoken
    Bk.lastPage = nil
    _G.ItemTextGetItem, _G.ItemTextGetMaterial = nil, nil
end

---------------------------------------------------------------- the words a token page's clip says
B = Install({ ENGLISH })
SpokenReadablesData.pages[PAGE].text = "Greetings, $gbrother:sister;. $N, you are ready."
Expect("an English caption's tokens are subtitled as the clip says them",
    B:ClipFor(PAGE).present.transcript, "Greetings, brother. Adventurer, you are ready.")

---------------------------------------------------------------- T. a text pack's words
-- Polish has no voice and no client: a text pack (Spoken's Texts.lua) brings its words, read where
-- Polish is the Text Language whatever the voice.
local function Polish(B)
    H.ReadText("plPL")
    Spoken:RegisterText("plPL", "readables", { pages = { [PAGE] = "Pierwsza strona po polsku." },
        titles = { [1] = "Rejestr" } })
end
B = Install({ ENGLISH })
Expect("T. on Auto an English voice is captioned in English", B:ClipFor(PAGE).present.transcript, "English first page.")
Polish(B)
clip = B:ClipFor(PAGE)
Expect("T. Polish chosen, the English voice is captioned in the text pack's words", clip.present.transcript,
    "Pierwsza strona po polsku.")
Expect("...timed by estimate, as they are not the recording's", clip.present.timings, nil)
Expect("...titled in Polish", clip.present.label, "Rejestr")
Expect("...and still reported as the English recording it is", clip.language, "enUS")
Expect("T. a page the pack has no words for is captioned in English", B:ClipFor(ONLY_ENGLISH).present.transcript,
    "English second page.")
Expect("T. the Compendium reads the Polish words", B:TextLanguagePageText(PAGE), "Pierwsza strona po polsku.")
Expect("...and the title", B:TitleIn(1, PAGE, "plPL"), "Rejestr")
Spoken:RegisterText("plPL", "readables", { pages = { [PAGE] = "Witaj, $N." } })
Expect("T. a text pack's tokens are filled in for the player on a caption", B:ClipFor(PAGE).present.transcript,
    "Witaj, " .. UnitName("player") .. ".")
Spoken:RegisterText("plPL", "readables", { pages = { [ONLY_ENGLISH] = "Strona Spoken." } }, true)
Expect("T. a page no pack has is read in the words Spoken ships", B:PageTextIn(ONLY_ENGLISH, "plPL"), "Strona Spoken.")
B:RememberPageText(ONLY_ENGLISH, "plPL", "Strona z gry.")
Expect("...but as the client showed it, once it has", B:PageTextIn(ONLY_ENGLISH, "plPL"), "Strona z gry.")
B:RememberPageText(ONLY_ENGLISH, "plPL", "Akapit pierwszy. \r\n\r\n\nAkapit drugi.$B")
Expect("...with its paragraphs", B:PageTextIn(ONLY_ENGLISH, "plPL"), "Akapit pierwszy.\n\nAkapit drugi.")
Spoken:RegisterText("plPL", "readables", { titles = { [2] = "Tytuł Spoken" } }, true)
local packTitleOf = B.PackTitleOf
B.PackTitleOf = function() return "Tytuł z nagrania" end
Expect("a voice pack's title comes before the one Spoken ships", B:TitleIn(2, PAGE, "plPL"), "Tytuł z nagrania")
Expect("...and after a text pack's", B:TitleIn(1, PAGE, "plPL"), "Rejestr")
B.PackTitleOf = function() return nil end
Expect("...which stands in where no pack has one", B:TitleIn(2, PAGE, "plPL"), "Tytuł Spoken")
B.PackTitleOf = packTitleOf
B:RememberPageText(PAGE, "plPL", "Strona z gry.")
Expect("...which a text pack's words still come before", B:PageTextIn(PAGE, "plPL"), "Witaj, " .. UnitName("player") .. ".")
Expect("T. words alone are no recording: nothing to play without a voice pack", (function()
    local alone = Install({})
    Polish(alone)
    return tostring(alone:ClipFor(PAGE)) .. " " .. tostring(alone:HasAudio(PAGE))
end)(), "nil false")
local POLISH_VOICE = { addon = "SpokenReadablesAudio_plPL", language = "plPL", pages = {
    [PAGE] = { file = "15", len = 2, text = "Słowa nagrania.", times = "0 .5" } } }
B = Install({ ENGLISH, POLISH_VOICE })
SpokenReadablesSettings.voiceLanguage = "plPL"
Polish(B)
clip = B:ClipFor(PAGE)
Expect("T. a Polish voice's own words beat the text pack's", clip.present.transcript, "Słowa nagrania.")
Expect("...timed by the recording", clip.present.timings, "0 .5")

---------------------------------------------------------------- V. voices: a language, or a language and a team
-- The stimmen team's German pack beside the plain one, its team in its .toc as Spoken scans it.
do
    local OTHER = 17
    stub.SetAddOns({
        { folder = "SpokenReadablesAudio_deDE_stimmen", meta = { ["X-SpokenReadables-Language"] = "deDE",
            ["X-Spoken-Team"] = "stimmen", ["X-Spoken-TeamName"] = "Stimmen" } },
        { folder = "SpokenReadablesAudio_deDE", meta = { ["X-SpokenReadables-Language"] = "deDE" } },
    })
    local STIMMEN = { addon = "SpokenReadablesAudio_deDE_stimmen", language = "deDE", pages = {
        [PAGE] = { file = "s15", len = 3 }, [OTHER] = { file = "s17", len = 3 } } }
    local PLAIN = { addon = "SpokenReadablesAudio_deDE", language = "deDE", pages = {
        [PAGE] = { file = "15", len = 2 }, [ONLY_ENGLISH] = { file = "16", len = 2 } } }
    local ENGLISH_ONLY = { addon = "SpokenReadablesAudio", pages = { [PAGE] = { file = "e15", len = 1 },
        [ONLY_ENGLISH] = { file = "e16", len = 1 }, [OTHER] = { file = "e17", len = 1 } } }
    B = Install({ ENGLISH_ONLY, PLAIN, STIMMEN }, "deDE")
    SpokenReadablesData.pages[OTHER] = { book = 1, number = 3, text = "Third." }
    local function Path(page) local c = B:ClipFor(page); return c and c.path or nil end
    Spoken:SetVoiceOrder({ "deDE_stimmen", "deDE", "enUS" })
    Expect("V. team first: the team's take", Path(PAGE), [[Interface\AddOns\SpokenReadablesAudio_deDE_stimmen\Sounds\s15.mp3]])
    Expect("V. ...in German", B:ClipFor(PAGE).language, "deDE")
    Expect("V. ...naming the pack that played", B:ClipFor(PAGE).packFolder, "SpokenReadablesAudio_deDE_stimmen")
    Expect("V. ...and its voice", B:ClipFor(PAGE).voice, "deDE_stimmen")
    Expect("V. team first: its length", B:PageLength(PAGE), 3)
    Expect("V. a page the team lacks comes from the plain pack", Path(ONLY_ENGLISH),
        [[Interface\AddOns\SpokenReadablesAudio_deDE\Sounds\16.mp3]])
    Spoken:SetVoiceOrder({ "deDE" })
    Expect("V. plain German: the plain pack", Path(PAGE), [[Interface\AddOns\SpokenReadablesAudio_deDE\Sounds\15.mp3]])
    Expect("V. plain German: never the team's, even where only it has the page", Path(OTHER), nil)
    Expect("V. ...so there is no audio for it", B:HasAudio(OTHER), false)
    Spoken:SetVoiceOrder({ "deDE_stimmen", "enUS" })
    Expect("V. the team's voice then English: never the plain pack", Path(ONLY_ENGLISH),
        [[Interface\AddOns\SpokenReadablesAudio\Sounds\e16.mp3]])
    stub.ResetAddOns()
end

stub.SetLocale("enUS")
if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll readables language tests passed")

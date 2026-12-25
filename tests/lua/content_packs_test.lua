-- Content packs: an addon of a client's dungeons, bosses, quests, books and places,
-- declared in its .toc, loaded with Spoken before its modules, and merged by id into the tables the
-- modules read. On Forever, where Spoken's own data stays; retail_modules_test has Retail. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local PLACES = here .. "/../../addons/Spoken_Places/"
local Expect, Failures = H.Expecter(print)

local FOLDER = "SpokenMidnight"
local QUELTHALAS, EVERSONG, VOIDSTORM = 2537, 2395, 2405
local loads = 0

local function Pack(meta, onLoad)
    local base = { ["X-Spoken-Content"] = "midnight", ["X-Spoken-ContentFormat"] = "1" }
    for key, value in pairs(meta or {}) do base[key] = value end
    return { folder = FOLDER, title = "|cffb48cffSpoken|r Midnight", meta = base, loadOnDemand = true,
        onLoad = function()
            loads = loads + 1
            if onLoad then onLoad() end
            return true
        end }
end

local loaded = {}
local function Boot(addons)
    _G.Spoken, _G.SpokenEnv = nil, nil
    _G.SpokenSettings = nil
    loaded = { Spoken = true }
    _G.IsAddOnLoaded = function(name) return loaded[name] == true end
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.SetLocale("enUS")
    stub.SetAddOns(addons)
    stub.chat = {}
    loads = 0
    local env = stub.LoadSpoken(SPOKEN)
    return env, _G.Spoken
end

local MIDNIGHT = function()
    _G.Spoken:RegisterContent("dungeons", {
        dungeons = { [2805] = { zone = VOIDSTORM, "Voidscar Arena" } },
    })
    _G.Spoken:RegisterContent("bosses", {
        maps = { [2805] = { { key = "taz'rah", ids = { 3120 } } } },
        stories = { [2805] = { ["taz'rah"] = "A voidbound gladiator." } },
    })
    _G.Spoken:RegisterContent("places", {
        zones = { enUS = { [EVERSONG] = { name = "Eversong Woods", full = "Golden woods." } } },
        subzones = { enUS = { [QUELTHALAS] = { silvermoon = { name = "Silvermoon", full = "A city." } } } },
        pictures = { [EVERSONG] = { [""] = { "2395-eversong", 4, folder = [[Interface\AddOns\SpokenMidnight\Pictures\]] } } },
    })
end

---------------------------------------------------------------- loading
local env, Spoken = Boot({ Pack(nil, MIDNIGHT) })
Expect("a content pack loads with Spoken", loads, 1)
Expect("Spoken says it takes content packs", Spoken:Supports("content-packs"), true)
Expect("...and their quests", Spoken:Supports("content-quests"), true)
Expect("RegisterContent is on the Public API", type(Spoken.RegisterContent), "function")

---------------------------------------------------------------- Spoken's own tables, at once
Expect("its dungeons join Spoken's", SpokenDungeons.dungeons[2805] and SpokenDungeons.dungeons[2805][1], "Voidscar Arena")
Expect("...beside the ones Spoken ships", SpokenDungeons.dungeons[33] ~= nil, true)

---------------------------------------------------------------- a module's tables, once it has loaded
-- The module's own data file runs and assigns its tables afresh, then applies the packs to them.
local bosses = { [33] = { { key = "archmage arugal", ids = { 1 } } } }
local stories = { [33] = { ["archmage arugal"] = "A mage." } }
Spoken:ApplyContent("bosses", { maps = bosses, stories = stories })
Expect("a module's tables take a pack's", bosses[2805] and bosses[2805][1].key, "taz'rah")
Expect("...keeping their own", bosses[33][1].key, "archmage arugal")
Expect("...in every table the section names", stories[2805]["taz'rah"], "A voidbound gladiator.")
Spoken:ApplyContent("bosses", { creatures = nil, maps = "not a table" })
Expect("a kind the module has no table for is skipped", bosses[2805] ~= nil, true)

-- A second pack's list is taken whole: two packs' boss orders never interleave.
Spoken:RegisterContent("bosses", { maps = { [2805] = { { key = "other", ids = { 3122 } } } } })
local fresh = {}
Spoken:ApplyContent("bosses", { maps = fresh })
Expect("a list is replaced, not merged item by item", #fresh[2805], 1)
Expect("...by the later pack's", fresh[2805][1].key, "other")

---------------------------------------------------------------- what is refused
Expect("an unknown section is refused", Spoken:RegisterContent("delves", { delves = {} }), false)
Expect("a section's unknown kind is refused", Spoken:RegisterContent("quests", { lines = {} }), false)
Expect("...as is a section that is no table", Spoken:RegisterContent("bosses", "maps"), false)
Expect("an unknown kind is skipped", Spoken:RegisterContent("bosses", { mobs = {} }), false)

---------------------------------------------------------------- Places
local Z = H.LoadPlaces(PLACES)
local zones = { [947] = { name = "Azeroth", full = "A world." } }
Z:RegisterLoreData("enUS", "zones", zones)
Expect("Places lays a pack's zones over its own", zones[EVERSONG] and zones[EVERSONG].full, "Golden woods.")
Expect("...and keeps its own", zones[947].name, "Azeroth")
local subzones = { [QUELTHALAS] = { sunwell = { name = "Sunwell Plateau", full = "A well." } } }
Z:RegisterLoreData("enUS", "subzones", subzones)
Expect("a pack's areas join a map's own, area by area", subzones[QUELTHALAS].silvermoon ~= nil, true)
Expect("...keeping the map's", subzones[QUELTHALAS].sunwell ~= nil, true)
Z.pictures = { [947] = { [""] = { "947-azeroth", 1 } } }
Z:TakeContent()
Z.Get = function() return true end
local picture, mask = Z:Picture(EVERSONG, "")
Expect("a pack's picture is drawn from its own folder", picture, [[Interface\AddOns\SpokenMidnight\Pictures\2395-eversong]])
Expect("...with Places' mask", mask, [[Interface\AddOns\Spoken_Places\Textures\Pictures\Mask4]])
Expect("Places' own pictures stay where they are", (Z:Picture(947, "")), [[Interface\AddOns\Spoken_Places\Textures\Pictures\947-azeroth]])

-- A text pack's own table, registered as a language with only a text pack's places is.
local translated = { [EVERSONG] = { name = "Immersangwald", full = "Goldene Wälder." } }
local textSection = Spoken.TextSection
Spoken.TextSection = function() return { zones = translated } end
Z:RegisterLoreData("enUS", "zones", translated)
Spoken.TextSection = textSection
Expect("a text pack's translation is kept over a pack's place", translated[EVERSONG].full, "Goldene Wälder.")

---------------------------------------------------------------- a voice pack's content
-- A voice pack adds what the module lacks, only in the Text Language, and never replaces anything.
env, Spoken = Boot({})
_G.SpokenPackContent = nil
local grew = 0
local function Grew() grew = grew + 1 end
-- A voice pack loading on demand, as Spoken's ADDON_LOADED sees it.
local function PackLoads() env.Content:TakePacks() end
local data = {
    books = { [1] = { title = "Core Book", pages = { 10 } } },
    owners = { item = { [500] = 1 }, object = {} },
    places = { [1] = { type = "book", event = "Winter Veil" } },
    index = { ["Proof of Deed"] = { [1] = { [111] = 10 } } },
}
Spoken:ApplyContent("readables", data, Grew)
Expect("a module applies with no voice pack content", grew, 0)

local NEW = "nfc676562-fb40-4845-8cbe-6ddd8269c620"
_G.SpokenPackContent = {}
table.insert(SpokenPackContent, { addon = "SpokenReadablesAudio_esMX", language = "esMX", section = "readables",
    data = { books = { [NEW] = { title = "Informe", pages = { "p1" } } } } })
table.insert(SpokenPackContent, { addon = "SpokenReadablesAudio", language = "enUS", section = "readables",
    data = {
        books = { [NEW] = { title = "Report", pages = { "p1", "p2" } }, [1] = { title = "Retitled", pages = { 99 } } },
        owners = { item = { [280430] = NEW, [500] = NEW } },
        places = { [NEW] = { kind = "carried", type = "journal", zones = { 1426 } }, [1] = { zones = { 1429 } } },
    } })
PackLoads()
Expect("content arriving after the module tells it once", grew, 1)
Expect("a pack in the Text Language adds a book", data.books[NEW] and data.books[NEW].title, "Report")
Expect("...whole, as the pack has it", data.books[NEW] and #data.books[NEW].pages, 2)
Expect("a pack in another language adds nothing", data.books[NEW].title ~= "Informe", true)
Expect("an existing book keeps its title", data.books[1].title, "Core Book")
Expect("...and its pages", data.books[1].pages[1], 10)
Expect("a new owner is added under an existing kind", data.owners.item[280430], NEW)
Expect("...but an existing owner is kept", data.owners.item[500], 1)
Expect("a book's place is not filled in from an older pack's", data.places[1].zones, nil)
Expect("a new place is added", data.places[NEW] and data.places[NEW].type, "journal")
Expect("an added book names the pack that added it", Spoken:ContentOrigin("readables", "books", NEW), "SpokenReadablesAudio")
Expect("...the module's own names none", Spoken:ContentOrigin("readables", "books", 1), nil)
PackLoads()
Expect("an entry is taken once", grew, 1)

table.insert(SpokenPackContent, { addon = "SpokenReadablesAudio", language = "enUS", section = "readables",
    data = { owners = { item = { [280431] = NEW } }, index = { ["Proof of Deed"] = { [1] = { [222] = NEW } } } } })
PackLoads()
Expect("an owner added under an existing kind tells the module", grew, 2)
Expect("a title's new checksum is added beside the existing one", data.index["Proof of Deed"][1][222], NEW)
Expect("...which is kept", data.index["Proof of Deed"][1][111], 10)

-- A pack that loads before the module: its content waits for the module's tables.
table.insert(SpokenPackContent, { addon = "SpokenQuestsAudio", language = "enUS", section = "quests",
    data = { quests = { [98323] = { "Gretchen's Report", zones = { 1426 } } }, text = { [98323] = { accept = "Hi." } } } })
PackLoads()
Expect("content for a module not loaded yet tells no other module", grew, 2)
local quests, text = { [2] = { "Sharptalon's Claw" } }, {}
Spoken:ApplyContent("quests", { quests = quests, text = text })
Expect("...and is taken when the module applies", quests[98323] and quests[98323][1], "Gretchen's Report")
Expect("...in every kind of the section", text[98323] and text[98323].accept, "Hi.")
Expect("Spoken says it takes voice packs' content", Spoken:Supports("pack-content"), true)

-- An older pack, for a quest a later Spoken has the offer of.
text[2] = { accept = "Bring me its claw." }
table.insert(SpokenPackContent, { addon = "SpokenQuestsAudio", language = "enUS", section = "quests",
    data = { text = { [2] = { accept = "Old offer.", complete = "Old reward." } } } })
PackLoads()
Expect("a quest Spoken has words for takes none of a pack's", text[2].complete, nil)
Expect("...and is not said to be the pack's", Spoken:ContentOrigin("quests", "text", 2), nil)

-- A boss's map and creatures are the same in every language; only its story is the pack's own.
local bosses = { maps = { [33] = { { key = "old", ids = { 1 } } } }, creatures = {}, stories = { [33] = { old = "Its story." } } }
Spoken:ApplyContent("bosses", bosses)
table.insert(SpokenPackContent, { addon = "SpokenBossesAudio_deDE", language = "deDE", section = "bosses",
    data = {
        maps = { [2000] = { { key = "new" } }, [33] = { { key = "old", ids = { 9 } }, { key = "late", ids = { 2 } } } },
        creatures = { [9] = "new" }, stories = { [2000] = { new = "Hallo" } },
    } })
PackLoads()
Expect("a pack in another language still adds a boss's map", bosses.maps[2000] and bosses.maps[2000][1].key, "new")
Expect("...and its creatures", bosses.creatures[9], "new")
Expect("...but not its story", bosses.stories[2000], nil)
Expect("a new boss joins a dungeon's list", bosses.maps[33][2] and bosses.maps[33][2].key, "late")
Expect("...which keeps its own boss as it is", #bosses.maps[33] == 2 and bosses.maps[33][1].ids[1], 1)
table.insert(SpokenPackContent, { addon = "SpokenBossesAudio", language = "enUS", section = "bosses",
    data = { stories = { [33] = { old = "Another.", late = "Late's story." } } } })
PackLoads()
Expect("a new boss's story joins its dungeon's", bosses.stories[33].late, "Late's story.")
Expect("...which keeps the one it has", bosses.stories[33].old, "Its story.")
_G.SpokenPackContent = nil

-- The Text Language chosen, not the client's, decides.
env, Spoken = Boot({})
env.Texts.loaded = "esMX"
_G.SpokenPackContent = { { addon = "SpokenReadablesAudio_esMX", language = "esMX", section = "readables",
    data = { books = { [NEW] = { title = "Informe", pages = { "p1" } } } } } }
local chosen = { books = {} }
Spoken:ApplyContent("readables", chosen)
Expect("a pack in the chosen Text Language adds its book", chosen.books[NEW] and chosen.books[NEW].title, "Informe")
_G.SpokenPackContent = nil

---------------------------------------------------------------- a pack this Spoken cannot read
env, Spoken = Boot({ Pack({ ["X-Spoken-ContentFormat"] = "2" }, MIDNIGHT) })
Expect("a pack in another format is not loaded", loads, 0)

local off = Pack({ ["X-Spoken-Needs"] = "delves" }, MIDNIGHT)
off.loadable, off.reason = false, "DISABLED"
env, Spoken = Boot({ off })
env.Content:Announce()
Expect("a pack the player switched off is never named as needing an update", #stub.chat, 0)

env, Spoken = Boot({ Pack({ ["X-Spoken-Needs"] = "content-packs, delves" }, MIDNIGHT) })
Expect("a pack needing a feature Spoken lacks is not loaded", loads, 0)
env.Content:Announce()
Expect("...and the player is told to update Spoken", stub.chat[1] ~= nil
    and stub.chat[1]:find("Spoken Midnight needs a newer version of Spoken", 1, true) ~= nil, true)

env, Spoken = Boot({ Pack({ ["X-Spoken-Needs"] = "content-packs" }, MIDNIGHT) })
Expect("a pack whose needs Spoken has is loaded", loads, 1)
env.Content:Announce()
Expect("...and nothing is said", #stub.chat, 0)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll content pack tests passed")

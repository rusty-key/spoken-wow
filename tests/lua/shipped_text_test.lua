-- The quest and book text Spoken_Quests and Spoken_Readables ship in every client language
-- (Text/<lang>.lua): every client loads every file, and only the Text Language's words are kept.
-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local Expect, Failures = H.Expecter(print)
local ADDONS = here .. "/../../addons/"

local LANGUAGES = { "deDE", "esES", "esMX", "frFR", "koKR", "ptBR", "ruRU", "zhCN", "zhTW" }

local function Read(path)
    local file = assert(io.open(path, "rb"), path)
    local text = file:read("*a")
    file:close()
    return text
end

--- The languages of the text files a .toc or .xml lists as Lua to load on every client, in order.
local function Listed(path)
    local found = {}
    for line in Read(path):gmatch("[^\r\n]+") do
        local lang = line:match("^Text/(%a+)%.lua$") or line:match('^%s*<Include file="Text\\(%a+)%.lua"/>$')
        if lang then table.insert(found, lang) end
    end
    return table.concat(found, " ")
end
local ALL = table.concat(LANGUAGES, " ")
Expect("the quests' text is loaded in every language, on every client", Listed(ADDONS .. "Spoken_Quests/Compendium.xml"), ALL)
for _, suffix in ipairs({ "", "_Vanilla", "_TBC" }) do
    Expect("...by Spoken_Quests" .. suffix .. ".toc", Read(ADDONS .. "Spoken_Quests/Spoken_Quests" .. suffix .. ".toc")
        :find("\nCompendium.xml", 1, true) ~= nil, true)
end
Expect("the books' text too", Listed(ADDONS .. "Spoken_Readables/Spoken_Readables.toc"), ALL)

local chunks = {}
for _, module in ipairs({ "Spoken_Quests", "Spoken_Readables" }) do
    for _, lang in ipairs(LANGUAGES) do
        table.insert(chunks, { module = module, run = assert(loadfile(ADDONS .. module .. "/Text/" .. lang .. ".lua")) })
    end
end

--- Spoken on a client in `locale` with the Text Language `text` (nil for Auto), its modules' text
--- files run. `before` runs first, as an installed text pack does.
local function Boot(client, locale, text, before)
    _G.Spoken, _G.SpokenEnv = nil, nil
    _G.SpokenSettings = text and { profileKeys = {}, profiles = { Default = { Language = { Text = text } } } } or nil
    stub.SetClient(client); stub.ResetSound(); stub.ResetTimers(); stub.SetLocale(locale)
    stub.SetAddOns({})
    stub.LoadSpoken(ADDONS .. "Spoken/")
    if before then before(_G.Spoken) end
    for _, chunk in ipairs(chunks) do chunk.run(chunk.module, {}) end
    return _G.Spoken
end

--- The languages whose words are held, each read by a quest's line and title, a page and a book's title.
local function Held(Spoken)
    local held = {}
    for _, lang in ipairs(LANGUAGES) do
        local n = 0
        for _, key in ipairs({ { "quests", "lines", "q:5:accept" }, { "quests", "titles", 5 },
            { "readables", "pages", 15 }, { "readables", "titles", 15 } }) do
            if Spoken:TextIn(lang, key[1], key[2], key[3]) then n = n + 1 end
        end
        if n > 0 then table.insert(held, lang .. " " .. n) end
    end
    return table.concat(held, ", ")
end

for _, lang in ipairs(LANGUAGES) do
    Expect("a " .. lang .. " client on Auto holds its own words alone", Held(Boot("16001", lang)), lang .. " 4")
    Expect("...an English client that chose " .. lang .. " the same", Held(Boot("11509", "enUS", lang)), lang .. " 4")
end
Expect("an English client on Auto holds none", Held(Boot("16001", "enUS")), "")
Expect("no voice is listed for them: the downloads are still offered", #Boot("16001", "esES"):InstalledLanguages(), 0)
Expect("Retail, whose quests are other quests, holds none", Held(Boot("120105", "esES")), "")

local Spoken = Boot("16001", "esES", nil, function(Spoken)
    Spoken:RegisterText("esES", "quests", { lines = { ["q:5:accept"] = "De otro equipo." } })
end)
Expect("an installed text pack's words win over the shipped ones", Spoken:TextIn("esES", "quests", "lines", "q:5:accept"),
    "De otro equipo.")
Expect("...which stay for the rest", Spoken:TextIn("esES", "quests", "lines", "q:5:complete") ~= nil, true)
Expect("...and say they are Spoken's own", (select(2, Spoken:TextIn("esES", "quests", "lines", "q:5:complete"))), true)
Expect("...as a pack's do not", (select(2, Spoken:TextIn("esES", "quests", "lines", "q:5:accept"))), false)
local shippedLine = Spoken:ShippedText("esES", "quests").lines["q:5:accept"]
Expect("...and the shipped words under a pack's can still be read", shippedLine ~= nil and shippedLine ~= "De otro equipo.", true)
Expect("...in the language read alone", Spoken:ShippedText("deDE", "quests"), nil)
Spoken = Boot("16001", "esES", nil, function(Spoken)
    Spoken:RegisterText("esES", "quests", { lines = { ["q:5:accept"] = "", ["q:5:complete"] = { "", src = "abc" } } })
end)
Expect("a line the pack leaves empty is the shipped one", Spoken:TextIn("esES", "quests", "lines", "q:5:accept") ~= nil, true)
Expect("...with the hash of its English too", Spoken:TextIn("esES", "quests", "lines", "q:5:complete") ~= nil, true)

stub.SetLocale("enUS")
if Failures() > 0 then print(Failures() .. " failure(s)"); os.exit(1) end
print("\nAll shipped text tests passed")

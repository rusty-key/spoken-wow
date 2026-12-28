-- What the Readables addon offers to send for a page the corpus does not carry.
-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local READABLES = here .. "/../../addons/Spoken_Readables/"
local Expect, Failures = H.Expecter(print)

local function LoadReadables()
    local SpokenReadables = {}
    for _, file in ipairs({ "Locale/enUS", "Checksum", "Core", "Language", "Opener", "Reader", "Audio", "Contribute" }) do
        local chunk = assert(loadfile(READABLES .. file .. ".lua"))
        chunk("Spoken_Readables", SpokenReadables)
    end
    return SpokenReadables
end

stub.SetClient("16001")
local env = stub.LoadSpoken(SPOKEN)
local B = LoadReadables()
B:InitDB()
dofile(READABLES .. "Data/Books.lua")

local UNKNOWN = "A page no corpus has ever held.\n\nWritten for this test alone."
stub.ShowPage({ title = "Ledger of Nothing", number = 2, text = UNKNOWN })

Expect("an unknown page is a gap", B:HasContributionGap(), true)
env.Addon.db.profile.Contribute.HideButtons = true
Expect("...but not when Contribute buttons are hidden in the player settings", B:HasContributionGap(), false)
env.Addon.db.profile.Contribute.HideButtons = false
local envelope = B:CaptureContribution()
H.WriteCapturedFixture(here, "readables-page", envelope)
Expect("the source is readables", envelope:match("^!SPOKEN1 readables\n") ~= nil, true)
Expect("the addon is named by its folder", envelope:match("\naddon=Spoken_Readables/") ~= nil, true)
Expect("the key is the client-side checksum",
    envelope:match("\npage=" .. B:ChecksumOf(UNKNOWN) .. "\n") ~= nil, true)
Expect("the book title is carried", envelope:match("\nbook=Ledger of Nothing\n") ~= nil, true)
Expect("the page number is carried", envelope:match("\nnumber=2\n") ~= nil, true)
Expect("the text is carried", envelope:match("\nA page no corpus has ever held%.\n") ~= nil, true)
Expect("the locale is the client's", envelope:match("\nlocale=enUS\n") ~= nil, true)
Expect("...and the packs' language goes beside it", envelope:match("\npack=enUS\n") ~= nil, true)
Expect("...with the version of the pack speaking it, or none", envelope:match("\npackVersion=[^\n]+\n") ~= nil, true)

-- The item that opened a note is source metadata, not just a copy-text diagnostic. Keep it in
-- the contribution so the site can identify the book even when its title is shared.
B.openedBy = { { kind = "item", id = 9550 } }
local openedByItem = B:CaptureContribution()
Expect("the contribution carries the item that opened the note",
    openedByItem:match("\nitem=9550\n") ~= nil, true)

-- On clients that expose the opened item only through the unit GUID, the same field is still
-- available. This is the path used by the copy-text diagnostics as well.
local savedGUID, savedCItem = stub.world.npcGUID, _G.C_Item
stub.world.npcGUID = "Item-0-0-9550"
_G.C_Item = { GetItemIDByGUID = function(guid) return guid == stub.world.npcGUID and 9550 or nil end }
B.openedBy = nil
local openedByGUID = B:CaptureContribution()
Expect("the contribution falls back to the item unit GUID",
    openedByGUID:match("\nitem=9550\n") ~= nil, true)
stub.world.npcGUID, _G.C_Item = savedGUID, savedCItem
B.openedBy = nil

-- A book or plaque in the world: the client's "npc" unit is the object while its text is open.
local PLAQUE = "GameObject-0-4170-0-6-175761-00002A5B1C"
local function Sent(field)
    return B:CaptureContribution():match("\n" .. field .. "=(%d+)\n")
end
local function Open(guid)
    stub.world.npcGUID = guid
    B:OnTextBegin()
end
Open(PLAQUE)
local openedByObject, objectKey = B:CaptureContribution()
Expect("the contribution carries the object that opened the text", Sent("object"), "175761")
Expect("...and no item", Sent("item"), nil)
stub.world.npcGUID = savedGUID
Expect("...on later pages too, whatever the unit says by then", Sent("object"), "175761")
B:OnOpenerClosed()
Expect("...but not once the text has closed", Sent("object"), nil)
Expect("the object does not change what the page is keyed on", objectKey, select(2, B:CaptureContribution()))

Open(stub.Secrets(PLAQUE))
Expect("an object the client keeps secret is not sent", Sent("object"), nil)
stub.Secrets()

-- A hover and the interact key's target are guesses at the click, good enough only for the reader,
-- which checks them against the page.
B:NoteOpener("object", 111)
B:NoteSoftInteract("GameObject-0-4170-0-6-222-00002A5B1C")
Open(savedGUID)
Expect("an object only pointed at is not sent", Sent("object"), nil)
B:NoteSoftInteract(nil)
B:NoteOpener("object", 111)
Open(PLAQUE)
Expect("...nor sent in place of the one that opened the text", Sent("object"), "175761")

-- Food eaten before a plaque was clicked, or a unit left from the plaque before a letter was opened:
-- nothing tells which.
B:NoteOpener("item", 9550)
Open(PLAQUE)
Expect("an item used just before an object opened is not sent", Sent("item"), nil)
Expect("...and neither is the object", Sent("object"), nil)

-- Forever's unit names a letter too, so there it follows each text that opens. The bag hook still
-- holds the letter after it was read, as seen in game with a plaque clicked straight after.
local LETTER = "Item-6945-0-400000014F2FE749"
_G.C_Item = { GetItemIDByGUID = function(guid) return guid == LETTER and 9576 or nil end }
Open(LETTER)
Expect("a letter is sent as the item", Sent("item"), "9576")
B:OnOpenerClosed()
B:NoteOpener("item", 9576)
Open(PLAQUE)
Expect("a plaque opened just after a letter is sent, where the unit names letters", Sent("object"), "175761")
Expect("...without the letter", Sent("item"), nil)
B:OnOpenerClosed()
Open(LETTER)
Expect("...and the letter after it is sent without the plaque", Sent("item"), "9576")
Expect("...whose object is gone", Sent("object"), nil)
B:OnOpenerClosed()
_G.C_Item = savedCItem

-- Era's unit names a letter by a GUID its client gives no item id for.
B.unitNamesItems = nil
_G.C_Item = { GetItemIDByGUID = function() return nil end }
Open(LETTER)
B:OnOpenerClosed()
B:NoteOpener("item", 9542)
Open(PLAQUE)
Expect("a plaque just after a letter is sent, though the letter's id is unknown", Sent("object"), "175761")
B:OnOpenerClosed()
B.unitNamesItems, _G.C_Item = nil, savedCItem

-- A report can name a page that is not the one open, which another object opened.
Open(PLAQUE)
Expect("a report on another page than the open one names no object", B:ReportContext(1231):match("\nobject="), nil)
B:NoteOpener("item", 9550)
Open(savedGUID)
Expect("...and no item", B:ReportContext(1231):match("\nitem="), nil)
B:OnOpenerClosed()

-- The client writes the reader's name, class and race into a page. The page goes as shown, with
-- who read it beside it for the site to put the tokens back, and is keyed on the tokens, so every
-- character's copy is one page.
stub.world.playerName, stub.world.playerClass, stub.world.playerRace = "Valaas Dawnsight", "Warrior", "Night Elf"
local NAMED = "Greetings, Valaas. Valaas Dawnsight, a Warrior of the Night Elf people, reads Valaaswood.\n\nWritten for this test alone."
stub.ShowPage({ title = "Ledger of Nothing", number = 3, text = NAMED })
local TEMPLATE = "Greetings, $N. $N, a $C of the $R people, reads Valaaswood.\n\nWritten for this test alone."
local named = B:CaptureContribution()
H.WriteCapturedFixture(here, "readables-shown", named)
Expect("a page goes as the client showed it", named:find(NAMED, 1, true) ~= nil, true)
Expect("...marked as shown, with who read it",
    named:match("\nshown=1\nreader=Valaas Dawnsight\nreaderClass=Warrior\n") ~= nil
        and named:match("\nreaderRace=Night Elf\n") ~= nil, true)
Expect("...keyed on the page with its tokens", named:match("\npage=" .. B:ChecksumOf(TEMPLATE) .. "\n") ~= nil, true)
-- A report on a page that names the reader sends it as shown, with the reader beside it.
stub.ShowPage({ title = "Proof of Deed", number = 1, text = "This proof of deed is to verify that Valaas Dawnsight slew Margol the Rager, scourge of the searing gorge.\n\nThe Ironforge museum recognizes this achievement and thanks the bearer for their generous contribution.\n\n-Head Curator Thorius Stonetender" })
local report = B:ReportContext(1231)
Expect("a report on a page with the reader's name in it sends it as shown, with the reader",
    report ~= nil and report:find("verify that Valaas Dawnsight slew", 1, true) ~= nil
        and report:find("\nreader=Valaas Dawnsight\n", 1, true) ~= nil, true)
stub.world.npcGUID = PLAQUE
B:OnTextBegin()
Expect("...and what opened it", B:ReportContext(1231):match("\nobject=(%d+)\n"), "175761")
stub.world.npcGUID = savedGUID
B:OnOpenerClosed()
-- The client writes the name in capitals into some pages ("GRIMBALOR,"), and that is the name too.
stub.ShowPage({ title = "Ledger of Nothing", number = 4, text = "VALAAS DAWNSIGHT,\n\nVALAAS, keep this. VALAASWOOD waits." })
Expect("a page's name in capitals is keyed as a token",
    B:CaptureContribution():match("\npage=" .. B:ChecksumOf("$N,\n\n$N, keep this. VALAASWOOD waits.") .. "\n") ~= nil, true)

do
    local locale, w = stub.locale, stub.world
    local name, class, race = w.playerName, w.playerClass, w.playerRace
    stub.SetLocale("zhCN")
    w.playerName, w.playerClass, w.playerRace = "小明", "德鲁伊", "暗夜精灵"
    local PAGE = "他低声念起德鲁伊咒语，树枝的光芒随之愈发明亮。"
    stub.ShowPage({ title = "Ledger of Nothing", number = 5, text = PAGE })
    local captured = B:CaptureContribution()
    Expect("a Chinese page keys on its class word as written",
        captured:match("\npage=" .. B:ChecksumOf(PAGE) .. "\n") ~= nil, true)
    Expect("...and does not key on a class token",
        captured:match("\npage=" .. B:ChecksumOf("他低声念起$C咒语，树枝的光芒随之愈发明亮。") .. "\n") == nil, true)
    stub.SetLocale(locale)
    w.playerName, w.playerClass, w.playerRace = name, class, race
end

-- Pages kept earlier are left as they were at login, with the name in them and under whatever
-- source an older version wrote ("books", which the site still reads as readables): the file is
-- the account's, a page another character kept may hold the same word as a name of its own
-- ("The Light keeps you."), and nothing here knows who kept which.
local Gather = env.Spoken.Gather
local function Page(text, source)
    local sum = B:ChecksumOf(text)
    local envelope = env.Spoken.Contribute:Envelope("readables",
        { { "addon", "Spoken_Readables/3.4.0" }, { "page", sum }, { "book", "Ledger" } }, text)
    if source then
        local body = envelope:match("^(.-)sum=%d+\n$"):gsub("^(!SPOKEN%d+ )readables\n", "%1" .. source .. "\n")
        envelope = body .. ("sum=%d\n"):format(env.Spoken.Contribute:Checksum(body))
    end
    return { key = "b:" .. sum, envelope = envelope }
end
local before = {
    Page("GRIMBALOR,\n\nThe Light keeps you.", "books"),
    Page("A page naming nobody."),
    Page("Grimbalor,\n\nRest well."),
    Page("$N,\n\nRest well."),
}
_G.SpokenContributionsDB = { Lines = {} }
for i, page in ipairs(before) do _G.SpokenContributionsDB.Lines[i] = { key = page.key, envelope = page.envelope } end
stub.world.playerName = "Grimbalor"
assert(loadfile(READABLES .. "Events.lua"))("Spoken_Readables", B)
stub.FireEvent("PLAYER_LOGIN")
local unchanged = Gather:Count() == #before
for i, page in ipairs(before) do
    local now = _G.SpokenContributionsDB.Lines[i]
    unchanged = unchanged and now and now.key == page.key and now.envelope == page.envelope
end
Expect("login leaves every kept page as it was, none lost and none rewritten", unchanged, true)
Gather:Clear()
stub.world.playerName, stub.world.playerClass, stub.world.playerRace = nil, nil, nil

-- A Spoken older than this addon lacks what contributing calls: no button and no error.
for _, name in ipairs({ "NameWords", "ReplaceWord", "ReaderFields" }) do
    local method = env.Spoken.Contribute[name]
    env.Spoken.Contribute[name] = nil
    stub.ShowPage({ title = "Ledger of Nothing", number = 2, text = UNKNOWN })
    local label = "without " .. name
    Expect(label .. ", an unknown page is no gap", (select(2, pcall(B.HasContributionGap, B))), false)
    local captured, report, gathered
    Expect("...capturing does not error", (pcall(function() captured = B:CaptureContribution() end)), true)
    Expect("...and sends nothing", captured, nil)
    Expect("...nor does a report", (pcall(function() report = B:ReportContext(1231) end)), true)
    Expect("...and it carries nothing", report, nil)
    Expect("...nor does gathering", (pcall(function() gathered = B:GatherContribution() end)), true)
    Expect("...and keeps nothing", gathered, false)
    env.Spoken.Contribute[name] = method
end

-- A page the corpus already has is not a gap: the complaint there is a report, not a payload.
local REGISTRY_1 = "Hillsbrad Town Registry\n\nWe the people of Hillsbrad do solemny swear our faith and devotion to the Alliance maintained by the great monarchs, King Magni Bronzebeard of Ironforge and King Anduin Wrynn of Stormwind.\n\nHerein lies the town registry for purposes of governing this fair city in the foothills of the great Alterac Mountains as well as serving as a record of those who have paid their taxes to their Kings and to the great almighty Alliance."
stub.ShowPage({ title = "Hillsbrad Town Registry", number = 1, text = REGISTRY_1 })
Expect("a page the corpus carries is not a gap", B:HasContributionGap(), false)
-- One laid out its own way is found by most of its words and played, but its words are new.
stub.ShowPage({ title = "Hillsbrad Town Registry", number = 1, text = string.gsub(REGISTRY_1, "\n\n", " "), hasNext = true })
Expect("a page found by most of its words is played", B:PageOnScreen(), 261)
Expect("...and is still a gap, for the words on screen", B:HasContributionGap(), true)

-- Mail is the player's own correspondence and never leaves their client.
stub.ShowPage({ title = "A letter", number = 1, text = UNKNOWN, creator = "Somebody" })
Expect("mail is never contributed", B:CaptureContribution(), nil)
Expect("...and offers no button", B:HasContributionGap(), false)

------------------------------------------------------------------------------- Show()
-- The first-click choice between one line and gathering is gather_test.lua's; here the
-- player has already answered it, so Show() goes straight to the payload.
env.Spoken.Gather:SetIntroduced()
-- Compression must run on the click alone -- see the perf comment on ShowContribution -- so
-- this spies on Encode rather than merely trusting the comment: an assertion that only reads
-- the source would still pass if a future edit moved the call into CaptureContribution.
stub.ShowPage({ title = "Ledger of Nothing", number = 2, text = UNKNOWN })
local encodeCalls = 0
local realEncode = env.Spoken.Contribute.Encode
env.Spoken.Contribute.Encode = function(...)
    encodeCalls = encodeCalls + 1
    return realEncode(...)
end
B:HasContributionGap()
B:CaptureContribution()
Expect("HasContributionGap/CaptureContribution never encode", encodeCalls, 0)

B:ShowContribution()
Expect("...only Show() does", encodeCalls, 1)
local box = env.Spoken.ContributeBox
Expect("Show() puts a link in the box, not the raw envelope",
    box.editBox:GetText():match("^https://spoken%.quest/contribute#e1=") ~= nil, true)
Expect("...with the link hint", box.hint:GetText(), "Copy this and open it in your browser:")
env.Spoken.Contribute.Encode = realEncode

-- The fallback an older bundled Spoken still gets: no Encode at all.
env.Spoken.Contribute.Encode = nil
B:ShowContribution()
Expect("...falls back to the raw envelope when Encode is absent",
    box.editBox:GetText():match("^!SPOKEN1 readables\n") ~= nil, true)
Expect("...with the old two-copy hint", box.hint:GetText(), "Press Ctrl+C, then paste it at:")
Expect("...and the address shown again", box.address:GetText(), "https://spoken.quest/contribute")
env.Spoken.Contribute.Encode = realEncode

---------------------------------------------------------------- a report names the pack that played
do
    local played = { pageId = 1231, packFolder = "SpokenReadablesAudio_deDE_stimmen", voice = "deDE_stimmen" }
    local named = B:ReportContext(1231, played)
    Expect("a report on a team's clip names its folder and team",
        named:match("\npackFolder=SpokenReadablesAudio_deDE_stimmen\npackTeam=stimmen\n") ~= nil, true)
    local plain = B:ReportContext(1231, { pageId = 1231, packFolder = "SpokenReadablesAudio_deDE", voice = "deDE" })
    Expect("...a plain pack's clip names its folder", plain:match("\npackFolder=SpokenReadablesAudio_deDE\n") ~= nil, true)
    Expect("...and no team", plain:match("\npackTeam=") == nil, true)
    local clipFor = B.ClipFor
    B.ClipFor = function() return played end
    Expect("a report with no clip names the pack the page would play from",
        B:ReportContext(1231):match("\npackTeam=stimmen\n") ~= nil, true)
    B.ClipFor = clipFor
end

os.exit(Failures() == 0 and 0 or 1)

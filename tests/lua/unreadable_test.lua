-- A page or a greeting in a language the character does not know: told by the client's own made-up
-- words, never read or gathered, with a notice in its place. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local world = stub.world
local SPOKEN = here .. "/../../addons/Spoken/"
local READABLES = here .. "/../../addons/Spoken_Readables/"
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local Expect, Failures = H.Expecter(print)

local WRITTEN = "It is written in an unfamiliar language."
local SAID = "They speak an unfamiliar language."
local WRITTEN_PAGE = "nfe8dab2f-7a36-4f80-a676-424bfe154a8c"
local SPOKEN_PAGE = "n1faf24bb-708d-4a81-99d0-82a5cb6559e6"

local SKONK = "Forthis dana skilde nuff\n\nFaergas regen goth noth gol novas nud gol methrine va aetwinter. " ..
    "Novas vohl uden methrine lars nuff mod thor ve veld, veld aetwinter."
local SKONK_READ = "Skonk's list second page\n\nGriffin taste real good but ogres ate all griffins in " ..
    "highlands. Skonk hear more griffins live past big wall to west, near mountains."
local BAELANN = "Me, o ealdor Veldbarad. Bor nud faergas me thor se o daegil aldonoth? Majis Y gol nuff nud."

---------------------------------------------------------------- telling one
stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers()
local env = stub.LoadSpoken(SPOKEN)
local function Is(text) return Spoken:IsUnreadable(text) end
Expect("a scrambled page is told", Is(SKONK), true)
Expect("...and the same page as its readers see it is not", Is(SKONK_READ), false)
Expect("one with its words cut short, as in French", Is("Rakir thorj zila zilthuras az matheredor maz karkun, archim."), true)
Expect("one written without spaces, as in Chinese", Is("Bwoyar Fus'obeahBwoyar  Fus'obeah   FidongSmadda  Fus'obeah  Mek"), true)
Expect("one with hyphens", Is("Ok-hoga Ganrokh - Rugosh we mok Gimil"), true)
Expect("one with dashes and an ellipsis", Is("Novas vohl—uden methrine—lars nuff… mod thor… ve veld"), true)
Expect("one with quotes and hard spaces", Is("“Novas vohl” uden\194\160! «methrine» lars nuff\194\160?"), true)
Expect("a real line of words that are on the lists too", Is("Do we have a deal?"), false)
Expect("...of single letters", Is("I am so smart!  S-M-R-T!"), false)
Expect("...in another language", Is("¿Vienes a recoger o a dejar algo?"), false)
-- Blizzard's own gibberish, the same for every character.
Expect("a map in made-up words with a note beside them", Is("Mogodun- z kost a-hine ta golg gar thon- kha z'ta gor " ..
    "weard-hald <The map is in a strange tongue, with a clear point of interest indicated.>"), false)
Expect("no text at all", Is(nil), false)

---------------------------------------------------------------- a page
local function LoadReadables(pages)
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers()
    _G.SpokenReadablesSettings = nil
    _G.SpokenReadablesAudioPacks = pages and { SpokenReadablesAudio = { version = 1, addon = "SpokenReadablesAudio", pages = pages } } or nil
    env = stub.LoadSpoken(SPOKEN)
    env.Addon:Enable()
    local B = {}
    for _, file in ipairs({ "Locale/enUS", "Checksum", "Core", "Language", "Opener", "Reader", "Contribute", "Audio", "Playlist",
        "UI/PlayButton", "Events", "Commands" }) do
        assert(loadfile(READABLES .. file .. ".lua"))("Spoken_Readables", B)
    end
    B:InitDB()
    -- Kept in Spoken's profile, so the last case's would carry over.
    _G.SpokenReadablesSettings.autoplay, _G.SpokenReadablesSettings.stopOnClose = true, false
    B:SetupSource()
    dofile(READABLES .. "Data/Books.lua")
    local data = B:Data()
    data.books.nskonk = { title = "Skonk's List", pages = { "nskonk-1", "nskonk-2" } }
    data.pages["nskonk-1"] = { book = "nskonk", number = 1, text = "Skonk's list first page" }
    data.pages["nskonk-2"] = { book = "nskonk", number = 2, text = SKONK_READ }
    data.owners.item[283389] = "nskonk"
    return B
end

_G.ItemTextGetMaterial = function() return "Stone" end
local function Open(B, number, text)
    B.openedBy = { { kind = "item", id = 283389 } }
    stub.ShowPage({ title = "Skonk's List", number = number, text = text, hasNext = number == 1 })
    return B:OnTextReady()
end

local VOICED = { ["nskonk-1"] = { file = "skonk-1", len = 9 }, ["nskonk-2"] = { file = "skonk-2", len = 9 },
    [WRITTEN_PAGE] = { file = "notice", len = 2.5 } }
local B = LoadReadables(VOICED)
Open(B, 2, SKONK_READ)
Expect("a character who can read the page hears it", (Spoken:GetCurrent() or {}).pageId, "nskonk-2")

B = LoadReadables(VOICED)
Open(B, 2, SKONK)
local clip = Spoken:GetCurrent() or {}
Expect("one who cannot does not hear the readable words", clip.pageId, nil)
Expect("...but the notice, from the voice pack", clip.path, [[Interface\AddOns\SpokenReadablesAudio\Sounds\notice.mp3]])
Expect("...with its words", (clip.present or {}).transcript, WRITTEN)
Expect("...with a picture of what is open", clip.present and clip.present.portrait.texture, B.MATERIALS.Stone)
Expect("...under the book's name", (clip.present or {}).header, "Skonk's List")
Expect("...and has found the book", SpokenReadablesCharacter.found.nskonk, true)
Expect("the page is not offered to be sent", B:CaptureContribution(), nil)
Expect("...nor to be played", B:PageOnScreen(), nil)
B.source:Remove(Spoken:GetCurrent())
Open(B, 1, SKONK .. " Uden.")
Expect("turning the page does not say it again", Spoken:GetQueueSize(), 0)
for number = 3, 8 do Open(B, number, SKONK .. string.rep(" Uden.", number)) end
Expect("...however many there are", Spoken:GetQueueSize(), 0)
Open(B, 1, "Novas vohl uden.")
Expect("a later page too short to tell is not read either", Spoken:GetQueueSize(), 0)
Expect("...nor offered to be played", B:PageOnScreen(), nil)
Expect("...nor to be sent", B:CaptureContribution(), nil)
stub.ClosePage(); B:OnTextClosed()
Open(B, 2, SKONK)
Expect("...opening the book again does", Spoken:GetQueueSize(), 1)

B = LoadReadables(VOICED)
Open(B, 2, SKONK)
B.source:Remove(Spoken:GetCurrent())
stub.ShowPage({ title = "Another Letter", number = 1, text = SKONK })
B:OnTextReady()
Expect("another book opened over it has its own notice", Spoken:GetQueueSize(), 1)
B.source:Remove(Spoken:GetCurrent())
Open(B, 2, SKONK_READ)
Expect("...and one that can be read is read", (Spoken:GetCurrent() or {}).pageId, "nskonk-2")

B = LoadReadables(VOICED)
B:PlayFrom("nskonk-1", nil, true)
Expect("a book played from the Compendium", (Spoken:GetCurrent() or {}).pageId, "nskonk-1")
Open(B, 2, SKONK)
Expect("...plays on when its scrambled copy is opened", (Spoken:GetCurrent() or {}).pageId, "nskonk-1")

B = LoadReadables(VOICED)
Open(B, 1, "Skonk's list first page")
Expect("a book started from a page it could read", (Spoken:GetCurrent() or {}).pageId, "nskonk-1")
Open(B, 2, SKONK)
Expect("...stops at one it cannot", (Spoken:GetCurrent() or {}).key, "unreadable:written")
Expect("...with none of its pages to follow", B.following.nskonk, nil)

B = LoadReadables(VOICED)
Open(B, 2, SKONK)
stub.ClosePage(); B:OnTextClosed()
Expect("closing the book leaves the notice playing", Spoken:GetQueueSize(), 1)
B = LoadReadables(VOICED)
_G.SpokenReadablesSettings.stopOnClose = true
Open(B, 2, SKONK)
stub.ClosePage(); B:OnTextClosed()
Expect("...but not with Stop When Book Closes on", Spoken:GetQueueSize(), 0)

B = LoadReadables({ [WRITTEN_PAGE] = { file = "notice", len = 0 } })
Open(B, 2, SKONK)
Expect("a recording of no known length still ends", (Spoken:GetCurrent() or {}).length, 4)

B = LoadReadables(VOICED)
_G.SpokenReadablesSettings.autoplay = false
Open(B, 2, SKONK)
Expect("with Read Automatically off nothing is said", Spoken:GetQueueSize(), 0)
Open(B, 1, "Novas vohl uden.")
Expect("...and a short page has no Play either", B:PageOnScreen(), nil)

B = LoadReadables({ ["nskonk-2"] = VOICED["nskonk-2"] })
Open(B, 2, SKONK)
clip = Spoken:GetCurrent() or {}
Expect("a pack without the notice shows its words", clip.textOnly, true)
Expect("...for a while", clip.length, 4)
B = LoadReadables({ ["nskonk-2"] = VOICED["nskonk-2"] })
env.Addon.db.profile.Frame.Style = "none"
Open(B, 2, SKONK)
Expect("...and with no narrator to show them, nothing", Spoken:GetQueueSize(), 0)

---------------------------------------------------------------- a greeting
local TRAINER, TABLET = 257008, 169294
local REAL = "Yes, I trained Veldbarad. Did you come here to learn the arcane arts?"
local function Boot(pages)
    stub.SetClient("11509"); stub.ResetSound(); stub.ResetTimers(); stub.SetLocale("enUS")
    world.questID = 0; stub.ShowPanel(nil); world.gossipText = nil; world.greetingText = nil
    _G.SpokenQuestsSettings = nil
    _G.SpokenReadables = nil
    local VO = stub.LoadQuests(QUESTS, SPOKEN)
    if pages then
        Spoken:RegisterSource("readables", { title = "Readables", recording = function(page) return pages[page] end })
    end
    VO.Addon:OnInitialize()
    VO.DataModules:Register("TestPack", { SoundLengthLookupByFileName = { real = 3 }, LookupLocale = "enUS",
        GetSoundPath = function(_, fileName) return fileName .. ".ogg" end,
        GossipLookupByNPCID = { [TRAINER] = { [REAL] = "real" } } })
    stub.Advance(2)
    world.npcName = "Baelann Swiftcurrent"; world.npcGUID = "Creature-0-0-0-0-" .. TRAINER .. "-0"
    return VO
end

local VO = Boot({ [SPOKEN_PAGE] = { path = [[Interface\AddOns\SpokenReadablesAudio\Sounds\said.ogg]], length = 2 } })
world.gossipText = REAL
VO.Addon:GOSSIP_SHOW()
Expect("a character who knows the language hears the greeting", (Spoken:GetCurrent() or {}).fileName, "real")

VO = Boot({ [SPOKEN_PAGE] = { path = [[Interface\AddOns\SpokenReadablesAudio\Sounds\said.ogg]], length = 2 } })
world.gossipText = BAELANN
VO.Addon:GOSSIP_SHOW()
clip = Spoken:GetCurrent() or {}
Expect("one who does not hears the notice", clip.path, [[Interface\AddOns\SpokenReadablesAudio\Sounds\said.ogg]])
Expect("...with its words", (clip.present or {}).transcript, SAID)
Expect("...and has nothing to send", VO.Contribute:Capture(), nil)
local report = VO.Contribute:ReportContext(clip)
Expect("a report of it names the NPC", report ~= nil and report:find("Baelann", 1, true) ~= nil, true)
Expect("...and leaves the scrambled words out", report ~= nil and report:find("ealdor", 1, true), nil)

VO = Boot({ [SPOKEN_PAGE] = { path = [[Interface\AddOns\SpokenReadablesAudio\Sounds\said.ogg]], length = 2 } })
local function Queued() return #VO.Player:Queued() end
world.gossipText = BAELANN
VO.Addon:GOSSIP_SHOW()
local first = Spoken:GetCurrent()
world.npcName = "Syriel Nightrain"; world.npcGUID = "Creature-0-0-0-0-254345-0"
VO.Addon:GOSSIP_SHOW()
Expect("a second NPC has a notice of its own", Queued(), 2)
Expect("...which is not the first one's", VO.Player:Queued()[2].key ~= first.key, true)
for _, line in ipairs({ unpack(VO.Player:Queued()) }) do VO.Player:Remove(line) end
C_GossipInfo.SelectOption(1)
world.gossipText = BAELANN .. " Uden."
VO.Addon:GOSSIP_SHOW()
Expect("the pages after it do not say it again", Queued(), 0)
VO.Addon:GOSSIP_SHOW("GOSSIP_SHOW", true)
Expect("...unless asked with Play", Queued(), 1)
VO.Player:Remove(VO.Player:Queued()[1])
VO.Addon:GOSSIP_CLOSED()
world.gossipText = BAELANN .. " Lars."
VO.Addon:GOSSIP_SHOW()
Expect("...or the window is opened again", Queued(), 1)

VO = Boot()
world.gossipText = BAELANN
VO.Addon:GOSSIP_SHOW()
clip = Spoken:GetCurrent() or {}
Expect("with no recording of it, its words show", clip.textOnly and clip.present.transcript, SAID)
Expect("an object's is written, not spoken", (function()
    local line = { event = VO.Enums.SoundEvent.Gossip, text = BAELANN, unitIsObjectOrItem = true,
        unitGUID = "GameObject-0-0-0-0-" .. TABLET .. "-0", name = "Tablet of the Seven" }
    return VO.DataModules:PrepareSound(line) and line.packText
end)(), WRITTEN)

print(Failures() == 0 and "All unreadable text tests passed" or (Failures() .. " failed"))
os.exit(Failures() == 0 and 0 or 1)

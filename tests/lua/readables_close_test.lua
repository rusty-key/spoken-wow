-- Close Book When Done Reading: the book shuts once its last page has been heard, which is also what
-- gives back the interface DialogueUI's book view hides. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local READABLES = here .. "/../../addons/Spoken_Readables/"
local Expect, Failures = H.Expecter(print)

_G.SpokenReadablesAudioPacks = {
    SpokenReadablesAudio = {
        version = 1, addon = "SpokenReadablesAudio", quality = "high", bitrate = 128,
        pages = {
            [15] = { file = "15", len = 2 },
            [261] = { file = "261", len = 2 },
            [262] = { file = "262", len = 2 },
            [265] = { file = "265", len = 2 },
        },
    },
}

local LETTER = "Hello Morgan,\n\nBusiness in Goldshire is brisk."
local REGISTRY_1 = "Hillsbrad Town Registry\n\nWe the people of Hillsbrad do solemny swear our faith and devotion to the Alliance maintained by the great monarchs, King Magni Bronzebeard of Ironforge and King Anduin Wrynn of Stormwind.\n\nHerein lies the town registry for purposes of governing this fair city in the foothills of the great Alterac Mountains as well as serving as a record of those who have paid their taxes to their Kings and to the great almighty Alliance."

local function LoadReadables()
    local SpokenReadables = {}
    for _, file in ipairs({ "Locale/enUS", "Checksum", "Core", "Language", "Reader", "Audio", "Playlist",
        "Events", "Commands" }) do
        local chunk = assert(loadfile(READABLES .. file .. ".lua"))
        chunk("Spoken_Readables", SpokenReadables)
    end
    return SpokenReadables
end

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers()
_G.SpokenReadablesSettings = nil
local env = stub.LoadSpoken(SPOKEN)
env.Addon:Enable()
local B = LoadReadables()
B:InitDB()
B:SetupSource()
dofile(READABLES .. "Data/Books.lua")
SpokenReadablesData.index["William's Shipment"][1][B:ChecksumOf(LETTER)] = 15

---------------------------------------------------------------- readable items in the bags
local bagItems = {}
_G.C_Container = {
    GetContainerNumSlots = function(bag) return bag == 1 and 4 or 0 end,
    GetContainerItemID = function(bag, slot) return bag == 1 and bagItems[slot] or nil end,
}
SpokenReadablesCharacter.found = {}
bagItems[2] = 745 -- Report: Kobolds, a quest item in the corpus.
stub.FireEvent("BAG_UPDATE_DELAYED")
Expect("a carried note is found", B:IsBookFound(209), true)
Expect("carrying a note does not start narration", #Spoken:GetQueue(), 0)
Expect("carrying a note does not mark it heard", B:HasReadBook(209), false)
_G.C_Container = nil

---------------------------------------------------------------- readables of completed quests
-- This addon's frame alone: Spoken's own would open its welcome window over the rest of the test.
local function EnterWorld()
    B.eventFrame:GetScript("OnEvent")(B.eventFrame, "PLAYER_ENTERING_WORLD")
end
local done = {}
_G.C_QuestLog = { IsQuestFlaggedCompleted = function(id) return done[id] == true end }
_G.SpokenReadablesPlaces = { books = {
    [209] = { kind = "carried" }, [15] = { kind = "carried", quests = { 10, 20 } },
    [261] = { kind = "carried", quests = { 30 } },
} }
SpokenReadablesCharacter.found = {}
EnterWorld()
Expect("no quest completed, or its history not loaded yet, finds nothing", next(SpokenReadablesCharacter.found), nil)
done[20] = true
EnterWorld()
Expect("a completed quest finds its readable", B:IsBookFound(15), true)
Expect("...without marking it heard", B:HasReadBook(15), false)
Expect("...or starting narration", #Spoken:GetQueue(), 0)
Expect("a quest not completed leaves its readable locked", B:IsBookFound(261), false)
Expect("a readable no quest gives stays locked", B:IsBookFound(209), false)
SpokenReadablesPlaces.books[209].quests = { 20 }
EnterWorld()
Expect("a quest a later Places.lua adds finds its readable too", B:IsBookFound(209), true)
_G.C_QuestLog, _G.SpokenReadablesPlaces = nil, nil

SpokenReadablesData.owners.item[990003] = 209
SpokenReadablesData.owners.item[700] = 209
B.itemForBook = nil
Expect("a book with two items takes the lowest id", B:ItemForBook(209), 700)
SpokenReadablesData.owners.item[990003], SpokenReadablesData.owners.item[700] = nil, nil
B.itemForBook = nil

_G.GetItemInfoInstant = function(itemID) return itemID, "Quest", "Note", "", 123456 end
local icon, crop = B:ItemIcon(209)
Expect("a carried readable takes its item's icon", icon, 123456)
Expect("the item icon comes with Spoken's crop", crop ~= nil, true)
Expect("a world object has no item icon", B:ItemIcon(2104), nil)

-- The client's CloseItemText: the window goes and ITEM_TEXT_CLOSED follows.
local closed = 0
_G.CloseItemText = function()
    closed = closed + 1
    stub.ClosePage()
    stub.FireEvent("ITEM_TEXT_CLOSED")
end

local function OpenLetter()
    stub.ShowPage({ title = "William's Shipment", number = 1, text = LETTER })
    stub.FireEvent("ITEM_TEXT_READY")
end

local function OpenRegistry()
    stub.ShowPage({ title = "Hillsbrad Town Registry", number = 1, text = REGISTRY_1, hasNext = true })
    stub.FireEvent("ITEM_TEXT_READY")
end

--- Pages to be read: the book's page in the queue and those to follow it (Read Book as One Line).
local function Queued()
    local count = 0
    for _, clip in ipairs(Spoken:GetQueue()) do
        if clip.pageId then count = count + 1 end
    end
    for _, entry in pairs(B.following or {}) do count = count + #entry.pages end
    return count
end

local function Reset()
    B:StopReading()
    stub.Advance(1)
    if B.lastPage then stub.ClosePage(); stub.FireEvent("ITEM_TEXT_CLOSED") end
    closed = 0
end

---------------------------------------------------------------- off, as it ships
Expect("off by default", SpokenReadablesSettings.closeWhenRead, false)
OpenLetter()
Expect("a letter is read", Queued(), 1)
stub.Advance(4)
Expect("...and with the setting off it stays open once heard", closed, 0)
Expect("...still on screen", B.lastPage, 15)
Reset()

---------------------------------------------------------------- on
SpokenReadablesSettings.closeWhenRead = true
OpenLetter()
stub.Advance(4)
Expect("a one-page letter closes once it has been heard", closed, 1)
Expect("...and is no longer on screen", B.lastPage, nil)
Reset()

OpenLetter()
B:StopReading()
stub.Advance(4)
Expect("stopped by hand, it stays open", closed, 0)
Reset()

OpenLetter()
stub.ClosePage(); stub.FireEvent("ITEM_TEXT_CLOSED")
stub.Advance(4)
Expect("shut before the end, nothing is closed after it", closed, 0)
Reset()

-- Another book open by the time the letter ends: that one is not the letter's to close.
OpenLetter()
stub.ShowPage({ title = "Hillsbrad Town Registry", number = 1, text = REGISTRY_1, hasNext = true })
B.lastPage = B:PageOnScreen()
stub.Advance(4)
Expect("another book open when it ends is left open", closed, 0)
Reset()

---------------------------------------------------------------- a book of several pages
OpenRegistry()
Expect("the registry queues its pages", Queued(), 3)
stub.Advance(2.2)
Expect("its first page heard, the book stays open", closed, 0)
stub.Advance(6)
Expect("its last page heard, it closes, though the reader stayed on page 1", closed, 1)
Reset()

SpokenReadablesSettings.readWholeBook = false
OpenRegistry()
Expect("with Read Whole Book off, only page 1 is queued", Queued(), 1)
stub.Advance(4)
Expect("...and hearing it leaves the book open to turn", closed, 0)
SpokenReadablesSettings.readWholeBook = true
Reset()

-- Its last page silent: nothing is left to hear once page 2 has been read.
local voiced = SpokenReadablesAudioPacks.SpokenReadablesAudio.pages[265]
SpokenReadablesAudioPacks.SpokenReadablesAudio.pages[265] = nil
OpenRegistry()
Expect("a book whose last page is silent queues the rest", Queued(), 2)
stub.Advance(6)
Expect("...and closes once its last voiced page has been heard", closed, 1)
SpokenReadablesAudioPacks.SpokenReadablesAudio.pages[265] = voiced
Reset()

---------------------------------------------------------------- the command
SlashCmdList["SPOKENREADABLES"]("close")
Expect("/spw close toggles it", SpokenReadablesSettings.closeWhenRead, false)
SlashCmdList["SPOKENREADABLES"]("close")
Expect("...and back", SpokenReadablesSettings.closeWhenRead, true)

print(Failures() == 0 and "All readables close tests passed" or (Failures() .. " failed"))
os.exit(Failures() == 0 and 0 or 1)

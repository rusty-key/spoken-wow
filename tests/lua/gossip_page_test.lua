-- Gossip's settings page: nested under Spoken's beside the other parts', laid out by Spoken's
-- UI/Layout.lua, with its own switch above everything. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local QUESTS = here .. "/../../addons/Spoken_Quests/"
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
stub.settingsCategories = {}; stub.ldbObjects = {}; stub.dbIcons = {}
stub.world.questID = 0; stub.ShowPanel(nil)
_G.SpokenQuestsSettings = nil
-- Installed: the Gossip pack, and Alliance's, which holds no gossip.
stub.SetAddOns({
    { folder = "SpokenQuestsAudioGossip", meta = { ["X-VoiceOver-DataModule-Version"] = "1", Version = "2.2.0",
        Title = "Spoken Audio: Gossip" } },
    { folder = "SpokenQuestsAudioAlliance", meta = { ["X-VoiceOver-DataModule-Version"] = "1", Version = "2.2.0",
        Title = "Spoken Audio: Quests - Alliance" } },
})
local VO = stub.LoadQuests(QUESTS, SPOKEN)
VO.Addon:OnInitialize()
_G.SpokenEnv.Addon:Enable()
local QuestsPanel = stub.LoadQuestsPanel(QUESTS, VO)
QuestsPanel:Setup()
local Panel = VO.GossipSettingsPanel
Panel:Setup()
local L, Spoken = VO.L, _G.Spoken
local W = Spoken:Words()

Expect("the page is registered", Panel.page and Panel.page.category ~= nil, true)
local mine = 0
for _, registered in ipairs(stub.settingsCategories) do
    if registered.name == L.OPT_GOSSIP_PAGE_TITLE then mine = mine + 1 end
end
Expect("...as one entry named for the part", mine, 1)
Expect("...nested under Spoken's", Panel.page.category.parent and Panel.page.category.parent.name, "Spoken")

local content = Panel.panel.content
local headings, buttons, boxes = {}, {}, {}
for _, child in ipairs(content.children) do
    if child.layoutHeading then
        table.insert(headings, child.text)
    elseif type(child.text) == "string" and child.text ~= "" and child.scripts and child.scripts.OnClick then
        table.insert(buttons, child)
    elseif type(child.text) == "table" and child.text.text then
        boxes[child.text.text] = child
    end
end
Expect("the sections are When to Read, Reading History and Muted NPCs and Lines", table.concat(headings, "|"),
    W.MODULE_WHEN .. "|" .. W.MODULE_HISTORY .. "|" .. L.OPT_MUTED_NPCS)
-- Voice packs, the test line and Report a Problem are on the Quests page and Spoken's, for every part.
Expect("no voice pack rows and no test line on this page", #buttons, 2)

---------------------------------------------------------------- the part's own switch
local switch = boxes[W.MODULE_SWITCH]
Expect("the page opens with the part's switch", switch ~= nil, true)
Expect("...on, as the part is", switch:GetChecked(), true)
local greetings
for _, child in ipairs(content.children) do
    if child.dropdownInit and child.layoutLabel and child.layoutLabel.text == L.OPT_PANEL_GREETINGS then greetings = child end
end
Expect("the rows under it are live", greetings.dropdownDisabled or false, false)
local originalThrall = boxes[L.OPT_OG_THRALL]
Expect("Original Thrall Speech is shown to a player listening in English", originalThrall and originalThrall:IsShown(), true)
switch:SetChecked(false)
switch:GetScript("OnClick")(switch)
Expect("clicking it turns the part off for Spoken", Spoken:IsPartOn("gossip"), false)
Expect("...and leaves the quests part on", Spoken:IsPartOn("quests"), true)
Panel.panel.layout:Refresh()
Expect("...greying what is under it, saying why", greetings.layoutReason, W.REASON_PART_OFF)
Expect("...but not the switch itself", switch.layoutReason, nil)
switch:SetChecked(true)
switch:GetScript("OnClick")(switch)
Expect("turning it on again makes the part read", Spoken:IsPartOn("gossip"), true)

---------------------------------------------------------------- shared rows on the Quests page
-- Read Automatically and Stop When Window Closes cover the Gossip window too, so the Quests page
-- keeps them live while Gossip is on, whatever Quests is.
local function QuestsRow(text)
    for _, child in ipairs(QuestsPanel.panel.content.children) do
        if type(child.text) == "table" and child.text.text == text then return child end
    end
end
local autoplayRow, stopRow, followupRow = QuestsRow(L.OPT_PANEL_AUTOPLAY), QuestsRow(L.OPT_PANEL_STOP_ON_CLOSE),
    QuestsRow(L.OPT_PANEL_FOLLOWUP)
Spoken:SetPartOn("quests", false)
QuestsPanel.panel.layout:Refresh()
Expect("with Quests off and Gossip on, Read Automatically stays live", autoplayRow.layoutReason, nil)
Expect("...and so does Stop When Window Closes", stopRow.layoutReason, nil)
Expect("...while quest-only rows grey", followupRow.layoutReason ~= nil, true)
Spoken:SetPartOn("gossip", false)
QuestsPanel.panel.layout:Refresh()
Expect("with both off, Read Automatically greys too", autoplayRow.layoutReason, W.REASON_PART_OFF)
Spoken:SetPartOn("gossip", true)
Spoken:SetPartOn("quests", true)
QuestsPanel.panel.layout:Refresh()

---------------------------------------------------------------- forgetting greetings
local db = VO.Addon.db
db.char.hasSeenGossipForNPC = { ["Creature-0-0-0-0-12345-0"] = true }
local forget
for _, button in ipairs(buttons) do if button.text == L.OPT_FORGET_GREETINGS then forget = button end end
Expect("Forget Greetings Heard is a button", forget ~= nil, true)
-- It only matters while a greeting is read once.
stub.PickDropdown(greetings, "Every Time"); Panel.panel.layout:Refresh()
Expect("...greyed while every greeting is read each time, saying why", forget.layoutReason, L.REASON_FORGET_GREETINGS)
stub.PickDropdown(greetings, "Once per Greeting"); Panel.panel.layout:Refresh()
Expect("...and live with a greeting read once", forget.layoutReason, nil)
forget.scripts.OnClick(forget)
Expect("...which clears this character's greetings heard", next(db.char.hasSeenGossipForNPC), nil)

---------------------------------------------------------------- muted NPCs
local forgetMuted
for _, button in ipairs(buttons) do if button.text == L.OPT_FORGET_MUTED_NPCS then forgetMuted = button end end
db.char.ignoredGossipNPCs = { [12345] = "Guard", o678 = "Strongbox" }
Panel.panel.layout:Refresh()
local list
for _, child in ipairs(content.children) do
    for _, row in ipairs(child.children or {}) do if row.unmute then list = child end end
end
local function Unmutes()
    local shown = {}
    for _, row in ipairs(list.children) do if row:IsShown() then table.insert(shown, row.unmute) end end
    return shown
end
Expect("each muted NPC has its own Unmute", #Unmutes(), 2)
-- The client draws nothing anchored inside a frame with no height.
Expect("...in a list as tall as its rows", list:GetHeight(), 2 * 26)
local first = Unmutes()[1]
first.scripts.OnClick(first)
Expect("...which unmutes that NPC alone", #Unmutes(), 1)
Expect("Unmute All is a button", forgetMuted ~= nil, true)
forgetMuted.scripts.OnClick(forgetMuted)
Expect("...which clears this character's muted NPCs", next(db.char.ignoredGossipNPCs), nil)

-- Mutes Apply To: switching moves what this character muted, so nothing starts speaking by itself.
local scope
for _, child in ipairs(content.children) do
    if child.dropdownInit and child.layoutLabel and child.layoutLabel.text == L.OPT_MUTES_APPLY then scope = child end
end
VO.Addon:SetNPCMutedKey(12345, "Guard", true)
VO.Addon:SetLineMutedKey("f184", "Beggar: Spare some change?", true)
Expect("a mute is this character's by default", db.char.ignoredGossipNPCs[12345], "Guard")
stub.PickDropdown(scope, L.OPT_MUTES_ACCOUNT)
Expect("All Characters keeps the NPC muted", VO.Addon:MutedNPCs()[12345], "Guard")
Expect("...on the account", db.global.ignoredGossipNPCs[12345], "Guard")
Expect("...and the line", db.global.mutedLines.f184 ~= nil, true)
Expect("the page lists both", #Unmutes(), 2)
-- An alt that muted an NPC of its own before the switch.
local main = db.char
db.char = { ignoredGossipNPCs = { [678] = "Banker" }, mutedLines = {} }
Expect("another character hears the account's mutes", VO.Addon:MutedNPCs()[12345], "Guard")
Expect("...and adds its own", db.global.ignoredGossipNPCs[678], "Banker")
db.char = main
stub.PickDropdown(scope, L.OPT_MUTES_CHARACTER)
Expect("This Character keeps what was muted", VO.Addon:MutedNPCs()[678], "Banker")
VO.Addon:SetNPCMutedKey(12345, nil, false)
Expect("...and an unmute no longer reaches the account", db.global.ignoredGossipNPCs[12345], "Guard")
stub.PickDropdown(scope, L.OPT_MUTES_ACCOUNT)
Expect("All Characters again does not bring back what was unmuted", VO.Addon:MutedNPCs()[12345], nil)
Expect("...and keeps what still is", VO.Addon:MutedNPCs()[678], "Banker")
stub.PickDropdown(scope, L.OPT_MUTES_ACCOUNT)
Expect("...as does choosing it twice", VO.Addon:MutedNPCs()[678], "Banker")
stub.PickDropdown(scope, L.OPT_MUTES_CHARACTER)
forgetMuted.scripts.OnClick(forgetMuted)
Expect("Unmute All clears the lines too", next(VO.Addon:MutedLines()), nil)

-- The list gives a line one row, so what it is named by must be one short line.
local realPrint = _G.print
_G.print = function() end
VO.Addon:ToggleLineMuted({ event = VO.Enums.SoundEvent.QuestAccept, questID = 33, title = "Wolves",
    text = "First.\n\nSecond. " .. string.rep("\208\150", 200) })
_G.print = realPrint
local named = VO.Addon:MutedLines()["q33:accept"]
Expect("a muted quest line is named on one line", string.sub(named, 1, 23), "Wolves: First. Second. ")
Expect("...cut short, between characters",
    string.match(named, "^Wolves: First%. Second%. (.*)%.%.%.$"), string.rep("\208\150", 65))
VO.Addon:ForgetMutes()

---------------------------------------------------------------- the packs that hold gossip
Expect("the part lists the packs that hold gossip, not Alliance's", table.concat(Spoken:GetSource("gossip").packs(), "|"),
    "Spoken Audio: Gossip")
Expect("the minimap menu heads its entries with the page's name", Spoken:GetSource("gossip").title, L.OPT_GOSSIP_PAGE_TITLE)

---------------------------------------------------------------- not listening in English
local audio = VO.Addon.db.profile.Audio
audio.VoiceLanguage, audio.FallbackLanguage = "deDE", "none"
Panel.panel.layout:Refresh()
Expect("Original Thrall Speech is hidden without English among the voices", originalThrall:IsShown(), false)
audio.FallbackLanguage = "enUS"
Panel.panel.layout:Refresh()
Expect("...and shown with English as the fallback", originalThrall:IsShown(), true)
audio.VoiceLanguage, audio.FallbackLanguage = nil, nil

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll gossip page tests passed")

-- The lore window and the story beside the map, built against the stub client with the art the
-- game has: the portrait frame, the spellbook's parchment and divider, the quest log's frame.
-- Each place is chosen, searched for and read back the way a player would. Run with
-- `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local PLACES = here .. "/../../addons/Spoken_Places/"
local Expect, Failures = H.Expecter(print)

stub.SetClient("11509"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
-- Spoken, which the module runs on: its round buttons are the pages' Play and Report.
-- Places is loaded, as the Compendium's page checks for the art it ships.
_G.IsAddOnLoaded = function(name) return name == "Spoken_Places" end
_G.SPELLBOOK_FONT_COLOR = { GetRGB = function() return 0.24, 0.15, 0.07 end }
-- EllesmereUI loaded, as its skinning API meets Spoken: the callback it would run at login is kept
-- for the section on its look, at the end. Until it runs, everything is as in the stock look.
local ellesmereCallback, ellesmereLook
_G.EllesmereUI = { RegisterSkin = function(_, fn) ellesmereCallback = fn end,
    RenderedLook = function() return ellesmereLook end }
stub.LoadSpoken(here .. "/../../addons/Spoken/").Addon:Enable()

-- The atlases the client has, as Blizzard's own frames use them (wow-ui-source, forever).
local ATLASES = { ["spellbook-Page-Right-C60"] = true, ["spellbook-divider"] = true, ["LFG-lock"] = true,
    ["QuestDetailsBackgrounds"] = true, ["questlog-frame"] = true, ["questlog-frame-filigree"] = true,
    ["uitools-icon-minimize"] = true, ["uitools-icon-checkbox"] = true,
    ["UI-QuestTrackerButton-Secondary-Collapse"] = true, ["UI-QuestTrackerButton-Secondary-Expand"] = true }
_G.C_Texture = { GetAtlasInfo = function(name) return stub.ListAtlas(name) or ATLASES[name] and { width = 64, height = 11 } or nil end }

-- The game's portrait frame: its title, portrait and close button, as PortraitFrameMixin has them.
local createFrame = _G.CreateFrame
local maxMin
-- The window's fold and unfold buttons, as the template makes them.
local foldFrame
-- The fold button EllesmereUI's look gives a window: the child with the arrow on it.
local function FoldsOf(window)
    local folds = {}
    for _, child in ipairs(window.children or {}) do if child.flatGlyph then table.insert(folds, child) end end
    return folds
end
local function FoldOf(window) local folds = FoldsOf(window) return folds[#folds] end
_G.CreateFrame = function(kind, name, parent, template)
    local frame = createFrame(kind, name, parent, template)
    if template == "PortraitFrameTemplate" then
        function frame:SetTitle(text) self.title = text end
        function frame:SetPortraitToAsset(path) self.portrait = path end
        frame.CloseButton = createFrame("Button", nil, frame)
        -- This file runs as Era, whose shared templates size Close 32 by 32.
        frame.CloseButton:SetSize(32, 32)
        frame.PortraitContainer = createFrame("Frame", nil, frame)
        frame.TitleContainer = { TitleText = frame:CreateFontString() }
    elseif template == "MaximizeMinimizeButtonFrameTemplate" then
        foldFrame = frame
        frame.MinimizeButton, frame.MaximizeButton = createFrame("Button", nil, frame), createFrame("Button", nil, frame)
        frame:SetSize(28, 28)
        maxMin = frame
    elseif template == "DefaultPanelFlatTemplate" then
        function frame:SetTitle(text) self.title = text end
    end
    frame.template = template
    -- A colour painted on a texture, kept to be read back: a page with no art is one.
    local createTexture = frame.CreateTexture
    function frame:CreateTexture(...)
        local texture = createTexture(self, ...)
        function texture:SetColorTexture(r, g, b, a) self.color = { r, g, b, a } end
        -- Where its top is set from, kept: the list's lines are read back by it.
        local setPoint = texture.SetPoint
        function texture:SetPoint(point, relativeTo, relativePoint, x, y, ...)
            if point == "TOPLEFT" then self.top = y end
            return setPoint(self, point, relativeTo, relativePoint, x, y, ...)
        end
        -- The masks on it, as the client keeps them.
        texture.masks = {}
        function texture:AddMaskTexture(mask) self.masks[mask] = true end
        function texture:RemoveMaskTexture(mask) self.masks[mask] = nil end
        return texture
    end
    return frame
end
_G.UISpecialFrames = _G.UISpecialFrames or {}
_G.WorldMapFrame = _G.WorldMapFrame or createFrame("Frame", "WorldMapFrame", UIParent)
_G.GetSubZoneText = function() return "" end
_G.tinsert = _G.tinsert or table.insert
_G.GameFontHighlight = _G.GameFontHighlight or { GetFont = function() return "font.ttf", 12 end }

local Z = H.NewZoneLore()
-- The world's name is the client's: no story of its own to take it from.
local mapName = Z.GetMapName
function Z:GetMapName(id) return id == 947 and "Azeroth" or mapName(self, id) end
Z.Zones = { [1411] = { name = "Durotar", full = "Durotar is a cracked, red land." },
    [1426] = { name = "Dun Morogh", pending = true },
    -- A city: a zone of its own, listed inside the zone around it.
    [1454] = { name = "Orgrimmar", full = "The orcs' city." },
    [1414] = { name = "Kalimdor", full = "The western continent." },
    [1415] = { name = "Eastern Kingdoms", full = "The eastern continent." },
    -- A map only another client has (Forever's, on Era): this client's C_Map has never heard of it.
    [2482] = { name = "Somewhere Else", full = "Another client's place." } }
local getMapInfo = _G.C_Map.GetMapInfo
_G.C_Map.GetMapInfo = function(id)
    if id == 2482 then return nil end
    if id == 947 then return { mapType = 0, name = "Azeroth" } end
    return getMapInfo(id)
end
Z.Subzones = { [1411] = { ["valley of trials"] = { name = "Valley of Trials", full = "Where the orcs learn." },
    ["sen'jin village"] = { name = "Sen'jin Village", pending = true },
    -- An area only Forever has: this client, Era, never lists it.
    ["camp forever"] = { name = "Camp Forever", full = "Only on Forever." } } }
Z.ForeverOnlyAreas = { [1411] = { ["camp forever"] = true } }
function Z:GetLore(mapID) return self.Zones[mapID] end
function Z:IsPending(entry) return entry and entry.pending or false end
function Z:GetSubzoneLore() return nil end
function Z:GetLoreWithFallback(mapID) return self.Zones[mapID], mapID end
function Z:GetPlayerMapID() return 1411 end
function Z:GetDisplayedMapID() return 1411 end
function Z:IsVoiceEnabled() return true end
function Z:HasAudio() return true end
function Z:IsPlayingLore() return false end
function Z:IsLoreAtHead() return false end
function Z:LoreClip() end
function Z:OnAudioChanged() end
function Z:OnMapChanged() end
function Z:CanContribute() return true end
function Z:ResolveAreaKey(name) return name and string.lower(name) end
function Z:ClearSubzone() self.selected = nil; self:RefreshPanel() end
-- Durotar has a picture; its areas have none.
function Z:Picture(mapID, key)
    if mapID == 1411 and not key then return "Pictures/zone-1411", "Pictures/Mask2" end
end
-- Every place listed, as with Unlock Undiscovered Places on, until the checks for the found-only
-- list below turn it off.
local showAll, found = true, {}
function Z:ShowsUndiscovered() return showAll end
function Z:IsFound(mapID, key) return found[key and (mapID .. "/" .. key) or tostring(mapID)] == true end
function Z:RefreshFound() end
Z.ToggleLoreWindow = nil
_G.hooksecurefunc = _G.hooksecurefunc or function() end

-- The page's line over a place's name comes from Audio.lua's PlaceAbove; the rest of that file
-- would replace this test's stand-in packs.
local audio = setmetatable({}, { __index = Z })
assert(loadfile(PLACES .. "Audio.lua"))("Spoken_Places", audio)
Z.PlaceAbove = audio.PlaceAbove
-- Layout is loaded again for this suite; Spoken's hook into its scroll bars stays.
local dressScrollBar = SpokenLayout.dressScrollBar
dofile(here .. "/../../addons/Spoken/UI/Layout.lua")
SpokenLayout.dressScrollBar = dressScrollBar
for _, file in ipairs({ "UI/LorePage", "UI/LoreWindow", "UI/OpenMap", "UI/MapPanel" }) do
    assert(loadfile(PLACES .. file .. ".lua"))("Spoken_Places", Z)
end

---------------------------------------------------------------- the lore window
Z:SetupLoreWindow()
-- The places are a tab of Azeroth's Compendium (UI/Compendium.lua); Z.window is the tab.
local compendium = _G.SpokenCompendium.window
local window = Z.window
Expect("built at login, hidden, and not made the tab the window first opens on",
    tostring(window ~= nil) .. "|" .. tostring(compendium:IsShown()) .. "|" .. tostring(_G.SpokenCompendium:Active()), "true|false|nil")
Expect("the places are a tab of Azeroth's Compendium, the game's portrait frame", compendium.template, "PortraitFrameTemplate")
Expect("...titled, with the Compendium's tome in its portrait", compendium.title .. "|" .. tostring(compendium.portrait),
    SpokenEnv.L.OPT_COMPENDIUM_TITLE .. "|Interface\\Icons\\INV_Misc_Book_11")
local close = compendium.CloseButton
local minimizeFrame
for _, child in ipairs(compendium.children or {}) do
    if type(child.MinimizeButton) == "table" then
        minimizeFrame = child
        break
    end
end
local minimize = minimizeFrame and minimizeFrame.MinimizeButton
local closePoint, closeRelative, closeRelativePoint, closeX, closeY = close:GetPoint()
local minimizeFramePoint, minimizeFrameRelative, minimizeFrameRelativePoint, minimizeFrameX, minimizeFrameY = minimizeFrame:GetPoint()
local minimizePoint, minimizeRelative, minimizeRelativePoint, minimizeX, minimizeY = minimize:GetPoint()
Expect("...the Era close button uses the Classic portrait-frame rail", close:GetWidth() .. "x" .. close:GetHeight()
    .. "|" .. closePoint .. "|" .. tostring(closeRelative == compendium) .. "|" .. closeRelativePoint
    .. "|" .. closeX .. "," .. closeY, "32x32|TOPRIGHT|true|TOPRIGHT|4,5")
Expect("...the Era minimize frame moves beside Close",
    minimizeFramePoint .. "|" .. tostring(minimizeFrameRelative == close) .. "|" .. minimizeFrameRelativePoint .. "|"
    .. minimizeFrameX .. "," .. minimizeFrameY, "TOPRIGHT|true|TOPLEFT|12,0")
Expect("...the minimize button keeps master's template child placement",
    minimize:GetWidth() .. "x" .. minimize:GetHeight() .. "|" .. minimizePoint .. "|"
    .. tostring(minimizeRelative == minimizeFrame) .. "|" .. minimizeRelativePoint .. "|" .. minimizeX .. "," .. minimizeY,
    "30x30|CENTER|true|CENTER|0,0")
Expect("...closed by Escape", _G.UISpecialFrames[#_G.UISpecialFrames], "SpokenCompendiumWindow")
local page = window.page
Expect("its story is on the spellbook's parchment", page.parchment, "spellbook-Page-Right-C60")
Expect("...in an inset of its own, as the list is, so their borders part them", window.pageInset.template,
    SpokenEnv.Version.Variant == "era" and "BackdropTemplate" or "InsetFrameTemplate")
Expect("...with no credit line on the page", page.credit, nil)
Expect("Report is the player's round button, the ring round the bug", page.report.ring ~= nil and page.report.glyph ~= nil, true)
Expect("...under the spellbook's divider", page.divider.atlas or page.divider.layoutAtlas or true, true)
Expect("built with nothing chosen, it is on where the player stands, never an empty page", page.title.text, "Durotar")

-- Where nothing the player stands in has a story: the continent they are on, not Azeroth, which
-- the list no longer holds.
local withFallback = Z.GetLoreWithFallback
Z.GetLoreWithFallback = function() return nil end
Z:ToggleLoreWindow()
Expect("with no story where the player stands, it lands on the continent they are on", page.title.text, "Kalimdor")
Expect("...the window with no tabs while the places are its only one", _G.SpokenCompendiumWindowTab1:IsShown(), false)
Z.GetLoreWithFallback = withFallback
_G.SpokenCompendium:Hide()
Z:ToggleLoreWindow()
Expect("opening it lands on where the player stands", page.title.text, "Durotar")
Expect("...the story in the spellbook's ink", page.body.ink and page.body.ink[1], 0.24)
local noPackWords = Z.PackLoreText
Z.PackLoreText = function(_, mapID, _, language) return mapID == 1411 and language == Z:GetLanguage() and "Pack words." or nil end
Z:RefreshLoreWindow()
Expect("a pack's words in the language read show on the page", page.body.text:GetText(), "Pack words.")
Z.PackLoreText = noPackWords
Z:RefreshLoreWindow()
Expect("...with Play and Report for it", page.target[1] == 1411 and page.play:IsShown() and page.report:IsShown(), true)
-- Hide Report Buttons is Spoken's; here, a Spoken that answers it, and the redraw its
-- REPORT_SETTINGS_CHANGED runs.
local spoken, reportsHidden = _G.Spoken, true
_G.Spoken = setmetatable({ AreReportButtonsHidden = function() return reportsHidden end }, { __index = spoken })
Z:RefreshLoreWindow()
Expect("Hide Report Buttons, in Spoken's settings, takes Report off the Compendium's page",
    page.report:IsShown(), false)
Expect("...Play taking its corner", page.play.anchor.point .. " " .. tostring(page.play.anchor.relativeTo == page.frame),
    "TOPRIGHT true")
Expect("...at the scroll bar's right edge, where the bar stands whether or not it shows",
    page.play.anchor.x, -page.right)
reportsHidden = false
Z:RefreshLoreWindow()
Expect("...and gives it back when it is off", page.report:IsShown(), true)
_G.Spoken = spoken

-- Play and Report tooltips: titles only.
do
    local env, state = _G.SpokenEnv, { started = false, paused = false }
    local clip = {}
    _G.SpokenEnv = { L = { PLAY = "Spoken Play", STOP = "Spoken Stop", REPLAY = "Spoken Replay" } }
    -- The story's line, in the queue once Play has started it, as Spoken's queue says it.
    local saved = { Z.LoreClip, Z.PlayLore }
    Z.LoreClip = function() return state.started and clip or nil end
    Z.PlayLore = function() state.started = true end
    _G.Spoken = setmetatable({ TogglePause = function() state.paused = not state.paused end,
        GetCurrent = function() return state.started and clip or nil end,
        IsPaused = function() return state.paused end,
        GetNowPlaying = function() return not state.paused and clip or nil end,
        LogMenuHint = function() return "Right-click: the debug log" end }, { __index = spoken })
    -- A button's tooltip, its lines as one, the pointer put on it; or as it stands, with `asIs`.
    local function Tip(button, asIs)
        if not asIs then
            GameTooltip.lines = nil
            if button.scripts.OnEnter then button.scripts.OnEnter(button) end
            for _, hook in ipairs(button.hooks.OnEnter or {}) do hook(button) end
        end
        return table.concat(GameTooltip.lines or {}, "|")
    end
    page:RefreshPlay()
    Expect("Play's tooltip keeps its title", Tip(page.play), "Spoken Play")
    page.play.scripts.OnClick(page.play)
    Expect("...a click still reads it", state.started, true)
    page.play.scripts.OnClick(page.play)
    Expect("...and Report's tooltip keeps its title", Tip(page.report), Z.L.OPT_REPORT_PROBLEM)
    _G.Spoken, _G.SpokenEnv = spoken, env
    Z.LoreClip, Z.PlayLore = saved[1], saved[2]
    page:RefreshPlay()
end
Expect("...and the zone's picture above the story", page.body.picture:IsShown() and page.body.picture:GetTexture(), "Pictures/zone-1411")
Expect("...its edge frayed by its mask", page.body.pictureMask:GetTexture(), "Pictures/Mask2")
Expect("...a little see-through, so the parchment shows in it", page.body.picture:GetAlpha(), 0.95)
Expect("...as wide as the words, up to its most", page.body.picture:GetWidth(), math.min(400, page.body.text:GetWidth()))
Expect("...centred over them", select(1, page.body.picture:GetPoint(1)) == "TOP"
    and select(2, page.body.picture:GetPoint(1)) == page.body.child, true)
local _, _, _, _, textTop = page.body.text:GetPoint(1)
Expect("...the words below it", textTop < -page.body.picture:GetHeight(), true)

-- The list: Durotar open, its two areas under it, Dun Morogh closed.
local rows = {}
local function Collect(frame)
    for _, child in ipairs(frame.children or {}) do
        if child.row then table.insert(rows, child) end
        Collect(child)
    end
end
Collect(window)
-- By each item's own name: a banner draws its name in capitals.
local shown = {}
for _, row in ipairs(rows) do if row.shown ~= false and row.row then table.insert(shown, row.row.label) end end
Expect("the places are a banner for each continent, no Azeroth above them, their zones' lines, the chosen zone open",
    table.concat(shown, "|"), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")

local function RowFor(label)
    for _, row in ipairs(rows) do if row.shown ~= false and row.row and row.row.label == label then return row end end
end
local function Shown()
    rows = {}; Collect(window)
    local labels = {}
    for _, row in ipairs(rows) do if row.shown ~= false and row.row then table.insert(labels, row.row.label) end end
    return table.concat(labels, "|")
end
Expect("a continent is a banner across the list, its name as it is", RowFor("Kalimdor").row.style == "banner"
    and RowFor("Kalimdor").label.text, "Kalimdor")
Expect("a zone is a line under it, with no picture or bar", RowFor("Durotar").row.style == "group" and RowFor("Durotar").row.nest, 0)
Expect("...the places found in it out of all and the share, beside its name", RowFor("Durotar").count.text,
    "0/3 • 0%")
Expect("...greyed with none found", RowFor("Durotar").row.none, true)
Expect("...its areas rows inside it", RowFor("Valley of Trials").row.leaf and RowFor("Valley of Trials").row.nest, 1)

-- The zone opened on is the chosen one, and its minus closes it: it used to open again at once.
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("a click on the open zone's line closes it, its areas gone", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar")
Expect("...the line no longer open", RowFor("Durotar").row.open, false)
Expect("...and the zone still the one chosen", page.title.text, "Durotar")
Expect("...its page with the zone's round portrait left of the title, the zone badge on it",
    page.headFace ~= nil and page.headFace.speaker.bullet == "zone" and page.shift > 0, true)
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("...and another opens it again", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Expect("...open once more", RowFor("Durotar").row.open, true)
RowFor("Valley of Trials").scripts.OnClick(RowFor("Valley of Trials"))
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("an area chosen, a click on its zone's line still closes it", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar")
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Shown()

-- The city inside Durotar: chosen, it opens under Durotar, which stays open.
RowFor("Orgrimmar").scripts.OnClick(RowFor("Orgrimmar"))
Expect("a city is listed inside the zone around it", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Expect("...a line, one level in, as an area is", RowFor("Orgrimmar").row.style == "group" and RowFor("Orgrimmar").row.nest,
    RowFor("Valley of Trials").row.nest)
Expect("...indented under its zone's line, 16 further in",
    RowFor("Orgrimmar").indent - RowFor("Durotar").indent, 16)
Expect("...and with no areas of its own, no numbers on it", RowFor("Orgrimmar").count.text, "")
Expect("...a found area's tick at the end of its row, where a padlock goes", RowFor("Valley of Trials").status.anchor.point,
    "CENTER")
Expect("...counted with the zone's areas", RowFor("Durotar").count.text:match("/(%d+)"), "3")
Expect("...the continent's banner counting what its zones' cards count, the city once",
    RowFor("Kalimdor").count.text:match("/(%d+)"), "3")
Expect("...its page says the zone it is in", page.title.text .. ": " .. page.sub.text.text, "Orgrimmar: In Durotar")
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("a click on the zone's line closes it with its city", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar")
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Shown()
Expect("...opened again, its city's line is open as it was left", RowFor("Orgrimmar").row.open, true)
RowFor("Orgrimmar").scripts.OnClick(RowFor("Orgrimmar"))
Expect("a click on the open city's line closes it alone, its zone still open",
    tostring(RowFor("Orgrimmar").row.open) .. "|" .. tostring(RowFor("Durotar").row.open), "false|true")

-- Dun Morogh given an area here, so its line has rows to open.
Z.Subzones[1426] = { coldridge = { name = "Coldridge Valley", full = "Where the dwarves start." } }
RowFor("Dun Morogh").scripts.OnClick(RowFor("Dun Morogh"))
Expect("a click on another zone's line opens it beside the open one, both keeping their areas", Shown(),
    "Eastern Kingdoms|Dun Morogh|Coldridge Valley|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
RowFor("Dun Morogh").scripts.OnClick(RowFor("Dun Morogh"))
Expect("...and closing it leaves the other open", Shown(),
    "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Z.Subzones[1426] = nil
Z:RefreshLoreWindow(); Shown()

-- A city with areas of its own: the city one place in its zone, and each of its areas another.
Z.Subzones[1454] = { ["valley of strength"] = { name = "Valley of Strength", full = "The city's heart." } }
Z:RefreshLoreWindow(); Shown()
Expect("a zone's line counts its city and the city's areas", RowFor("Durotar").count.text:match("/(%d+)"), "4")
Expect("...the city's line its own areas", RowFor("Orgrimmar").count.text:match("/(%d+)"), "1")
Expect("...the continent's banner what its zones' lines count", RowFor("Kalimdor").count.text:match("/(%d+)"), "4")
Expect("...and the zone's page what its line counts", (Z:PlaceLine(1411)), "In Kalimdor • 0 of 4 discovered")
Z.Subzones[1454] = nil
Z:RefreshLoreWindow(); Shown()

RowFor("Valley of Trials").scripts.OnClick(RowFor("Valley of Trials"))
Expect("choosing an area shows its story", page.title.text .. ": " .. page.body.text.text, "Valley of Trials: Where the orcs learn.")
Expect("...its page with the zone badge by the title, as a zone's", page.headFace.speaker.bullet == "zone" and page.shift > 0, true)
Expect("...says which zone it is in, in plain words", page.sub.text.text .. "|" .. tostring(page.sub.onClick), "In Durotar|nil")
Expect("a zone says which continent it is on, and its places discovered out of all, its city one of them, as its line counts",
    Z:PlaceLine(1411) .. "|" .. RowFor("Durotar").count.text:match("/(%d+)"), "In Kalimdor • 0 of 3 discovered|3")
Expect("a continent says it is in Azeroth, and what its banner counts", Z:PlaceLine(1414), "In Azeroth • 0 of 3 discovered")
Expect("...not counting a map this client has not got", RowFor("Somewhere Else"), nil)
Expect("an area only Forever has is not listed on another client", RowFor("Camp Forever"), nil)

-- Azeroth with a story: a banner of its own above the continents, which opens its page.
Z.Zones[947] = { name = "Azeroth", full = "The world." }
Z:RefreshLoreWindow()
Expect("Azeroth with a story is a banner above the continents, not a zone of Other Lands", Shown(),
    "Azeroth|Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Expect("...with nothing under it to open or count", RowFor("Azeroth").row.style .. "|" .. RowFor("Azeroth").count.text
    .. "|" .. tostring(RowFor("Azeroth").toggle:IsShown()), "banner||false")
Expect("...never locked", Z:IsLocked(947), false)
RowFor("Azeroth").scripts.OnClick(RowFor("Azeroth"))
Expect("a click on it shows its story", page.title.text .. ": " .. page.body.text.text, "Azeroth: The world.")
Expect("...its line saying what it holds", page.sub.text.text, "2 continents, 3 zones")
Expect("...read and reported as the world's", page.target[1] .. "|" .. tostring(page.target[2]), "947|nil")
Expect("...its row lit as chosen", RowFor("Azeroth").selected, true)
Expect("...and the continents still open below it", Shown(),
    "Azeroth|Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Z.Zones[947] = nil

RowFor("Sen'jin Village").scripts.OnClick(RowFor("Sen'jin Village"))
Expect("a place with no story says so, as every tab does", page.body.text.text, _G.SpokenCompendium.NotWritten())
Expect("...offers to Contribute one", page.contribute:IsShown(), true)
Expect("...a greyed Play, nothing to report", page.target == nil and page.play:IsShown() and not page.play:IsEnabled()
    and not page.report:IsShown(), true)
_G.SpokenCompendium.tabs.places.onShow(window); window.Refresh()
Expect("come back to from another tab, a place the player chose stays chosen", page.title.text, "Sen'jin Village")
_G.SpokenCompendium:Hide()
Z:ToggleLoreWindow()
Expect("closed and opened again, a place the player chose stays chosen", page.title.text, "Sen'jin Village")
-- The window's fold button: the game's template where the client has it, else the plain one.
local function Fold()
    for _, child in ipairs(compendium.children or {}) do
        if type(child.MinimizeButton) == "table" then return child.MinimizeButton.scripts.OnClick(child.MinimizeButton) end
        if child.normalTexture and tostring(child.normalTexture.texture):find("SmallerButton", 1, true) then
            return child.scripts.OnClick(child)
        end
    end
end
Fold()
Expect("folded, the window is the list without its page", window.pageInset:IsShown(), false)
_G.SpokenCompendium:Hide()
Z:ToggleLoreWindow()
Expect("...and opened again, it unfolds to its page", window.pageInset:IsShown(), true)

-- In the ink like every other page, not a lighter one that was hard to read, and still in it
-- after a re-wrap, which sets the text again.
local Art = Z.Art
local painted
local setTextColor = page.body.text.SetTextColor
page.body.text.SetTextColor = function(self, r, g, b) painted = { r, g, b }; return setTextColor(self, r, g, b) end
page.body.frame:SetWidth(page.body.frame:GetWidth() + 40)
page.body.frame.scripts.OnSizeChanged(page.body.frame)
Expect("...in the full ink once the page re-wraps it", painted and painted[1], Art.INK[1])
page.body.text.SetTextColor = setTextColor

-- A list scrolled further than it now reaches comes back to its end.
local listBar = window.listBar
listBar.frame:SetHeight(100)
listBar.child:SetHeight(300)
listBar.frame:SetVerticalScroll(500)
listBar:UpdateScrollBar()
Expect("a list shorter than where it was scrolled comes back to its end", listBar.frame:GetVerticalScroll(), 200)
listBar.child:SetHeight(50)
listBar:UpdateScrollBar()
Expect("...and to the top when it no longer scrolls", listBar.frame:GetVerticalScroll(), 0)

-- Opened on a place far down the list, from the window closed and never laid out: the client's
-- scroll frame takes an offset only within the range it last measured, and has no height until
-- the window is laid out, a frame after it is shown.
do
    local scroll, measured = listBar.frame, 0
    local setScroll = scroll.SetVerticalScroll
    _G.SpokenCompendium:Hide()
    scroll.height, scroll.verticalScroll = 0, 0
    function scroll:UpdateScrollChildRect() measured = math.max(0, self.scrollChild.height - self.height) end
    function scroll:SetVerticalScroll(v) setScroll(self, math.min(v, measured)) end
    Z:ShowLoreFor(1411, "valley of trials")
    scroll.height = 60
    stub.Advance(0.1)
    Shown()
    local row = RowFor("Valley of Trials")
    local top, offset = -row.anchor.y, scroll:GetVerticalScroll()
    Expect("opened on a place far down the list, a frame later its row is in view",
        offset > 0 and top >= offset and top + row.height <= offset + scroll.height, true)
    scroll.SetVerticalScroll, scroll.UpdateScrollChildRect, scroll.height = setScroll, nil, 120
end

---------------------------------------------------------------- search
local search
for _, child in ipairs(window.children or {}) do if child.template == "SearchBoxTemplate" then search = child end end
Expect("a search box sits over the list", search ~= nil, true)
search:SetText("trials")
search.hooks.OnTextChanged[1](search)
Expect("searching shows the matches, under their zone and continent", Shown(), "Kalimdor|Durotar|Valley of Trials")
-- A card clicked in the results is chosen and closed for this search only: the tree under the
-- search is left as it was.
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("choosing a match shows its story", page.title.text, "Durotar")
Expect("...the card the search opened closing on the click", Shown() .. "|" .. tostring(RowFor("Durotar").row.open),
    "Kalimdor|Durotar|false")
Expect("...the results from the top", listBar.frame:GetVerticalScroll(), 0)
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("...and another click opening it again", Shown(), "Kalimdor|Durotar|Valley of Trials")
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
search:SetText("trial")
search.hooks.OnTextChanged[1](search)
Expect("...a new search opening it again", Shown(), "Kalimdor|Durotar|Valley of Trials")
search:SetText("")
search.hooks.OnTextChanged[1](search)
Expect("...and the list comes back as it was before the search", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Expect("...on the chosen place, not at the top", listBar.frame:GetVerticalScroll() > 0, true)
search:SetText("nowhere")
search.hooks.OnTextChanged[1](search)
Expect("...and says when nothing matches", window.noMatch.shown, true)

-- A search naming a zone lists all it holds; one naming a banner lists its cards as the player
-- left them, each opening and closing on a click as unsearched.
search:SetText("durotar")
search.hooks.OnTextChanged[1](search)
Expect("a search naming a zone lists its city and every area in it, matching or not", Shown(),
    "Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("...its card closing on a click", Shown(), "Kalimdor|Durotar")
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("...and opening on another", Shown(), "Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
search:SetText("orgrim")
search.hooks.OnTextChanged[1](search)
Expect("...a search naming a city lists it under its zone", Shown(), "Kalimdor|Durotar|Orgrimmar")
search:SetText("eastern")
search.hooks.OnTextChanged[1](search)
Expect("a search naming a continent lists its zones' cards, not an empty banner", Shown(), "Eastern Kingdoms|Dun Morogh")
Expect("...closed as the player left them", RowFor("Dun Morogh").row.open, false)
search:SetText("kalimdor")
search.hooks.OnTextChanged[1](search)
Expect("...an open one open, with all it holds", Shown(), "Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("...a click closing it as unsearched", Shown(), "Kalimdor|Durotar")
search:SetText("")
search.hooks.OnTextChanged[1](search)
Expect("...which it stays once the search is cleared", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar")
search:SetText("kalimdor")
search.hooks.OnTextChanged[1](search)
RowFor("Durotar").scripts.OnClick(RowFor("Durotar"))
Expect("...and another click opening it", Shown(), "Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
search:SetText("")
search.hooks.OnTextChanged[1](search)
Expect("...open again unsearched", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")

---------------------------------------------------------------- beside the map
local mapSetAlpha = WorldMapFrame.SetAlpha
-- The quest log beside the map, shown.
_G.QuestMapFrame = CreateFrame("Frame", "QuestMapFrame", WorldMapFrame)
QuestMapFrame:Show()
-- Era's windowed map shows MiniBorderFrame, with BorderFrame hidden.
local miniBorder = CreateFrame("Frame", nil, WorldMapFrame)
local fullBorder = CreateFrame("Frame", nil, WorldMapFrame)
WorldMapFrame.MiniBorderFrame, WorldMapFrame.BorderFrame = miniBorder, fullBorder
miniBorder:Show()
fullBorder:Hide()
Z:SetupMapPanel()
local panel = Z.panel
Expect("the story beside the map wears the quest log's frame", panel ~= nil, true)
-- The game's movement fader calls the map's SetAlpha every frame; hooked, it raised errors there
-- on the Forever client.
Expect("...and leaves the map's SetAlpha unhooked", WorldMapFrame.SetAlpha == mapSetAlpha, true)
Expect("...and follows Era's visible minimized-map border", panel.anchor.relativeTo, miniBorder)
-- The panel laid out with the map open, which then closes again.
local function Relaid()
    WorldMapFrame:Show()
    Z:RefreshPanel()
    WorldMapFrame:Hide()
end
-- The remaining layout checks model the older stub map, which has neither named border.
WorldMapFrame.MiniBorderFrame, WorldMapFrame.BorderFrame = nil, nil
Relaid()
Expect("...returns to the default map edge when no alternate map is active", panel.anchor.relativeTo, WorldMapFrame)
-- Leatrix Maps loaded, its simple frame on. The client has no global IsAddOnLoaded: only Spoken's
-- environment answers.
local loadedAddon = _G.IsAddOnLoaded
WorldMapFrame.ScrollContainer = CreateFrame("Frame", nil, WorldMapFrame)
_G.LeaMapsDB = { SimpleMapFrame = "On" }
_G.IsAddOnLoaded = nil
rawset(SpokenEnv, "IsAddOnLoaded", function(name) return name == "Leatrix_Maps" or loadedAddon(name) end)
Relaid()
Expect("on Era, Leatrix's frame is the map's edge", panel.anchor.relativeTo ~= WorldMapFrame, true)
Expect("...on Era with the panel against the gold border, not stepped back over the game's", panel.anchor.x, 2)
local variant = SpokenEnv.Version.Variant
SpokenEnv.Version.Variant = "forever"
Relaid()
Expect("Forever selects Leatrix's map edge too", panel.anchor.relativeTo ~= WorldMapFrame, true)
_G.IsAddOnLoaded, _G.LeaMapsDB = loadedAddon, nil
rawset(SpokenEnv, "IsAddOnLoaded", nil)
Relaid()
Expect("...and without Leatrix keeps the small gap, the default border having no clear edge there",
    panel.anchor.x, 2)
SpokenEnv.Version.Variant = variant
Relaid()
Expect("on Era without Leatrix, the panel steps back over the default border's clear edge", panel.anchor.x, -10)
WorldMapFrame.ScrollContainer = nil
Z:RefreshPanel()
-- A frame drawn: the OnUpdate of whichever of the panel and its button is shown.
local function NextFrame()
    for _, frame in ipairs({ panel, _G.SpokenPlacesPanelToggle }) do
        if frame:IsShown() then
            local onUpdate = frame:GetScript("OnUpdate")
            if onUpdate then onUpdate(frame, 0.016) end
        end
    end
end
-- Inside the map, so the game fades, scales and hides it with the map.
Z:RefreshPanel()
Expect("...and is the map's", panel.parent, WorldMapFrame)
Expect("...as is the button that reopens it", _G.SpokenPlacesPanelToggle.parent, WorldMapFrame)
Expect("...so neither reads the map's alpha each frame",
    panel:GetScript("OnUpdate") == nil and _G.SpokenPlacesPanelToggle:GetScript("OnUpdate") == nil, true)
local strip = panel.page.body.strips[1]
WorldMapFrame:Show()
Z:RefreshPanel()
WorldMapFrame:SetAlpha(0.5)
Expect("inside the map, the panel keeps its own alpha: the map's reaches it", panel:GetAlpha(), 1)
Expect("...and the text's soft edges stay, fading with it", strip:IsShown(), true)
WorldMapFrame:SetAlpha(1)
WorldMapFrame:Hide()
for _, hook in ipairs(WorldMapFrame.hooks.OnHide or {}) do hook(WorldMapFrame) end
-- Under the gamepad UI, beside the map: the Forever client takes the open map's buttons into its
-- own navigation, and closing the map is then blocked.
SetCVar("InputDeviceInterfaceStyle", "1")
Z:RefreshPanel()
Expect("under the gamepad UI, the panel is not the map's", panel.parent, UIParent)
Expect("...nor is the button that reopens it", _G.SpokenPlacesPanelToggle.parent, UIParent)
Expect("...so nothing shows it while the map is closed", panel:IsShown(), false)
WorldMapFrame:Show()
Z:RefreshPanel()
Expect("...and it shows with the map", panel:IsShown(), true)
WorldMapFrame:Hide()
for _, hook in ipairs(WorldMapFrame.hooks.OnHide or {}) do hook(WorldMapFrame) end
Expect("...and goes with it", panel:IsShown(), false)
WorldMapFrame:Show()
Z:RefreshPanel()
-- Walking with the map open, the game fades the map: the panel and the button that reopens it
-- fade with it, and the strips softening the text's cut edges are off while they do.
Expect("the text's cut edges soften into the parchment", strip:IsShown(), true)
WorldMapFrame:SetAlpha(0.5)
NextFrame()
Expect("the panel fades with the map as the player walks, on the next frame", panel:GetAlpha(), 0.5)
Expect("...and the button that reopens it", _G.SpokenPlacesPanelToggle:GetAlpha(), 0.5)
Expect("...the text's soft edges off while it is faded", strip:IsShown(), false)
WorldMapFrame:SetAlpha(1)
NextFrame()
Expect("...and clear again when the player stops", panel:GetAlpha(), 1)
Expect("...the button too", _G.SpokenPlacesPanelToggle:GetAlpha(), 1)
Expect("...and the soft edges back", strip:IsShown(), true)
SetCVar("InputDeviceInterfaceStyle", "0")
Z:RefreshPanel()
Expect("with the gamepad UI off again, the panel goes back into the map", panel.parent, WorldMapFrame)
Expect("...and stops reading the map's alpha each frame", panel:GetScript("OnUpdate"), nil)
-- Under the panel the Forever client draws no 3D model at all, in the map or beside it.
local body = panel.page.body
Expect("a boss's model stays in the page, as the Compendium's does", body.model:GetParent(), body.child)
Expect("...with no stage of its own", panel.stage, nil)
-- Side tabs hang down the quest log's right edge, the game's own and other addons' alike, with no
-- name Spoken knows: here two unnamed ones, as Adventure Guide Forever hangs its own, the upper one
-- reaching 60 past the map's edge and the lower one 50. The map is 300 wide and 100 high.
local toggle = _G.SpokenPlacesPanelToggle
-- A child of the quest log as the game has it: closing the log hides it without touching its own
-- shown flag, so IsShown stays true under a closed log and only IsVisible says it is gone.
local function SideTab(top, bottom, reach)
    local tab = CreateFrame("Frame", nil, QuestMapFrame)
    function tab:GetLeft() return WorldMapFrame:GetRight() + 5 end
    function tab:GetRight() return not self.unplaced and WorldMapFrame:GetRight() + reach or nil end
    function tab:GetTop() return top end
    function tab:GetBottom() return bottom end
    function tab:IsShown() return self.shown end
    function tab:IsVisible() return self.shown and QuestMapFrame:IsVisible() end
    return tab
end
-- The lower one made first: which is lowest is where it hangs, not the order they were made in.
local guideTab = SideTab(72, 52, 50)
local questsTab = SideTab(95, 75, 60)
-- A panel standing beside the map from top to bottom, as tall as the map: no tab.
local besidePanel = SideTab(100, 0, 200)
questsTab:Show()
guideTab:Show()
besidePanel:Show()
Z:SetMapPanelCollapsed(true)
Expect("folded, its button goes under the lowest side tab on the map's edge",
    toggle.anchor.relativeTo == guideTab and (toggle.anchor.relativePoint .. " " .. toggle.anchor.y), "BOTTOMLEFT -3")
Z:SetMapPanelCollapsed(false)
Expect("...and open, the panel stands clear of the widest, though not of a panel beside the map",
    panel.anchor.x, 50)
besidePanel:Hide()
-- The tabs are the quest log's and go with it. Closing or opening it refreshes nothing else.
local function CloseQuestLog()
    QuestMapFrame:Hide()
    for _, hook in ipairs(QuestMapFrame.hooks.OnHide or {}) do hook(QuestMapFrame) end
end
Z:SetMapPanelCollapsed(true)
CloseQuestLog()
Expect("with the quest log closed, the button is back on the map's edge",
    toggle.anchor.relativeTo == WorldMapFrame and toggle.anchor.relativePoint, "TOPRIGHT")
Expect("...and the panel against the map", panel.anchor.x, -10)
QuestMapFrame:Show()
Expect("opening the quest log puts the button back under its tabs", toggle.anchor.relativeTo == guideTab, true)
Expect("...and the panel past them", panel.anchor.x, 50)
-- The game's own tabs show and hide on their own: switching the gamepad UI off shows them under the
-- open log, and the log checking its tabs hides them again, neither through the log's show or hide.
-- Here one hangs lowest of all, reaching 80, and has not been laid out when first seen.
local gameTab = SideTab(49, 29, 80)
gameTab.unplaced, gameTab.shown = true, false
Z:RefreshPanel()
Expect("a side tab that is not shown moves nothing", panel.anchor.x, 50)
gameTab.unplaced = nil
gameTab:Show()
stub.Advance(0.1)
Expect("a side tab shown by itself puts the panel past it on the next frame", panel.anchor.x, 70)
gameTab.shown = false
for _, hook in ipairs(gameTab.hooks.OnHide or {}) do hook(gameTab) end
stub.Advance(0.1)
Expect("...and hidden again, back past the others", panel.anchor.x, 50)
-- Made after the quest log opened, by an addon whose hook on it ran after Spoken's.
local lateTab = SideTab(26, 6, 70)
lateTab:Show()
Z:RefreshPanel()
Expect("a side tab made later is found on the next refresh", panel.anchor.x, 60)
lateTab:Hide()
CloseQuestLog()
Z:SetMapPanelCollapsed(false)
local mapPage = panel.page
Expect("...round the quest details' parchment", mapPage.parchment, "QuestDetailsBackgrounds")
-- The frame is nine-sliced, as the game draws it: stretched whole, its corners grew with the panel.
local border = panel.rim and panel.rim.border
local rim = panel.rim and panel.rim.anchor
Expect("...reaching past the parchment by its clear edge, so none shows past it",
    rim and (rim.point .. " " .. rim.x .. "," .. rim.y), "BOTTOMRIGHT 2,-3")
Expect("...its frame in nine pieces", border and #border, 9)
Expect("...the corners at their own size whatever the panel's", border and (border[1].width .. "x" .. border[1].height), "28x28")
Expect("...the middle stretched to the bottom-right corner's", border and border[9].anchor.relativeTo == border[4]
    and border[9].anchor.relativePoint, "TOPLEFT")
Expect("...and shows the zone the map is on, with its story", mapPage.title.text .. ": " .. mapPage.body.text.text,
    "Durotar: Durotar is a cracked, red land.")
Expect("...with no round picture by its title, unlike the Compendium's pages", mapPage.headFace == nil
    and mapPage.shift, 0)
Z.selected = { mapID = 1411, areaName = "Valley of Trials", entry = Z.Subzones[1411]["valley of trials"] }
Z:RefreshPanel()
Expect("an area clicked on the map says which zone it is in, as Lore of Azeroth does",
    mapPage.title.text .. "|" .. mapPage.sub.text.text, "Valley of Trials|" .. Z.L.IN_ZONE_FMT:format("Durotar"))
mapPage.sub.scripts.OnClick(mapPage.sub)
Expect("...and the line goes back to the zone's story", mapPage.title.text, "Durotar")
Expect("a zone's line is Lore of Azeroth's: its continent, and how many areas", mapPage.sub.text.text,
    (Z:PlaceLine(1411)))

-- OpenMap's map follows its view, so its map is Kalimdor while the view still shows Durotar.
local displayedMap = Z.GetDisplayedMapID
Z.GetDisplayedMapID = function() return 1414 end
OpenMapAPI = { major = 1, version = 4, IsStitched = function() return true end }
Z.selected = { mapID = 1411, areaName = "Valley of Trials", entry = Z.Subzones[1411]["valley of trials"] }
Z:RefreshPanel()
Expect("on OpenMap's map an area clicked stays chosen as the map follows the view",
    mapPage.title.text .. "|" .. mapPage.sub.text.text, "Valley of Trials|" .. Z.L.IN_ZONE_FMT:format("Durotar"))
Z.selected = { mapID = 1411, areaName = "Valley of Trials", entry = Z.Subzones[1411]["valley of trials"] }
Z:RefreshPanel()
mapPage.sub.scripts.OnClick(mapPage.sub)
Expect("...its line goes back to the zone it is in, though the map is not that zone",
    Z.selected and Z.selected.mapID == 1411 and mapPage.body.text.text, "Durotar is a cracked, red land.")
Z:SelectMap(1454)
Expect("...and a city clicked there tells its own story, though its map is not the one shown",
    mapPage.body.text.text, "The orcs' city.")
-- Nothing chosen, zoomed in on Durotar while OpenMap's map is still Kalimdor: Durotar's story.
local zoom = 6
OpenMapAPI.GetView = function() return 0.3, 0.6, zoom end
OpenMapAPI.MapAt = function() return 1411 end
local isZoneMap = Z.IsZoneMap
Z.IsZoneMap = function(_, mapID) return mapID == 1411 or mapID == 1454 end
Z.selected = nil
Z:RefreshPanel()
Expect("nothing chosen, the zone at the view's centre, as on Blizzard's zone map", mapPage.body.text.text,
    "Durotar is a cracked, red land.")
zoom = 2
Z:RefreshPanel()
Expect("...and the continent zoomed out to it", mapPage.body.text.text, "The western continent.")
Z.IsZoneMap = isZoneMap
OpenMapAPI = nil
Z.selected = { mapID = 1411, areaName = "Valley of Trials", entry = Z.Subzones[1411]["valley of trials"] }
Z:RefreshPanel()
Expect("without OpenMap, another map drops the area chosen", Z.selected == nil and mapPage.body.text.text,
    "The western continent.")
Z.GetDisplayedMapID = displayedMap
Z:RefreshPanel()

---------------------------------------------------------------- Lore of Azeroth from the panel
local opened
local showLoreFor = Z.ShowLoreFor
Z.ShowLoreFor = function(_, mapID, key) opened = tostring(mapID) .. "|" .. tostring(key) end
Expect("the panel beside the map can open Lore of Azeroth", mapPage.open ~= nil and mapPage.open:IsShown(), true)
Expect("...in the same round button as Play and Report", mapPage.open.width, 24)
mapPage.open.scripts.OnClick(mapPage.open)
Expect("...on the place it is showing", opened, "1411|nil")
Expect("...and the window has no such button: it is the window", page.open, nil)
Z.selected = { mapID = 1411, areaName = "Sen'jin Village", entry = Z.Subzones[1411]["sen'jin village"] }
Z:RefreshPanel()
mapPage.open.scripts.OnClick(mapPage.open)
Expect("...an area with no story yet on its own row there", opened, "1411|sen'jin village")
Z.selected = nil
local displayed = Z.GetDisplayedMapID
Z.GetDisplayedMapID = function() return 9999 end
Z:RefreshPanel()
Expect("...and a map with no entry at all offers nothing to open", mapPage.open:IsShown(), false)
Z.GetDisplayedMapID = function() return 1411 end
Z:ShowMapStory(1411, { title = "Edwin VanCleef", panelTitle = "Boss Story", text = "Boss story." })
Expect("a boss opened from a Leatrix map has its own panel title", panel.title, "Boss Story")
Z.selected = { mapID = 1411, areaName = "Valley of Trials", entry = Z.Subzones[1411]["valley of trials"] }
Z:RefreshPanel()
Expect("...and choosing an area on that map replaces the boss's story", mapPage.title.text, "Valley of Trials")
Expect("...under the panel's own title", panel.title, Z.L.LORE_PANEL_TITLE)
Z.selected = nil
Z.Zones[947] = { name = "Azeroth", full = "The world." }
Z.GetDisplayedMapID = function() return 947 end
Z:RefreshPanel()
Expect("the world map shows Azeroth's story, with what it holds under its name",
    mapPage.title.text .. ": " .. mapPage.body.text.text .. "|" .. mapPage.sub.text.text, "Azeroth: The world.|2 continents, 3 zones")
Z.Zones[947] = nil
Z.GetDisplayedMapID = displayed
Z:RefreshPanel()
Z.ShowLoreFor = showLoreFor

---------------------------------------------------------------- the fades' solid edge
-- The view clips on whole pixels; the solid band under each fade reaches 2 past the clip line,
-- out of the view, so no row of text is left half covered there.
local body = page.body
Expect("the bottom fade's solid band reaches 2 below the view", body.fadeBottom.anchor.y, -2)
Expect("...and the top one 2 above it", body.fadeTop.anchor.y, 2)
Expect("each fade eases in three steps, so it shows no line where it starts", #body.ramps, 6)

---------------------------------------------------------------- the same page on every client
-- Era and Anniversary have not got the modern spellbook's page, and a client that has it may draw
-- it its own way. The page is drawn from the copies shipped in Textures/Art whatever the client has.
ATLASES["spellbook-Page-Right-C60"], ATLASES["QuestDetailsBackgrounds"] = nil, nil
ATLASES["spellbook-divider"], ATLASES["spellbook-list-backplate"] = nil, nil
local bare = Z:CreateLorePage(createFrame("Frame", nil, UIParent), "book")
local ART = [[Interface\AddOns\Spoken_Places\Textures\Art\]]
Expect("a client without the spellbook's art still has its page", bare.bg.texture, ART .. "spellbook-Page-Right-C60")
Expect("...its divider", bare.divider.texture, ART .. "spellbook-divider")
Expect("...and its backplate", bare.backplate and bare.backplate.texture, ART .. "spellbook-list-backplate")
Expect("...written in the spellbook's ink, not white", bare.body.ink and bare.body.ink[1], 0.24)
Expect("...its text fading into the parchment", bare.body.fadeSource and bare.body.fadeSource.file,
    ART .. "spellbook-Page-Right-C60")
Expect("the map's panel on the quest details' copy", Z:CreateLorePage(createFrame("Frame", nil, UIParent),
    "log").bg.texture, ART .. "QuestDetailsBackgrounds")
ATLASES["spellbook-Page-Right-C60"], ATLASES["QuestDetailsBackgrounds"] = true, true
ATLASES["spellbook-divider"] = true

---------------------------------------------------------------- places not yet discovered
-- Durotar and one of its areas found; Dun Morogh, given an area here, and Somewhere Else not. As on
-- the Quests and Readables tabs, every banner and card lists and opens, and only an area's row locks.
local function Locked()
    local labels = {}
    for _, row in ipairs(rows) do
        if row.shown ~= false and row.row and row.row.locked then table.insert(labels, row.row.label) end
    end
    return table.concat(labels, "|")
end
local function Greyed()
    local labels = {}
    for _, row in ipairs(rows) do
        if row.shown ~= false and row.row and row.row.style == "group" and row.row.none then table.insert(labels, row.row.label) end
    end
    return table.concat(labels, "|")
end
Z.Subzones[1426] = { coldridge = { name = "Coldridge Valley", full = "Where the dwarves start." } }
showAll, found = false, { ["1411"] = true, ["1411/valley of trials"] = true }
Z:ShowLoreFor(1411, nil)
Expect("every place is listed, discovered or not", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Expect("...only an area not yet discovered locked", Locked(), "Sen'jin Village")
Expect("...a zone or a city not discovered greyed, as a line with none found is on the other tabs", Greyed(), "Dun Morogh|Orgrimmar")
Expect("...a banner none of whose zones is found neither locked nor without its count",
    tostring(RowFor("Eastern Kingdoms").lock.shown ~= false) .. "|" .. RowFor("Eastern Kingdoms").count.text, "false|0/1")
Expect("...a padlock on a locked area", RowFor("Sen'jin Village").lock.shown ~= false, true)
Expect("...none on a place found", RowFor("Valley of Trials").lock.shown, false)
Expect("...a place found marked with the quest log's gold tick, as a completed quest is",
    RowFor("Valley of Trials").status.shown ~= false and RowFor("Sen'jin Village").status.shown == false, true)
RowFor("Sen'jin Village").scripts.OnEnter(RowFor("Sen'jin Village"))
Expect("...not lit under the pointer", RowFor("Sen'jin Village").over, false)
Expect("...a zone's line its areas found out of all, and the share of them", RowFor("Durotar").count.text, "1/3 • 33%")
Expect("...not greyed with some found", RowFor("Durotar").row.none, false)
Expect("...a continent's banner the places its zones' cards count, found out of all", RowFor("Kalimdor").count.text, "1/3")
RowFor("Eastern Kingdoms").scripts.OnClick(RowFor("Eastern Kingdoms"))
Expect("a banner none of whose zones is found closes on a click", Shown(),
    "Eastern Kingdoms|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Expect("...its page says it is not discovered", page.title.text .. ": " .. page.body.text.text,
    "Eastern Kingdoms: " .. Z.L.NOT_DISCOVERED)
found["1415"] = true
Z:RefreshLoreWindow()
Expect("...a continent found only through its zones, not by being on its map", page.body.text.text, Z.L.NOT_DISCOVERED)
found["1415"] = nil
RowFor("Eastern Kingdoms").scripts.OnClick(RowFor("Eastern Kingdoms"))
Expect("...and opens on another", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
RowFor("Dun Morogh").scripts.OnClick(RowFor("Dun Morogh"))
Expect("a zone not discovered opens, its areas listed, those not found locked", Shown() .. " / " .. Locked(),
    "Eastern Kingdoms|Dun Morogh|Coldridge Valley|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials / Coldridge Valley|Sen'jin Village")
Expect("...its page says it is not discovered", page.title.text .. ": " .. page.body.text.text,
    "Dun Morogh: " .. Z.L.NOT_DISCOVERED)
Expect("...under where it sits and what is found in it, as any card's page", page.sub.text.text,
    Z.L.IN_ZONE_FMT:format("Eastern Kingdoms") .. " • " .. Z.L.DISCOVERED_FMT:format(0, 1))
RowFor("Sen'jin Village").scripts.OnClick(RowFor("Sen'jin Village"))
Expect("a locked area cannot be chosen", RowFor("Sen'jin Village").row and RowFor("Dun Morogh").selected, true)
RowFor("Dun Morogh").scripts.OnClick(RowFor("Dun Morogh"))
-- A city not discovered is still in its zone, not its continent.
Z:ShowLoreFor(1454, nil)
Expect("a city not discovered is in its zone, not its continent, and says it is not discovered",
    page.title.text .. "|" .. page.sub.text.text .. "|" .. page.body.text.text,
    "Orgrimmar|" .. Z.L.IN_ZONE_FMT:format("Durotar") .. "|" .. Z.L.NOT_DISCOVERED)
-- Opened from the map's panel, a place not discovered says so instead of telling its story.
Z:ShowLoreFor(1411, "sen'jin village")
Expect("a place not discovered, opened from elsewhere, says so and to go there to read its story",
    page.title.text .. ": " .. page.body.text.text,
    "Sen'jin Village: You have not discovered this place yet. Go there to read its story.")
Expect("...with nothing to play", page.target, nil)
Shown()
Expect("...and is not counted found for being chosen", RowFor("Durotar").count.text, "1/3 • 33%")
Expect("...still locked in the list", RowFor("Sen'jin Village").row.locked, true)
Z.selected = { mapID = 1411, areaName = "Sen'jin Village", entry = Z.Subzones[1411]["sen'jin village"] }
Z:RefreshPanel()
Expect("the map's panel says so too", mapPage.body.text.text, Z.L.NOT_DISCOVERED)
Z.selected = nil
Z:RefreshPanel()
Expect("...and tells a found zone's story", mapPage.title.text, "Durotar")
Z:ShowLoreFor(1411, nil)
Shown()

-- A search lists every match, greyed as browsing lists it: in a zone not found, under a banner none
-- of whose zones is found. A zone's line is greyed while nothing in it is found, as a line with
-- nothing started or found in it is on the Quests and Readables tabs.
local wasFound = found
found = { ["1411/valley of trials"] = true }
local function Search(text)
    search:SetText(text)
    search.hooks.OnTextChanged[1](search)
    return Shown()
end
Expect("a search lists an area found in a zone not found", Search("trials"), "Kalimdor|Durotar|Valley of Trials")
Expect("...the zone's line not greyed, an area in it found", Greyed(), "")
Expect("...and an area not found, locked", Search("coldridge") .. " / " .. Locked(),
    "Eastern Kingdoms|Dun Morogh|Coldridge Valley / Coldridge Valley")
Expect("...a banner none of whose zones is found listing its cards as the player left them", Search("eastern"),
    "Eastern Kingdoms|Dun Morogh")
found = { ["1411"] = true, ["1411/valley of trials"] = true }
Expect("...a city not found in an open zone, greyed", Search("orgrimmar") .. " / " .. Greyed(), "Kalimdor|Durotar|Orgrimmar / Orgrimmar")
Search("")
found = wasFound
Z.Subzones[1426] = nil
Z:RefreshLoreWindow(); Shown()

showAll = true
Z:RefreshLoreWindow()
Expect("Unlock Undiscovered Places opens every area", Locked(), "")
Expect("...the places not found still greyed", Greyed(), "Dun Morogh|Orgrimmar")
Expect("...the counts still what this character has found", RowFor("Durotar").count.text, "1/3 • 33%")
Z:Set("loreDiscoveredOnly", true)
Z:RefreshLoreWindow()
Expect("...Discovered Only still filtering", Shown(), "Kalimdor|Durotar|Valley of Trials")
_G.SpokenCompendium:Tab("places").unlock.set(true)
Expect("...and taken off as the switch goes on", Shown(),
    "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
RowFor("Sen'jin Village").scripts.OnClick(RowFor("Sen'jin Village"))
Expect("...and when a place not found is chosen", RowFor("Durotar").count.text, "1/3 • 33%")
Expect("...its story told", page.body.text.text, _G.SpokenCompendium.NotWritten())
RowFor("Dun Morogh").scripts.OnClick(RowFor("Dun Morogh"))
Expect("...a zone not found tells its story", page.body.text.text, _G.SpokenCompendium.NotWritten())
Expect("...or a zone on a continent with none found, whose zones have no areas to count", RowFor("Eastern Kingdoms").count.text, "")
RowFor("Dun Morogh").scripts.OnClick(RowFor("Dun Morogh"))
Z:ShowLoreFor(1411, nil)
showAll = false

-- Discovered Only, in the filter menu beside the search box, leaves the places not found out of it
-- when Unlock Undiscovered Places is off.
local function Only() return stub.OpenDropdown(window.filterMenu)[2] end
local function All() return stub.OpenDropdown(window.filterMenu)[1] end
Expect("the filter menu holds All, then Discovered Only, one choice", All().text .. "|" .. Only().text .. "|" .. tostring(Only().isNotRadio),
    "All|" .. Z.L.LORE_DISCOVERED_ONLY .. "|nil")
Expect("...which is off here, the mock's settings having no default", Only().checked and true or false, false)
Expect("...and nothing is left under the list", window.discoveredOnly, nil)
-- A viewport shorter than the three lines left, so the list has somewhere to scroll.
listBar.frame:SetHeight(60)
Only().func()
Expect("...on, it leaves out what is not found: a continent, a zone, a city, an area", Shown(), "Kalimdor|Durotar|Valley of Trials")
Expect("...the list on the chosen place, still listed, not at the top", page.title.text .. "|"
    .. tostring(listBar.frame:GetVerticalScroll() > 0), "Durotar|true")
listBar.frame:SetHeight(120)
Expect("...and is remembered", Z:Get("loreDiscoveredOnly"), true)
Expect("...and ticked in the menu", Only().checked, true)
All().func()
Expect("...off, they are listed again", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Expect("...greyed out", Greyed() .. " / " .. Locked(), "Dun Morogh|Orgrimmar / Sen'jin Village")
RowFor("Orgrimmar").scripts.OnClick(RowFor("Orgrimmar"))
Only().func()
Expect("...on with a place chosen it leaves out, what holds it is chosen, as on Quests",
    page.title.text .. "|" .. tostring(RowFor("Durotar").selected), "Durotar|true")
All().func()
RowFor("Orgrimmar").scripts.OnClick(RowFor("Orgrimmar"))
Z:ShowLoreFor(1411, nil)

-- Undiscovered Only, its opposite: what is found is left out, and a zone with nothing left to find.
do
    local before = found
    local function Unfound() return stub.OpenDropdown(window.filterMenu)[3] end
    local function Ticks() return tostring(Only().checked) .. "|" .. tostring(Unfound().checked) end
    Only().func()
    Expect("the filter menu holds Undiscovered Only after Discovered Only", Unfound().text, Z.L.LORE_UNDISCOVERED_ONLY)
    Expect("(Discovered Only on)", Ticks(), "true|false")
    Unfound().func()
    Expect("Undiscovered Only turns Discovered Only off", Ticks(), "false|true")
    Expect("...it leaves out Valley of Trials, found, and keeps the rest, locked as ever", Shown() .. " / " .. Locked(),
        "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village / Sen'jin Village")
    Expect("...the zone still counting all it holds", RowFor("Durotar").count.text, "1/3 • 33%")
    found = { ["1411"] = true, ["1411/valley of trials"] = true, ["1411/sen'jin village"] = true, ["1454"] = true }
    Z:RefreshLoreWindow()
    Expect("...a zone with everything found is left out, and its continent with it", Shown(), "Eastern Kingdoms|Dun Morogh")
    All().func()
    Z:ShowLoreFor(1411, nil)
    Unfound().func()
    Expect("...where it was chosen, the first banner listed is chosen instead", page.title.text, "Eastern Kingdoms")
    found["1454"] = nil
    Z:RefreshLoreWindow()
    Expect("...a zone all found but its city is kept, for the city", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar")
    -- With Voiced Only, a city no pack reads does not keep its zone.
    local audio = Z.HasAudio
    Z.HasAudio = function(_, mapID, key) return mapID == 1411 and key ~= nil end
    stub.PickDropdown(window.filterMenu, Z.L.LORE_VOICED_ONLY)
    Expect("...and with Voiced Only, only what is both voiced and not found", Shown(), "")
    found["1411/sen'jin village"] = nil
    Z:RefreshLoreWindow()
    Expect("...listed with the zone that holds it", Shown(), "Kalimdor|Durotar|Sen'jin Village")
    stub.PickDropdown(window.filterMenu, Z.L.LORE_VOICED_ONLY)
    Z.HasAudio = audio
    found = before
    showAll = true
    Unfound().func(); Only().func()
    Expect("Discovered Only picked with Unlock Undiscovered Places on filters", Ticks() .. "|" .. Shown(),
        "true|false|Kalimdor|Durotar|Valley of Trials")
    showAll = false
    All().func()
    Expect("...and All takes the filter off", Ticks(), "false|false")
    Z:ShowLoreFor(1411, nil)
    Shown()
end

-- Voiced Only, after them in the same menu: what no installed voice pack reads is left out, and a
-- zone stays while an area in it has a recording.
local hasAudio = Z.HasAudio
Z.HasAudio = function(_, mapID, key) return mapID == 1411 and key == "valley of trials" end
local function Voiced() return stub.OpenDropdown(window.filterMenu)[5] end
Expect("the filter menu holds Voiced Only after Undiscovered Only", Voiced().text == Z.L.LORE_VOICED_ONLY and Voiced().isNotRadio, true)
Voiced().func()
Expect("...on, only what has a recording is listed, with the zone that holds it", Shown(), "Kalimdor|Durotar|Valley of Trials")
Expect("...counting only what it lists", RowFor("Durotar").count.text, "1/1")
Expect("...its continent's banner the same", RowFor("Kalimdor").count.text, "1/1")
Expect("...all of it found: the gold tick after its numbers, no share", RowFor("Durotar").status:IsShown()
    and RowFor("Durotar").count.text == "1/1" and RowFor("Durotar").row.tick, true)
Expect("...14 by 14, as an Era line's tick is", RowFor("Durotar").status.width .. "x" .. RowFor("Durotar").status.height, "14x14")
Expect("...and is remembered", Z:Get("loreVoicedOnly"), true)
Voiced().func()
Expect("...off, everything again", Shown(), "Eastern Kingdoms|Dun Morogh|Kalimdor|Durotar|Orgrimmar|Sen'jin Village|Valley of Trials")
Z.HasAudio = hasAudio

---------------------------------------------------------------- a new session
-- A fresh Compendium with a first tab before the places, and Places' tab set up again in it.
local partOn = true
local function NewSession()
    _G.SpokenCompendium:Hide()
    _G.SpokenCompendium = nil
    local session = setmetatable({}, { __index = Z })
    function session:IsPartOn() return partOn end
    dofile(here .. "/../../addons/Spoken/UI/Compendium.lua")
    assert(loadfile(PLACES .. "UI/LoreWindow.lua"))("Spoken_Places", session)
    _G.SpokenCompendium:Register("first", { label = "First", order = 0, build = function() end })
    session:SetupLoreWindow()
    return session
end
NewSession()
_G.SpokenCompendium:Toggle()
Expect("the Compendium first opened from the minimap or Spoken's page opens on its first tab, not the places",
    _G.SpokenCompendium:Active(), "first")
partOn = false
local late = NewSession()
Expect("with Places off at login, the places' tab is not built", rawget(late, "window"), nil)
partOn = true
late:ToggleLoreWindow()
Expect("...switched on later, opening it builds the tab and opens it on where the player stands",
    tostring(_G.SpokenCompendium:IsOpen("places")) .. "|" .. late.window.page.title.text, "true|Durotar")
partOn = false
late = NewSession()
partOn = true
late:ShowLoreFor(1411, "valley of trials")
Expect("...and the map's panel opens it on a place", tostring(_G.SpokenCompendium:IsOpen("places")) .. "|"
    .. late.window.page.title.text, "true|Valley of Trials")
partOn = false
late = NewSession()
late:ToggleLoreWindow()
Expect("...while Places stays off, nothing opens", _G.SpokenCompendium:IsOpen(), false)

-- Text Size, on Spoken's page: Spoken says when it changes, and the story is drawn again at it.
partOn = true
local said = {}
_G.Spoken = setmetatable({ RegisterCallback = function(_, event, fn) said[event] = fn end }, { __index = spoken })
local sized = NewSession()
_G.Spoken = spoken
sized:ToggleLoreWindow()
local body = sized.window.page.body.text
local setFont, drawnAt = body.SetFont, nil
body.SetFont = function(self, face, size, ...) drawnAt = size; if setFont then return setFont(self, face, size, ...) end end
spoken:SetCompendiumFontSize(16)
Expect("Places listens for Spoken's COMPENDIUM_FONT_CHANGED", said.COMPENDIUM_FONT_CHANGED ~= nil, true)
said.COMPENDIUM_FONT_CHANGED()
-- The parchment's ink is drawn a point larger than the Text Size.
Expect("...and draws the story again at the new Text Size", drawnAt, 16 + 1)
body.SetFont = setFont
spoken:SetCompendiumFontSize(12)
-- The words run to the page's edge while they fit, and leave the scroll bar room, with a gap,
-- only while they run past the view; the header's buttons stay at the scroll bar's edge.
do
    local body = page.body
    local stringHeight = body.text.GetStringHeight
    body.frame:SetWidth(300)
    body.frame:SetHeight(1000)
    body.text.GetStringHeight = function() return 20 end
    body:SetText("Short.")
    Expect("words that fit leave no room for a scroll bar", body:BarRoom(), 0)
    local fitX = page.report.anchor.x
    body.frame:SetHeight(100)
    body.text.GetStringHeight = function() return 400 end
    body:SetText("Long.")
    Expect("...words that run past the view leave the bar its room and a gap", body:BarRoom() > body.barWidth, true)
    Expect("...the words that much narrower", body.text.width, 300 - body:BarRoom())
    Expect("...and the header's buttons where they were, at the bar's edge", page.report.anchor.x, fitX)
    body.text.GetStringHeight = stringHeight
end

-- Forever titles many areas "The ...": the lists file them under the word after it.
Expect("a leading The is left out of the name the lists sort by", Z.SortName("The Barrens"), "Barrens")
Expect("...only a leading one, as its own word", Z.SortName("Theramore Isle") .. "|" .. Z.SortName("Shrine of the Fallen"),
    "Theramore Isle|Shrine of the Fallen")
do
    local names = { "The Crossroads", "Durotar", "Ashenvale", "The Barrens", "Desolace" }
    table.sort(names, function(a, b) return Z.SortName(a) < Z.SortName(b) end)
    Expect("...so The Barrens sorts between Ashenvale and The Crossroads", table.concat(names, "|"),
        "Ashenvale|The Barrens|The Crossroads|Desolace|Durotar")
end

---------------------------------------------------------------- in EllesmereUI's look
-- Built before EllesmereUI's callback runs, as at login: the window, its page and the panel beside
-- the map take its look only once it says its own look is the UI's.
do
    local EUI_FONT = [[Interface\AddOns\EllesmereUI\media\fonts\Expressway.ttf]]
    local dressed = {}
    local function Note(kind) return function(frame) dressed[frame] = (dressed[frame] or "") .. kind end end
    -- EllesmereUI's close X as its CloseButton draws one: the game's uitools-icon-close, here 15
    -- across and 3 left of the middle, so the fold glyphs are seen to read it.
    local function CloseX(button)
        Note("close")(button)
        local x = button:CreateTexture(nil, "OVERLAY")
        x:SetAtlas("uitools-icon-close")
        x:SetSize(15, 15)
        x:SetPoint("CENTER", button, "CENTER", -3, 0)
        -- The button's regions, as the client lists them.
        function button:GetRegions() return x end
    end
    local style, accent, panelColour, looks = "eui", { 0.05, 0.82, 0.62 }, { 0.08, 0.08, 0.08 }, {}
    local skin = { Shell = Note("shell"), CloseButton = CloseX, Tab = Note("tab"), Inset = Note("inset"),
        EditBox = Note("edit"), Button = Note("button"), Panel = Note("panel"), Font = Note("font"),
        White = Note("white"), WhiteButtonLabel = Note("whitelabel"),
        GetStyle = function() return style end,
        OnLooksChanged = function(fn) table.insert(looks, fn) end,
        GetAccentColor = function() return accent[1], accent[2], accent[3] end,
        GetFont = function() return EUI_FONT, "" end,
        GetPanelColor = function() return panelColour[1], panelColour[2], panelColour[3], 0.92 end }
    -- What the look says in chat when something in it fails: none may, whatever a stub lacks.
    local said, realPrint = {}, _G.print
    _G.print = function(text)
        if tostring(text):find("EllesmereUI's look", 1, true) then table.insert(said, tostring(text)) end
    end
    local function Fire(look)
        ellesmereLook = look
        ellesmereCallback(skin)
    end
    local function Kept(fontString)
        fontString.SetTextColor = function(self, r, g, b) self.colour = string.format("%.2f %.2f %.2f", r, g, b) end
        fontString.SetFont = function(self, file, size) self.file, self.size = file, size end
    end
    Kept(page.title); Kept(mapPage.title)
    local book = _G.SpokenCompendium.window
    -- Under another look EllesmereUI's callback lets every waiting window go:
    -- until it says its own look, the window and the panel are as in the stock look.
    Z:ShowLoreFor(1411, nil)
    Expect("until EllesmereUI says its own look is the UI's, the window and the panel keep their art",
        tostring(next(dressed)) .. " " .. tostring(page.bg:GetAlpha()) .. " " .. tostring(page.body.fadeSource ~= nil)
        .. " " .. tostring(panel.rim:GetAlpha()) .. " " .. tostring(page.line), "nil 1 true 1 nil")
    Expect("...the place's picture frayed by its mask, whole",
        tostring(page.body.pictureMask:GetTexture()) .. " " .. table.concat(page.body.picture.texCoord or {}, " "),
        "Pictures/Mask2 0 1 0 1")
    Expect("...the tome in the window's portrait", tostring(book.PortraitContainer:GetAlpha()), "1")
    Expect("...the page's scroll bar Spoken's own", tostring(page.body.flatThumb), "nil")
    Expect("...the tabs the game's", tostring(_G.SpokenCompendiumWindowTab1.flat), "nil")
    Expect("...the fold button the game's, and no edge round the picture",
        tostring((FoldOf(book))) .. " " .. tostring(foldFrame:IsShown()) .. " " .. tostring(page.body.pictureEdge), "nil true nil")
    do
        local border = createFrame("Frame", nil, WorldMapFrame)
        border.CloseButton = createFrame("Button", nil, border)
        border.CloseButton:SetSize(30, 30)
        border.CloseButton:SetPoint("TOPRIGHT", border, "TOPRIGHT", -5, -4)
        border.MaximizeMinimizeFrame = createFrame("Frame", nil, border)
        border.MaximizeMinimizeFrame:SetSize(32, 32)
        border.MaximizeMinimizeFrame:SetPoint("RIGHT", border.CloseButton, "LEFT", 10, 0)
        border.MaximizeMinimizeFrame.MinimizeButton = createFrame("Button", nil, border.MaximizeMinimizeFrame)
        border.MaximizeMinimizeFrame.MinimizeButton:SetSize(28, 28)
        WorldMapFrame.BorderFrame = border
    end
    Fire("eui")
    Expect("in EllesmereUI's own look Azeroth's Compendium takes its shell and close button",
        -- Once for each time this suite builds it.
        dressed[book]:gsub("shell", "") .. "|" .. tostring(dressed[book.CloseButton]):gsub("close", ""), "|")
    Expect("...without the tome in its corner", book.PortraitContainer:GetAlpha(), 0)
    Expect("...its title in EllesmereUI's font, white", tostring(dressed[book.TitleContainer.TitleText]):sub(-9), "fontwhite")
    local edits = 0
    for _, kind in pairs(dressed) do if kind == "edit" then edits = edits + 1 end end
    Expect("...the list's search box, and the page's inset",
        tostring(edits > 0) .. " " .. tostring(dressed[window.pageInset]), "true inset")
    Expect("...the page without parchment, backplate or a panel of its own: the window's backdrop behind it",
        tostring(page.bg:GetAlpha()) .. " " .. tostring(page.backplate and page.backplate:GetAlpha()), "0 0")
    page.body:PaintFade()
    local top, bottom
    for _, strip in ipairs(page.body.strips) do
        if strip.fadeEdge == "TOP" then top = top or strip else bottom = bottom or strip end
    end
    Expect("...its text fading out at the cut edges into the backdrop's colour there, lighter at the top",
        table.concat(top.color, " ") .. " | " .. table.concat(bottom.color, " "),
        "0.094 0.082 0.069 1 | 0.071 0.063 0.054 1")
    Expect("...its title white in EllesmereUI's font at its own size",
        page.title.colour .. " " .. tostring(page.title.file) .. " " .. tostring(page.title.size),
        "1.00 1.00 1.00 " .. EUI_FONT .. " 26")
    Expect("...its words light in that font, the headings white",
        table.concat(page.body.ink, " ") .. "|" .. table.concat(page.body.headInk, " ") .. "|"
        .. tostring(page.body.faceObject and page.body.faceObject:GetFont()), "0.9 0.9 0.9|1 1 1|" .. EUI_FONT)
    Expect("...its links in EllesmereUI's accent", table.concat(page.link, " "), "0.05 0.82 0.62")
    Expect("...a plain thin white line where the spellbook's divider was",
        tostring(page.divider:GetAlpha()) .. " " .. tostring(page.line and page.line.color and table.concat(page.line.color, " ")),
        "0 1 1 1 0.25")
    Expect("...its Play and Report square", tostring(page.play.squared) .. " " .. tostring(page.report.squared), "true true")
    Expect("...its portrait a flat box", tostring(page.face and page.face.squared), "true")
    Expect("...the place's icon cut round by the portrait's own disc, in a 1 px edge",
        tostring(page.face.round) .. " " .. tostring(page.face.disc.edge:IsShown()) .. " "
        .. tostring(page.face.viewport.texture and page.face.viewport.texture.minimalMask ~= nil), "true true true")
    Expect("...its scroll bar EllesmereUI's: no track, the thumb a thin white strip",
        tostring(page.body.flatThumb and page.body.flatThumb:GetWidth()) .. " "
        .. tostring(page.body.flatThumb and table.concat(page.body.flatThumb.color or {}, " ")), "4 1 1 1 0.3")
    Z:ShowLoreFor(1411, nil)
    Expect("...the place's picture cut square, the frayed edge and its fade off every side alike",
        table.concat(page.body.picture.texCoord or {}, " "), "0.175 0.825 0.175 0.825")
    Expect("...with no mask on it to shade its edges, drawn whole to its edge",
        tostring(next(page.body.picture.masks)), "nil")
    -- The frayed one's top is the text's padding (18) less its lift (10).
    Expect("...with 9 more room above it than the frayed picture's", page.body.picture.anchor.y, -(18 - 10 + 9))
    Expect("...in a 1 px edge the portraits' grey", tostring(page.body.pictureEdge and page.body.pictureEdge:IsShown()),
        "true")
    Expect("...a picture all the same, as it was", page.body.picture:GetAlpha(), 0.95)
    Expect("...drawn at the 65% of its parchment size it shows, so it is not stretched blurry, 2:1",
        page.body.picture:GetWidth() .. " " .. page.body.picture:GetHeight(),
        math.floor(math.min(400, page.body.text:GetWidth()) * 0.65) .. " "
        .. math.floor(math.floor(math.min(400, page.body.text:GetWidth()) * 0.65) / 2))
    local banner
    Shown()
    for _, row in ipairs(rows) do
        if row.row and row.row.style == "banner" then banner = row; break end
    end
    Expect("...its banners flat boxes, not the campaign bar",
        tostring(banner and banner.bannerArt) .. " " .. tostring(banner and banner.bannerLeft:IsShown()) .. " "
        .. tostring(banner and banner.headMiddle:IsShown()), "false true false")
    -- The name and the count by their own middle on the box's middle line; the quest log's minus
    -- 1.5 lower, its bar being drawn that far above its picture's middle.
    for _, part in ipairs({ banner.label, banner.count }) do
        function part:SetJustifyV(justify) self.justifyV = justify end
    end
    Z:ShowLoreFor(1411, nil)
    Expect("...their name and count on the box's middle by their own middles, the minus's bar on it",
        banner.label.anchor.point .. ">" .. banner.label.anchor.relativePoint .. " " .. banner.label.anchor.y .. " "
        .. tostring(banner.label.justifyV) .. " | " .. banner.count.anchor.point .. " " .. banner.count.anchor.y .. " "
        .. tostring(banner.count.justifyV) .. " | " .. banner.toggle.anchor.point .. " " .. banner.toggle.anchor.y,
        "RIGHT>LEFT 0 MIDDLE | RIGHT 0 MIDDLE | LEFT -1.5")
    banner.selected = true
    banner.scripts.OnEnter(banner)
    Expect("...a chosen row lit flat, with the accent edge, no streak",
        tostring(banner.wash.atlas) .. " " .. table.concat(banner.wash.color or {}, " ") .. " " .. table.concat(banner.edge.color or {}, " "),
        "nil 1 1 1 0.08 0.05 0.82 0.62 0.9")
    banner.scripts.OnLeave(banner)
    local search
    for _, child in ipairs(window.children or {}) do if child.template == "SearchBoxTemplate" then search = child end end
    -- Level with the rows (the list's 6, the scroll frame's 4 and the rows' 6), to the arrow's 26.
    Expect("the search box level with the rows, to the filter menu's arrow, with no tome over its corner",
        tostring(search.anchor.x) .. " " .. tostring(search:GetWidth()), "16 317")
    _G.SpokenCompendium:Select("places")
    local tab, other
    for i = 1, 6 do
        local button = _G["SpokenCompendiumWindowTab" .. i]
        if button and button.key == "places" then tab = button elseif button and button.key then other = button end
    end
    Expect("the chosen tab a box joined to the window, no edge between, reaching lower than the others",
        tostring(tab.flat ~= nil) .. " " .. tostring(tab.flat and tab.flat.edges.TOP:IsShown()) .. " "
        .. tostring(tab.flat and tab.flat.backing.anchor and tab.flat.backing.anchor.y), "true false -3")
    if other then
        Expect("...another tab a box shut along its top, level with the window's foot",
            tostring(other.flat.edges.TOP:IsShown()) .. " " .. tostring(other.flat.backing.anchor.y), "true 0")
    end
    if other then
        -- Under the pointer the template swaps its label's font object: the tab's own label stays.
        local colour
        other.flat.label.SetTextColor = function(_, r, g, b) colour = string.format("%.2f %.2f %.2f", r, g, b) end
        for _, hook in ipairs(other.hooks and other.hooks.OnEnter or {}) do hook(other) end
        local over = colour
        for _, hook in ipairs(other.hooks and other.hooks.OnLeave or {}) do hook(other) end
        Expect("...another tab's label lighter under the pointer and dim again after, never the game's gold",
            tostring(over) .. " | " .. tostring(colour), "0.85 0.85 0.85 | 0.60 0.60 0.60")
        -- The template's own label, which its highlight brings back under the pointer and its select
        -- and deselect set again: hidden after each, Spoken's the only one.
        local template = other:CreateFontString()
        other.Text = template
        local shown = {}
        template:SetAlpha(1)
        for _, hook in ipairs(other.hooks and other.hooks.OnEnter or {}) do hook(other) end
        shown[#shown + 1] = template:GetAlpha()
        template:SetAlpha(1)
        for _, hook in ipairs(other.hooks and other.hooks.OnLeave or {}) do hook(other) end
        shown[#shown + 1] = template:GetAlpha()
        template:SetAlpha(1)
        _G.SpokenCompendium:Select("places")
        shown[#shown + 1] = template:GetAlpha()
        Expect("...the template's own label hidden under the pointer, after it and after a select",
            table.concat(shown, " ") .. " " .. tostring(other.flat.label:GetAlpha()), "0 0 0 1")
    end
    do
        -- A part switched off while a later tab is chosen: the window has one part on, so no tabs.
        local C = _G.SpokenCompendium
        C:Select("places")
        C.tabs.first.enabled = function() return false end
        C:Select("places")
        local plates, spares, chosen = 0, 0, 0
        for i = 1, 6 do
            local button = _G["SpokenCompendiumWindowTab" .. i]
            if button and button.flat then
                if button.flat.plate:IsShown() then plates = plates + 1 end
                if not button:IsShown() and button.key == nil then
                    spares = spares + 1
                    if button.selected then chosen = chosen + 1 end
                end
            end
        end
        Expect("with a part switched off while a later tab is chosen, one spare tab names no part and none is chosen",
            spares .. " " .. chosen, "1 0")
        Expect("...and with one part on, no tabs and no chosen tab's black plate", plates, 0)
        C.tabs.first.enabled = nil
        C:Select("places")
    end
    local flat = FoldOf(book)
    local glyph = flat.flatGlyph
    -- As EllesmereUI draws the world map's: the quest tracker's arrows, 16 across, 2 left of the middle.
    Expect("the fold button the world map's arrow in EllesmereUI's look, at its size and place",
        tostring(glyph.atlas) .. " " .. glyph:GetWidth() .. "x" .. glyph:GetHeight() .. " "
        .. glyph.anchor.point .. " " .. glyph.anchor.x .. "," .. glyph.anchor.y,
        "UI-QuestTrackerButton-Secondary-Collapse 16x16 CENTER -2,0")
    Expect("...placed from the close button as the world map's, at its size",
        tostring(flat.anchor.relativeTo == book.CloseButton) .. " " .. flat.anchor.point .. " "
        .. flat.anchor.relativePoint .. " " .. flat.anchor.x .. " " .. flat:GetWidth() .. " " .. book.CloseButton:GetWidth(),
        "true RIGHT LEFT 10 28 30")
    Expect("...the close button where the map's is on its frame",
        tostring(book.CloseButton.anchor.relativeTo == book) .. " " .. book.CloseButton.anchor.point .. " "
        .. book.CloseButton.anchor.x .. "," .. book.CloseButton.anchor.y, "true TOPRIGHT -5,-4")
    Expect("...the game's fold buttons out of sight", tostring(foldFrame:IsShown()), "false")
    do
        flat.scripts.OnClick(flat)
        Expect("...folding the window shows the unfold arrow", glyph.atlas, "UI-QuestTrackerButton-Secondary-Expand")
        flat.scripts.OnClick(flat)
        Expect("...and unfolding it the fold arrow", glyph.atlas, "UI-QuestTrackerButton-Secondary-Collapse")
    end
    if other then
        Expect("...the chosen tab filled opaque in the window's colour at its foot, its own backing gone",
            tostring(tab.flat.plate:IsShown()) .. " " .. table.concat(tab.flat.plate.fill.color, " ") .. " "
            .. tab.flat.backing:GetAlpha() .. " " .. tostring(other.flat.plate:IsShown()) .. " " .. other.flat.backing:GetAlpha(),
            "true 0 0 0 1 0 false 1")
        Expect("...its cover only as tall as the window's edge line, in the same colour",
            tab.flat.plate.cover:GetHeight() .. " " .. table.concat(tab.flat.plate.cover.color, " "), "1 0 0 0 1")
    end
    Expect("the story beside the map takes the shell and close button too, without the quest log's frame",
        dressed[panel] .. " " .. tostring(dressed[panel.close]) .. " " .. tostring(panel.rim:GetAlpha()), "shell close 0")
    Expect("...and its page the white title and the plain line", mapPage.title.colour .. " " .. tostring(mapPage.bg:GetAlpha())
        .. " " .. tostring(mapPage.line ~= nil), "1.00 1.00 1.00 0 true")
    Expect("...its Open in Azeroth's Compendium square", tostring(mapPage.open and mapPage.open.squared), "true")
    Expect("...its Contribute button flat, its label white", tostring(dressed[page.contribute]), "buttonwhitelabel")

    -- A row's fonts are set once while it keeps its kind, not at every list render.
    do
        local labelFonts, countFonts = 0, 0
        for _, part in ipairs({ banner.label, banner.count }) do
            local setFontObject = part.SetFontObject
            function part:SetFontObject(...)
                if part == banner.label then labelFonts = labelFonts + 1 else countFonts = countFonts + 1 end
                return setFontObject(self, ...)
            end
        end
        local before = dressed[banner.label]
        Z:ShowLoreFor(1411, nil)
        Z:ShowLoreFor(1411, nil)
        Expect("a list drawn again leaves its rows' fonts as they are", labelFonts .. " " .. countFonts .. " "
            .. tostring(dressed[banner.label] == before), "0 0 true")
    end

    -- What Spoken read from EllesmereUI follows its changes in play.
    do
        Expect("EllesmereUI is asked to say when its look changes", #looks > 0, true)
        accent[1], accent[2], accent[3] = 0.9, 0.2, 0.1
        panelColour[1], panelColour[2], panelColour[3] = 0.3, 0.2, 0.1
        for _, fn in ipairs(looks) do fn() end
        Expect("an accent changed in play reaches the chosen row's edge and the page's links",
            table.concat(banner.edge.color, " ") .. " | " .. table.concat(page.link, " "),
            "0.9 0.2 0.1 0.9 | 0.9 0.2 0.1")
        Expect("...and a panel colour the tabs' boxes", table.concat(tab.flat.backing.color, " "), "0.3 0.2 0.1 1")
        accent[1], accent[2], accent[3] = 0.05, 0.82, 0.62
        panelColour[1], panelColour[2], panelColour[3] = 0.08, 0.08, 0.08
    end

    -- Windows made after login, the world map not built or the client's arrows missing.
    do
        local create = _G.CreateFrame
        local portraits
        -- A tab as the template makes it: a label of its own size, whose font is kept.
        local function Tab(frame)
            frame.Text = { GetFont = function() return "Fonts/x.ttf", 14 end, SetAlpha = function() end }
            local createFontString = frame.CreateFontString
            function frame:CreateFontString(...)
                local label = createFontString(self, ...)
                function label:SetFont(file, size) self.file, self.size = file, size end
                return label
            end
        end
        _G.CreateFrame = function(kind, name, parent, template)
            local frame = create(kind, name, parent, template)
            if template == "PortraitFrameTemplate" then
                -- A window with a button for its portrait and no container (stub.absentAPI, set below).
                frame.PortraitContainer = nil
                frame.PortraitButton = create("Button", nil, frame)
                portraits = frame
            elseif type(name) == "string" and name:find("SpokenCompendiumWindowTab", 1, true) then
                Tab(frame)
            end
            return frame
        end
        local map = WorldMapFrame.BorderFrame
        WorldMapFrame.BorderFrame = nil
        stub.absentAPI.PortraitContainer = true
        NewSession()
        stub.absentAPI.PortraitContainer = nil
        local made = _G.SpokenCompendium:Window()
        Expect("a window made while the world map is not built keeps the game's sizes",
            tostring(made.spokenFoldsFitted) .. " " .. tostring(made.CloseButton:GetWidth() == 30), "nil false")
        Expect("...a portrait button dressed though its container is missing", portraits.PortraitButton:GetAlpha(), 0)
        WorldMapFrame.BorderFrame = map
        for _, hook in ipairs(made.hooks and made.hooks.OnShow or {}) do hook(made) end
        Expect("...the map built, its next showing fits them to it",
            tostring(made.spokenFoldsFitted) .. " " .. tostring(FoldOf(made).anchor.relativeTo == made.CloseButton) .. " "
            .. made.CloseButton:GetWidth() .. " " .. FoldOf(made):GetWidth(), "true true 30 28")

        -- Tabs made after: the label at the template's size, and a look that fails says so in chat and
        -- leaves the tab.
        _G.SpokenCompendium:Register("extra", { label = "Extra", order = 5, build = function() end })
        Expect("a tab's own label is drawn at the template's size", _G.SpokenCompendiumWindowTab3.flat.label.size, 14)
        local edges, capturing, failures = SpokenEnv.Ellesmere.Edges, _G.print, {}
        SpokenEnv.Ellesmere.Edges = function() error("no edges") end
        _G.print = function(text) table.insert(failures, tostring(text)) end
        _G.SpokenCompendium:Register("broken", { label = "Broken", order = 6, build = function() end })
        _G.print = capturing
        SpokenEnv.Ellesmere.Edges = edges
        local broken = _G.SpokenCompendiumWindowTab4
        Expect("a tab whose look fails is said in chat and still a tab of the window",
            #failures .. " " .. tostring(broken and broken:GetText()) .. " " .. tostring(broken and broken.key), "1 Broken broken")
        _G.CreateFrame = create
    end

    -- A map not laid out yet reads 0 across: nothing is copied from it, and the button keeps the close
    -- button's size until the window is shown again.
    do
        local minimize = WorldMapFrame.BorderFrame.MaximizeMinimizeFrame.MinimizeButton
        local width = minimize.GetWidth
        minimize.GetWidth = function() return 0 end
        NewSession()
        local early = _G.SpokenCompendium:Window()
        local folded = FoldOf(early)
        Expect("a map not laid out leaves the fold button the close button's size, to be fitted later",
            tostring(folded:GetWidth() == early.CloseButton:GetWidth() and folded:GetWidth() > 0), "true")
        minimize.GetWidth = width
    end

    -- A client without the fold arrows: the game's buttons stay, the close button is sized as the map's.
    do
        local collapse, expand = ATLASES["UI-QuestTrackerButton-Secondary-Collapse"], ATLASES["UI-QuestTrackerButton-Secondary-Expand"]
        ATLASES["UI-QuestTrackerButton-Secondary-Collapse"], ATLASES["UI-QuestTrackerButton-Secondary-Expand"] = nil, nil
        -- The stub hands back the window made under the same name, so its folds are counted from here.
        local before = #FoldsOf(_G.SpokenCompendium:Window())
        NewSession()
        local bare = _G.SpokenCompendium:Window()
        ATLASES["UI-QuestTrackerButton-Secondary-Collapse"], ATLASES["UI-QuestTrackerButton-Secondary-Expand"] = collapse, expand
        Expect("a client without the arrows keeps the game's fold buttons where they are, the close button the map's size",
            (#FoldsOf(bare) - before) .. " " .. tostring(foldFrame:IsShown()) .. " "
            .. tostring(foldFrame.anchor.x == 10) .. " " .. bare.CloseButton:GetWidth() .. " " .. tostring(bare.spokenFoldsFitted),
            "0 true false 30 true")
    end

    -- Each list row and title in the one font rule: EllesmereUI's where it writes the client's language.
    local function RowsOf(frame, out)
        for _, child in ipairs(frame.children or {}) do
            if child.row then table.insert(out, child) end
            RowsOf(child, out)
        end
        return out
    end
    local function Fonted(session)
        session:ShowLoreFor(1411, nil)
        local window = _G.SpokenCompendium:Window()
        local rows, fonted = RowsOf(session.window, {}), 0
        for _, row in ipairs(rows) do
            if tostring(dressed[row.label]):find("font", 1, true) then fonted = fonted + 1 end
        end
        return (#rows > 0 and fonted == #rows) and "all" or fonted == 0 and "none" or "some",
            tostring(dressed[window.TitleContainer.TitleText]):find("font", 1, true) and "font" or "plain"
    end
    do
        local rows, title = Fonted(NewSession())
        Expect("on a client EllesmereUI's font writes, the list's rows and the window's title are in it", rows .. " " .. title, "all font")
        -- A Russian client, whose interface is Russian on Auto.
        local getLocale, interface = _G.GetLocale, SpokenEnv.Interface.Language
        _G.GetLocale = function() return "ruRU" end
        SpokenEnv.Interface.Language = function() return "ruRU" end
        rows, title = Fonted(NewSession())
        _G.GetLocale, SpokenEnv.Interface.Language = getLocale, interface
        Expect("...and on one it does not, in the game's font, rows and title alike", rows .. " " .. title, "none plain")
    end

    -- Its Modern style has a flat backdrop to fade the words into.
    do
        style = "modern"
        local modern = NewSession()
        modern:ShowLoreFor(1411, nil)
        local body = modern.window.page.body
        body:PaintFade()
        local top
        for _, strip in ipairs(body.strips) do
            if strip.fadeEdge == "TOP" then top = top or strip end
        end
        style = "eui"
        Expect("in EllesmereUI's Modern style the text fades into its flat backdrop", table.concat(top.color, " "), "0.067 0.067 0.067 1")
    end
    _G.print = realPrint
    Expect("nothing in the look said it had failed", table.concat(said, "|"), "")
end

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
_G.EllesmereUI = nil
print("\nAll places lore window tests passed")

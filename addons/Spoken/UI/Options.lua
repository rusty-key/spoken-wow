setfenv(1, SpokenEnv)

-- The player's settings: player-wide things only. Each feature addon keeps its own panel
-- and nests it under this one.
--
-- Registered with Settings.RegisterCanvasLayoutCategory, which every supported client has.
Options = {}

-- The game's settings list sets its rows 25 in from the canvas's left.
local INDENT = 25
local TOP = 16    -- where the page's title starts
local BOTTOM = 16 -- the margin under the last row
local panel
local scroller

-- Rows, headings and the spacing between them come from UI/Layout.lua, which every module's page
-- is built with too, so the pages read alike.
local Layout = SpokenLayout

-- Spoken's files name their strings here, and the words are looked up as they are read: an
-- interface pack's strings arrive after these files load (Interface.lua), and a word copied as a
-- file loads would stay in the language before them. tests/lua/interface_packs_test.lua holds them
-- to it.
local function Words(keys)
    return setmetatable({}, { __index = function(_, name) return keys[name] and L[keys[name]] end })
end

local CHANNELS = { "Master", "SFX", "Music", "Ambience", "Dialog" }
-- Stored names stay English: playback passes them to the sound API.
local CHANNEL_LABELS = Words({
    Master = "OPT_CHANNEL_MASTER",
    SFX = "OPT_CHANNEL_SFX",
    Music = "OPT_CHANNEL_MUSIC",
    Ambience = "OPT_CHANNEL_AMBIENCE",
    Dialog = "OPT_CHANNEL_DIALOG",
})

-- The ways of showing a line, by the name Addon:PlayerStyle gives each.
local STYLE_LABELS = Words({
    minimal = "OPT_STYLE_MINIMAL",
    classic = "OPT_STYLE_CLASSIC",
    dialogueui = "OPT_STYLE_DIALOGUEUI",
    subtitle = "OPT_STYLE_SUBTITLE",
    none = "OPT_STYLE_NONE",
})

-- The game's key bindings list these in a Spoken category (Bindings.xml): each by its binding and
-- its string's key.
local BINDINGS = {
    { "SPOKEN_PLAYPAUSE", "BIND_STOP_REPLAY" },
    { "SPOKEN_PAUSE", "BIND_PAUSE" },
    { "SPOKEN_SKIP", "BIND_SKIP_FORWARD" },
    { "SPOKEN_PREVIOUS", "BIND_SKIP_BACKWARD" },
    { "SPOKEN_STOP", "BIND_EJECT" },
    { "SPOKEN_COMPENDIUM", "BIND_COMPENDIUM" },
    { "SPOKEN_MUTE", "BIND_MUTE" },
}

--- Name the bindings in the player's language. The category is the name of a string global the
--- client shows as its title. Called as this file loads, after the locale files, and again when an
--- interface pack's strings are laid over them.
function Options:NameBindings()
    _G.BINDING_HEADER_SPOKEN = "Spoken"
    for _, binding in ipairs(BINDINGS) do _G["BINDING_NAME_" .. binding[1]] = L[binding[2]] end
end
Options:NameBindings()

-- The parts of Spoken by source key, named as their pages are (the keys of their strings), each
-- with the game's own icon for what it reads and the order its page is listed in under Spoken.
local PARTS = {
    { key = "quests", label = "OPT_PART_QUESTS", text = "OPT_PART_QUESTS_TEXT",
        icon = [[Interface\Icons\INV_Scroll_03]], order = 1 },
    { key = "gossip", label = "OPT_PART_GOSSIP", text = "OPT_PART_GOSSIP_TEXT",
        icon = [[Interface\Icons\UI_Chat]], order = 2 },
    { key = "places", label = "OPT_PART_PLACES", text = "OPT_PART_PLACES_TEXT",
        icon = [[Interface\Icons\INV_Misc_Map02]], order = 3 },
    { key = "readables", label = "OPT_PART_READABLES", text = "OPT_PART_READABLES_TEXT",
        icon = [[Interface\Icons\INV_Misc_Book_09]], order = 4 },
}

--- The parts Spoken's page lists: the four it knows by name, then any other source that
--- registered, with the title, icon, `about` line and order it gave.
function Options:Parts()
    local parts, known = {}, {}
    for _, part in ipairs(PARTS) do
        table.insert(parts, { key = part.key, label = L[part.label], text = L[part.text], icon = part.icon,
            order = part.order })
        known[part.key] = true
    end
    for key, source in Sources:Iterate() do
        if not known[key] then
            table.insert(parts, { key = key, label = source.title, text = source.about or "",
                icon = source.icon, order = source.order })
        end
    end
    table.sort(parts, function(a, b)
        if a.order ~= b.order then return a.order < b.order end
        return a.key < b.key
    end)
    return parts
end

-- Sketches of the ways of showing a line, in flat colour, for their tiles: a portrait in
-- gold, words as pale bars, a window as a darker box. Sized for four tiles to a row, and
-- narrow enough for a fifth.
local SKETCHES = {
    minimal = function(art)
        local R, w = Layout.Rect, art.width
        local x = (w - 78) / 2
        R(art, x, 16, 78, 26, 0.2, 0.18, 0.15, 1)
        R(art, x + 3, 19, 20, 20, 0.75, 0.6, 0.3, 1)
        R(art, x + 27, 22, 44, 3, 1, 0.82, 0, 0.9)
        R(art, x + 27, 30, 40, 2, 0.9, 0.9, 0.9, 0.7)
        R(art, x + 27, 35, 32, 2, 0.9, 0.9, 0.9, 0.7)
    end,
    classic = function(art)
        local R, w = Layout.Rect, art.width
        local x = (w - 96) / 2
        R(art, x, 7, 96, 44, 0.2, 0.18, 0.15, 1)
        R(art, x + 4, 11, 32, 32, 0.75, 0.6, 0.3, 1)
        R(art, x + 41, 13, 46, 3, 1, 0.82, 0, 0.9)
        R(art, x + 41, 21, 50, 2, 0.9, 0.9, 0.9, 0.7)
        R(art, x + 41, 27, 42, 2, 0.9, 0.9, 0.9, 0.7)
        R(art, x + 41, 36, 40, 2, 0.48, 0.58, 0.65, 0.8)
        R(art, x + 41, 42, 34, 2, 0.48, 0.58, 0.65, 0.6)
    end,
    -- Parchment, a header strip with the face at its left and the title past it, the words
    -- in dark ink, the progress line under them.
    dialogueui = function(art)
        local R, w = Layout.Rect, art.width
        local x = (w - 60) / 2
        R(art, x, 6, 60, 48, 0.78, 0.68, 0.5, 1)
        R(art, x + 3, 9, 54, 12, 0.45, 0.36, 0.24, 1)
        R(art, x + 5, 10, 10, 10, 0.75, 0.6, 0.3, 1)
        R(art, x + 18, 14, 26, 3, 0.95, 0.88, 0.7, 0.9)
        R(art, x + 6, 26, 44, 2, 0.19, 0.17, 0.13, 0.85)
        R(art, x + 6, 32, 40, 2, 0.19, 0.17, 0.13, 0.85)
        R(art, x + 6, 38, 30, 2, 0.19, 0.17, 0.13, 0.85)
        R(art, x + 6, 47, 48, 1, 0.5, 0.36, 0.24, 0.8)
    end,
    subtitle = function(art)
        local R, w = Layout.Rect, art.width
        R(art, (w - 32) / 2, 30, 32, 3, 1, 0.82, 0, 0.9)
        R(art, (w - 84) / 2, 38, 84, 2, 0.95, 0.95, 0.95, 0.85)
        R(art, (w - 64) / 2, 44, 64, 2, 0.95, 0.95, 0.95, 0.85)
    end,
    -- Nothing on screen: the bars of a sound rising and falling, in the middle of the box.
    none = function(art)
        local R, w = Layout.Rect, art.width
        local heights = { 8, 16, 26, 16, 8 }
        local x = (w - 5 * 6) / 2
        for index, height in ipairs(heights) do
            R(art, x + (index - 1) * 6, 29 - height / 2, 3, height, 1, 0.82, 0, 0.75)
        end
    end,
}
local STYLE_TEXTS = Words({
    minimal = "OPT_STYLE_MINIMAL_TEXT",
    classic = "OPT_STYLE_CLASSIC_TEXT",
    dialogueui = "OPT_STYLE_DIALOGUEUI_TEXT",
    subtitle = "OPT_STYLE_SUBTITLE_TEXT",
    none = "OPT_STYLE_NONE_TEXT",
})
-- Whether a font draws `text`: the settings' font object, or the file `path`. A glyph the font
-- lacks draws as nothing or as a box, so the text is measured against as many U+0378, a code point
-- Unicode has never assigned and so no font has: the same width means none of it drew. Han and
-- Hangul, whose glyphs are all as wide as each other, are measured one character at a time and
-- every one has to draw: a font with a few Hanja draws part of a Chinese name. A file the client
-- cannot load draws nothing.
local BOX = "\205\184"
local probes = {}
local function Width(probe, text)
    probe:SetText(text)
    return probe:GetStringWidth() or 0
end
-- U+3400 to U+9FFF (Han) and U+AC00 to U+D7A3 (Hangul), from a three-byte character.
local function Square(char)
    local a, b, c = char:byte(1, 3)
    local code = (a - 224) * 4096 + (b - 128) * 64 + (c - 128)
    return (code >= 0x3400 and code <= 0x9FFF) or (code >= 0xAC00 and code <= 0xD7A3)
end
local function FontDraws(text, path)
    if not (UIParent and UIParent.CreateFontString) then return not path end
    local key = path or false
    local probe = probes[key]
    if probe == nil then
        probe = UIParent:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
        probe:Hide()
        if path and probe:SetFont(path, 12, "") == false then probe = false end
        probes[key] = probe
    end
    if not probe then return false end
    local width, count = Width(probe, text), 0
    for _ in string.gmatch(text, "[%z\1-\127\194-\244][\128-\191]*") do count = count + 1 end
    local drew = width > 0 and math.abs(width - Width(probe, string.rep(BOX, count))) > 0.5
    if drew then
        local box
        for char in string.gmatch(text, "[\227-\237][\128-\191][\128-\191]") do
            if Square(char) then
                box = box or Width(probe, BOX)
                if math.abs(Width(probe, char) - box) <= 0.5 then
                    drew = false
                    break
                end
            end
        end
    end
    probe:SetText("")
    return drew
end

-- Whether a font draws the language `code`: its own name, and the characters only it has. A
-- language the registry does not know, or that names itself in no script, draws nothing.
function Options:LanguageDraws(code, path)
    local language = Languages:Get(code)
    return language ~= nil and language.native ~= nil
        and FontDraws(language.native .. (language.sample or ""), path)
end

--- A language's name in text drawn in the game's font, one for every module: its own where the
--- settings' font can draw it, in English where it cannot (Korean on a German client), and the code
--- where a pack names it in neither. A built-in Latin language needs no probe. A name only a
--- pack's font draws stays English here, because this text has no way to wear that font.
function Options:LanguageName(code)
    local language = Languages:Get(code)
    if not language then return code end
    if language.builtin and language.script == "latin" then return language.native end
    if self:LanguageDraws(code) then return language.native end
    return language.name or code
end

--- A voice's name: its language's, as `LanguageName` gives it ("Deutsch"), or for a team's voice
--- with the team's name after it ("Deutsch • Stimmen"). `menu` names the language as
--- `MenuLanguageName` does, for a row drawn in `LanguageFace`.
function Options:VoiceName(code, menu)
    local lang, team = Languages:SplitVoice(code)
    if not lang then return tostring(code) end
    local name = menu and self:MenuLanguageName(lang) or self:LanguageName(lang)
    if not team then return name end
    local voice = Languages:Voice(code)
    return name .. " " .. SEPARATOR .. " " .. (voice and voice.teamName or team)
end

--- The name a menu entry shows, for a menu that draws it in `LanguageFace`: its own where only the
--- pack's font can draw it, else what `LanguageName` gives.
function Options:MenuLanguageName(code)
    if self:LanguageFace(code) then return Languages:Get(code).native end
    return self:LanguageName(code)
end

--- The pack's font for a language's name in the lists, where the settings' font cannot draw it
--- but the pack's can; else nil, and the menu keeps the game's font.
function Options:LanguageFace(code)
    local language = Languages:Get(code)
    if not (language and language.font) then return nil end
    if language.builtin and language.script == "latin" then return nil end
    if self:LanguageDraws(code) then return nil end
    return self:LanguageDraws(code, language.font) and language.font or nil
end



--- The voices a player may add to their list: "auto", then every installed voice, each language's
--- own followed by its teams' (Languages:Voices). Read when the menu opens, so that a pack
--- installed since is there.
function Options:VoiceChoices()
    local list = { "auto" }
    for _, voice in ipairs(Languages:Voices()) do table.insert(list, voice.code) end
    return list
end

--- Whether a pack in the voice `code` is installed. "auto" always is: it reads whatever the
--- client's language has.
function Options:VoiceInstalled(code)
    if code == "auto" then return true end
    local voice = Languages:Voice(code)
    return voice ~= nil and #voice.folders > 0
end

--- The voices as the settings list them: the player's list, or while there is none what it would be
--- built from the old voice language and fallback, which the first change stores.
function Options:VoiceList()
    local language = Addon.db.profile.Language
    if type(language.Voices) == "table" and #language.Voices > 0 then return language.Voices end
    return Addon:VoiceListFrom(language.Voice, language.Fallback)
end

--- Show `style` on screen with a sample line, or nil to stop.
function Options:Preview(style)
    Addon.previewStyle = style
    PlayerFrame:RefreshConfig()
    Transcript:RefreshConfig()
    PlaybackControl:Update()
    Subtitle:ShowSample(style == "subtitle")
    PlayerFrame:ShowSample(style == "minimal" or style == "classic" or style == "dialogueui"
        or Narrators.byId[style] ~= nil)
    Addon:OptionsWritten()
end

-- Where Spoken lives outside the game: a row each, its icon and its address to copy, the game being
-- unable to open a web page.
local WEBSITE = "https://spoken.quest"
local function WebsiteURL()
    -- In the interface's language, where the site has it: a built-in one.
    local language = Interface:Base()
    return language == "enUS" and WEBSITE or WEBSITE .. "/" .. language
end

local CURSEFORGE = "https://www.curseforge.com/wow/addons/"
local CURSEFORGE_PAGES = {
    enUS = "spoken-english",
    deDE = "spoken-german",
    esES = "spoken-spanish-eu",
    esMX = "spoken-spanish-al",
    frFR = "spoken-french",
    ptBR = "spoken-portuguese",
    ruRU = "spoken-russian",
    koKR = "spoken-korean",
    zhCN = "spoken-chinese-simplified",
    zhTW = "spoken-chinese-traditional",
}
local function CurseForgeURL()
    return CURSEFORGE .. (CURSEFORGE_PAGES[Interface:Base()] or "spoken")
end

local LINKS = {
    { nameKey = "OPT_LINKS_WEBSITE", icon = [[Interface\AddOns\Spoken\icon]], url = WebsiteURL() },
    { name = "GitHub", icon = [[Interface\AddOns\Spoken\Textures\LinkGitHub]],
        url = "https://github.com/rusty-key/spoken-wow" },
    { name = "Discord", icon = [[Interface\AddOns\Spoken\Textures\LinkDiscord]],
        url = "https://spoken.quest/discord" },
    { name = "CurseForge", icon = [[Interface\AddOns\Spoken\Textures\LinkCurseForge]],
        url = CurseForgeURL() },
    { name = "Wago", icon = [[Interface\AddOns\Spoken\Textures\LinkWago]],
        url = "https://addons.wago.io/addons/spoken" },
    { name = "Buy Me a Coffee", icon = [[Interface\AddOns\Spoken\Textures\LinkBuyMeACoffee]],
        url = "https://buymeacoffee.com/rustykey" },
}
Options.LINKS = LINKS

local DONATION_ICON = [[Interface\Icons\INV_Misc_Coin_01]]

function Options:AddLinks(layout)
    layout:Section(L.OPT_LINKS_TITLE)
    local frames = {}
    for _, link in ipairs(LINKS) do
        table.insert(frames, layout:Link({ icon = link.icon, title = link.name or L[link.nameKey], url = link.url,
            tooltip = L.OPT_LINKS_TIP }))
    end
    for _, donation in ipairs(Languages:Donations()) do
        table.insert(frames, layout:Link({ icon = DONATION_ICON, title = L.OPT_LINKS_DONATE:format(donation.name),
            url = donation.url, tooltip = L.OPT_LINKS_TIP }))
    end
    return frames
end

--- Preview mode: on, the chosen style is on screen with a sample line, and choosing another swaps
--- to it (StyleChosen); off, or when the page that turned it on closes, it all goes.
function Options:SetPreviewing(on)
    self.previewing = on and true or false
    self:Preview(on and Addon:PlayerStyle() or nil)
end

--- A style was chosen: in preview mode, it is the one shown now.
function Options:StyleChosen()
    if self.previewing then self:Preview(Addon:PlayerStyle()) end
    Addon:OptionsWritten()
end

--- The one Preview button over the narrator styles, on Spoken's page and in the welcome window,
--- turning preview mode on and off. Voice Only has nothing to show: with it chosen and the mode
--- off, the button stands greyed out.
function Options:PreviewButton(layout)
    local button = layout:HeadingButton(L.STYLE_PREVIEW, function()
        Options:SetPreviewing(not Options.previewing)
        layout:Refresh()
    end)
    layout:OnRefresh(function()
        button:SetText(Options.previewing and L.STYLE_PREVIEW_HIDE or L.STYLE_PREVIEW)
        Layout.FitButton(button)
        if Addon:PlayerStyle() == "none" and not Options.previewing then button:Disable() else button:Enable() end
    end)
    return button
end

-- Feature addons' pages asked for before they are registered; see Options:AddPage.
local pendingPages = {}
local pagesHeld = true

-- The same parts and ways of showing lines, drawn the same way, in the welcome window.
Options.SKETCHES = SKETCHES
Options.STYLE_LABELS, Options.STYLE_TEXTS = STYLE_LABELS, STYLE_TEXTS

--- Put the window and the subtitles back where they start.
function Options:ResetPositions()
    PlayerFrame:Reset()
    Subtitle:Reset()
    PlaybackControl:Reset()
end

--- Open Azeroth's Compendium, or close it.
function Options:ToggleCompendium()
    local compendium = _G.SpokenCompendium
    if compendium and compendium.Toggle then compendium:Toggle() end
end

--- Spoken's diagnostics in chat, then each module's: what to paste into a report.
function Options:ShowDiagnostics()
    Addon:PrintDiagnostics()
    for _, source in Sources:Iterate() do
        if type(source.diagnostics) == "function" then
            local ok, err = pcall(source.diagnostics)
            if not ok then print("Spoken: " .. tostring(source.key) .. " diagnostics failed: " .. tostring(err)) end
        end
    end
end

--- The ways of showing lines this client can offer, in the order the narrator cards list them.
--- Voice Only last, its card a sound's bars rising and falling, since there is nothing on screen
--- to picture.
function Options:Styles()
    local styles = { "subtitle", "minimal", "classic" }
    if DialogueUITheme and DialogueUITheme:Available() then table.insert(styles, "dialogueui") end
    for _, id in ipairs(Narrators.order) do table.insert(styles, id) end
    table.insert(styles, "none")
    return styles
end

--- A narrator style's card. A registered narrator's words and picture are its addon's, and its title
--- names that addon, so the player knows where a style comes from and what removing it takes away.
function Options:StyleCard(style)
    local narrator = Narrators.byId[style]
    if narrator then
        local picture = narrator.picture
        return { value = style, title = narrator.title .. " |cff8a8a8a" .. SEPARATOR .. " " .. Narrators:Source(style) .. "|r",
            text = narrator.description,
            art = picture and function(art, w, h)
                local texture = art:CreateTexture(nil, "ARTWORK")
                texture:SetAllPoints()
                texture:SetTexture(picture)
            end }
    end
    return { value = style, title = STYLE_LABELS[style], text = STYLE_TEXTS[style], art = SKETCHES[style] }
end

-- Contribute & Report's page: last, after the modules' (Quests 1, Gossip 2, Places 3, Readables 4,
-- Bosses 5) and Developer's (6).
local CONTRIBUTE_ORDER = 7
local contribute

--- Contribute & Report's own page under Spoken's, its rows added by `build(layout)`.
local function BuildContributePage(build)
    local frame = CreateFrame("Frame", "SpokenContributeOptionsPanel")
    frame.name = L.OPT_CONTRIBUTE_TITLE
    local pageScroller = Layout.Scroll(frame)
    local content = pageScroller.child
    local layout = Layout.New(content, INDENT, -TOP)
    frame.layout = layout
    layout:Intro(nil, L.OPT_CONTRIBUTE_TITLE)
    layout:Section(nil)
    build(layout)
    local function Fit() pageScroller:SetContentHeight(layout:Height() + 40) end
    layout.onResize = Fit
    content:SetScript("OnShow", function() layout:Refresh() end)
    layout:Refresh()
    Fit()
    contribute = Options:AddPage(frame, L.OPT_CONTRIBUTE_TITLE, CONTRIBUTE_ORDER, layout, pageScroller)
end

local function Build()
    panel = CreateFrame("Frame", "SpokenOptionsPanel", UIParent)
    -- The family's one entry in the game's settings. This page is its Home; each feature
    -- addon's page is nested under it (Options:AddPage).
    panel.name = "Spoken"
    -- The rows are laid out in a scroller, as the Readables and Places panels are: the canvas
    -- neither scrolls nor clips, and the contributions rows pushed this panel past its bottom
    -- edge, drawing the minimap section over the game world.
    scroller = Layout.Scroll(panel)
    local host = scroller.child
    panel.content = host
    local cfg = function() return Addon.db.profile.Frame end
    local audio = function() return Addon.db.profile.Audio end
    local transcript = function() return Addon.db.profile.Transcript end
    local mm = function() return Addon.db.profile.Minimap.LibDBIcon end
    local function Style() return Addon:PlayerStyle() end
    local function InWindow()
        local style = Style()
        return style == "minimal" or style == "classic" or style == "dialogueui"
    end
    local function Small() return Style() == "minimal" end
    local function Controls() return PlaybackControl:Chosen() end
    local function Subtitles() return Style() == "subtitle" end
    local function DUI() return Style() == "dialogueui" end
    local function Narrator() return transcript().Enabled end
    local refresh = function()
        PlayerFrame:RefreshConfig()
        PlaybackControl:RefreshConfig()
        Options:UpdateRows()
    end
    -- For a row whose option other addons read (GetPlayerOptions).
    local function Told(apply)
        return function() apply(); Addon:OptionsWritten() end
    end
    local refreshTranscript = function() Transcript:RefreshConfig(); Options:UpdateRows() end
    -- The subtitle's own: redrawing it is enough, on every step of a drag, without the captions'
    -- full refresh and every row's.
    local refreshSubtitle = function() Subtitle:Update() end
    -- Text Size and Lines: the DialogueUI and minimal windows lay their words out in the window's own
    -- refresh, so the window is refreshed too, as the wheel's Text Size does.
    local refreshText = function() PlayerFrame:RefreshConfig(); refreshTranscript(); refreshSubtitle() end

    local layout = Layout.New(host, INDENT, -TOP)
    panel.layout = layout
    -- Headed as the game's pages are: its name and its Defaults, and no paragraph under them,
    -- as the game's own pages have none.
    layout:Intro([[Interface\AddOns\Spoken\icon.tga]], L.OPT_HOME_TITLE)
    -- Two kinds of row that does nothing right now. One that belongs to another way of
    -- showing lines is hidden, and the page closes up round it: a player who chose subtitles
    -- has no use for the window's size. One waiting on a switch beside it is greyed out
    -- instead, saying which switch -- seeing it there is how a player learns it exists.
    local function Requires(row, applies, reason) return layout:Requires(row, applies, reason) end
    local function Only(row, applies) return layout:ShowWhen(row, applies) end
    local function Shown() return Style() ~= "none" or PlaybackControl:IsOn() end
    -- DialogueUI's own quest text follows Show Narrator, Highlight Words and Type Words Out, so with
    -- DialogueUI installed they matter under Voice Only too.
    local function MarksWords() return DialogueUIOptions:WordRowsShown(Style()) end

    -- Every Spoken page is searchable from here; the game's own settings search cannot see
    -- inside an addon's canvas.
    layout:Custom(Search:Build(host), Search.height, function(width) Search:Fit(width) end)

    -- The page in two halves. First what most players change: what Spoken reads, how a line
    -- is shown, in which language, how loud, the keys, the Compendium, and where to go when
    -- something is wrong. Then the finer settings, each section named for what it holds.

    -- What Spoken reads, first: it decides which of the pages under this one matter. A list
    -- with a row each, saying what is installed. No box round the list: it is a box itself.
    layout:Section(L.OPT_PARTS_TITLE, true)
    layout:HeadingButton(L.OPT_WELCOME_AGAIN, function() Welcome:Show() end)
    local modules = {}
    for _, part in ipairs(Options:Parts()) do
        local key, order = part.key, part.order
        local function On() return Spoken:IsPartOn(key) end
        local function Write(v) Sources:SetTurnedOff(key, not v) end
        local function Missing() if not Sources:Get(key) then return L.REASON_NOT_INSTALLED end end
        -- Beside its words, how many of its voice packs it has, then a button to its page,
        -- whenever the module is installed: switched off, its page is still there, with its
        -- own Enable switch for exactly that. Whether it is on, its checkbox and its row say.
        table.insert(modules, { icon = part.icon, title = part.label, text = part.text,
            read = On, write = Write, apply = function() Options:UpdateRows() end, disabled = Missing,
            status = function() return Options:PartVoice(key) end,
            hint = function(on) return on and L.OPT_PART_CLICK_OFF or L.OPT_PART_CLICK_ON end,
            button = L.OPT_PART_SETTINGS, onButton = function() Options:OpenPage(order) end,
            buttonEnabled = function() return Sources:Get(key) ~= nil and Options:HasPage(order) end })
    end
    layout:List(modules)

    -- How a line is shown: a list with a picture each, then the few rows most players change
    -- straight under it, with no title of their own.
    layout:Section(L.OPT_PLAYER_STYLE, true)
    local tiles = {}
    for _, style in ipairs(Options:Styles()) do table.insert(tiles, Options:StyleCard(style)) end
    Options:PreviewButton(layout)
    layout:Choices(tiles, Style, function(v) Addon:SetPlayerStyle(v) end,
        function()
            PlayerFrame:RefreshConfig(); refreshTranscript()
            Options:StyleChosen()
        end,
        { choose = L.STYLE_CHOOSE })
    layout:Section(nil)
    -- Search names these rows' section as the tiles' own.
    layout.section = L.OPT_PLAYER_STYLE
    Only(layout:Checkbox(L.OPT_PLAYBACK_CONTROLS, nil,
        function() return PlaybackControl:IsOn() end,
        function(v) cfg().PlaybackControl.Enabled = v end, refresh), function() return Style() == "none" end)
    Only(layout:Slider(L.OPT_SCALE, SIZES.FrameScale[1], SIZES.FrameScale[2], SIZES.FrameScale[3],
        function() return cfg().FrameScale end, function(v) cfg().FrameScale = v end, Told(refresh)), InWindow)
    -- With Show Narrator off there are no subtitles to size.
    local subtitleSize = layout:Slider(L.OPT_SUBTITLE_SIZE, SIZES.SubtitleScale[1], SIZES.SubtitleScale[2],
        SIZES.SubtitleScale[3],
        function() return transcript().SubtitleScale end,
        function(v) transcript().SubtitleScale = v end, Told(refreshSubtitle))
    Only(subtitleSize, Subtitles)
    Requires(subtitleSize, Narrator, L.REASON_NARRATOR)
    Only(layout:Checkbox(L.OPT_SHOW_NARRATOR, nil,
        function() return transcript().Enabled end,
        function(v) Transcript:SetEnabled(v) end, function() Options:UpdateRows() end), MarksWords)
    -- Each module's narrator, on unless turned off: a player can read the quest window and want the
    -- subtitles only for the places and the writings.
    layout:Indent()
    for _, part in ipairs(Options:Parts()) do
        local key = part.key
        local row = layout:Checkbox(part.label, nil,
            function() return not transcript().WordsOff[key] end,
            function(v) transcript().WordsOff[key] = (not v) or nil end, refreshTranscript)
        Only(row, MarksWords)
        Only(row, function()
            local source = Sources:Get(key)
            return source ~= nil and not source.noNarrator
        end)
        Requires(row, Narrator, L.REASON_NARRATOR)
    end
    layout:Outdent()
    local size = layout:Slider(L.TRANSCRIPT_SIZE, SIZES.FontSize[1], SIZES.FontSize[2], SIZES.FontSize[3],
        function() return transcript().FontSize end,
        function(v) transcript().FontSize = v end, refreshText,
        Layout.Number)
    Only(size, function() return InWindow() or Subtitles() end)
    Requires(size, Narrator, L.REASON_NARRATOR)
    Only(layout:Checkbox(L.OPT_LOCK_FRAME, nil,
        function() return cfg().LockFrame end, function(v) cfg().LockFrame = v end, Told(refresh)), Shown)
    local rightClick = layout:Checkbox(L.OPT_SUBTITLE_RIGHT_CLICK, L.OPT_SUBTITLE_RIGHT_CLICK_TIP,
        function() return transcript().SubtitleRightClickSkip end,
        function(v) transcript().SubtitleRightClickSkip = v end)
    Only(rightClick, Subtitles)
    Requires(rightClick, Narrator, L.REASON_NARRATOR)
    -- Nothing on the windows or the subtitles shows their wheel shortcuts.
    local wheel = layout:Note(L.WINDOW_WHEEL_HINT, nil, 40)
    Only(wheel, function() return Small() or DUI() or Subtitles() end)
    layout:OnRefresh(function() wheel:SetText(Subtitles() and L.SUBTITLE_WHEEL_HINT or L.WINDOW_WHEEL_HINT) end)

    -- The voices, once for every module, in the order a line tries them: they share the same list
    -- of languages, and a player who picks Portuguese means it for quests and readables alike.
    layout:Section(L.OPT_LANGUAGE_TITLE)
    -- A language as the language rows name it: Auto with what it reads now, a pack's in its font.
    local function Label(code)
        if code == "auto" then return format(L.OPT_LANG_AUTO_FMT, Options:LanguageName(Languages:Client())) end
        return Options:MenuLanguageName(code)
    end
    local function Face(code)
        if code == "auto" then return nil end
        return Options:LanguageFace((Languages:SplitVoice(code)))
    end
    layout:OrderedList(L.OPT_VOICES, L.OPT_VOICES_TIP, function() return Options:VoiceList() end,
        function(list) Spoken:SetVoiceOrder(list) end, function() return Options:VoiceChoices() end,
        function(code)
            if code == "auto" then return Label(code) end
            local name = Options:VoiceName(code, true)
            if Options:VoiceInstalled(code) then return name end
            return format("%s %s", name, L.OPT_VOICE_MISSING)
        end, Face,
        { add = L.OPT_VOICE_ADD, earlier = L.OPT_VOICE_EARLIER, later = L.OPT_VOICE_LATER, remove = L.OPT_VOICE_REMOVE,
            available = function(code) return Options:VoiceInstalled(code) end })
    -- A language read as Spoken and its modules load, `owner` keeping the choice (Texts, Interface):
    -- a change waits for a reload, which is asked at once, as a player who switches and sees no change
    -- concludes it is broken; until then the note says so, while `pending()`.
    local function LanguageRow(title, setFmt, owner, pending)
        layout:Dropdown(title, nil, function() return owner:Choices() end,
            function() return owner:Choice() or "auto" end,
            function(code)
                -- Asked only where the next load would read something else: Auto and the client's
                -- own language read the same interface.
                if owner:SetChoice(code ~= "auto" and code or nil) and pending() then
                    Layout.AskReload(format(setFmt,
                        Options:LanguageName(code ~= "auto" and code or Languages:Client())),
                        L.OPT_RELOAD_NOW, L.OPT_LATER)
                end
            end, function() Options:UpdateRows() end,
            Label, Face)
        layout:ShowWhen(layout:Note(L.OPT_TEXT_LANGUAGE_RELOAD, nil, 16), pending)
    end
    -- The words' language, apart from the voice's: a Polish reader hears English where no Polish
    -- voice exists. Choosing the client's own language is a change too: chosen, it comes first
    -- everywhere.
    LanguageRow(L.OPT_TEXT_LANGUAGE, L.OPT_TEXT_LANGUAGE_SET_FMT, Texts, function()
        local wanted, chosen = Texts:Language()
        local reading, read = Texts:Reading()
        return wanted ~= reading or chosen ~= read
    end)
    -- Spoken's own words, account-wide: the locale files read it before any profile is chosen
    -- (Interface.lua). A built-in language or an interface pack's, only where the game's font draws it.
    LanguageRow(L.OPT_INTERFACE_LANGUAGE, L.OPT_INTERFACE_LANGUAGE_SET_FMT, Interface,
        function() return Interface:Pending() end)

    layout:Section(L.OPT_AUDIO_TITLE)
    layout:Dropdown(L.OPT_CHANNEL, nil, CHANNELS,
        function() return audio().SoundChannel end,
        function(v) audio().SoundChannel = v end,
        -- The handle belongs to the old channel, so a line already speaking cannot move.
        function() SoundQueue:RemoveAllSoundsFromQueue(); Options:UpdateRows() end,
        function(channel) return CHANNEL_LABELS[channel] end)
    -- On Dialog, NPC voices and Spoken's are one sound.
    local dialogWarning = layout:Note(L.OPT_CHANNEL_DIALOG_WARN, nil, 32)
    dialogWarning:SetTextColor(1, 0.5, 0.25)
    layout:ShowWhen(dialogWarning, function() return audio().SoundChannel == "Dialog" end)

    -- The game's own sounds while a line is read: its NPCs, then everything else.
    layout:Section(L.OPT_WHILE_READING_TITLE)
    local silence = layout:Checkbox(L.OPT_MUTE_DIALOGUE, nil,
        function() return audio().AutoToggleDialog end,
        function(v)
            audio().AutoToggleDialog = v
            -- Turning it off while it holds the channel down would leave it muted.
            if not v then
                SoundUtils:MuteChannel("Dialog", false)
            end
        end, function() Options:UpdateRows() end)
    -- Muting Dialog would mute Spoken's own line, so on Dialog the queue never does.
    Requires(silence, function() return Sources:PlayerChannel() ~= "Dialog" end, L.REASON_DIALOG_CHANNEL)
    local lower = function() return audio().LowerOthers end
    local applyLower = function() OtherSounds:RefreshConfig(); Options:UpdateRows() end
    -- What Spoken starts by itself waits outside a battleground.
    layout:Checkbox(L.OPT_READ_IN_BATTLEGROUNDS, nil,
        function() return audio().ReadInBattlegrounds ~= false end,
        function(v) audio().ReadInBattlegrounds = v end,
        function() Addon:StopWhereNotRead() end)
    if OtherSounds:IsAvailable() then
        layout:Checkbox(L.OPT_LOWER_OTHERS, nil,
            function() return lower().Enabled end, function(v) lower().Enabled = v end, applyLower)
    end

    -- Keys for the queue, said here as well as in the game's key bindings: with subtitles only
    -- or voice only there is no window to click, and a player needs to know these exist.
    layout:Section(L.OPT_KEYS_TITLE)
    -- Each action by its name, with its key beside it where a setting's control would be: read
    -- at a glance down the box, the way the game's own bindings list reads, and set right there.
    local function KeyText(key)
        return GetBindingText(key) or key
    end
    local function Bind(name, key)
        if InCombatLockdown and InCombatLockdown() then
            if UIErrorsFrame then UIErrorsFrame:AddMessage(L.OPT_KEY_COMBAT, 1, 0.1, 0.1) end
            return
        end
        if not (SetBinding and GetBindingKey) then return end
        -- The action's old keys go, so it has the one it was given.
        local old = { GetBindingKey(name) }
        for _, previous in ipairs(old) do SetBinding(previous, nil) end
        if key then SetBinding(key, name) end
        if SaveBindings then SaveBindings(GetCurrentBindingSet and GetCurrentBindingSet() or 1) end
        layout:Refresh()
    end
    for _, binding in ipairs(BINDINGS) do
        local name, label = binding[1], L[binding[2]]
        layout:Key(label, function()
            local key = GetBindingKey and GetBindingKey(name)
            if not key then return "off", L.OPT_KEY_NONE end
            return "key", KeyText(key)
        end, function(key)
            -- A key the game or another addon uses already is asked about, not taken.
            local taken = key and GetBindingAction and GetBindingAction(key)
            if taken and taken ~= "" and taken ~= name then
                Layout.Confirm(format(L.OPT_KEY_TAKEN_FMT, KeyText(key), _G["BINDING_NAME_" .. taken] or taken, label),
                    L.OPT_KEY_REPLACE, L.CANCEL, function() Bind(name, key) end)
                return
            end
            Bind(name, key)
        end, L.OPT_KEY_SET_TIP, { press = L.OPT_KEY_PRESS })
    end
    if Settings.KEYBINDINGS_CATEGORY_ID then
        layout:Button(L.OPT_KEYS_SET, 160, function()
            pcall(Settings.OpenToCategory, Settings.KEYBINDINGS_CATEGORY_ID)
        end)
    end

    -- Azeroth's Compendium: the window Places and Readables each add a tab to, Quests too where
    -- either is there, opened here and from the minimap menu, with each tab's Unlock switch. The
    -- tabs register once the world is up, after this page is built, so the rows ask for them each
    -- time they are drawn; with no tab registered the section has nothing showing and hides.
    local function Compendium() return _G.SpokenCompendium end
    local function Tab(key)
        local compendium = Compendium()
        return compendium and compendium.Tab and compendium:Tab(key)
    end
    layout:Section(L.OPT_COMPENDIUM_TITLE)
    local open = layout:Button(L.OPT_COMPENDIUM_OPEN, 200, function() Options:ToggleCompendium() end)
    Only(open, function() local compendium = Compendium(); return compendium ~= nil and compendium.Toggle ~= nil end)
    local function Available()
        local compendium = Compendium()
        return compendium ~= nil and compendium.Available ~= nil and compendium:Available()
    end
    Requires(open, Available, L.REASON_COMPENDIUM_OFF)
    -- The words of every tab's stories, and of Places' panel beside the map.
    local size = layout:Slider(L.OPT_COMPENDIUM_FONT_SIZE, 9, 20, 1,
        function() return Spoken:CompendiumFontSize() end,
        function(v) Spoken:SetCompendiumFontSize(v) end, nil, Layout.Number)
    Only(size, function() return Compendium() ~= nil end)
    Requires(size, Available, L.REASON_COMPENDIUM_OFF)
    -- The page of every tab, and Places' panel beside the map. None in EllesmereUI's look, which is
    -- dark already.
    local theme = layout:Dropdown(L.OPT_DUI_THEME, nil, { "parchment", "dark" },
        function() return Addon.db.profile.CompendiumTheme end,
        function(v)
            Addon.db.profile.CompendiumTheme = v
            Compendium().ApplyTheme()
        end, nil,
        function(v) return v == "dark" and L.OPT_DUI_THEME_DARK or L.OPT_DUI_THEME_PARCHMENT end)
    Only(theme, function() return Compendium() ~= nil and not Ellesmere:On() end)
    Requires(theme, Available, L.REASON_COMPENDIUM_OFF)
    -- In the order of the window's tabs.
    for _, unlock in ipairs({
        { tab = "quests", part = "quests", label = L.OPT_UNLOCK_QUESTS, module = L.OPT_PART_QUESTS },
        { tab = "places", part = "places", label = L.OPT_UNLOCK_PLACES, module = L.OPT_PART_PLACES },
        { tab = "readables", part = "readables", label = L.OPT_UNLOCK_READABLES, module = L.OPT_PART_READABLES },
        -- Spoken Bosses has no part to turn off: its tab is there while the addon is.
        { tab = "bosses", label = L.OPT_UNLOCK_BOSSES },
    }) do
        local row = layout:Checkbox(unlock.label, nil,
            function() local tab = Tab(unlock.tab); return tab ~= nil and tab.unlock ~= nil and tab.unlock.get() end,
            function(v) local tab = Tab(unlock.tab); if tab and tab.unlock then tab.unlock.set(v) end end)
        Only(row, function() local tab = Tab(unlock.tab); return tab ~= nil and tab.unlock ~= nil end)
        if unlock.part then
            Requires(row, function() return Spoken:IsPartOn(unlock.part) end, format(L.REASON_MODULE_OFF_FMT, unlock.module))
        end
    end

    -- Where a player goes when something is wrong, for every module at once. Each module's page
    -- keeps its own Play a Test Line, beside its voice packs. It sits on the Contribute & Report
    -- page (ContributeRows).
    local function FixRows(rows)
        rows:Section(L.OPT_FIX_TITLE)
        rows:Columns(2)
        rows:Button(L.OPT_DIAGNOSTICS, 200, function() Options:ShowDiagnostics() end)
        rows:Button(L.OPT_HISTORY, 200, function() History:Show() end)
        -- For what belongs to no one line; each line has its own Report. The game cannot open a
        -- link, so it hands over the address to copy.
        if Spoken.ShowContribution then
            rows:Button(L.DIALOGUE_REPORT_PROBLEM, 200, function() Spoken:ShowContribution(Spoken.SITE_URL, nil, true) end)
        end
        rows:Columns(nil)
        rows:ShowWhen(rows:Button(L.OPT_RESET, 200, function() Options:ResetPositions() end), Shown)
    end
    -- The finer settings from here on.

    -- How the window and the subtitles look.
    layout:Section(L.OPT_LOOK_TITLE)
    -- Parchment or Dark, for each window that has a choice: the Small Window's own, and the
    -- DialogueUI window's, which can also follow DialogueUI's. None in EllesmereUI's look, which
    -- has its own.
    Only(layout:Dropdown(L.OPT_DUI_THEME, nil, { "parchment", "dark" },
        function() return cfg().MinimalBackground end, function(v) cfg().MinimalBackground = v end, refresh,
        function(v) return v == "dark" and L.OPT_DUI_THEME_DARK or L.OPT_DUI_THEME_PARCHMENT end),
        function() return Small() and not Ellesmere:On() end)
    DialogueUIOptions:ThemeRow(layout, function(row) return Only(row, DUI) end, refresh)
    local shadow = layout:Slider(L.TRANSCRIPT_SHADOW, 0, 1, 0.05,
        function() return transcript().SubtitleShadow end,
        function(v) transcript().SubtitleShadow = v end, Told(function() refreshSubtitle(); PlaybackControl:RefreshConfig() end))
    -- Voice Only's controls sit on the subtitles' band, words or none.
    Only(shadow, function() return Subtitles() or Controls() end)
    Requires(shadow, function() return not Subtitles() or Narrator() end, L.REASON_NARRATOR)
    Only(layout:Checkbox(L.OPT_SUBTITLE_NAME, nil,
        function() return transcript().SubtitleName ~= false end,
        function(v) transcript().SubtitleName = v end, function() refreshSubtitle(); Options:UpdateRows() end),
        Subtitles)
    -- The subtitles' portrait sits with their name and title, and goes with them: under that
    -- row, and greyed while it is off.
    layout:Indent()
    local subtitlePortrait = layout:Checkbox(L.OPT_HIDE_PORTRAIT, nil,
        function() return cfg().HidePortrait end, function(v) cfg().HidePortrait = v end,
        Told(function() refresh(); Subtitle:Update() end))
    layout:Outdent()
    Only(subtitlePortrait, Subtitles)
    Requires(subtitlePortrait, function() return transcript().SubtitleName ~= false end, L.REASON_SUBTITLE_NAME)
    -- The windows' portrait: not the DialogueUI window's, whose header has the face's socket
    -- built in.
    Only(layout:Checkbox(L.OPT_HIDE_PORTRAIT, nil,
        function() return cfg().HidePortrait end, function(v) cfg().HidePortrait = v end, Told(refresh)),
        function() return InWindow() and not DUI() end)
    local progress = layout:Checkbox(L.OPT_SUBTITLE_PROGRESS, nil,
        function() return transcript().SubtitleProgress ~= false end,
        function(v) transcript().SubtitleProgress = v end, function() refreshSubtitle(); refresh() end)
    Only(progress, function() return Subtitles() or InWindow() or Controls() end)
    Requires(progress, function() return not Subtitles() or Narrator() end, L.REASON_NARRATOR)
    -- Forever only, where it matches the game's own frames: every frame Spoken draws, whatever
    -- the style.
    if Version.Variant == "forever" then
        layout:Checkbox(L.OPT_BRONZE_TINT, nil,
            function() return cfg().BronzeTint end, function(v) cfg().BronzeTint = v end, refresh)
    end

    Narrators:Place(layout)

    -- How the words of a line show, past whether they show at all and how big.
    layout:Section(L.OPT_TEXT_TITLE)
    -- How much shows at once: rows in a window or a row-by-row subtitle, sentences in a paged one.
    local function Rolling() return transcript().SubtitleScroll == "line" end
    local lines = layout:Slider(L.TRANSCRIPT_LINES, 1, 2, 1,
        function() return transcript().Lines end,
        function(v) transcript().Lines = v end, Told(refreshText),
        Layout.Number)
    Only(lines, function() return (InWindow() and Style() ~= "classic") or (Subtitles() and Rolling()) end)
    Requires(lines, Narrator, L.REASON_NARRATOR)
    local sentences = layout:Slider(L.OPT_SUBTITLE_SENTENCES, 1, 4, 1,
        function() return transcript().SubtitleSentences or 3 end,
        function(v) transcript().SubtitleSentences = v end, refreshSubtitle, Layout.Number)
    Only(sentences, function() return Subtitles() and not Rolling() end)
    Requires(sentences, Narrator, L.REASON_NARRATOR)
    local fit = DialogueUIOptions:FitRow(layout, function(row) return Only(row, DUI) end, refresh)
    if fit then Requires(fit, Narrator, L.REASON_NARRATOR) end
    local SCROLL_LABELS = { line = L.TRANSCRIPT_SCROLL_LINE, page = L.TRANSCRIPT_SCROLL_PAGE,
        off = L.TRANSCRIPT_SCROLL_OFF }
    local scroll = layout:Dropdown(L.TRANSCRIPT_SCROLL, nil, { "line", "page", "off" },
        function() return Transcript:ScrollMode() end,
        function(v) transcript().ScrollMode = v; Transcript.manualScroll = false end, refreshTranscript,
        function(v) return SCROLL_LABELS[v] or v end)
    Only(scroll, InWindow)
    Requires(scroll, Narrator, L.REASON_NARRATOR)
    -- The subtitle's Auto-Scroll has no Off: it cannot be scrolled by hand.
    local subtitleScroll = layout:Dropdown(L.TRANSCRIPT_SCROLL, nil, { "line", "page" },
        function() return transcript().SubtitleScroll or "page" end,
        function(v) transcript().SubtitleScroll = v end, function() refreshSubtitle(); Options:UpdateRows() end,
        function(v) return SCROLL_LABELS[v] or v end)
    Only(subtitleScroll, Subtitles)
    Requires(subtitleScroll, Narrator, L.REASON_NARRATOR)
    subtitleScroll.layoutSubtitles = true
    -- The subtitle lights the word only while its words show whole: typed at their own pace, an
    -- estimated word timing would show every miss.
    local highlight = layout:Checkbox(L.TRANSCRIPT_HIGHLIGHT, nil,
        function() return transcript().HighlightWord end,
        function(v) transcript().HighlightWord = v end, refreshTranscript)
    Only(highlight, MarksWords)
    Requires(highlight, Narrator, L.REASON_NARRATOR)
    local typewriter = layout:Checkbox(L.TRANSCRIPT_TYPEWRITER, nil,
        function() return transcript().Typewriter end,
        function(v) transcript().Typewriter = v end, refreshTranscript)
    Only(typewriter, MarksWords)
    Requires(typewriter, Narrator, L.REASON_NARRATOR)
    layout:Indent()
    local by = layout:Dropdown(L.TRANSCRIPT_TYPEWRITER_BY, nil, { "letter", "word" },
        function() return transcript().TypewriterBy or "letter" end,
        function(v) transcript().TypewriterBy = v end, refreshTranscript,
        function(v) return v == "letter" and L.TRANSCRIPT_BY_LETTER or L.TRANSCRIPT_BY_WORD end)
    layout:Outdent()
    Only(by, MarksWords)
    Requires(by, Narrator, L.REASON_NARRATOR)
    Requires(by, function() return transcript().Typewriter end, L.REASON_TYPEWRITER)

    -- The rows feature addons add for DialogueUI's own window, where it is installed.
    DialogueUIOptions:Place(layout)

    -- How lines follow one another.
    layout:Section(L.OPT_PLAYBACK_TITLE)
    layout:Slider(L.OPT_LINE_GAP, 0, 5, 0.25,
        function() return audio().LineGap or 0 end, function(v) audio().LineGap = v end,
        nil, Layout.Seconds)
    layout:Checkbox(L.OPT_CUE_BETWEEN, nil,
        function() return audio().CueBetweenLines end,
        function(v) audio().CueBetweenLines = v end)
    if BackgroundSound:IsAvailable() then
        layout:Checkbox(L.OPT_BACKGROUND_SOUND, nil,
            function() return audio().KeepTalkingInBackground end,
            function(v) audio().KeepTalkingInBackground = v end,
            function() BackgroundSound:Sync() end)
    end
    layout:Checkbox(L.OPT_MUTE_WITH_GAME_SOUND, L.OPT_MUTE_WITH_GAME_SOUND_TIP,
        function() return audio().MuteWithToggleSound end,
        function(v)
            audio().MuteWithToggleSound = v
            SoundQueue:FollowGameSound()
        end)

    -- Each sound's level under Turn Other Sounds Down. A section of its own rather than indented
    -- under its switch: an indented slider starts its bar out of line with every other control.
    if OtherSounds:IsAvailable() then
        layout:Section(L.OPT_LOWER_TITLE)
        for _, row in ipairs({ { "Music", L.OPT_LOWER_MUSIC }, { "Ambience", L.OPT_LOWER_AMBIENCE },
            { "SFX", L.OPT_LOWER_SFX }, { "Dialog", L.OPT_LOWER_DIALOG } }) do
            local channel = row[1]
            local slider = layout:Slider(row[2], 0, 1, 0.05,
                function() return lower()[channel] end, function(v) lower()[channel] = v end, applyLower)
            Requires(slider, function() return lower().Enabled end, L.REASON_LOWER)
            -- Never lowered while it carries the voices.
            Requires(slider, function() return Sources:PlayerChannel() ~= channel end, L.REASON_VOICE_CHANNEL)
            if channel == "Dialog" then
                -- With the game's dialogue silenced outright, there is no level to set.
                Requires(slider, function() return not audio().AutoToggleDialog end, L.REASON_DIALOG_MUTED)
            end
        end
    end

    -- The buttons live on Blizzard's quest, book and map frames, not on the player, but
    -- they all open the player's box, so the one switch for them is Spoken's. They have a page
    -- of their own under Spoken's, in the list beside the modules'.
    local function ContributeRows(rows)
        -- How much there is to send, first, so a player knows when it is worth sending.
        rows:Badge(L.OPT_GATHER_ROW, function()
            if not Gather:IsEnabled() then return "off", L.GATHER_OFF end
            local count = Gather:Count()
            if count == 0 then return "off", L.GATHER_NONE end
            return "ok", format(L.GATHER_BADGE_FMT, count)
        end, nil, true)
        -- The opt-out the first Contribute click promises. Independent of hiding the
        -- buttons: a player who collects has no use for them, and hiding them must not stop it.
        rows:Checkbox(L.OPT_GATHER, nil,
            function() return Gather:IsEnabled() end,
            function(v)
                -- Choosing here is an answer to the first-click question too.
                Gather:SetIntroduced()
                Gather:SetEnabled(v)
            end, function() Options:UpdateRows() end)
        rows:Button(L.OPT_GATHER_VIEW, 200, function() Spoken:ShowGatheredText() end)
        rows:Columns(2)
        rows:Button(L.OPT_GATHER_SHARE, 200, function() Spoken:ShowGatherInstructions() end)
        rows:Button(L.OPT_GATHER_CLEAR, 200, function()
            Gather:Clear()
            Spoken:RefreshGatheredText()
            Options:UpdateRows()
        end)
        rows:Columns(nil)
        rows:Checkbox(L.OPT_HIDE_CONTRIBUTE, nil,
            function() return Addon.db.profile.Contribute.HideButtons end,
            function(v) Addon.db.profile.Contribute.HideButtons = v end,
            function() Callbacks:Fire("CONTRIBUTE_SETTINGS_CHANGED") end)
        -- Report on the window and the subtitles.
        rows:Checkbox(L.OPT_HIDE_REPORT, nil,
            function() return cfg().HiddenActions.report end,
            function(v) cfg().HiddenActions.report = v or nil end, function()
                refresh()
                Subtitle:Update()
                Callbacks:Fire("REPORT_SETTINGS_CHANGED")
            end)
        rows:Checkbox(L.OPT_HIDE_FEEDBACK, nil,
            function() return Addon.db.profile.Contribute.HideFeedback end,
            function(v) Addon.db.profile.Contribute.HideFeedback = v end)
        rows:Checkbox(L.OPT_HIDE_PACK_UPDATES, nil,
            function() return Addon.db.profile.Contribute.HidePackUpdates end,
            function(v) Addon.db.profile.Contribute.HidePackUpdates = v end)
    end
    BuildContributePage(function(rows)
        ContributeRows(rows)
        FixRows(rows)
    end)

    layout:Section(L.OPT_MINIMAP_TITLE)
    layout:Checkbox(L.OPT_MINIMAP_SHOW, nil,
        function() return not mm().hide end,
        function(v) mm().hide = not v end, function() Minimap:Refresh() end)
    layout:Checkbox(L.OPT_MINIMAP_LOCK, nil,
        function() return mm().lock end,
        function(v) mm().lock = v end, function() Minimap:Refresh() end)
    -- Blizzard's addon compartment exists on the modern clients only; the player's
    -- button shows there too, opening the same menu, and this row switches it.
    if AddonCompartmentFrame then
        layout:Checkbox(L.OPT_MINIMAP_COMPARTMENT, nil,
            function() return mm().showInCompartment end,
            function(v) Minimap:ToggleCompartment(v) end)
    end

    -- Profiles, for all of Spoken at once: the player's own settings and every part that keeps
    -- its settings in profiles switch, copy and delete together.
    Options:AddProfiles(layout)

    -- Spoken outside the game: its code, its Discord and its download page.
    Options.links = Options:AddLinks(layout)

    -- Every setting back, from the header's Defaults as the game's pages have it.
    layout:StartOver(L.OPT_START_OVER_TITLE, L.OPT_RESET_ALL, function()
        Layout.Confirm(L.OPT_RESET_ALL_CONFIRM, L.OPT_RESET_AND_RELOAD, L.CANCEL, function()
            -- The Unlock switches are on this page but kept with each part's settings, which
            -- ResetProfile does not reach, and each part's own Reset skips them.
            for _, key in ipairs({ "places", "readables", "quests", "bosses" }) do
                local tab = Tab(key)
                if tab and tab.unlock then tab.unlock.set(false) end
            end
            -- The feature addons' DialogueUI rows are kept in their own settings too.
            DialogueUIOptions:Reset()
            Addon.db:ResetProfile()
            -- Unset, the Compendium's Text Size is the one the Places page had: set, it is back
            -- to its default.
            Addon.db.profile.CompendiumFontSize = 12
            Addon.db.global.Layout = nil
            Addon.db.global.InterfaceLanguage = nil
            ReloadUI()
        end)
    end, L.OPT_RESET_ALL_TIP)

    -- The modules register on entering the world, after this page is built: drawn again for each,
    -- or their rows in the module list say "Not installed" until something else redraws them.
    Callbacks:Register("SOURCE_REGISTERED", function() Options:UpdateRows() end)
    if panel.HookScript then
        panel:HookScript("OnShow", function() Options:UpdateRows() end)
        -- The sample is for placing the subtitle while the settings are open, not after.
        panel:HookScript("OnHide", function()
            if Subtitle:IsShowingSample() then Subtitle:ShowSample(false) end
            if Options.previewing or Addon.previewStyle then Options:SetPreviewing(false) end
        end)
    end
    return panel
end

--- Grey out what the current choices leave doing nothing, saying why, and name the sample
--- button for what a click on it will do.
function Options:UpdateRows()
    if not panel then return end
    panel.layout:Refresh()
    if contribute then contribute.layout:Refresh() end
end

--- How a part stands, for its card and the top of its page: not installed, switched off, or
--- on with however many voice packs it found. The words are the player's, so every part
--- says it the same way.
function Options:PartStatus(key)
    local source = Sources:Get(key)
    if not source then return "off", L.PART_NOT_INSTALLED end
    if Sources:IsTurnedOff(source) then return "off", L.PART_OFF end
    local count = self:PackCount(source)
    if not count then return nil end
    if count == 0 then return "warn", L.PART_NO_PACK end
    if count == 1 then return "ok", L.PART_ONE_PACK end
    return "ok", format(L.PART_PACKS_FMT, count)
end

-- How many voice packs a part's addon found, or nil where it does not say.
function Options:PackCount(source)
    if not (source and source.packs) then return nil end
    local ok, packs = pcall(source.packs)
    if not ok or type(packs) ~= "table" then return nil end
    return getn(packs)
end

--- Whether a module has its voices, apart from whether it is enabled: "Voice Packs" and how many
--- of its packs are installed, in any language. Not out of how many there are: a player needs
--- their own language's, not all of them. Nothing for a module that is not installed.
function Options:PartVoice(key)
    local source = Sources:Get(key)
    if not source then return nil end
    local have = self:PackCount(source)
    if not have then return nil end
    return have == 0 and "muted" or "neutral", L.PART_VOICE, tostring(have)
end

--- Whether no voice pack is installed for any module that says how many it has: the first-run
--- state, where nothing is read aloud yet.
function Options:NoVoicePacks()
    local known, total = false, 0
    for _, source in Sources:Iterate() do
        local count = self:PackCount(source)
        if count then known, total = true, total + count end
    end
    return known and total == 0
end

local PROFILE_FORMAT = "SPP1:"
local PROFILE_MAX_DEPTH = 40
local PROFILE_MAX_ITEMS = 10000

local function Say(message) print("|cFF00CCFFSpoken:|r " .. message) end

local function Deflate() return LibStub and LibStub:GetLibrary("LibDeflate", true) end

local function Finite(value)
    return value == value and value ~= math.huge and value ~= -math.huge
end

local function ProfileKeys(value)
    if type(value) ~= "table" then return {} end
    local keys = {}
    for key in pairs(value) do
        local kind = type(key)
        if kind ~= "string" and kind ~= "number" then error("profile has an unsupported key") end
        table.insert(keys, key)
    end
    table.sort(keys, function(a, b)
        local ak, bk = type(a), type(b)
        if ak ~= bk then return ak < bk end
        return tostring(a) < tostring(b)
    end)
    return keys
end

-- A small length-prefixed format keeps profile strings safe to paste even when a setting contains
-- punctuation or a newline. It deliberately accepts only the types settings can store.
local function SerializeProfile(value, out, depth)
    depth = depth or 0
    if depth > PROFILE_MAX_DEPTH then error("profile is too deeply nested") end
    out = out or {}
    local kind = type(value)
    if kind == "nil" then
        out[#out + 1] = "n"
    elseif kind == "boolean" then
        out[#out + 1] = value and "b1" or "b0"
    elseif kind == "number" then
        if not Finite(value) then error("profile has an invalid number") end
        out[#out + 1] = "d" .. format("%.17g", value) .. ";"
    elseif kind == "string" then
        out[#out + 1] = "s" .. tostring(#value) .. ":" .. value
    elseif kind == "table" then
        local keys = ProfileKeys(value)
        if #keys > PROFILE_MAX_ITEMS then error("profile has too many entries") end
        out[#out + 1] = "t" .. tostring(#keys) .. ":"
        for _, key in ipairs(keys) do
            SerializeProfile(key, out, depth + 1)
            SerializeProfile(value[key], out, depth + 1)
        end
    else
        error("profile has an unsupported value")
    end
    return out
end

local function ReadNumber(text, position, separator)
    local stop = string.find(text, separator, position, true)
    if not stop then error("profile is truncated") end
    local value = tonumber(string.sub(text, position, stop - 1))
    if not value or value < 0 or value > PROFILE_MAX_ITEMS then error("profile has an invalid length") end
    return value, stop + 1
end

local function DeserializeProfile(text, position, depth)
    position, depth = position or 1, depth or 0
    if depth > PROFILE_MAX_DEPTH then error("profile is too deeply nested") end
    local tag = string.sub(text, position, position)
    position = position + 1
    if tag == "n" then
        return nil, position
    elseif tag == "b" then
        local value = string.sub(text, position, position)
        if value ~= "0" and value ~= "1" then error("profile has an invalid boolean") end
        return value == "1", position + 1
    elseif tag == "d" then
        local stop = string.find(text, ";", position, true)
        if not stop then error("profile is truncated") end
        local value = tonumber(string.sub(text, position, stop - 1))
        if not value or not Finite(value) then error("profile has an invalid number") end
        return value, stop + 1
    elseif tag == "s" then
        local length
        length, position = ReadNumber(text, position, ":")
        local value = string.sub(text, position, position + length - 1)
        if #value ~= length then error("profile is truncated") end
        return value, position + length
    elseif tag == "t" then
        local count
        count, position = ReadNumber(text, position, ":")
        local value = {}
        for _ = 1, count do
            local key
            key, position = DeserializeProfile(text, position, depth + 1)
            if type(key) ~= "string" and type(key) ~= "number" then error("profile has an invalid key") end
            local item
            item, position = DeserializeProfile(text, position, depth + 1)
            value[key] = item
        end
        return value, position
    end
    error("profile has an unknown value type")
end

--- Each AceDB object once, under the first part that names it: Spoken Quests' quests, gossip
--- and chatter share one, and a copy or reset applied to it three times fires three times.
local function ProfileStores()
    local stores, added = {}, {}
    if Addon.db and Addon.db.GetProfiles then
        table.insert(stores, { key = "spoken", db = Addon.db })
        added[Addon.db] = true
    end
    for key, source in Sources:Iterate() do
        if type(source.profiles) == "function" then
            local ok, db = pcall(source.profiles)
            if ok and type(db) == "table" and db.GetProfiles and db.profile and not added[db] then
                table.insert(stores, { key = key, db = db })
                added[db] = true
            end
        end
    end
    return stores
end

local function At(value, key)
    if type(value) == "table" then return value[key] end
end

local function DefaultsOf(db)
    return type(db.defaults) == "table" and db.defaults.profile or nil
end

-- Only what differs from the defaults goes in the string, as AceDB saves at logout: a default
-- carried over would stay the player's choice on an install whose default is another, and a
-- later change to the default would never reach them.
local function Changed(value, default)
    if type(value) ~= "table" then
        if value == default then return nil end
        return value
    end
    local out = {}
    for key, item in pairs(value) do out[key] = Changed(item, At(default, key)) end
    if type(default) == "table" and next(out) == nil then return nil end
    return out
end

-- Over the defaults a reset has just put back, so a setting the string lacks (it came from
-- another version) keeps this install's default instead of reading as nil, and a value of
-- another type than its default cannot replace it.
local function MergeOver(destination, source, defaults)
    for key, value in pairs(source) do
        local default = At(defaults, key)
        if default == nil or type(default) == type(value) then
            if type(value) == "table" then
                if type(destination[key]) ~= "table" then destination[key] = {} end
                MergeOver(destination[key], value, default)
            else
                destination[key] = value
            end
        end
    end
end

--- The current profile as a string to paste on another character or install, or nil.
function Options:ProfileString()
    local stores = {}
    for _, store in ipairs(ProfileStores()) do
        stores[#stores + 1] = { key = store.key, values = Changed(store.db.profile, DefaultsOf(store.db)) or {} }
    end
    local ok, parts = pcall(SerializeProfile, stores)
    if not ok then return nil end
    local lib = Deflate()
    if not lib then return nil end
    local compressed = lib:CompressDeflate(table.concat(parts), { level = 5 })
    return compressed and PROFILE_FORMAT .. lib:EncodeForPrint(compressed) or nil
end

local function DecodedProfile(payload)
    if type(payload) ~= "string" or not string.match(payload, "^" .. PROFILE_FORMAT) then return nil end
    local lib = Deflate()
    if not lib then return nil end
    local encoded = string.sub(payload, #PROFILE_FORMAT + 1):gsub("%s", "")
    local ok, compressed = pcall(lib.DecodeForPrint, lib, encoded)
    if not ok or not compressed then return nil end
    local decompressed
    ok, decompressed = pcall(lib.DecompressDeflate, lib, compressed)
    if not ok or type(decompressed) ~= "string" then return nil end
    local parsed, position
    ok, parsed, position = pcall(DeserializeProfile, decompressed)
    if not ok or position ~= #decompressed + 1 or type(parsed) ~= "table" then return nil end
    local values, hasSpoken = {}, false
    for _, entry in ipairs(parsed) do
        if type(entry) ~= "table" or type(entry.key) ~= "string" or type(entry.values) ~= "table" then return nil end
        values[entry.key] = values[entry.key] or entry.values
        hasSpoken = hasSpoken or entry.key == "spoken"
    end
    return hasSpoken and values or nil
end

local function ApplyImported(values)
    local current = Options:CurrentProfile()
    local stores = {}
    for _, store in ipairs(ProfileStores()) do
        if values[store.key] then
            store.db:ResetProfile(nil, true)
            MergeOver(store.db.profile, values[store.key], DefaultsOf(store.db))
            table.insert(stores, store)
        end
    end
    -- What a profile switch does, so each part rebinds its settings to the new tables and applies them.
    for _, store in ipairs(stores) do
        local callbacks = store.db.callbacks
        if callbacks and callbacks.Fire then callbacks:Fire("OnProfileChanged", store.db, current) end
    end
end

function Options:ImportProfile(payload)
    local values = DecodedProfile(payload)
    if not values then return false end
    ApplyImported(values)
    return true
end

--- Ask before `accept` acts on the current profile, and drop it if another is chosen meanwhile:
--- the page stays usable while it asks.
function Options:ConfirmOnProfile(question, acceptLabel, accept)
    local into = self:CurrentProfile()
    Layout.Confirm(question, acceptLabel, L.CANCEL, function()
        if self:CurrentProfile() == into then accept() end
    end)
end

local function BuildProfileTransfer()
    local width, height = 650, 390
    local frame = CreateFrame("Frame", "SpokenProfileTransfer", UIParent, "BackdropTemplate")
    frame:SetSize(width, height)
    frame:SetPoint("CENTER")
    frame:SetFrameStrata("DIALOG")
    frame:SetToplevel(true)
    frame:EnableMouse(true)
    frame:SetMovable(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    frame:SetClampedToScreen(true)
    if frame.SetBackdrop then
        frame:SetBackdrop({
            bgFile = "Interface\\DialogFrame\\UI-DialogBox-Background-Dark",
            edgeFile = "Interface\\DialogFrame\\UI-DialogBox-Border",
            tile = true, tileSize = 32, edgeSize = 32,
            insets = { left = 11, right = 12, top = 12, bottom = 11 },
        })
    end
    if UISpecialFrames then table.insert(UISpecialFrames, "SpokenProfileTransfer") end

    local title = frame:CreateFontString(nil, "ARTWORK", "GameFontNormal")
    title:SetPoint("TOP", frame, "TOP", 0, -16)
    local hint = frame:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
    hint:SetPoint("TOPLEFT", frame, "TOPLEFT", 18, -40)
    hint:SetWidth(width - 36)
    hint:SetJustifyH("LEFT")

    local scroll = CreateFrame("ScrollFrame", nil, frame)
    scroll:SetPoint("TOPLEFT", frame, "TOPLEFT", 18, -70)
    scroll:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", -34, 58)
    local edit = CreateFrame("EditBox", nil, scroll)
    edit:SetMultiLine(true)
    edit:SetMaxBytes(0)
    edit:SetAutoFocus(false)
    edit:SetWidth(width - 52)
    edit:SetHeight(height - 130)
    if edit.SetFontObject then edit:SetFontObject(ChatFontNormal) end
    scroll:SetScrollChild(edit)
    edit:SetScript("OnEscapePressed", function() frame:Hide() end)
    local transfer = { frame = frame, title = title, hint = hint, edit = edit }
    -- An exported string stays selectable for copying but cannot be edited.
    edit:SetScript("OnTextChanged", function()
        if transfer.locked and edit:GetText() ~= transfer.locked then
            edit:SetText(transfer.locked)
            edit:HighlightText()
        end
    end)

    local action = CreateFrame("Button", nil, frame, "UIPanelButtonTemplate")
    action:SetSize(150, 24)
    action:SetPoint("BOTTOMLEFT", frame, "BOTTOMLEFT", 18, 20)
    action:SetText(L.OPT_PROFILE_IMPORT)
    action:SetScript("OnClick", function()
        local values = DecodedProfile(edit:GetText())
        if not values then
            Say(L.OPT_PROFILE_IMPORT_FAILED)
            return
        end
        Options:ConfirmOnProfile(L.OPT_PROFILE_IMPORT_CONFIRM, L.OPT_PROFILE_IMPORT, function()
            ApplyImported(values)
            frame:Hide()
            if Options.profileLayout then Options.profileLayout:Refresh() end
            Say(L.OPT_PROFILE_IMPORTED)
        end)
    end)
    local close = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
    close:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -8, -8)
    close:SetScript("OnClick", function() frame:Hide() end)
    -- So a controller's B closes it.
    Layout.FollowController(frame, close)
    if Ellesmere and Ellesmere.When then
        Ellesmere:When(function(skin)
            skin.Shell(frame, { noTopBar = true })
            skin.CloseButton(close)
            skin.Button(action)
            skin.WhiteButtonLabel(action)
        end)
    end
    transfer.action = action
    return transfer
end

local profileTransfer
--- The transfer window: `payload` to copy for an export, none for an import.
local function ShowProfileTransfer(payload)
    profileTransfer = profileTransfer or BuildProfileTransfer()
    local export = payload ~= nil
    profileTransfer.title:SetText(export and L.OPT_PROFILE_EXPORT or L.OPT_PROFILE_IMPORT)
    profileTransfer.hint:SetText(export and L.OPT_PROFILE_EXPORT_HINT or L.OPT_PROFILE_IMPORT_HINT)
    profileTransfer.action:SetShown(not export)
    profileTransfer.locked = nil
    profileTransfer.edit:SetText(payload or "")
    profileTransfer.locked = payload
    profileTransfer.frame:Show()
    profileTransfer.edit:SetFocus()
    if export then profileTransfer.edit:HighlightText() end
end

function Options:ExportProfile()
    local payload = self:ProfileString()
    if not payload then
        Say(L.OPT_PROFILE_EXPORT_FAILED)
        return
    end
    ShowProfileTransfer(payload)
end

--- Every AceDB object a profile choice applies to: the player's, then each installed part's
--- that keeps its settings in profiles (a source's `profiles`).
function Options:ProfileDBs()
    local dbs = {}
    for _, store in ipairs(ProfileStores()) do table.insert(dbs, store.db) end
    return dbs
end

local function Has(db, name)
    for _, other in ipairs(db:GetProfiles()) do
        if other == name then return true end
    end
    return false
end

--- Every profile any of them has, sorted, each once.
function Options:ProfileNames()
    local seen, names = {}, {}
    for _, db in ipairs(self:ProfileDBs()) do
        for _, name in ipairs(db:GetProfiles()) do
            if not seen[name] then
                seen[name] = true
                table.insert(names, name)
            end
        end
    end
    table.sort(names)
    return names
end

function Options:CurrentProfile()
    local db = self:ProfileDBs()[1]
    return db and db:GetCurrentProfile()
end

--- Switch every one to `name`, which AceDB makes where it is new.
function Options:SetProfile(name)
    for _, db in ipairs(self:ProfileDBs()) do db:SetProfile(name) end
end

--- Copy `name` into the profile in use, in every one that has it.
function Options:CopyProfile(name)
    for _, db in ipairs(self:ProfileDBs()) do
        if db.CopyProfile and Has(db, name) and db:GetCurrentProfile() ~= name then db:CopyProfile(name) end
    end
end

--- Delete `name` where it is not in use. AceDB clears the key of each character on it; each is put
--- on its own profile, so it is not taken for a new character at its next login. The choice of it
--- for new characters goes too, so a later profile of that name is not chosen.
function Options:DeleteProfile(name)
    for _, db in ipairs(self:ProfileDBs()) do
        if db.DeleteProfile and Has(db, name) and db:GetCurrentProfile() ~= name then
            local keys, moved = db.sv and db.sv.profileKeys, {}
            for key, profile in pairs(keys or {}) do
                if profile == name then table.insert(moved, key) end
            end
            db:DeleteProfile(name)
            for _, key in ipairs(moved) do keys[key] = key end
        end
    end
    if Addon.db and Addon.db.global.NewCharacterProfile == name and not Addon:SavedProfile(name) then
        Addon.db.global.NewCharacterProfile = nil
    end
end

--- The profile a character logging in with Spoken for the first time starts on: one of Spoken's
--- saved profiles, or false for a profile of its own.
function Options:NewCharacterProfile()
    return Addon:NewCharacterProfile() or false
end

function Options:SetNewCharacterProfile(name)
    Addon.db.global.NewCharacterProfile = name or nil
end

function Options:AddProfiles(layout)
    if not self:ProfileDBs()[1] then return end
    self.profileLayout = layout
    local function Others()
        local others, current = {}, self:CurrentProfile()
        for _, name in ipairs(self:ProfileNames()) do
            if name ~= current then table.insert(others, name) end
        end
        return others
    end
    local function Pick(name) return name or L.OPT_PROFILE_PICK end
    layout:Section(L.OPT_SECTION_PROFILES)
    layout:Dropdown(L.OPT_PROFILE, nil, function() return self:ProfileNames() end,
        function() return self:CurrentProfile() end,
        function(name) self:SetProfile(name); layout:Refresh() end)
    -- Both act on picking a name, and a dropdown's arrows, or the d-pad's left and right on its
    -- row, pick one: ask first, or a stray press replaces or deletes a profile.
    layout:Dropdown(L.OPT_COPY_PROFILE, nil, Others, function() return nil end,
        function(name)
            self:ConfirmOnProfile(format(L.OPT_COPY_PROFILE_CONFIRM, name), _G.ACCEPT or "Accept", function()
                self:CopyProfile(name); layout:Refresh()
            end)
            layout:Refresh()
        end, nil, Pick)
    layout:Dropdown(L.OPT_DELETE_PROFILE, nil, Others, function() return nil end,
        function(name)
            Layout.Confirm(format(L.OPT_DELETE_PROFILE_CONFIRM, name), _G.DELETE or "Delete", L.CANCEL, function()
                self:DeleteProfile(name); layout:Refresh()
            end)
            layout:Refresh()
        end, nil, Pick)
    local function NewProfile(name)
        -- AceDB raises an error on a name that is blank or over 50 characters.
        if name and name:find("%S") then
            Options:SetProfile(name)
            if Options.profileLayout then Options.profileLayout:Refresh() end
        end
    end
    if StaticPopupDialogs and StaticPopup_Show then
        StaticPopupDialogs.SPOKEN_NEW_PROFILE = StaticPopupDialogs.SPOKEN_NEW_PROFILE or {
            text = L.OPT_PROFILE_NEW_PROMPT, button1 = _G.ACCEPT or "Accept", button2 = L.CANCEL,
            hasEditBox = true, maxLetters = 50, timeout = 0, whileDead = true, hideOnEscape = true,
            OnAccept = function(popup)
                local box = popup and (popup.editBox or popup.EditBox)
                if not box and StaticPopup_Visible then
                    local which = StaticPopup_Visible("SPOKEN_NEW_PROFILE")
                    box = which and _G[which .. "EditBox"]
                end
                NewProfile(box and box:GetText())
            end,
            EditBoxOnEnterPressed = function(box)
                local popup = box and box:GetParent()
                if popup and popup.button1 then popup.button1:Click() end
            end,
        }
        layout:Button(L.OPT_PROFILE_NEW, 200, function()
            local asked = Layout.Ask(L.OPT_PROFILE_NEW_PROMPT, _G.ACCEPT or "Accept", L.CANCEL, NewProfile)
            if not asked then StaticPopup_Show("SPOKEN_NEW_PROFILE") end
        end)
    end
    layout:Button(L.OPT_PROFILE_EXPORT, 200, function() self:ExportProfile() end)
    layout:Button(L.OPT_PROFILE_IMPORT, 200, function() ShowProfileTransfer() end)
    if Addon.db then
        layout:Dropdown(L.OPT_NEW_CHARACTER_PROFILE, nil,
            -- Only Spoken's saved profiles: it reads the choice before any other settings load.
            function()
                local names = {}
                for _, name in ipairs(Addon.db:GetProfiles()) do
                    if Addon:SavedProfile(name) then table.insert(names, name) end
                end
                table.sort(names)
                table.insert(names, 1, false)
                return names
            end,
            function() return self:NewCharacterProfile() end,
            function(name) self:SetNewCharacterProfile(name) end,
            nil, function(name) return name or L.OPT_PROFILE_OWN end)
    end
end

--- Whether a settings page was added in `order`: a part with none has no button to it.
function Options:HasPage(order)
    for _, page in ipairs(self.pages or {}) do
        if page.order == order then return true end
    end
    return false
end

--- Open Spoken's page on a tab: Home's is 0, a feature addon's the order it was listed in.
function Options:OpenPage(order)
    if self.category then
        -- Each page its own entry: open that one.
        local category = self.category
        for _, page in ipairs(self.pages or {}) do
            if page.order == order then category = page.category end
        end
        if not category then return false end
        Layout.OpenCategory(category, L.OPT_OPEN_COMBAT)
        return true
    end
    return false
end

--- Every page search can reach: this one, then the feature addons' in their order.
function Options:Pages()
    local pages = {}
    if panel and self.category then
        table.insert(pages, { name = L.OPT_HOME_TITLE, category = self.category, layout = panel.layout,
            scroller = scroller, order = 0 })
    end
    for _, page in ipairs(self.pages or {}) do
        if page.category and page.layout then table.insert(pages, page) end
    end
    return pages
end

--- Open a page, and once the settings window has drawn it, scroll to `row` and light it up.
--- `page` is one of Pages(), each of which OpenPage finds by its order.
function Options:ShowRow(page, row)
    self:OpenPage(page.order)
    local function Land()
        if page.scroller then
            page.scroller:Recalculate()
            page.scroller:ScrollTo(-(row.layoutY or 0) - 60)
        end
        page.layout:Highlight(row)
    end
    -- The canvas has no size until the window lays it out, so the scroll waits a moment.
    C_Timer.After(0.05, Land)
end

local function FitScroller()
    scroller:SetContentHeight(TOP + panel.layout:Height() + BOTTOM)
end

-- Page frame to its layout. The cursor refuses addons in combat, so nothing below runs then.
local canvases = {}
-- The page that set the window's target.
local aimed

-- The game's FocusContainer ends on a row of its own settings list or the button the cursor last
-- left, both off screen on a canvas page. SetTargetButtonForFrame is the only call that selects a
-- given button for an addon; it also makes that row the window's fallback target.
local function SelectFirstRow()
    local cursor = SmartNavigation
    if not cursor or Layout.CombatRestricted() or not cursor:IsInFocusGroup() then return end
    local current = cursor:GetCurrentButton()
    if current and current:IsVisible() then return end
    for frame, layout in pairs(canvases) do
        if frame:IsVisible() then
            local row = layout and layout:FirstRow()
            if row then
                aimed = frame
                cursor:SetTargetButtonForFrame(_G.SettingsPanel, row)
            else
                cursor:SelectTopLeftButton()
            end
            return
        end
    end
end

-- The window's own target is the selected category's button. Left on a hidden row, a page the
-- cursor cannot enter would hide the cursor instead of sending it back to the list.
local function GiveTargetBack(frame)
    if aimed ~= frame then return end
    aimed = nil
    local settings = _G.SettingsPanel
    if SmartNavigation and not Layout.CombatRestricted() and settings:IsShown() then
        local button = settings:GetCategoryList():GetSelectedCategoryButton()
        SmartNavigation:SetTargetButtonForFrame(settings, button)
    end
end

local function AskCursor(frame)
    if SmartNavigation and SmartNavigation.UpdateParent and not Layout.CombatRestricted() then
        SmartNavigation:UpdateParent(frame)
    end
end

-- The settings window takes a page in with SetParent, which the cursor does not notice, so it
-- keeps the buttons it found when the window opened. A page asks it to look again as it shows,
-- and waits hidden: one already shown gets no OnShow when the window first takes it.
local function ForController(frame, layout)
    canvases[frame] = layout or false
    frame:Hide()
    frame:HookScript("OnShow", AskCursor)
    frame:HookScript("OnHide", GiveTargetBack)
end

function Options:Setup()
    if panel then return end
    Build()
    -- Rows come and go with the way lines are shown; the scroller follows what is left.
    panel.layout.onResize = FitScroller
    self:UpdateRows()
    -- Spoken's entry in the game's settings, and each feature addon's page an entry nested
    -- under it (Options:RegisterPage).
    FitScroller()
    self.category = Settings.RegisterCanvasLayoutCategory(panel, "Spoken")
    ForController(panel, panel.layout)
    local settings = _G.SettingsPanel
    if settings then
        if settings.FocusContainer then hooksecurefunc(settings, "FocusContainer", SelectFirstRow) end
        -- The controller cannot press the game's + that unfolds an entry, so under its UI Spoken's
        -- pages start listed. Checked as the window opens: the controller UI can be turned on in play.
        settings:HookScript("OnShow", function()
            if Layout.IsGamepadUI() then self.category:SetExpanded(true) end
        end)
    end
    Settings.RegisterAddOnCategory(self.category)
    if not pagesHeld then self:ReleasePages() end
end

--- A feature addon's page, as a tab on Spoken's. A feature addon may build its panel before
--- this one exists, at its own load, so the page waits until it does. `page.Open` opens Spoken
--- on its tab, and `page.category` is Spoken's own entry once registered.
function Options:AddPage(frame, name, order, layout, pageScroller)
    -- The layout and its scroller come along so the search on Home can reach this page's rows.
    local page = { frame = frame, name = name, order = order or 100, layout = layout, scroller = pageScroller }
    page.Open = function() return Options:OpenPage(page.order) end
    self.pages = self.pages or {}
    table.insert(self.pages, page)
    table.sort(self.pages, function(a, b) return a.order < b.order end)
    if self.category and not pagesHeld then
        self:RegisterPage(page)
    else
        table.insert(pendingPages, page)
    end
    return page
end

--- Register the pages held so far, in their order. The game lists the pages under Spoken in the
--- order they were registered, not sorted, and the modules ask for theirs on entering the world,
--- in whatever order their frames hear it: so every page waits until just after that, and they
--- are registered together. One asked for later is registered at once, after them.
function Options:ReleasePages()
    pagesHeld = false
    if not self.category then return end
    table.sort(pendingPages, function(a, b) return a.order < b.order end)
    for _, page in ipairs(pendingPages) do self:RegisterPage(page) end
    pendingPages = {}
end

local release = CreateFrame("Frame")
release:RegisterEvent("PLAYER_ENTERING_WORLD")
release:SetScript("OnEvent", function()
    release:UnregisterEvent("PLAYER_ENTERING_WORLD")
    -- The next frame: after every module's own PLAYER_ENTERING_WORLD.
    C_Timer.After(0, function() Options:ReleasePages() end)
end)

function Options:RegisterPage(page)
    page.category = Settings.RegisterCanvasLayoutSubcategory(self.category, page.frame, page.name)
    ForController(page.frame, page.layout)
end

function Options:Open()
    if self.category then
        Layout.OpenCategory(self.category, L.OPT_OPEN_COMBAT)
    end
end

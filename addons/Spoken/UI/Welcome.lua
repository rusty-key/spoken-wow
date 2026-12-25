setfenv(1, SpokenEnv)

-- A one-time welcome: the choices that shape what Spoken is like, in one window, instead of
-- a first visit to a settings page full of rows. Built from the same boxes, cards and pictures
-- as General, laid out in a scroller as a settings page is, in the same frame as the game's
-- settings window, so a player who opens the settings later recognises all of it and the window
-- fits any screen. Each choice applies as it is made; Done only closes.
-- Shown once per account, at the first login after it ships, and again from the button on the
-- What Spoken Reads title of Spoken's page. Only where the Settings API exists: "All Settings"
-- opens its page.
Welcome = {}

local Layout = SpokenLayout
local WIDTH = 760
local BORDER = 7        -- the frame's edge, inside which the margins are measured
local BAR = 19          -- the frame's title bar
local TITLE_X = BORDER + 24
local CONTENT_X = BORDER + 44
local BOTTOM_MARGIN = 22
-- A settings page's own margins: its rows start INDENT in, the name TOP down, and BOTTOM is left under
-- the last row.
local INDENT, TOP, BOTTOM = 25, 16, 16
-- Room kept round the window on the screen.
local SCREEN_MARGIN = 100
local MIN_VIEW = 220
local RULE_GAP = 16     -- between the footer's divider and its buttons
local BUTTON_WIDTH, BUTTON_HEIGHT = 160, 22   -- the game's red panel button
-- A second switch, above the one beside the buttons. As tall as a switch, so the two do not
-- overlap, and no taller: the window had 25 to spare before running off a 768-high screen.
local CHECK_ROW, CHECK_SIZE = 24, 24
-- From the window's bottom to the bottom of the scrolling view: the footer's buttons, its divider and a gap.
local VIEW_BOTTOM = BORDER + BOTTOM_MARGIN + BUTTON_HEIGHT + RULE_GAP + 8

local function Refresh()
    PlayerFrame:RefreshConfig()
    Transcript:RefreshConfig()
    Options:UpdateRows()
end

-- The settings window's own frame where the client has it (SettingsFrameTemplate: the same
-- border, title bar and close button), an older dialog frame where not. Named `name`, for Escape.
local function Window(name)
    local frame
    for _, template in ipairs({ "SettingsFrameTemplate", "BasicFrameTemplateWithInset" }) do
        local ok, made = pcall(CreateFrame, "Frame", name, UIParent, template)
        if ok and made then
            frame = made
            break
        end
    end
    if not frame then
        frame = CreateFrame("Frame", name, UIParent, "BackdropTemplate")
        frame:SetBackdrop({ bgFile = [[Interface\DialogFrame\UI-DialogBox-Background]],
            edgeFile = [[Interface\DialogFrame\UI-DialogBox-Border]], tile = true, tileSize = 32, edgeSize = 32,
            insets = { left = 11, right = 12, top = 12, bottom = 11 } })
    end
    -- The template's own title string: on the settings frame's border, or where the older
    -- frame keeps it (its key moved between builds).
    local title = type(frame.NineSlice) == "table" and frame.NineSlice.Text
    if type(title) ~= "table" then title = frame.TitleText end
    if type(title) ~= "table" and type(frame.TitleContainer) == "table" then title = frame.TitleContainer.TitleText end
    if type(title) ~= "table" or not title.SetText then
        title = frame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
        title:SetPoint("TOP", 0, -6)
    end
    title:SetText("Spoken")
    return frame
end

local function Button(frame, label, onClick)
    local button = Layout.NewButton(frame, label)
    button:SetSize(BUTTON_WIDTH, BUTTON_HEIGHT)
    button:SetScript("OnClick", onClick)
    return button
end

-- A switch in the footer, its label beside it and what it does in its tooltip, `y` above the
-- window's bottom.
local function FooterCheck(page, frame, y, label, tip, write)
    local check = Layout.NewCheck(page, CHECK_SIZE)
    check:SetPoint("LEFT", frame, "BOTTOMLEFT", CONTENT_X, y)
    check.label = page:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
    check.label:SetPoint("LEFT", check, "RIGHT", 8, 0)
    check.label:SetText(label)
    check:SetScript("OnClick", function(button) write(button:GetChecked() and true or false) end)
    check:SetScript("OnEnter", function(button)
        GameTooltip:SetOwner(button, "ANCHOR_RIGHT")
        GameTooltip:SetText(label, 1, 1, 1)
        GameTooltip:AddLine(tip, nil, nil, nil, true)
        GameTooltip:Show()
    end)
    check:SetScript("OnLeave", function() GameTooltip:Hide() end)
    return check
end

-- On/off settings other addons have the player asked about once (Spoken:SuggestOption), in the
-- welcome window or in one of their own.
OptionOffer = { byId = {}, order = {} }

-- Past the welcome window's own wait and the narrator offer's, so those open first.
local OPTION_DELAY, OPTION_RETRY = 4, 5

local function Asked(id)
    local asked = Addon.db.global.SuggestedOptions
    return asked ~= nil and asked[id] == true
end

local function MarkAsked(id)
    Addon.db.global.SuggestedOptions = Addon.db.global.SuggestedOptions or {}
    Addon.db.global.SuggestedOptions[id] = true
end

-- A window in the settings' frame, named `name`: dragged, closing on Escape and running `onHide`
-- as it closes.
local function Dialog(owner, name, width, onHide)
    local frame = Window(name)
    owner.frame = frame
    Ellesmere:When(function(skin)
        skin.Shell(frame)
        local close = frame.ClosePanelButton or frame.CloseButton
        if type(close) == "table" then skin.CloseButton(close) end
    end)
    frame:SetWidth(width)
    frame:SetPoint("CENTER", 0, 40)
    frame:SetFrameStrata("DIALOG")
    frame:SetClampedToScreen(true)
    frame:SetMovable(true)
    frame:EnableMouse(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    -- However the window closes, Done, the X or Escape, a preview it showed goes with it.
    frame:SetScript("OnHide", function()
        if onHide then onHide() end
        if Subtitle:IsShowingSample() then Subtitle:ShowSample(false) end
        if Options.previewing or Addon.previewStyle or PlayerFrame:IsShowingSample() then Options:SetPreviewing(false) end
    end)
    local listed = false
    for _, each in ipairs(UISpecialFrames) do listed = listed or each == name end
    if not listed then table.insert(UISpecialFrames, name) end
    frame:Hide()
    return frame
end

-- The window's shell, in `owner`: the frame named `name`, closing on Escape and running `onHide` as it
-- closes, and the settings-page layout scrolling inside it. A window is put on screen with Resize.
local function Shell(owner, name, onHide)
    local frame = Dialog(owner, name, WIDTH, onHide)

    -- The footer's widgets sit on `page`, a few levels above the window: a section's box is drawn a
    -- level under what it is laid out on, so drawn straight on the window it would land behind the
    -- window's own background. The rows scroll in `view` between the title bar and the footer, laid
    -- out as a settings page is (Layout.Scroll, Layout:Intro), a bar showing where they run past it.
    local page = CreateFrame("Frame", nil, frame)
    page:SetPoint("TOPLEFT", frame, "TOPLEFT", 0, -BAR)
    page:SetWidth(WIDTH)
    page:SetHeight(1)
    page:SetFrameLevel(frame:GetFrameLevel() + 5)
    local view = CreateFrame("Frame", nil, frame)
    view:SetPoint("TOPLEFT", frame, "TOPLEFT", BORDER, -BAR)
    view:SetSize(WIDTH - BORDER * 2, MIN_VIEW)
    view:SetFrameLevel(frame:GetFrameLevel() + 5)
    local scroller = Layout.Scroll(view)
    local layout = Layout.New(scroller.child, INDENT, -TOP)
    -- Its name and words across the middle, as a window that opens unasked is read top down; the
    -- questions under them start at the left, as a settings page's titles do.
    layout.centred = true
    layout.leftTitles = true
    layout.onResize = function() owner:Resize() end
    owner.page, owner.view, owner.scroller, owner.layout, owner.extra = page, view, scroller, layout, 0
    return frame, page, layout
end

-- The footer's divider, `extra` above its place for rows of switches beside the buttons, and Done.
local function Footer(owner, extra)
    local frame, page = owner.frame, owner.page
    local rule = Layout.Rule(page)
    rule:SetPoint("BOTTOM", frame, "BOTTOM", 0, BORDER + BOTTOM_MARGIN + BUTTON_HEIGHT + RULE_GAP + extra)
    if not rule.layoutAtlas then rule:SetWidth(WIDTH - TITLE_X * 2) end
    local done = Button(page, L.WELCOME_DONE, function() frame:Hide() end)
    done:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", -CONTENT_X, BORDER + BOTTOM_MARGIN)
    owner.rule, owner.done, owner.extra = rule, done, extra
    return done
end

-- Tall enough for what shows, and no taller than the screen: the rows scroll in the view between the
-- title bar and the footer, which gives up height first.
local function Resize(owner)
    local content = TOP + owner.layout:Height() + BOTTOM
    local chrome = BAR + VIEW_BOTTOM + owner.extra
    local screen = UIParent and UIParent.GetHeight and UIParent:GetHeight() or 768
    local view = math.max(MIN_VIEW, math.min(Layout.HEADER_HEIGHT + 2 + content, screen - SCREEN_MARGIN - chrome))
    owner.view:SetHeight(view)
    owner.frame:SetHeight(chrome + view)
    owner.scroller:SetContentHeight(content)
end

-- The narrator styles as cards, Preview over them, a choice applying at once.
local function StyleChoices(owner, layout, cards)
    owner.preview = Options:PreviewButton(layout)
    owner.styles = layout:Choices(cards, function() return Addon:PlayerStyle() end,
        function(v) Addon:SetPlayerStyle(v) end,
        function()
            Refresh()
            Options:StyleChosen()
        end, { choose = L.STYLE_CHOOSE })
end

function Welcome:Build()
    -- Seen is seen, however the window closes.
    local frame, page, layout = Shell(self, "SpokenWelcomeFrame", function()
        Addon.db.global.Welcomed = true
        for id in pairs(self.options or {}) do
            if OptionOffer.byId[id].isAvailable() then MarkAsked(id) end
        end
    end)
    -- Headed as the settings' pages are, with a name, and then what the window is for: unlike
    -- a settings page, it opens unasked, and has to say what it is.
    layout:Intro([[Interface\AddOns\Spoken\icon.tga]], L.WELCOME_TITLE, L.WELCOME_INTRO)
    -- Voices are a separate download: said here while none is installed, or a first quest is
    -- accepted in silence with no word why.
    local noPack = layout:Note(L.MODULE_NO_PACK .. " " .. L.WELCOME_PACK_WHERE, nil, 32)
    layout:ShowWhen(noPack, function() return Options:NoVoicePacks() end)
    self.noPack = noPack

    -- What Spoken reads: the modules' list, as on General, a click turning each on or off.
    layout:Section(L.WELCOME_PARTS, true)
    local modules = {}
    for _, part in ipairs(Options:Parts()) do
        local key = part.key
        table.insert(modules, { icon = part.icon, title = part.label, text = part.text,
            read = function() return Spoken:IsPartOn(key) end,
            write = function(v) Sources:SetTurnedOff(key, not v) end,
            apply = function() Options:UpdateRows(); layout:Refresh() end,
            disabled = function() if not Sources:Get(key) then return L.REASON_NOT_INSTALLED end end,
            status = function() return Options:PartVoice(key) end,
            hint = function(on) return on and L.OPT_PART_CLICK_OFF or L.OPT_PART_CLICK_ON end })
    end
    self.modules = layout:List(modules)

    -- Above the styles: the window scrolls, and a box out of view still counts as asked.
    self.options = {}
    for _, id in ipairs(OptionOffer.order) do
        local offer = OptionOffer.byId[id]
        local box = layout:Checkbox(offer.title, offer.text, offer.isOn, function(on) offer.set(on) end)
        layout:ShowWhen(box, offer.isAvailable)
        self.options[id] = box
    end

    -- How lines appear: the same list as Spoken's settings page, a sketch on each row. Choosing
    -- subtitles shows one, so it can be seen and dragged into place now.
    layout:Section(L.WELCOME_SHOW, true)
    local styles = {}
    for _, style in ipairs(Options:Styles()) do table.insert(styles, Options:StyleCard(style)) end
    StyleChoices(self, layout, styles)

    -- The footer: the header's divider again, as wide and as centred, then the switches on the
    -- left and the two ways out on the right: Lower Other Sounds where the client has it, and the
    -- debug log where the Spoken_Developer module is installed, beside the buttons, the other
    -- stacked above it.
    local lowerShown = OtherSounds:IsAvailable()
    local logShown = Developer.provider ~= nil
    local extra = (lowerShown and logShown) and CHECK_ROW or 0
    local done = Footer(self, extra)
    local all = Button(page, L.WELCOME_SETTINGS, function()
        frame:Hide()
        Options:Open()
    end)
    all:SetPoint("RIGHT", done, "LEFT", -10, 0)
    self.all = all

    -- Along the bottom beside the buttons rather than in sections of their own: a third section
    -- would make the window taller than the screen at the default UI scale. Their tooltips say
    -- what they do. Stacked, not side by side: two labels and the buttons do not fit one row
    -- in German.
    local bottomY = BORDER + BOTTOM_MARGIN + BUTTON_HEIGHT / 2
    if lowerShown then
        self.lower = FooterCheck(page, frame, bottomY + extra, L.OPT_LOWER_OTHERS, L.WELCOME_LOWER_TIP,
            function(on)
                Addon.db.profile.Audio.LowerOthers.Enabled = on
                OtherSounds:RefreshConfig()
                Options:UpdateRows()
            end)
    end
    -- The debug log, where the Spoken_Developer module is installed: on from the start, so the
    -- first report has a log to send with it, and turned off here as on the Developer page. Its
    -- words are the module's.
    if logShown then
        self.log = FooterCheck(page, frame, bottomY, Developer:Call("SwitchLabel") or "",
            Developer:Call("SwitchTip") or "", function(on) Developer:Call("SetLogOn", on) end)
    end

    self:Resize()
end

-- The voice pack line comes and goes.
function Welcome:Resize() Resize(self) end

--- Show what is chosen now, and for each part whether it is installed.
function Welcome:Sync()
    if self.layout then
        self.layout:Refresh()
        self:Resize()
    end
    if self.lower then self.lower:SetChecked(Addon.db.profile.Audio.LowerOthers.Enabled and true or false) end
    if self.log then self.log:SetChecked(Developer:IsLogOn()) end
end

--- Whether the welcome window, which lists every style, is open or yet to open at a first login.
function Welcome:Covers()
    return not Addon.db.global.Welcomed or (self.frame ~= nil and self.frame:IsShown())
end

function Welcome:Show()
    if not Addon.db then return end
    if not self.frame then self:Build() end
    self:Sync()
    self.frame:Show()
end

-- At the first login it ships to, once the world is up and everything has registered, and
-- never in combat, where a window over the screen is the last thing anyone wants.
local events = CreateFrame("Frame")
events:RegisterEvent("PLAYER_ENTERING_WORLD")
events:SetScript("OnEvent", function()
    events:UnregisterEvent("PLAYER_ENTERING_WORLD")
    if not Addon.db or Addon.db.global.Welcomed then return end
    local function Open()
        if InCombatLockdown and InCombatLockdown() then return end
        Welcome:Show()
    end
    C_Timer.After(2, Open)
end)

--------------------------------------------------------------------------------
-- New narrator styles, offered once (Spoken:SuggestNarrator)
--------------------------------------------------------------------------------

-- The styles addons offered, in one window with the style the player has now, so several offered
-- at once are one question rather than a popup each.
NarratorOffer = {}

function NarratorOffer:Show(ids)
    if self.frame then self.frame:Hide() end
    -- Built afresh for each offer, its cards being the styles offered this time. Escape finds the
    -- newest by the name they share.
    local frame, _, layout = Shell(self, "SpokenNarratorOffer")
    layout:Intro([[Interface\AddOns\Spoken\icon.tga]], L.NARRATOR_OFFER_TITLE, NarratorOffer.Intro(ids))
    layout:Section(L.WELCOME_SHOW, true)
    local keep = Options:StyleCard(Addon:PlayerStyle())
    keep.title = format(L.NARRATOR_OFFER_KEEP_FMT, keep.title)
    local cards = { keep }
    for _, id in ipairs(ids) do table.insert(cards, Options:StyleCard(id)) end
    StyleChoices(self, layout, cards)
    Footer(self, 0)
    self:Resize()
    layout:Refresh()
    frame:Show()
end

function NarratorOffer:Resize() Resize(self) end

--- The window's line naming who offers what: one addon's one style, one addon's several, or several
--- addons'.
function NarratorOffer.Intro(ids)
    local names, seen = {}, {}
    for _, id in ipairs(ids) do
        local folder = Narrators.byId[id].addon
        if not seen[folder] then
            seen[folder] = true
            table.insert(names, Narrators:Source(id))
        end
    end
    local list = table.concat(names, ", ")
    if #names > 1 then return format(L.NARRATOR_OFFER_ADDONS_FMT, list) end
    return format(#ids > 1 and L.NARRATOR_OFFER_STYLES_FMT or L.NARRATOR_OFFER_STYLE_FMT, list)
end

--------------------------------------------------------------------------------
-- Options, offered once (Spoken:SuggestOption)
--------------------------------------------------------------------------------

function OptionOffer:Suggest(id, offer)
    if not self.byId[id] then table.insert(self.order, id) end
    self.byId[id] = offer
    self:Gather(OPTION_DELAY)
end

function OptionOffer:Gather(delay)
    if self.gathering or #self.order == 0 then return end
    self.gathering = true
    C_Timer.After(delay, function() self:AskPending() end)
end

--- The first offer the player can still be asked, once nothing else is asking.
function OptionOffer:AskPending()
    self.gathering = nil
    if not Addon.db then return end
    if InCombatLockdown and InCombatLockdown() then
        self.gathering = true
        return SpokenLayout.AfterCombat(function() self:AskPending() end)
    end
    if Welcome:Covers() or (NarratorOffer.frame and NarratorOffer.frame:IsShown())
        or (self.frame and self.frame:IsShown()) then
        return self:Gather(OPTION_RETRY)
    end
    for _, id in ipairs(self.order) do
        local offer = self.byId[id]
        if not Asked(id) and offer.isAvailable() then
            if not offer.isOn() then return self:Show(id) end
            -- Turned on unasked, from the settings: the player knows of it.
            MarkAsked(id)
        end
    end
end

-- One question and its two answers, sized to them: the welcome window's page would be mostly empty.
local ASK_WIDTH, ASK_PAD, ASK_TOP, ASK_GAP, ASK_ABOVE_BUTTONS, ASK_BOTTOM = 420, 28, 26, 12, 22, 22

local function AskText(frame, font, text, fallback)
    local line = frame:CreateFontString(nil, "OVERLAY", font)
    line:SetWidth(ASK_WIDTH - ASK_PAD * 2)
    line:SetJustifyH("CENTER")
    line:SetText(text)
    return line, math.max(line.GetStringHeight and line:GetStringHeight() or 0, fallback)
end

function OptionOffer:Show(id)
    local offer = self.byId[id]
    MarkAsked(id)
    -- Built afresh for each offer; Escape finds the newest by the name they share.
    local frame = Dialog(self, "SpokenOptionOffer", ASK_WIDTH, function() self:Gather(OPTION_RETRY) end)

    local title, titleHeight = AskText(frame, "GameFontNormalLarge", offer.title, 18)
    title:SetPoint("TOP", frame, "TOP", 0, -(BAR + ASK_TOP))
    local text, textHeight = AskText(frame, "GameFontHighlight", offer.text, 42)
    text:SetPoint("TOP", title, "BOTTOM", 0, -ASK_GAP)
    if text.SetSpacing then text:SetSpacing(3) end

    local accept = Button(frame, offer.accept, function()
        offer.set(true)
        Options:UpdateRows()
        frame:Hide()
    end)
    local decline = Button(frame, offer.decline, function() frame:Hide() end)
    -- Both as wide as the longer label needs, so neither answer looks like the afterthought.
    local width = BUTTON_WIDTH
    for _, button in ipairs({ accept, decline }) do
        Layout.FitButton(button)
        width = math.max(width, button:GetWidth())
    end
    accept:SetWidth(width)
    decline:SetWidth(width)
    accept:SetPoint("BOTTOMLEFT", frame, "BOTTOM", 4, ASK_BOTTOM)
    decline:SetPoint("BOTTOMRIGHT", frame, "BOTTOM", -4, ASK_BOTTOM)
    self.accept, self.decline = accept, decline

    frame:SetHeight(BAR + ASK_TOP + titleHeight + ASK_GAP + textHeight + ASK_ABOVE_BUTTONS + BUTTON_HEIGHT + ASK_BOTTOM)
    frame:Show()
end

-- What an offer is about can arrive with the packs, after the addon that offers it.
Callbacks:Register("VOICE_PACKS_LOADED", function()
    if Welcome.frame and Welcome.frame:IsShown() then Welcome:Sync() end
    OptionOffer:Gather(OPTION_DELAY)
end)

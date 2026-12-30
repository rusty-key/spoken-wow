setfenv(1, SpokenEnv)

-- Spoken's API, in two tiers (docs/spoken/API.md).
--
-- Public: a function whose doc comment starts with "Public." Any addon may call it. It is never
-- removed or changed incompatibly, only deprecated behind a shim, and
-- tests/lua/api_contract_test.lua pins the set.
--
-- Module: everything else on `Spoken`, wherever it is defined. It is how Spoken's own modules,
-- which ship and version with it, reach the player, and it may change in any release.
--
-- API_VERSION is the frozen major: it moves only if a Public function breaks, which the policy
-- forbids. A feature addon's whole hard requirement is `_G.Spoken and Spoken:IsCompatible(1)`.

--- Public. The major version of the Public tier.
Spoken.API_VERSION = 1
--- Public. Spoken's release, such as "3.13.1". For a log line, never for feature detection.
Spoken.ADDON_VERSION = AddonVersion

-- A registration that is wrong fails at the caller's line, where its author sees it, rather than
-- in the queue or a frame's draw later, where nothing names the addon that caused it.
local function Require(ok, message)
    if not ok then error("Spoken: " .. message, 3) end
end

-- A name taken twice replaces the first rather than raising: the modules register late, at their
-- own setup, and another addon that took the name first must not stop one from loading.
local function Put(registry, what, name, value)
    if registry[name] then Developer:Log("api", "%s %q registered again; the new one replaces it", what, name) end
    registry[name] = value
end

-- The shared dungeon data is Forever's, which holds every instance of the Classic-era clients.
-- The vanilla instances end at map 533; every later one is Season of Discovery's or Forever's own.
local LAST_VANILLA_DUNGEON = 533
-- Demon Fall Canyon, Scarlet Enclave and Karazhan Crypts.
local SOD_DUNGEONS = { [2784] = true, [2856] = true, [2875] = true }

--- Whether the client can have the dungeon instance map `map`. On Retail the list is only what
--- content packs made for it bring.
---
--- The data lists instances a client may not have, and the clients without them expose no
--- C_Map for them, so callers apply this to shared Compendium data themselves.
function Spoken:IsDungeonOnClient(map)
    local variant = Version and Version.Variant
    if variant == "forever" or variant == "retail" or type(map) ~= "number" or map <= LAST_VANILLA_DUNGEON then
        return true
    end
    return variant == "sod" and SOD_DUNGEONS[map] or false
end

-- Vanilla's raids and Scarlet Enclave. Season of Discovery turns Blackfathom Deeps, Gnomeregan and
-- Sunken Temple into raids under their old maps.
local RAIDS = {
    [249] = true, [309] = true, [409] = true, [469] = true,
    [509] = true, [531] = true, [533] = true, [2856] = true,
}
local SOD_RAIDS = { [48] = true, [90] = true, [109] = true }

--- Whether the instance map `map` is a raid on this client. A content pack says so of its own
--- with `raid` in the dungeon's entry.
function Spoken:IsRaid(map)
    local dungeon = _G.SpokenDungeons and SpokenDungeons.dungeons and SpokenDungeons.dungeons[map]
    if dungeon and dungeon.raid ~= nil then return dungeon.raid end
    -- Classic's list: Retail's map 309 is a dungeon.
    if not Content:HasBuiltin() then return false end
    return RAIDS[map] or (Version and Version.Variant == "sod" and SOD_RAIDS[map]) or false
end

-- The site every module's report, contribute and help links point at. The old hosts
-- (spoken.rusty.one, voiceover.rusty.one, lore.rusty.one) keep redirecting, so changing this
-- breaks no copy already installed.
Spoken.SITE_URL = "https://spoken.quest"

--- The page for reporting one line: `section` is "quests", "places", "readables" or "bosses", `path` the
--- line's address under it, `language` the language the line was read in. English goes
--- unprefixed, the address the site serves it at; any other language keeps its prefix, so the
--- report lands beside that language's line. tests/lua/report_url_contract_test.lua holds
--- these addresses to the site's routes. On Retail it carries `?game=retail`, as a quest or a map
--- can have one of Classic's ids; add to it with "&" where it has a "?".
---@param section string
---@param path string
---@param language? string
---@return string url
function Spoken:ReportURL(section, path, language)
    local game = Version.Variant == "retail" and "?game=retail" or ""
    if language and language ~= "enUS" then
        return ("%s/%s/%s/r/%s%s"):format(self.SITE_URL, language, section, path, game)
    end
    return ("%s/%s/r/%s%s"):format(self.SITE_URL, section, path, game)
end

--- Public. Whether this Spoken keeps the contract of `required`, the API_VERSION the caller was
--- written against.
---@param required number
---@return boolean
function Spoken:IsCompatible(required)
    return type(required) == "number" and required <= self.API_VERSION
end

--------------------------------------------------------------------------------
-- Sources: how a feature addon joins the player. See Sources.lua for the info shape.
--------------------------------------------------------------------------------

---@param key string  "quests" | "places" | "readables" | "bosses"
---@param info SpokenSourceInfo
---@return table source  Carries Enqueue, Continue, PlayNow, Remove, StopAll, AddGate, RecheckGates,
---                      Retry, CanPlay, SetQueueLimit and SetInterClipGap.
function Spoken:RegisterSource(key, info)
    return Sources:Register(key, info)
end

--- Whether the narrator would show a line of the source `key`: a narrator style that shows words,
--- Show Narrator on, and not off for that source. A text-only line is worth queueing only then.
function Spoken:ShowsNarratorFor(key)
    return Addon:PlayerStyle() ~= "none" and Addon:ShowsNarrator({ source = Sources:Get(key) or { key = key } })
        and true or false
end

--- Ask after PLAYER_ENTERING_WORLD has run: some modules register on it, and their packs are not
--- counted before.
function Spoken:NoVoicePacks()
    return Options:NoVoicePacks()
end

function Spoken:GetSource(key)
    return Sources:Get(key)
end

--- Iterates `key, source` in menu order.
function Spoken:IterateSources()
    return Sources:Iterate()
end

--------------------------------------------------------------------------------
-- Clips and presentation
--------------------------------------------------------------------------------
--
-- A clip is what a source enqueues. The caller owns the file and the duration; the player
-- never resolves a path.
--
--   clip = {
--     key      = "q:33:accept",               -- caller-unique; the dedup key
--     path     = [[Interface\AddOns\...\x.ogg]],
--     length   = 3.4,                         -- seconds; the client cannot report this
--     textOnly = true,                        -- optional, as every line of a textOnly source; no path: shown in the narrator for `length`
--     priority = "normal" | "low",            -- low yields at the door; gossip is low
--     group    = "book:123",                  -- optional; clips of one item, no pause or cue between
--     continues = true,                       -- optional; its next part follows (source:Continue), no pause or cue
--     span     = { before = 12, total = 40 }, -- optional; seconds of its item before it and in all, for the progress bar
--     present  = {
--       header   = "Eagan Peltskinner",       -- NPC name | place above | book title;
--                                             -- nil over the world's own lore
--       label    = "Wolves Across the Border",-- quest title | subzone | page label
--       transcript = "Full dialogue text",   -- optional; falls back to clip.text
--       font     = [[Interface\AddOns\...\x.ttf]], -- optional; draws this clip's header, label
--                                             -- and text, for a script the game's font has no
--                                             -- glyphs for; the player's size stays
--       historyActions = { { label = fun(clip), onClick = fun(clip), visible = fun(clip)? } },
--                                             -- optional; buttons on its Playback History row
--       timings  = { 0, .42, .61, ... },      -- optional; when each word of the transcript starts,
--                                             -- in seconds, one per Spoken:CaptionWords(transcript),
--                                             -- or the same as one string, "0 .42 .61"
--       bullet   = "quest-accept",            -- a RegisterBullet id
--       moment   = "Progress",                -- optional; which part of its item the line is,
--                                             -- where one title has several (a quest's offer,
--                                             -- progress and hand-in)
--       tint     = { r, g, b },               -- optional row tint
--       portrait = { kind = "model", creatureID = 196 }
--                | { kind = "texture", texture = [[...]], texCoord = { l, r, t, b } }
--                | { kind = "none" },
--       actions  = { { id, text, tooltip, visible, onClick, create }, ... },
--     },
--     addedCallback = fun(clip), startCallback = fun(clip),
--     stopCallback  = fun(clip, finishedPlaying),
--   }
--
-- The player sets id, handle, source and nextSoundTimer; a caller never does.

---@class SpokenClipPresent
---@field header? string
---@field label? string
---@field transcript? string
---@field font? string
---@field timings? number[]|string
---@field bullet? string
---@field moment? string
---@field tint? number[]
---@field portrait? table
---@field actions? table[]

--- The fields marked Public are what any addon may read on a clip GetNowPlaying, GetCaption or a
--- callback hands it. The rest are for the module that queued the clip.
---@class SpokenClip
---@field key string                 Public. Unique within its source; a quests line's played sound file name, without ".ogg".
---@field source table               Public: `source.key` ("quests", "places", ...) and `source.title` only.
---@field length? number             Public. Seconds.
---@field textOnly? boolean          Public. No recording: shown in the narrator for `length`.
---@field present? SpokenClipPresent Public: `header`, `label`, `transcript` and `portrait.creatureID` only.
---@field story? SpokenStoryTag      Public. The story PlayStory was asked for when it played this line.
---@field path? string
---@field text? string
---@field priority? string
---@field group? string
---@field continues? boolean
---@field span? table
---@field addedCallback? fun(clip: SpokenClip)
---@field startCallback? fun(clip: SpokenClip)
---@field stopCallback? fun(clip: SpokenClip, finishedPlaying: boolean)

--- Declare an action switchable, and what the player's settings should call it. Report has
--- its own row; the modules still declare it for an older player, which has no such row.
---@param id string the action id, as it appears in a clip's presentation
---@param label string what to call it, e.g. "Report"
function Spoken:RegisterOptionalAction(id, label)
    return Actions:RegisterOptional(id, label)
end

--- A row bullet, registered once by a feature addon so SpokenReadables needs no change to
--- the player to have one of its own.
function Spoken:RegisterBullet(id, texture, size)
    Require(type(id) == "string", "RegisterBullet needs a string id")
    Put(Bullets, "bullet", id, { texture = texture, size = size })
end

function Spoken:GetBullet(id)
    return Bullets[id]
end

--- A portrait renderer: { Acquire(portrait, parent) -> frame, Update(frame, clip) -> bool,
--- Release(frame) }. "texture", "model" and "none" ship with the player.
function Spoken:RegisterPortraitRenderer(kind, renderer)
    Require(type(kind) == "string" and type(renderer) == "table", "RegisterPortraitRenderer needs a kind and a renderer")
    Put(Renderers, "portrait renderer", kind, renderer)
end

function Spoken:GetPortraitRenderer(kind)
    return Renderers[kind]
end

--- Ask the client about a creature whose portrait may soon be drawn, so the subtitles and the
--- small and DialogueUI windows show its face, not the book. A no-op with the large window (a
--- 3D model) and with Voice Only.
function Spoken:PrimePortrait(creatureID)
    local style = Addon.db and Addon:DisplayStyle()
    if style and style ~= "classic" and style ~= "none" and StaticPortrait then StaticPortrait:Prime(creatureID) end
end

--- Play, Previous, Skip and, with `report`, Report in a row on one of DialogueUI's dialogs (`dialog`, its
--- quest window or its book view), for a feature addon to put its line's controls there.
--- `tooltip()` returns the tooltip the dialog uses. The row has `frame`, `play`, `previous`, `skip` and
--- `report`; `row:SetTip(button, fill)`, `row:ShowTip(button)`, `row:RefreshTip(button)`,
--- `row:HideTips()`, and `row:Place(buttons, anchor, force)`, right to left from `anchor`. Additive:
--- guard on the field.
function Spoken:CreateDialogueUIRow(dialog, tooltip, report)
    return Actions.DialogRow(dialog, tooltip, report)
end

--- The Small Window's round portrait, `size` across, on `parent`: the speaker masked round in its
--- ring, with a line's badge at the lower right, for a page of a feature addon's to show who says
--- a line. Anchor it yourself. Additive: guard on the field.
---
---   face:SetSpeaker({
---     creatureID   = 197,             -- the creature to draw, or nil
---     displayID    = 4259,            -- optional; its appearance where the caller knows it, else asked of the client
---     guid         = "Creature-...",  -- optional; drawn from its unit while one is about
---     objectOrItem = false,           -- an object or an item: its `icon`, else a posted notice
---     icon         = [[...]],         -- optional; an object's or item's picture
---     iconCrop     = { l, r, t, b },  -- optional; the part of `icon` drawn
---     bullet       = "quest-accept",  -- optional; the badge, a RegisterBullet id or a quest moment's
---   })
---
--- A creature the client has not cached yet shows the book and turns into its face once the client
--- has it; one with no face to draw keeps the book, as the Small Window does.
---@param parent table a frame
---@param size number
---@return table face  a Frame, with SetSpeaker
function Spoken:CreateSpeakerFace(parent, size)
    return Face.CreateSpeaker(parent, size)
end

--- How lines are shown: "subtitle", "none", "minimal", "classic" or "dialogueui".
--- Additive: guard on the field.
function Spoken:GetPlayerStyle()
    return Addon:PlayerStyle()
end

--------------------------------------------------------------------------------
-- Contributions: sending text the corpus does not have
--------------------------------------------------------------------------------
--
-- Additive, so API_VERSION does not move. A feature addon guards on the field rather than the
-- version: `if Spoken.Contribute and Spoken.ShowContribution then`. A player older than the
-- addon beside it should mean no contribute button, not an error.
--
-- The same goes for the setting that hides those buttons: guard on the method, and an older
-- player without it simply means the buttons are shown.

--- Whether Forever's controller UI is on. Under it a game popup an addon opens breaks the d-pad
--- (#165), so a feature addon shows its links in Spoken:ShowContribution instead.
function Spoken:IsGamepadUI()
    return Addon:IsGamepadUI()
end

--- Whether the player turned every Contribute button off in the Spoken settings.
--- A feature addon asks this in its gap check, and re-asks on CONTRIBUTE_SETTINGS_CHANGED.
function Spoken:AreContributeButtonsHidden()
    return Addon.db and Addon.db.profile.Contribute.HideButtons and true or false
end

--- Whether the player turned every Report button off in Spoken's settings, the player's and
--- those feature addons draw. Ask before showing one, and again on REPORT_SETTINGS_CHANGED.
function Spoken:AreReportButtonsHidden()
    local hidden = Addon:Profile("Frame").HiddenActions
    return hidden and hidden.report and true or false
end

--------------------------------------------------------------------------------
-- The frame, the minimap button, the settings
--------------------------------------------------------------------------------

--- The player window, for a feature addon that must anchor something to it.
function Spoken:GetPlayerFrame()
    local skin = PlayerFrame:Skin()
    return skin and skin.frame or PlayerFrame.frame
end

--- Show the player over another frame, or back where it was with nil. For a host that hides
--- UIParent, as DialogueUI does: the windows and subtitles keep their place on screen and stay
--- draggable, and the subtitles pass clicks through to the host. Additive: guard on the field.
function Spoken:SetPlayerHost(frame)
    Addon:SetPlayerHost(frame)
end

--- Public. The player's display options, for an addon that dresses or places its own windows as
--- Spoken's: style ("subtitle", "minimal", "classic", "dialogueui", "none" or a narrator's id, as
--- shown now, a preview included), scale (Window Size), locked (Lock Windows), hidePortrait, lines
--- (caption lines, 1 or 2), subtitleScale (Subtitle Size) and subtitleShadow (its shadow, 0 to 1).
--- A new table each call, yours to keep. PLAYER_OPTIONS_CHANGED fires when one of them changes.
---@return table options
function Spoken:GetPlayerOptions()
    return Addon:PlayerOptions()
end

local PLACE_KEYS = { minimal = "Minimal", classic = "Player", dialogueui = "DialogueUI" }
local POINTS = { TOPLEFT = true, TOP = true, TOPRIGHT = true, LEFT = true, CENTER = true, RIGHT = true,
    BOTTOMLEFT = true, BOTTOM = true, BOTTOMRIGHT = true }

--- Public. Where a window ("minimal", "classic" or "dialogueui") rests while the player has not
--- placed it: its `point` x, y from the same point of UIParent, in UIParent's units, whatever the
--- window's size. The player's own place always comes first, and a drag still saves one. Nil for
--- point gives the window Spoken's default back. One place per window, for every addon: the last
--- call wins. False for a window Spoken does not have.
---@param window string
---@param point string?
---@param x number?
---@param y number?
---@return boolean
function Spoken:SetPlayerDefaultPlace(window, point, x, y)
    local key = PLACE_KEYS[window]
    if not key then return false end
    if point == nil then
        Addon.addonPlaces[key] = nil
    else
        if not POINTS[point] or type(x) ~= "number" or type(y) ~= "number" then return false end
        Addon.addonPlaces[key] = { point = point, x = x, y = y }
    end
    -- Also when `point` is nil: the window goes back to Spoken's default at once.
    if not Addon:IsPlayerPlaced(key) and Addon.enabled then
        if key == "Minimal" then MinimalPlayer:Reset()
        elseif key == "DialogueUI" then if DialogueUIPlayer and DialogueUIPlayer.Reset then DialogueUIPlayer:Reset() end
        elseif PlayerFrame.frame then PlayerFrame.frame:Reset() end
    end
    return true
end

--- Public. Whether the player placed a window ("minimal", "classic" or "dialogueui") themselves.
---@param window string
---@return boolean
function Spoken:IsPlayerPlaced(window)
    local key = PLACE_KEYS[window]
    return key ~= nil and Addon:IsPlayerPlaced(key)
end

local function Is(kind, value) return value == nil or type(value) == kind end

-- Checked here: SetTexCoord raises for anything else, and it would in the layout of Spoken's own window.
local function IsCoords(value)
    if value == nil then return true end
    if type(value) ~= "table" then return false end
    for i = 1, 4 do if type(value[i]) ~= "number" then return false end end
    return #value == 4
end

--- Public. A round button of yours at the start of the row of buttons of each of Spoken's windows and
--- of the subtitles, before Spoken's own: { addon = your addon's folder, label = its name, icon =
--- texture, iconCoords = { l, r, t, b }?, iconSize = n?, onClick = function(button, mouse), onEnter =
--- function(button)?, setup = function(button)? }. `label` is its tooltip, unless onEnter shows one of
--- yours, and the name of its checkbox on Spoken's page, under your addon's title, where the player may
--- hide it. One button per row, made as the row is first laid out; setup runs once on each, to add
--- what is yours (a count, a script). Start `id` with your addon's name: an `id`
--- another button has replaces it, on the buttons already made too, whose setup does not run again.
--- RemovePlayerButton takes it away. Raises for a wrong argument.
---@param id string
---@param spec table
function Spoken:AddPlayerButton(id, spec)
    Require(type(id) == "string" and id ~= "" and type(spec) == "table", "AddPlayerButton needs a string id and a table")
    Require(type(spec.addon) == "string" and type(spec.label) == "string" and type(spec.onClick) == "function"
        and (type(spec.icon) == "string" or type(spec.icon) == "number"),
        "AddPlayerButton needs addon, label, icon and an onClick function")
    Require(IsCoords(spec.iconCoords) and Is("number", spec.iconSize) and Is("function", spec.onEnter)
        and Is("function", spec.setup), "AddPlayerButton: iconCoords is four numbers, iconSize a number, onEnter and setup functions")
    Actions:AddAddonButton(id, spec)
end

--- Public. Take away the button added as `id`, from every row and from the settings. False where
--- there is none.
---@param id string
---@return boolean
function Spoken:RemovePlayerButton(id)
    return Actions:RemoveAddonButton(id)
end

--- Public. Where the player is on screen now: window (the window in use, or Voice Only's controls;
--- nil for a narrator, whose window is its addon's), subtitles and menu (the small window's queue menu), each { left, bottom, width, height } in UIParent's units from its
--- bottom left, or nil while hidden, the whole interface included. New tables each call, yours to keep. PLAYER_FRAMES_CHANGED
--- fires a frame after one of them is shown or hidden, once it has its size, not as the player drags it.
---@return table windows
function Spoken:GetPlayerWindows()
    return Addon:PlayerWindows()
end

--- Add a feature addon's rows to Spoken's page, after the narrator style's. build(layout) runs once,
--- when the page is built or at once if it is: it adds a section and rows to the SpokenLayout, and
--- may return a function that resets them, which Spoken's Reset Spoken Settings runs. Never called without
--- DialogueUI. Additive: guard on the field; without it, keep the rows on the addon's own page,
--- still only with DialogueUI installed.
function Spoken:AddDialogueUISettings(build)
    DialogueUIOptions:Add(build)
end

--- The Settings category, so a feature addon can nest its panel under it with
--- Settings.RegisterCanvasLayoutSubcategory. Nil until Spoken has registered its page.
function Spoken:GetSettingsCategory()
    return Options.category
end

function Spoken:OpenSettings()
    Options:Open()
end

--------------------------------------------------------------------------------
-- Narrators: narrator styles other addons draw themselves
--------------------------------------------------------------------------------


--- Public. Offer a narrator style of your own: a card among Spoken's narrator styles, titled
--- `info.title` over `info.description`, with `info.picture` (a texture) where you give one.
--- `info.addon` is your addon's folder, whose title names it on the card. While
--- it is the style, Spoken shows none of its own windows and calls `info.Update(clip)` whenever the
--- line to show changes: the clip to show, or nil to show nothing. Draw it yourself: ShowCaptions,
--- CreateControl, CreatePortrait and CreateActions give it Spoken's own parts; the rest is on the
--- Public API.
--- `info.settings(layout)`, optional, adds a section of rows to Spoken's page, shown while it is
--- the style. Register while your addon loads, so the card is there when the page is built. `id`
--- taken twice replaces the first.
---@param id string
---@param info { addon: string, title: string, description: string, picture?: string, Update: fun(clip: SpokenClip?), settings?: fun(layout: table) }
function Spoken:RegisterNarrator(id, info)
    Require(type(id) == "string" and type(info) == "table" and type(info.addon) == "string" and type(info.title) == "string"
        and type(info.description) == "string" and type(info.Update) == "function"
        and (info.picture == nil or type(info.picture) == "string")
        and (info.settings == nil or type(info.settings) == "function"),
        "RegisterNarrator needs an id and a narrator with addon, title, description and Update")
    Require(not Options.STYLE_LABELS[id], format("%q is one of Spoken's own narrator styles", id))
    if Narrators.byId[id] then Developer:Log("api", "narrator %q registered again; the new one replaces it", id) end
    Narrators:Register(id, { addon = info.addon, title = info.title, description = info.description, picture = info.picture,
        Update = info.Update, settings = info.settings })
end

-- The controls handed out, kept current as the queue changes: weak, so a dropped one is let go.
local controls = setmetatable({}, { __mode = "k" })
local function Current(button)
    Actions.SetPausable({ button })
    if button.stops then Actions.SetPlayGlyph(button, Actions.HeadState()) end
    if button.pauses then
        Actions.SetPauseGlyph(button)
        -- On a line kept whole Pause would only do what Stop does.
        button:SetShown(SoundQueue:Resumes(SoundQueue:GetCurrentSound()))
    end
end
Callbacks:Register("AUDIO_CHANGED", function()
    for button in pairs(controls) do Current(button) end
end)
local CONTROLS = {
    previous = Actions.PreviousButton,
    skip = Actions.SkipButton,
    stopall = Actions.EjectButton,
    stop = function(parent)
        local function Speaking() return SoundQueue:GetCurrentSound() ~= nil end
        local button = Actions.StopButton(parent, Speaking)
        button.stops = true
        button.canAct = function() return Speaking() and SoundQueue:CanBePaused() end
        return button
    end,
    pause = function(parent)
        local button = Actions.PauseButton(parent, function() return SoundQueue:GetCurrentSound() ~= nil end)
        button.pauses = true
        return button
    end,
}

--- Public. One of Spoken's round buttons, as its own windows have them, for a window of your own:
--- "previous" (back a line), "pause" (Pause, or Resume from the sentence once paused), "stop" (Stop,
--- or Replay once stopped), "skip" (the next line) or "stopall" (stop and clear every line). It acts
--- when clicked, names itself in its tooltip and greys out while it can do nothing; Spoken keeps all
--- of that current. "pause" shows only on a line its pack keeps as sentences. Anchor it yourself.
---@param parent table a frame
---@param kind string
---@return table button
function Spoken:CreateControl(parent, kind)
    Require(type(parent) == "table" and CONTROLS[kind] ~= nil,
        "CreateControl needs a parent frame and \"previous\", \"pause\", \"stop\", \"skip\" or \"stopall\"")
    local button = CONTROLS[kind](parent)
    controls[button] = true
    button:HookScript("OnShow", Current)
    Current(button)
    return button
end

--- Public. Spoken's round portrait, `size` across, for a window of your own: `portrait:SetClip(clip)`
--- shows the line's speaker as Spoken's windows do (their face, else the line's own picture) with the
--- line's badge on the ring, and draws the face again once the game has it; nil shows nobody.
--- `portrait:SetRingColor(r, g, b)` tints the ring; with no colour, the ring is Spoken's again.
--- Anchor it yourself.
---@param parent table a frame
---@param size number
---@return table portrait
function Spoken:CreatePortrait(parent, size)
    Require(type(parent) == "table" and type(size) == "number", "CreatePortrait needs a parent frame and a size")
    local portrait = Face.Build(parent, size, parent:GetFrameLevel() + 2)
    function portrait:SetClip(clip)
        self.clip = clip
        Face.Show(self, clip)
    end
    function portrait:SetRingColor(r, g, b)
        if r then self.ring:SetVertexColor(r, g, b) else Actions.TintWithRings(self.ring) end
    end
    -- A face the game had not cached when the line came is drawn once it has; Spoken's own windows
    -- ask the same while they show.
    portrait:HookScript("OnUpdate", function(self)
        if self.clip and StaticPortrait:Resolved() then Face.Show(self, self.clip) end
    end)
    return portrait
end

--- Public. The line's own buttons, as Spoken's windows show them beside its controls: Report, and
--- whatever the module that queued the line adds, minus those the player hid in Spoken's settings.
--- `row:SetClip(clip)` puts them in the row, left to right, and sizes the row to them; nil empties
--- it. Anchor the row yourself.
---@param parent table a frame
---@return table row
function Spoken:CreateActions(parent)
    Require(type(parent) == "table", "CreateActions needs a parent frame")
    local row = CreateFrame("Frame", nil, parent)
    row:SetSize(1, 1)
    Actions:Build(row)
    function row:SetClip(clip)
        Actions:Configure(self, clip)
        local shown = {}
        for _, button in ipairs(self.actions.buttons) do
            -- One anchored to a window's header stands in for a control a window has; here it has none.
            if button.action.anchor == "header" then button:Hide() else table.insert(shown, button) end
        end
        -- In another addon's window: other addons' buttons stay in Spoken's.
        Actions.LayOutRow(self, shown, Actions.ROUND_GAP, true)
    end
    return row
end

---@class SpokenSpeaker
---@field creatureID? number
---@field guid? string
---@field sex? string   "male" | "female"
---@field body? string  as the voice packs name it: "nightelf-female"
---@field race? string  the body's race: "nightelf", "scourge"

--- Public. Who speaks `clip`, as far as Spoken knows: each field nil where it does not. The body
--- and race come from the voice packs, or from the speaker's model once Spoken has read it for its
--- own needs; SPEAKER_CHANGED fires with the clip then, and may fire more than once for one line.
--- Nil for anything but a clip. A copy, yours to keep.
---@param clip SpokenClip
---@return SpokenSpeaker?
function Spoken:GetSpeaker(clip)
    if type(clip) ~= "table" then return nil end
    local source = clip.source
    local known = {}
    if source and type(source.speaker) == "function" then
        local ok, answer = pcall(source.speaker, clip)
        if ok and type(answer) == "table" then known = answer end
    end
    local portrait = clip.present and clip.present.portrait
    return {
        creatureID = known.creatureID or (portrait and portrait.creatureID),
        guid = known.guid, sex = known.sex, body = known.body, race = known.race,
    }
end

--- Public. Spoken's captions of the line shown, in `parent`: from its top left, `width` wide, with the
--- player's Word Size, Rows at Once, Highlight Words and Type Words Out, scrolling as they are read.
--- Returns the height they take, 0 where the line shows no words; call it again on each Update to
--- size your window to them. `style` draws them your way, over the player's own look: { color = { r,
--- g, b }?, shadow = false?, font = path?, size = n?, lineGap = n?, lines = n? (the page's lines, which
--- hides the expand button), highlight = "|cff..."? (the word being read) }. It holds while your
--- narrator is the one on screen, a settings change included, and is ignored while it is not; leave it
--- out for Spoken's own look.
---@param parent table a frame
---@param width number
---@param style table?
---@return number height
function Spoken:ShowCaptions(parent, width, style)
    Require(type(parent) == "table" and type(width) == "number", "ShowCaptions needs a parent frame and a width")
    Require(style == nil or type(style) == "table", "ShowCaptions: the style is a table")
    if not Transcript.frame then return 0 end
    Transcript:SetGuestStyle(style)
    local height = Transcript:HeightForClip(PlayerFrame:Current())
    Transcript:Dock(parent, parent, "TOPLEFT", 0, 0, width, height)
    return height
end

--- Public. Offer the player the narrator style `id`, which this addon registered, once ever,
--- whatever style they have now; not where it is theirs already. Offers from every addon made at
--- login, or close together later, come in one window, each a card beside the player's own style.
---@param id string
function Spoken:SuggestNarrator(id)
    if type(id) == "string" then Narrators:Suggest(id) end
end

--- Public. Ask the player, once ever, whether to turn on a setting of another addon's, where it is
--- available and not already on: in the welcome window if that is yet to be seen, in a window of
--- its own if not. `offer` is { title, text, accept, decline, isAvailable, isOn, set(on) }.
---@param id string
function Spoken:SuggestOption(id, offer)
    if type(id) == "string" and type(offer) == "table" then OptionOffer:Suggest(id, offer) end
end

--- Re-read the speaking clip's presentation -- after a setting changed an action's
--- label, say. Cheap; the frame rebuilds from the queue every time anyway.
function Spoken:RefreshPlayer()
    PlayerFrame:Update()
end

--- A feature addon's settings page, shown under Spoken's own in the game's settings as `name`,
--- listed in `order` (Quests 1, Gossip 2, Places 3, Readables 4, Bosses 5, World Chatter 5.5, Developer 6, Contribute 7). Pass the page's SpokenLayout and its
--- scroller to make its rows searchable from Home. Returns a table whose `category` is
--- filled in once the page is registered, for Settings.OpenToCategory.
function Spoken:AddSettingsPage(panel, name, order, layout, scroller)
    return Options:AddPage(panel, name, order, layout, scroller)
end

--- Public. Whether a part of Spoken is switched on in the settings: "quests", "places",
--- "readables" or "bosses". A part the player never switched off is on, installed or not.
---@param key string
---@return boolean
function Spoken:IsPartOn(key)
    if type(key) ~= "string" then return false end
    return not Sources:IsTurnedOff(key)
end

-- Unreported reads as shown: an addon asking before Spoken Quests loads must not hide its buttons.
local playButtonsOff = {}

--- Spoken_Quests says whether the player wants Play buttons in `place`: at login, when a profile
--- brings another choice and when the setting changes. Fires PLAY_BUTTONS_SWITCHED on a change.
---@param place string
---@param shown boolean
function Spoken:SetPlayButtonsShown(place, shown)
    if type(place) ~= "string" then return end
    local was = not playButtonsOff[place]
    playButtonsOff[place] = not shown or nil
    if was ~= not not shown then Callbacks:Fire("PLAY_BUTTONS_SWITCHED", place, not not shown) end
end

--- Public. Whether the player wants Play buttons in `place`: "tracker" (any quest tracker) or
--- "quest-log". True for a place the player never switched off, Spoken Quests installed or not.
---@param place string
---@return boolean
function Spoken:ShowsPlayButtons(place)
    if type(place) ~= "string" then return false end
    return not playButtonsOff[place]
end

--- How a part stands, as a state ("ok", "warn", "off") and the words for it: not installed,
--- switched off, or how many voice packs it found. For the line at the top of its own page.
function Spoken:PartStatus(key)
    return Options:PartStatus(key)
end

--- A module's voice packs, as its card shows them: how many of them it has, "Voice Pack ... 2/4".
--- Returns a kind, the words and the value.
function Spoken:PartVoice(key)
    return Options:PartVoice(key)
end

--- How Spoken's settings are laid out: "pages", each page an entry nested under Spoken in the
--- game's settings list.
function Spoken:SettingsStyle()
    return "pages"
end

-- Each module's voice pack in each language but English, by its CurseForge project under
-- publishers/. English's packs are each module's own to list. tests/lua/packs_test.lua keeps this in step with the pages.
local CURSEFORGE = "https://www.curseforge.com/wow/addons/"
local PACK_FOLDERS = { quests = "SpokenQuestsAudio", places = "SpokenPlacesAudio", readables = "SpokenReadablesAudio",
    bosses = "SpokenBossesAudio" }
-- The start of each language's quests slugs, which the four packs' pages finish.
local QUESTS_SLUGS = { deDE = "spoken-german", esES = "spoken-spanish-eu", esMX = "spoken-spanish-al", frFR = "spoken-french",
    koKR = "spoken-korean", ptBR = "spoken-portuguese", ruRU = "spoken-russian",
    zhCN = "spoken-chinese-simplified", zhTW = "spoken-chinese-traditional" }
local QUESTS_SIDES = { { "alliance", "Alliance", "-audio-quests-alliance" }, { "horde", "Horde", "-audio-quests-horde" },
    { "shared", "Shared", "-audio-quests-shared" }, { "gossip", "Gossip", "-audio-gossip" } }
local PACK_PAGES = {
    places = { deDE = "spoken-german-audio-places", esES = "spoken-spanish-eu-audio-places", esMX = "spoken-spanish-al-audio-places",
        frFR = "spoken-french-audio-places", koKR = "spoken-korean-audio-places", ptBR = "spoken-portuguese-audio-places",
        ruRU = "spoken-russian-audio-places", zhCN = "spoken-chinese-simplified-audio-places", zhTW = "spoken-chinese-traditional-audio-places" },
    readables = { deDE = "spoken-german-audio-readables", esES = "spoken-spanish-eu-audio-readables", esMX = "spoken-spanish-al-audio-readables",
        frFR = "spoken-french-audio-readables", koKR = "spoken-korean-audio-readables", ptBR = "spoken-portuguese-audio-readables",
        ruRU = "spoken-russian-audio-readables", zhCN = "spoken-chinese-simplified-audio-readables", zhTW = "spoken-chinese-traditional-audio-readables" },
    bosses = { deDE = "spoken-german-audio-bosses", esES = "spoken-spanish-eu-audio-bosses", esMX = "spoken-spanish-al-audio-bosses",
        frFR = "spoken-french-audio-bosses", koKR = "spoken-korean-audio-bosses", ptBR = "spoken-portuguese-audio-bosses",
        ruRU = "spoken-russian-audio-bosses", zhCN = "spoken-chinese-simplified-audio-bosses", zhTW = "spoken-chinese-traditional-audio-bosses" },
}

--- The voice pack `module` ("quests", "places", "readables" or "bosses") has in `lang`, English's aside: the folder
--- it installs as and the address to get it, or nil where that language has none.
function Spoken:VoicePack(module, lang)
    if module == "quests" then
        local packs = self:QuestsVoicePacks(lang)
        if not packs then return nil end
        return packs[3].folder, packs[3].url
    end
    local page = PACK_PAGES[module] and PACK_PAGES[module][lang]
    if page then return PACK_FOLDERS[module] .. "_" .. lang, CURSEFORGE .. page end
    return nil
end

--- The four quests packs a language but English has, or nil where it has none: for each, `side`
--- ("alliance", "horde", "shared" or "gossip"), the folder it installs as and the address to get it.
function Spoken:QuestsVoicePacks(lang)
    local slug = QUESTS_SLUGS[lang]
    if not slug then return nil end
    local packs = {}
    for i, side in ipairs(QUESTS_SIDES) do
        packs[i] = { side = side[1], folder = PACK_FOLDERS.quests .. side[2] .. "_" .. lang, url = CURSEFORGE .. slug .. side[3] }
    end
    return packs
end

-- Zone icons by uiMapID, copied into Textures/Zones so every client has them. A city has an icon
-- drawn for it; a map not listed takes its parent's.
local ZONE_ART = [[Interface\AddOns\Spoken\Textures\Zones\]]
local ZONE_ICONS = {
    [947] = "Azeroth", [1414] = "Kalimdor", [1415] = "EasternKingdoms",
    -- Retail's ids for the two.
    [12] = "Kalimdor", [13] = "EasternKingdoms",
    [1411] = "Durotar", [1412] = "Mulgore", [1413] = "Barrens", [1416] = "AlteracMountains",
    [1417] = "ArathiHighlands", [1418] = "Badlands", [1419] = "BlastedLands", [1420] = "TirisfalGlades",
    [1421] = "Silverpine", [1422] = "WesternPlaguelands", [1423] = "EasternPlaguelands",
    [1424] = "HillsbradFoothills", [1425] = "Hinterlands", [1426] = "DunMorogh", [1427] = "SearingGorge",
    [1428] = "BurningSteppes", [1429] = "ElwynnForest", [1430] = "DeadwindPass", [1431] = "Duskwood",
    [1432] = "LochModan", [1433] = "RedridgeMountains", [1434] = "Stranglethorn", [1435] = "SwampOfSorrows",
    [1436] = "Westfall", [1437] = "Wetlands", [1439] = "Darkshore", [1440] = "Ashenvale",
    [1441] = "ThousandNeedles", [1442] = "Stonetalon", [1443] = "Desolace", [1444] = "Feralas",
    [1445] = "DustwallowMarsh", [1446] = "Tanaris", [1447] = "Azshara", [1448] = "Felwood",
    [1449] = "UngoroCrater", [1451] = "Silithus", [1452] = "Winterspring", [1438] = "Teldrassil",
    [2482] = "MountHyjal",
    [1450] = "Moonglade", [1459] = "AlteracValley", [1460] = "WarsongGulch", [1461] = "ArathiBasin",
    [1453] = "Stormwind", [1454] = "Orgrimmar", [1455] = "Ironforge", [1456] = "ThunderBluff",
    [1457] = "Darnassus", [1458] = "Undercity",
    -- Forever's own zones, drawn for Spoken.
    [2521] = "ZephrasIsle", [2524] = "DarkspearIslands", [2548] = "Riverglades", [2652] = "Shendralas",
}
-- Trims the icons' bevelled border, as the game does in a round frame. The globe needs none.
local ICON_CROP = { 0.08, 0.92, 0.08, 0.92 }
local WHOLE = { 0, 1, 0, 1 }
Spoken.ZONE_ICONS = ZONE_ICONS

--- The icon for `mapID` or its nearest ancestor that has one, with its crop.
function Spoken:ZoneIcon(mapID)
    local depth = 0
    while mapID and depth < 6 do
        local icon = ZONE_ICONS[mapID]
        if icon then return ZONE_ART .. icon, icon == "Azeroth" and WHOLE or ICON_CROP end
        local info = C_Map and C_Map.GetMapInfo and C_Map.GetMapInfo(mapID)
        mapID = info and info.parentMapID
        depth = depth + 1
    end
    return nil
end

-- A dungeon's or a raid's badge on every tab of the Compendium, by instance map: its Dungeon Finder
-- icon from the retail game, copied into Textures/Dungeons so every client has it. Where the Finder
-- has none (the Hall of Thanes, Forever's own), the zone's icon, or one drawn for it (Dalaran).
local DUNGEON_ART = [[Interface\AddOns\Spoken\Textures\Dungeons\]]
local DUNGEON_ICONS = {
    [33] = "ShadowfangKeep", [34] = "StormwindStockades", [36] = "Deadmines", [43] = "WailingCaverns",
    [47] = "RazorfenKraul", [48] = "BlackfathomDeeps", [70] = "Uldaman", [90] = "Gnomeregan",
    [109] = "SunkenTemple", [129] = "RazorfenDowns", [189] = "ScarletMonastery", [209] = "ZulFarak",
    [229] = "BlackrockSpire", [230] = "BlackrockDepths", [249] = "OnyxiaEncounter", [289] = "Scholomance",
    [309] = "ZulGurub", [329] = "Stratholme", [349] = "Maraudon", [389] = "RagefireChasm",
    [409] = "MoltenCore", [429] = "DireMaul", [469] = "BlackwingLair", [509] = "AQRuins",
    [531] = "AQTemple", [533] = "Naxxramas", [2959] = "Dalaran", [2999] = "RuinsOfLordaeron",
    [3065] = "HallOfThanes",
    -- Forever's own, which the Finder has no icon for: the zone's.
    [2784] = "DemonFallCanyon", [2856] = "ScarletEnclave", [2875] = "KarazhanCrypts", [2998] = "ExcavationSite",
}
local DUNGEON_ICON_FALLBACK = [[Interface\Icons\INV_Misc_QuestionMark]]

--- The icon for the dungeon or raid whose instance map is `map`, with its crop.
function Spoken:DungeonIcon(map)
    local icon = DUNGEON_ICONS[map]
    return icon and (DUNGEON_ART .. icon) or DUNGEON_ICON_FALLBACK, ICON_CROP
end

-- C_Container where the client has it, else the old bag functions.
local function BagSlots(bag)
    if C_Container and C_Container.GetContainerNumSlots then return C_Container.GetContainerNumSlots(bag) or 0 end
    return GetContainerNumSlots and GetContainerNumSlots(bag) or 0
end
local function SlotItem(bag, slot)
    if C_Container and C_Container.GetContainerItemInfo then
        local info = C_Container.GetContainerItemInfo(bag, slot)
        if info then return info.iconFileID, info.hyperlink end
        return nil
    end
    if GetContainerItemInfo then
        local texture, _, _, _, _, _, link = GetContainerItemInfo(bag, slot)
        return texture, link
    end
end
local function SlotQuest(bag, slot)
    if C_Container and C_Container.GetContainerItemQuestInfo then
        local info = C_Container.GetContainerItemQuestInfo(bag, slot)
        return info and info.questID
    end
    if GetContainerItemQuestInfo then
        local _, questID = GetContainerItemQuestInfo(bag, slot)
        return questID
    end
end
local function BagIcon(test)
    for bag = 0, NUM_BAG_SLOTS or 4 do
        for slot = 1, BagSlots(bag) do
            if test(bag, slot) then
                local icon = SlotItem(bag, slot)
                if icon then return icon, ICON_CROP end
            end
        end
    end
    return nil
end

--- The icon of the bag item that starts `questID`, with its crop.
function Spoken:QuestItemIcon(questID)
    if not questID then return nil end
    return BagIcon(function(bag, slot) return SlotQuest(bag, slot) == questID end)
end

--- The icon of item `itemID`, with its crop. The item may no longer be in the player's bags.
function Spoken:ItemIcon(itemID)
    if not itemID then return nil end
    local getInfo = (C_Item and C_Item.GetItemInfoInstant) or GetItemInfoInstant
    local icon = getInfo and select(5, getInfo(itemID))
    if icon then return icon, ICON_CROP end
end

--- The id and name of the bag item that starts `questID`, read from its link: an item's GUID
--- carries no item id, so the bags are the only place a quest panel's item can be named.
function Spoken:QuestItem(questID)
    if not questID then return nil end
    for bag = 0, NUM_BAG_SLOTS or 4 do
        for slot = 1, BagSlots(bag) do
            if SlotQuest(bag, slot) == questID then
                local _, link = SlotItem(bag, slot)
                local id = link and tonumber(string.match(link, "item:(%d+)"))
                if id then return id, string.match(link, "%[(.-)%]") end
            end
        end
    end
    return nil
end

--- The icon of the bag item named `name`, with its crop.
function Spoken:BagItemIcon(name)
    if not name or name == "" then return nil end
    local bracketed = "[" .. name .. "]"
    return BagIcon(function(bag, slot)
        local _, link = SlotItem(bag, slot)
        return link ~= nil and string.find(link, bracketed, 1, true) ~= nil
    end)
end

--- The voice language and the fallback the player chose for every module, as stored: "auto"
--- or a language code, and a language code or "none". Either is nil while the player has not
--- chosen it here, and the module then keeps its own.
function Spoken:GetLanguageChoice()
    local language = Addon.db and Addon.db.profile.Language
    if not language then return nil, nil end
    return language.Voice, language.Fallback
end

-- GetVoiceOrder's answer, asked for every line played, and the stored list it was read from: kept
-- until that list or the profile changes (Addon:ForgetVoiceOrder).
local voiceOrder

--- Drop GetVoiceOrder's kept answer, for whatever writes the player's voices or swaps the profile.
function Addon:ForgetVoiceOrder()
    voiceOrder = nil
end

--- The voices the player hears every module in, most wanted first: voice codes ("deDE",
--- "deDE_stimmen"), "auto" resolved to the client's language and a voice listed twice once. A line
--- plays in the first voice whose pack has it, and past the last stays silent. Nil while the player
--- has set no list, and each module then keeps its own two settings. One table, kept between
--- calls: read it, never change it.
function Spoken:GetVoiceOrder()
    local language = Addon.db and Addon.db.profile.Language
    local stored = language and language.Voices
    if voiceOrder and voiceOrder.stored == stored then return voiceOrder.list end
    local list
    if type(stored) == "table" then
        local seen = {}
        list = {}
        for _, code in ipairs(stored) do
            if code == "auto" then code = Languages:Client() end
            if Languages:IsVoice(code) and not seen[code] then
                seen[code] = true
                table.insert(list, code)
            end
        end
        if #list == 0 then list = nil end
    end
    voiceOrder = { stored = stored, list = list }
    return list
end

--- The voices a module plays in: the player's list (GetVoiceOrder) once set, else the module's own
--- `voice` and `fallback` (nil for Stay Silent), each a plain voice, the fallback only where it is
--- another. Read it, never change it.
function Spoken:VoiceOrder(voice, fallback)
    local shared = self:GetVoiceOrder()
    if shared then return shared end
    if fallback and fallback ~= voice then return { voice, fallback } end
    return { voice }
end

--- Store the player's voices: an array of "auto" or voice codes, at least one, none twice. False,
--- and nothing stored, for any other. The old voice language and fallback follow the first two
--- entries' languages ("none" with one entry), so a Spoken from before the list still hears the
--- same languages, from their plain packs, rather than a code it cannot read.
function Spoken:SetVoiceOrder(list)
    local language = Addon.db and Addon.db.profile.Language
    if not language or type(list) ~= "table" or #list == 0 then return false end
    local copy, seen = {}, {}
    for i, code in ipairs(list) do
        if (code ~= "auto" and not Languages:IsVoice(code)) or seen[code] then return false end
        seen[code] = true
        copy[i] = code
    end
    language.Voices = copy
    Addon:ForgetVoiceOrder()
    language.Voice = copy[1] == "auto" and "auto" or (Languages:SplitVoice(copy[1]))
    if copy[2] == nil then
        language.Fallback = "none"
    elseif copy[2] == "auto" then
        language.Fallback = Languages:Client()
    else
        language.Fallback = (Languages:SplitVoice(copy[2]))
    end
    Options:UpdateRows()
    return true
end

--- Spoken's words in the player's language, for what every module's settings page shares and
--- names the same way: MODULE_SWITCH, MODULE_WHEN, PART_VOICE, MODULE_TEST_LINE, TEST_LINE_TEXT, MODULE_HISTORY,
--- MODULE_DOWNLOAD, MODULE_INSTALLED, MODULE_NOT_LOADED, MODULE_NO_PACK, MODULE_RESET,
--- REASON_PART_OFF, OPT_RESET_ALL_TIP and CANCEL. Read, never written.
function Spoken:Words()
    return L
end

--- A language's name as the lists show it, the same in every module: its own, or in English where
--- this client's font cannot draw it.
function Spoken:LanguageName(code)
    return Options:LanguageName(code)
end

--- A language's name for a menu entry that is drawn in `Spoken:LanguageFace(code)`: its own where
--- only the pack's font can draw it. Anywhere else, `Spoken:LanguageName`.
function Spoken:MenuLanguageName(code)
    return Options:MenuLanguageName(code)
end

--- The font a menu draws the language `code`'s name in, where the settings' font cannot draw it but
--- the language's pack's can; else nil, and the menu keeps the game's own.
function Spoken:LanguageFace(code)
    return Options:LanguageFace(code)
end

--- The language `code` as a table (`code`, `name`, `native`, `font`, `client`, `lore`, `folders`,
--- `texts`: the folders of its voice packs and of its text packs),
--- or nil where it is neither one a client runs in nor one an installed pack declares.
function Spoken:Language(code)
    return Languages:Get(code)
end

--- The languages a game client runs in, in the order the lists show them, as the registry keeps
--- them: `code`, `name`, `native`, `script` and for some `sample`. Read, never written.
function Spoken:BuiltinLanguages()
    return Languages.BUILTIN
end

--- The languages an installed pack declares, the client's own first, the rest by code.
function Spoken:InstalledLanguages()
    return Languages:Installed()
end

--- The languages a list of packs names: the built-in ones, installed or not, then every other an
--- installed pack declares.
function Spoken:KnownLanguages()
    return Languages:Known()
end

--- For a pack that cannot say so in its .toc: declare the language `code` for the addon `folder`.
--- `meta` is `{ name, native, font, lore }`, `font` a full path.
function Spoken:DeclareLanguage(code, folder, meta)
    -- The .toc first: a folder declared here before the scan reads it would lose its team.
    Languages:Get(code)
    Languages:Declare(code, folder, meta)
end

--- The voice the installed pack `folder` is in, for its language `lang`: "deDE" for a language's
--- plain pack, "deDE_stimmen" for the stimmen team's. A folder no .toc declared is `lang`'s.
function Spoken:VoiceOf(folder, lang)
    return Languages:VoiceOf(folder, lang)
end

--- A voice's name, in the game's font: its language's ("Deutsch"), and for a team's voice the team's
--- name after it ("Deutsch • Stimmen").
function Spoken:VoiceName(code)
    return Options:VoiceName(code)
end

--- A voice's language and team ("deDE", "stimmen"), the team nil for a plain voice. Nil, nil for a
--- value that is no voice.
function Spoken:SplitVoice(code)
    return Languages:SplitVoice(code)
end

--- Whether `value` is shaped like a language code, such as "deDE".
function Spoken:IsLanguageCode(value)
    return Languages:IsCode(value)
end

--- Whether a font draws the language `code`, as the lists test it before they name it natively:
--- the settings' font object, or the font file `path`.
function Spoken:LanguageDraws(code, path)
    return Options:LanguageDraws(code, path)
end

--- The language this session's interface is in: the Interface Language chosen on Spoken's page, a
--- built-in one or an interface pack's, else the client's. Fixed for the session.
function Spoken:InterfaceLanguage()
    return Interface:Language()
end

--- The built-in language whose locale files load: the Interface Language where a client runs in
--- it, else the client's, under a pack's strings.
function Spoken:InterfaceBase()
    return Interface:Base()
end

--- A module's locale file asks this as it loads: whether the built-in language whose files load is
--- one of these codes. `if not Spoken:InterfaceIn("esES", "esMX") then return end`.
function Spoken:InterfaceIn(...)
    return Interface:In(...)
end

--- Public. For an interface pack (docs/contributors/INTERFACE-PACKS.md): the strings of `module`
--- ("Spoken", "Quests", "Places", "Readables", "Bosses" or "Developer") in the language `code`,
--- keyed as the module's English. Kept only where `code` is the session's Interface Language;
--- returns whether they were.
---@param code string
---@param module string
---@param strings table<string, string>
---@return boolean kept
function Spoken:RegisterInterfaceStrings(code, module, strings)
    return Interface:Register(code, module, strings)
end

--- A module lays the strings packs registered for it over its own table, `strings`, as its locale
--- files finish.
function Spoken:ApplyInterfaceStrings(module, strings)
    Interface:Apply(module, strings)
end

--- The language the words are read in this session: the Text Language chosen on Spoken's page as it
--- was at load, else the client's. The second value is true where the player chose it; on Auto a
--- module keeps the order it always read its languages in, and where it is chosen, puts it first.
function Spoken:TextLanguage()
    return Texts:Reading()
end

--- Whether words in `code` are worth building at load: it is the language this session reads, or one
--- it may still turn out to read (OpenTextLanguages).
function Spoken:KeepsText(code)
    return Texts:Keeps(code)
end

--- On WoW Forever the character can be unknown until login, and its Text Language with it. Until then,
--- the codes it may be, a set to read only, and TextLanguage's answer can change. Nil once it is
--- settled, which is before a module's settings are bound again (BindModuleSettings).
function Spoken:OpenTextLanguages()
    return Texts:Open()
end

--- The Text Language as stored: a code, or nil for Auto.
function Spoken:TextLanguageChoice()
    return Texts:Choice()
end

--- Store the Text Language: a code, or nil for Auto. It takes effect on the next load. False where
--- `code` is not shaped like a language code.
function Spoken:SetTextLanguage(code)
    local ok = Texts:SetChoice(code)
    if ok then Options:UpdateRows() end
    return ok
end

--- Public. For a text pack (docs/contributors/TEXT-PACKS.md): the words of `section` ("quests",
--- "readables", "bosses" or "places") in the language `code`. Kept only where `code` is the Text
--- Language; returns whether they were. `shipped` is for Spoken's own modules: their words are
--- read where no pack has any.
---@param code string
---@param section string
---@param data table
---@param shipped? boolean
---@return boolean kept
function Spoken:RegisterText(code, section, data, shipped)
    return Texts:Register(code, section, data, shipped)
end

--- Public. Take a content pack's tables for `section` ("dungeons", "bosses", "readables",
--- "places" or "quests"), merged by id over Spoken's own and every other pack's. Returns whether any
--- of them was taken; never raises, so a pack never breaks a login
--- (docs/contributors/CONTENT-PACKS.md).
---@param section string
---@param data table
---@return boolean taken
function Spoken:RegisterContent(section, data)
    return Content:Register(section, data)
end

--- A content pack's `kind` of `section`, every pack's merged, or nil.
function Spoken:ContentIn(section, kind)
    return Content:Get(section, kind)
end

--- False on Retail, where the modules' own data is Classic's.
function Spoken:HasBuiltinContent()
    return Content:HasBuiltin()
end

--- Empty a module's own data tables on Retail, and return whether it did. Call it once the data files
--- have run and before ApplyContent.
function Spoken:DropBuiltinContent(...)
    return Content:DropBuiltin(...)
end

--- Lay every content pack's `section` over a module's own tables (`tables` keyed by kind), once its
--- data files have run. Voice packs' content arrives later too; `onAdded()` is then called for the
--- module to rebuild what it built from its tables.
function Spoken:ApplyContent(section, tables, onAdded)
    Content:Apply(section, tables, onAdded)
end

--- The voice pack that added `id`, or something under it, to `section`'s `kind`, or nil where the
--- id is the module's own or a content pack's.
function Spoken:ContentOrigin(section, kind, id)
    return Content:Origin(section, kind, id)
end

--- A text pack's words in `code`, else those Spoken ships, under `section`, `kind` and each key in
--- turn, or nil: Spoken:TextIn("plPL", "readables", "pages", 1234). The second value says whether
--- they are Spoken's own, which a module puts after what the client showed.
function Spoken:TextIn(code, section, kind, ...)
    return Texts:Get(code, section, kind, ...)
end

--- A section's tables from the text packs in `code`, whole, or nil.
function Spoken:TextSection(code, section)
    return Texts:Section(code, section)
end

--- The font file to write `code` in where a page uses `fontObject`, or nil where none draws it.
--- `cache` is a table of the caller's to keep the answers in.
function Spoken:FontForLanguage(fontObject, code, cache)
    return Texts:FontFor(fontObject, code, cache)
end

--- The font a clip's words in `code` are drawn in (`present.font`), or nil where the player's own
--- draws them. `cache` as for FontForLanguage.
function Spoken:ClipFont(code, cache)
    return Texts:ClipFont(code, cache)
end

--- Whether this client's fonts can draw `code`. `cache` as for FontForLanguage.
function Spoken:CanRenderLanguage(code, cache)
    return Texts:CanRender(code, cache)
end

--- The voice language as it plays: the one chosen on Spoken's page, "auto" being the client's.
function Spoken:VoiceLanguage()
    local voice = self:GetLanguageChoice()
    if voice == nil or voice == "auto" then return Languages:Client() end
    return voice
end

--- Whether `module` has a pack in `voice` to be heard from: for a language's plain voice one to get
--- (VoicePack) or English's own, for a team's one installed.
local function HasPack(self, module, voice)
    local lang, team = Languages:SplitVoice(voice)
    if not team then return lang == "enUS" or self:VoicePack(module, lang) ~= nil end
    local own = Languages:Voice(voice)
    local prefix = "^" .. (PACK_FOLDERS[module] or "")
    for _, folder in ipairs(own and own.folders or {}) do
        if folder:find(prefix) then return true end
    end
    return false
end

--- What a module's page says under its voice packs when nothing can be heard: no pack in the voice
--- language exists for `module` ("quests", "places", "readables" or "bosses"), and If a Voice Is Missing is Stay
--- Silent. Nil otherwise.
function Spoken:SilentNote(module)
    local order = self:GetVoiceOrder()
    if order then
        for _, voice in ipairs(order) do
            if HasPack(self, module, voice) then return nil end
        end
        return format(L.MODULE_NO_VOICE_FMT, Options:VoiceName(order[1]))
    end
    local voice = self:VoiceLanguage()
    local _, fallback = self:GetLanguageChoice()
    if voice == "enUS" or fallback ~= "none" or self:VoicePack(module, voice) then return nil end
    return format(L.MODULE_NO_VOICE_FMT, Options:LanguageName(voice))
end

function Spoken:SetPartOn(key, on)
    Sources:SetTurnedOff(key, not on)
    -- Home lists the same switch.
    Options:UpdateRows()
end

--- Where a feature addon keeps its settings: a table inside Spoken's profile, so one profile holds
--- them all. See Addon:BindModuleSettings. Returns false where Spoken has no profile yet, and the
--- addon goes on with the table it keeps itself.
function Spoken:BindModuleSettings(name, legacy, bind, skip)
    return Addon:BindModuleSettings(name, legacy, bind, skip)
end

--- The profile chosen for new characters, when Spoken started this character on it at this login;
--- else nil. A feature addon passes it as its own AceDB default profile, so both start on it.
function Spoken:NewCharacterStartProfile()
    return Addon.newCharacterProfile
end

--- AceDB-3.0's New for a feature addon's settings, keeping the character under its full name
--- where the client did not know it yet as AceDB loaded. Same arguments, same database.
function Spoken:NewSettingsDB(name, defaults, defaultProfile)
    return (Addon:NewSettingsDB(name, defaults, defaultProfile))
end

--- Whether Spoken's page and minimap menu open Azeroth's Compendium and hold its Unlock switches,
--- so the parts leave theirs off their own pages.
function Spoken:ShowsCompendium()
    return true
end

--- The Text Size of the words of stories, books and quests in Azeroth's Compendium and beside the
--- map, from the Compendium section of Spoken's page. Until the player sets it there, the size
--- they set on the Places page, where it was before; 12 with neither.
function Spoken:CompendiumFontSize()
    local size = Addon.db and Addon.db.profile.CompendiumFontSize
    if size == nil and type(SpokenPlacesSettings) == "table" then size = SpokenPlacesSettings.fontSize end
    return tonumber(size) or 12
end

--- Set the Compendium's Text Size, and tell the parts that draw its words.
function Spoken:SetCompendiumFontSize(size)
    if not Addon.db then return end
    Addon.db.profile.CompendiumFontSize = size
    Callbacks:Fire("COMPENDIUM_FONT_CHANGED")
end

--- Menu entries for the one minimap button. entry = { id, text, icon, order, onClick,
--- tooltip, visible }.
Spoken.Minimap = {}
function Spoken.Minimap:AddEntry(sourceKey, entry)
    Minimap:AddEntry(sourceKey, entry)
end
function Spoken.Minimap:RemoveEntry(sourceKey, id)
    Minimap:RemoveEntry(sourceKey, id)
end

--------------------------------------------------------------------------------
-- The queue, player-wide. Source-scoped operations live on the source.
--------------------------------------------------------------------------------

--- The head: speaking, paused, or held by a gate. Queue rows read this.
function Spoken:GetCurrent()
    return SoundQueue:GetCurrentSound()
end

--- Public. The line speaking or paused, or nil. A line held at the head of the queue, waiting on a
--- gate such as combat, makes no sound and is not returned: offering Pause over silence lies.
--- The clip is Spoken's own, the same table the callbacks pass: read it, never change it.
---@return SpokenClip? clip
function Spoken:GetNowPlaying()
    return SoundQueue:GetNowPlaying()
end

--- Public. Whether Previous has a line to go back to.
---@return boolean
function Spoken:CanPrevious()
    return SoundQueue:CanPrevious()
end

--- Public. The lines queued, head first, in a new table: changing it changes nothing. Each clip
--- is Spoken's own, the same table the callbacks pass: read it, never change it.
function Spoken:GetQueue()
    return SoundQueue:GetQueue()
end

--- Public. How many lines are queued, the one at the head included.
---@return integer
function Spoken:GetQueueSize()
    return SoundQueue:GetQueueSize()
end

--- Public. How many lines wait behind the one at the head.
---@return integer
function Spoken:GetWaitingCount()
    return SoundQueue:GetWaitingCount()
end

--- Public. Whether a line is speaking now; with `clip`, whether that one is.
---@param clip? SpokenClip
---@return boolean
function Spoken:IsPlaying(clip)
    return SoundQueue:IsPlaying(clip)
end

--- Public. Whether the player paused the queue. It stays paused across a reload.
---@return boolean
function Spoken:IsPaused()
    return SoundQueue:IsPaused()
end

function Spoken:IsMuted()
    return SoundQueue:IsMuted()
end

--- A Play button's state for `clip` (nil when not queued): "play", "stop", "replay", "queue" or
--- "queued".
function Spoken:PlayState(clip)
    return SoundQueue:PlayState(clip)
end

--- Public. Why `clip` waits at the head without speaking, in the player's words (in combat, say), or
--- nil where nothing holds it.
---@param clip SpokenClip
---@return string?
function Spoken:GetHeldReason(clip)
    if type(clip) ~= "table" then return nil end
    return (SoundQueue:GetHeldReason(clip))
end

--- Public. Pause the queue. The client has no seek, so the line stops and Resume replays it
--- from its start, or from its sentence where the line is kept as pieces. Returns false where it
--- was already paused, or where nothing is queued.
---@return boolean
function Spoken:Pause()
    return SoundQueue:PauseQueue()
end

--- Public. A queued `clip`'s sentences, in order, as { start, finish } shares of the line on the
--- scale of GetCaption's progress; nil where its pack does not keep it as sentences.
---@param clip SpokenClip
---@return table[]?
function Spoken:GetSentences(clip)
    if type(clip) ~= "table" then return nil end
    return SoundQueue:Sentences(clip)
end

--- Public. Pause `clip` once its sentence `index` has been spoken, so Resume plays on from the
--- next. One hold per line, used once; nil takes it off. False where the line has no sentences,
--- `index` is its last or not one of them, or the voice is already past it.
---@param clip SpokenClip
---@param index integer?
---@return boolean
function Spoken:HoldAfter(clip, index)
    if type(clip) ~= "table" then return false end
    return SoundQueue:HoldAfter(clip, index)
end

--- Public. Play `clip`, the line speaking or paused, from its sentence `index`. False where the
--- line has no sentences, `index` is not one of them, or `clip` is not the line at the head or a
--- gate holds it.
---@param clip SpokenClip
---@param index integer
---@return boolean
function Spoken:PlayFromSentence(clip, index)
    if type(clip) ~= "table" then return false end
    return SoundQueue:PlayFrom(clip, index)
end

--- Public. Resume a paused queue. Returns false where it was not paused.
---@return boolean
function Spoken:Resume()
    return SoundQueue:ResumeQueue()
end

--- Stop, or Replay a stopped line from its start, as the Stop or Replay button does. A line paused
--- at a sentence plays on from it.
function Spoken:TogglePause()
    if SoundQueue:HaltedBy() == "pause" then
        return SoundQueue:ResumeQueue()
    end
    return SoundQueue:ToggleStopQueue()
end

function Spoken:Mute()
    return SoundQueue:SetMuted(true)
end

function Spoken:Unmute()
    return SoundQueue:SetMuted(false)
end

function Spoken:ToggleMute()
    return SoundQueue:ToggleMuted()
end

--- The player's round button, the same one its subtitle shows, for a feature addon's own
--- window: `kind` "play" (Play's glyph; `button:SetPlaying(on)` shows Stop while a line
--- speaks), "previous" (Previous's glyph; a click replays from the short history), "skip"
--- (Skip's glyph; a click skips the line speaking, so it needs no OnClick),
--- "report" (the bug), or "icon" (the texture `icon`, cut round). Anchor it and give it OnClick
--- yourself. Play, Previous and Skip grey out while disabled.
function Spoken:CreateRoundButton(parent, kind, name, icon)
    return Actions.NewRound(parent, kind, name, icon)
end

--- A button at the top of Playback History that opens a module's settings page. Call it before the
--- window is first opened.
function Spoken:SetHistoryLink(label, onClick)
    History.link = { label = label, onClick = onClick }
end

--- Redraw Playback History if it is open: for a module whose `present.historyActions` labels changed.
function Spoken:RefreshHistory()
    History:Refresh()
end

--- `button`, a Button the caller made, dressed as a square Play button with the game's checkbox for
--- its border (`button:SetState(state)`, a state of `Spoken:PlayState`, `button:MatchBox(checkbox)`): the quest log's rows.
function Spoken:DressBoxButton(button)
    return Actions.BoxPlay(button)
end

--- Public. End the line at the head, speaking or held, and go on to the next. Returns whether a
--- line was skipped: false too for a line the client gave no handle to stop, which plays on.
---@return boolean
function Spoken:Skip()
    return SoundQueue:Skip()
end

--- Public. Take `clip` out of the queue, as the player does from the queue menu. A line speaking
--- stops and the next plays. False where `clip` is not queued, and for a line speaking that the
--- client gave no handle to stop, which plays on.
---@param clip SpokenClip
---@return boolean
function Spoken:Remove(clip)
    if type(clip) ~= "table" then return false end
    return SoundQueue:RemoveSoundFromQueue(clip)
end

--- Public. Replay the line before the current one, or the most recent line after the queue drained.
--- Returns whether there was one.
---@return boolean
function Spoken:Previous()
    return SoundQueue:Previous()
end

--- Public. Stop and clear every line of every source, and unpause. A line speaking that the
--- client gave no handle to stop stays at the head and plays to its end.
function Spoken:StopAll()
    SoundQueue:RemoveAllSoundsFromQueue()
end

--- Switch a channel off on a source's behalf, e.g. Dialog while a quest line speaks.
--- Unlike a channel the user disabled, clips on it are still admitted, and the mute is
--- lifted before one plays. A channel the user already has off is left alone: nothing is
--- held, so nothing switches it back on.
function Spoken:MuteChannel(channel, muted)
    SoundUtils:MuteChannel(channel, muted)
end

--- The source is about to queue a line: silence the game's NPC dialogue now rather than
--- when the line starts, so an NPC's greeting is never heard instead of being cut short.
--- Honours the player's "mute game dialogue" setting, and lifts itself if nothing comes.
---@return boolean? muted whether the dialogue was muted now; additive, guard on the field
function Spoken:MuteGameDialogueAhead(source)
    -- Where Read in Battlegrounds keeps Spoken quiet no line follows, so the greeting is left alone.
    if not Addon:ReadsHere() then
        return false
    end
    return SoundQueue:MuteGameDialogueAhead(source:GetChannel())
end

--- The read that MuteGameDialogueAhead was taken for found no line: the game's dialogue comes
--- back at once, unless a line is speaking.
function Spoken:EndMuteGameDialogueAhead()
    SoundQueue:EndMuteGameDialogueAhead()
end

--- Whether the mute MuteGameDialogueAhead took still holds for a line to come: false once its
--- deadline passed or a read gave the game's dialogue back.
---@return boolean
function Spoken:IsMutingGameDialogueAhead()
    return SoundQueue:IsMutingGameDialogueAhead()
end

--- Public. Holds a queued line while `fn(clip)` returns a reason, a string in the player's language
--- that GetHeldReason gives; nil lets it play. Applies to every source. Asked about every queued
--- line, as often as the queue moves and the windows redraw, so keep it cheap. A line it does not
--- hold plays ahead of one it holds; a line already speaking normally plays on. A gate stays for
--- the session. Any other true value reads as "waiting", and a gate that raises holds nothing.
--- With `true` as a second value, for a wait of seconds, the windows show dots and give the reason
--- in a tooltip.
function Spoken:AddGate(fn)
    Require(type(fn) == "function", "AddGate needs a function")
    SoundQueue:AddGate(fn)
end

--- Public. Ask your gate, the function you gave AddGate, again after it changed its mind. Gates are
--- otherwise asked only before a line starts, so the line speaking talks on through a gate that
--- closes. A line speaking that it now holds stops and waits at the head while one no gate holds
--- plays; a line it let go plays if nothing is speaking and the player has not paused. Other gates
--- are not asked about the line speaking. Returns whether a speaking line was stopped; false for
--- anything but a function.
---@param gate fun(clip: SpokenClip): string?
---@return boolean
function Spoken:Recheck(gate)
    if type(gate) ~= "function" then return false end
    return SoundQueue:Recheck(gate)
end

--------------------------------------------------------------------------------
-- Stories: a dungeon's, a boss's or a quest's, for another addon's Play button
--------------------------------------------------------------------------------
--
-- Keyed by the game's own ids, so a caller needs none of the modules' keys:
--   "instance"  an instance map id (GetInstanceInfo's 8th value), told by Spoken_Places
--   "boss"      an encounter id (ENCOUNTER_START's first argument), told by Spoken_Bosses; a fight
--               of two bosses plays the first with a story
--   "quest"     a quest id, told by Spoken_Quests: the first part a pack voices of its offer, its
--               progress and, once it is handed in, its hand-in
-- Only a voiced story counts, with its module on and the story not locked for this character.
-- No event covers every change to HasStory: ask it as a button shows and on AUDIO_CHANGED and
-- PART_SWITCHED, and a quest's on QUEST_ACCEPTED, QUEST_REMOVED and QUEST_TURNED_IN. Bosses meets a
-- boss in its own ENCOUNTER_START handler, which may run after the caller's, so ask a frame later.
-- A kind with no teller, because its module is missing, answers false to all four.
-- Additive: guard on the field, `if Spoken.PlayStory then`.

local storyTellers = {}

-- Spoken Readables, once registered. Without it the book calls answer nil, 0 or false.
local bookReader

--- Who reads books: Spoken Readables. `reader.Page()` gives the page on the game's book window
--- ({ book, page, pages, title, pageId } or nil), `reader.Reading(book)` whether a page of `book`
--- is queued or speaking, `reader.ReadFrom(book, page)` reads from that page on and returns how
--- many pages are queued, `reader.Stop(book)` stops one book or every one, and
--- `reader.HideButtons(hidden)` hides its buttons on the game's book window, and `reader.Find(title,
--- firstPage)` gives the id of the book of that title.
function Spoken:RegisterBookReader(reader)
    Require(type(reader) == "table" and type(reader.Page) == "function" and type(reader.Reading) == "function"
        and type(reader.ReadFrom) == "function" and type(reader.Stop) == "function"
        and type(reader.HideButtons) == "function" and type(reader.Find) == "function",
        "RegisterBookReader needs Page, Reading, ReadFrom, Stop, HideButtons and Find")
    bookReader = reader
end

-- A minted book's id is a string (`n{uuid}`), every other book's a number.
local function IsBookId(book)
    return type(book) == "number" or type(book) == "string"
end

--- Public. The page on the game's book window, if Spoken has it: { book = id, page = n, pages = n,
--- title = string, reading = boolean (a page of this book is queued or speaking) }. A new table each
--- call. Nil with no book open, a page Spoken does not know, or without Spoken Readables.
---@return table?
function Spoken:GetBookPage()
    if not bookReader then return nil end
    local page = bookReader.Page()
    if type(page) ~= "table" or not page.book then return nil end
    return { book = page.book, page = page.page, pages = page.pages, title = page.title,
        reading = bookReader.Reading(page.book) and true or false }
end

--- Public. Read `book` from its page number `page` on, what was queued of it before taken out, as
--- the book's Play button does from that page. `book` defaults to the one on the game's book
--- window. Returns how many pages are queued, 0 where nothing can be read.
---@param page number
---@param book (number|string)?
---@return number
function Spoken:ReadBookFrom(page, book)
    if not bookReader or type(page) ~= "number" then return 0 end
    if book == nil then
        local open = bookReader.Page()
        book = open and open.book
    end
    if not IsBookId(book) then return 0 end
    return tonumber(bookReader.ReadFrom(book, page)) or 0
end

--- Public. The book Spoken knows by `title`, as the game's book window shows it in the player's
--- language, for a book an addon keeps by its title and words (a library): its id for
--- ReadBookFrom, StopBook and IsReadingBook, or nil where Spoken has no such book. Where several
--- books share the title, `firstPage` (its first page's text as the book window showed it) picks
--- the one with that page.
---@param title string
---@param firstPage string?
---@return (number|string)?
function Spoken:FindBook(title, firstPage)
    if not bookReader or type(title) ~= "string" or title == "" then return nil end
    return bookReader.Find(title, type(firstPage) == "string" and firstPage or nil)
end

--- Public. Whether a page of `book` is queued or speaking.
---@param book number|string
---@return boolean
function Spoken:IsReadingBook(book)
    if not bookReader or not IsBookId(book) then return false end
    return bookReader.Reading(book) and true or false
end

--- Public. Take `book`'s pages out of the queue, or every book's with nil, and nothing else: a
--- quest line queued too stays.
---@param book (number|string)?
function Spoken:StopBook(book)
    if bookReader and (book == nil or IsBookId(book)) then bookReader.Stop(book) end
end

--- Public. Hide Spoken's buttons on the game's book window (Play, Open in the Compendium) while
--- your own window covers it, or give them back with false. They come back when the book window
--- closes, so hide them again each time a book opens.
---@param hidden boolean
function Spoken:SetBookButtonsHidden(hidden)
    if bookReader then bookReader.HideButtons(hidden and true or false) end
end

--- Who tells the stories of `kind`. `teller.source` is the module's source;
--- `teller.Keys(id)` lists the clip keys of the story `id`, a story per boss of an encounter; and
--- `teller.Clip(id, key)` builds the clip of one, or nil where it cannot be played now.
function Spoken:RegisterStoryTeller(kind, teller)
    Require(type(kind) == "string" and type(teller) == "table" and type(teller.source) == "table"
        and type(teller.Keys) == "function" and type(teller.Clip) == "function",
        "RegisterStoryTeller needs a kind and a teller with source, Keys and Clip")
    Put(storyTellers, "story teller", kind, teller)
end

-- The teller of `kind` and the clip keys of its story `id`, or nil.
local function Story(kind, id)
    -- Another addon passes whatever it has, and a teller's game calls throw on a wrong type.
    local teller = type(id) == "number" and storyTellers[kind]
    if teller then return teller, teller.Keys(id) end
end

-- The first clip of the story `id` that can be played now, or nil.
local function Playable(kind, id)
    local teller, keys = Story(kind, id)
    for _, key in ipairs(keys or {}) do
        local clip = teller.Clip(id, key)
        if clip then return teller, clip end
    end
end

local function Tells(teller, keys, clip)
    if not (clip and clip.source == teller.source) then return false end
    for _, key in ipairs(keys) do
        if clip.key == key then return true end
    end
    return false
end

--- Public. Whether the story `id` of `kind` ("instance", "boss" or "quest") can be played now.
---@param kind string
---@param id number
---@return boolean
function Spoken:HasStory(kind, id)
    return Playable(kind, id) ~= nil
end

--- Public. Plays the story as the Compendium's Play does: at once where nothing speaks, else behind
--- the line speaking. Returns whether it plays or waits.
---@param kind string
---@param id number
---@return boolean
function Spoken:PlayStory(kind, id)
    local teller, clip = Playable(kind, id)
    if not teller then return false end
    local story = { kind = kind, id = id }
    clip.story = story
    local playing = teller.source:PlayNow(clip) and true or false
    -- Already waiting, the line keeps its own clip: GetCaption reads the tag from that one.
    for _, queued in ipairs(SoundQueue:GetQueue()) do
        if Tells(teller, { clip.key }, queued) then queued.story = story end
    end
    return playing
end

--- Public. Whether the story is speaking: not waiting, held or paused.
---@param kind string
---@param id number
---@return boolean
function Spoken:IsPlayingStory(kind, id)
    local teller, keys = Story(kind, id)
    return teller ~= nil and not SoundQueue:IsPaused() and Tells(teller, keys, SoundQueue:GetNowPlaying())
end

--- Public. Stops the story, speaking or waiting, and leaves every other line alone. Returns whether
--- it was in the queue.
---@param kind string
---@param id number
---@return boolean
function Spoken:StopStory(kind, id)
    local teller, keys = Story(kind, id)
    local stopped = false
    for _, clip in ipairs(teller and SoundQueue:GetQueue() or {}) do
        if Tells(teller, keys, clip) and teller.source:Remove(clip) then stopped = true end
    end
    return stopped
end

-- Features a caller may ask Supports about. A name is added with the feature and never removed.
local FEATURES = {
    stories = true, captions = true, callbacks = true, log = true, narrators = true,
    ["text-packs"] = true, ["interface-packs"] = true, ["content-packs"] = true,
    ["content-quests"] = true, ["pack-content"] = true,
}

--- Public. Whether this Spoken has `feature`: a name from docs/spoken/API.md, or "story:<kind>"
--- for a kind of story whose module is installed and has registered ("story:boss"). False for
--- anything else.
---@param feature string
---@return boolean
function Spoken:Supports(feature)
    if type(feature) ~= "string" then return false end
    local kind = feature:match("^story:(.+)$")
    if kind then return storyTellers[kind] ~= nil end
    return FEATURES[feature] == true
end

--- False in a battleground or arena with Read in Battlegrounds off, where a source's Enqueue
--- refuses every line the player did not ask for (`source:Enqueue(clip, true)` is one they did):
--- a module can skip the work of finding one. Additive: guard on the field.
function Spoken:ReadsHere()
    return Addon:ReadsHere()
end

--------------------------------------------------------------------------------
-- Captions, for an addon that shows the line being read somewhere else
--------------------------------------------------------------------------------
--
-- Additive, so guard on the field: `if Spoken.GetCaption then`. The timing is the captions' own: the clip's present.timings when it
-- brings them, an estimate otherwise, so another view marks the same word they would.
-- An older Spoken has no `story`, so nil also means an older Spoken.

local caption = {}

---@class SpokenCaptionWord
---@field text string
---@field start number    where the word starts, in units of the caption's totalWeight
---@field finish number   where it ends, in the same units
---@field first integer   its first byte in the clip's text
---@field last integer    its last byte in the clip's text
---@field joined boolean  cut from the same run of text as the word before it, with no space between (Chinese)

---@class SpokenStoryTag
---@field kind string  "instance" | "boss" | "quest"
---@field id number

---@class SpokenCaption
---@field clip SpokenClip
---@field words SpokenCaptionWord[]
---@field totalWeight number   the words' span; the clip's length when `timed`
---@field progress? number     the share of the recording played, 0 to 1; nil for a clip with no length
---@field speaking boolean
---@field activeWord? integer  the word being read, set only while speaking; nil until the voice reaches the first word
---@field timed boolean        the words' times come from the clip's present.timings, not an estimate
---@field highlight boolean    the player's Highlight Words, false with Show Words off
---@field typewriter boolean   the player's Type Words Out, false with Show Words off
---@field typewriterBy string  "letter" | "word"
---@field story? SpokenStoryTag the story PlayStory was asked for when it played this line

--- Public. The speaking clip's caption, kept current even while the captions are hidden or off,
--- or nil without a clip. Caption views call it every frame, so it is the same table on every
--- call, and its words and clip are Spoken's own: read them, never change them.
---@return SpokenCaption?
function Spoken:GetCaption()
    if not Transcript.clip or not Transcript.words then return nil end
    -- Not read from what the captions last drew: they update only while shown, and
    -- DialogueUI hides them with UIParent.
    local progress = Transcript:GetProgress()
    caption.clip, caption.words, caption.totalWeight = Transcript.clip, Transcript.words, Transcript.totalWeight
    caption.story = Transcript.clip.story
    caption.progress = progress
    caption.speaking = Transcript:IsSpeaking(progress) and true or false
    caption.activeWord = caption.speaking and Transcript:WordAt(progress) or nil
    caption.timed = Transcript.timed
    caption.highlight, caption.typewriter, caption.typewriterBy = self:GetCaptionOptions()
    return caption
end

--- Public. Highlight Words, Type Words Out and Type Out By as GetCaption gives them, with or
--- without a clip, for a view that prepares a line before it plays. The first two are false with
--- Show Words off; Type Out By is "letter" or "word" either way.
---@return boolean highlight
---@return boolean typewriter
---@return string typewriterBy
function Spoken:GetCaptionOptions()
    local cfg = Addon:Profile("Transcript")
    local by = cfg.TypewriterBy == "word" and "word" or "letter"
    if not cfg.Enabled then return false, false, by end
    return cfg.HighlightWord and true or false, cfg.Typewriter and true or false, by
end

--- Public. Finding the line being read in another window's text and marking it there, as the
--- captions do: Align a caption's words to the window's paragraphs, Pick the pair to light, Cut
--- how far to type, Want what a paragraph shows. A new table each call.
function Spoken:WordMarks()
    -- Only these, copied: the rest of WordMarks (Key, Wrap, the thresholds) stays free to change, and
    -- an addon that edits what it is handed cannot retune the marks in Spoken's own windows.
    local M = WordMarks
    return {
        MarkLinks = M.MarkLinks, Align = M.Align, Pick = M.Pick, Cut = M.Cut, Spans = M.Spans,
        Want = M.Want, ColorFor = M.ColorFor, ON_DARK = M.ON_DARK, ON_LIGHT = M.ON_LIGHT,
    }
end

--- Public. Split text into words as the captions do (a Chinese character is a word), each with
--- its bytes in text as first/last, so the caller can find GetCaption's word in its own copy of
--- the line. Escape sequences are not removed. Nil for anything but a string.
---@param text string
---@return SpokenCaptionWord[]? words
---@return number? totalWeight
function Spoken:SplitCaption(text)
    if type(text) ~= "string" then return nil end
    return Transcript:Split(text)
end

--- Public. The words the captions show for `transcript`, escape sequences removed: what
--- present.timings lists, one time per word. Nil for anything but a string.
---@param transcript string
---@return SpokenCaptionWord[]? words
---@return number? totalWeight
function Spoken:CaptionWords(transcript)
    if type(transcript) ~= "string" then return nil end
    return Transcript:Split(Transcript:CleanText(transcript))
end

--------------------------------------------------------------------------------
-- Callbacks
--------------------------------------------------------------------------------
--
-- Public events: their names and payloads are frozen.
--   AUDIO_CHANGED      ()                  coarse; after every change to the queue
--   CLIP_QUEUED        (clip)
--   CLIP_STARTED       (clip)
--   CLIP_STOPPED       (clip, finishedPlaying) left the queue by Skip, StopAll or its module, started or not
--   CLIP_DROPPED       (clip, reason)      Spoken took it out unheard: "queue-limit" | "outranked" | "missing" | "inaudible" | "refused" | an admit reason
--   QUEUE_EMPTY        ()
--   PART_SWITCHED      (key, on)           a part was switched on or off in Spoken's settings
--   PLAY_BUTTONS_SWITCHED (place, shown)   Play buttons in a place were switched on or off
--   SPEAKER_CHANGED    (clip)              more is known of who speaks it (Spoken:GetSpeaker)
--
-- Module events, for Spoken's own modules:
--   SOURCE_REGISTERED  (source)
--   CONTRIBUTE_SETTINGS_CHANGED ()          the hide-Contribute-buttons setting was toggled
--   REPORT_SETTINGS_CHANGED     ()          the hide-Report-buttons setting was toggled
--   PLAYER_OPTIONS_CHANGED      ()          one of GetPlayerOptions' options changed
--   PLAYER_FRAMES_CHANGED       ()          one of GetPlayerWindows' windows was shown or hidden
--   VOICE_PACKS_LOADED          ()          Spoken_Quests: the quest and gossip voice packs found at login have loaded
--   COMPENDIUM_FONT_CHANGED     ()          the Compendium's Text Size changed (Spoken:CompendiumFontSize)
--   DEVELOPER_REGISTERED        ()          Spoken_Developer registered (Spoken:RegisterDeveloper)
--   DEVELOPER_SETTINGS_ADDED    (build)     a section was handed in with Spoken:AddDeveloperSettings

--- Public. Call `fn` with the event's payload each time `event` fires. An error in `fn` is caught
--- and kept for `/spoken diagnostics`, and the other handlers still run.
---@param event string
---@param fn function
---@return table handle for UnregisterCallback
function Spoken:RegisterCallback(event, fn)
    Require(type(event) == "string" and type(fn) == "function", "RegisterCallback needs an event name and a function")
    return Callbacks:Register(event, fn)
end

--- Public. Stop the handler RegisterCallback returned `handle` for.
---@param handle table
function Spoken:UnregisterCallback(handle)
    Callbacks:Unregister(handle)
end

--------------------------------------------------------------------------------
-- Packs
--------------------------------------------------------------------------------
--
-- A registry convention, not a resolver: each feature addon owns discovering and
-- resolving its own packs, and the player only ever sees a clip's path. This gives new
-- packs one place to register and one shared utility for the TOC-key scan.

Spoken.Packs = { bySource = {} }

function Spoken.Packs:Register(sourceKey, folderName, pack)
    self.bySource[sourceKey] = self.bySource[sourceKey] or {}
    self.bySource[sourceKey][folderName] = pack
end

--- Unsorted; the source ranks them.
function Spoken.Packs:Get(sourceKey)
    local list = {}
    for _, pack in pairs(self.bySource[sourceKey] or {}) do
        table.insert(list, pack)
    end
    return list
end

--- Every installed addon whose TOC carries `tocKey`, as an iterator over
--- `index, folderName, value`. The reusable half of the quests addon's DataModules
--- scan, wrapping the GetAddOnMetadata / C_AddOns split.
function Spoken:EnumerateAddonsWithKey(tocKey)
    local numAddons = C_AddOns and C_AddOns.GetNumAddOns and C_AddOns.GetNumAddOns() or GetNumAddOns()
    local getInfo = C_AddOns and C_AddOns.GetAddOnInfo or GetAddOnInfo
    local getMeta = C_AddOns and C_AddOns.GetAddOnMetadata or GetAddOnMetadata
    local i = 0
    return function()
        while i < numAddons do
            i = i + 1
            local value = getMeta(i, tocKey)
            if value and value ~= "" then
                local folder = getInfo(i)
                return i, folder, value
            end
        end
    end
end

--------------------------------------------------------------------------------
-- Developer tools: the Spoken_Developer module (Developer.lua)
--------------------------------------------------------------------------------
--
-- Spoken keeps no log and draws no Developer page: the Spoken_Developer module does, and
-- registers here. Without it, every call below does nothing and answers nil, false or an empty
-- list. Additive, so API_VERSION does not move: guard on the field.

--- For the module: hand Spoken the functions it calls (see Developer.lua).
function Spoken:RegisterDeveloper(provider)
    Developer:Register(provider)
end

--- Public. Whether Spoken_Developer is installed, and with it the debug log.
---@return boolean
function Spoken:HasLog()
    return Developer.provider ~= nil
end

--- Public. One line in the debug log, while it is on. `message` is a format string when
--- arguments follow (four at most: format a longer line yourself); `category` a short word of
--- your own.
---@param category string
---@param message string
function Spoken:Log(category, message, a, b, c, d)
    Developer:Log(category, message, a, b, c, d)
end

--- Public. Whether the debug log keeps lines now.
---@return boolean
function Spoken:IsLogOn()
    return Developer:IsLogOn()
end

function Spoken:SetLogOn(on)
    Developer:Call("SetLogOn", on and true or false)
end

--- The last `count` lines, oldest first; all of them without a count. A copy; empty without the
--- module.
function Spoken:LogLines(count)
    return Developer:Call("Lines", count) or {}
end

--- Empty the log and every log handed in, then start it again with a session line; `how` says why.
function Spoken:ClearLog(how)
    Developer:Call("Clear", how)
end

--- The log and the logs handed in, merged on one timeline in a box to copy from. Returns how
--- many lines it shows; `count` keeps the newest.
function Spoken:ShowLog(count)
    return Developer:Call("Show", count)
end

--- Public. Logs to read beside this one, such as other computers' that an addon collected.
--- `list()` returns { { name, lines, offset }, ... }: lines as the log writes them, on their own
--- clock, `offset` the seconds that put them on this one. `clear()`, optional, drops them when the
--- log is cleared.
---@param list fun(): table[]
---@param clear? fun()
function Spoken:AddLogSource(list, clear)
    Require(type(list) == "function" and (clear == nil or type(clear) == "function"),
        "AddLogSource needs a list function and, optionally, a clear function")
    Developer:Call("AddSource", list, clear)
end

--- The debug log's menu (copy it, copy it for an AI agent), where a Report button is
--- right-clicked. Spoken's own Report buttons, and every one made with CreateRoundButton, open it
--- by themselves.
function Spoken:ShowLogMenu(anchor)
    return Developer:ShowMenu(anchor)
end

--- The line a Report button's tooltip adds about its right-click, or nil without the module.
function Spoken:LogMenuHint()
    return Developer:MenuHint()
end

--- Rows of a feature addon's own on the Developer page (Spoken > Developer): tools for trying it
--- out, which a player never needs. build(layout) is called once, when the page is built, with
--- the page's SpokenLayout, and may return a function that puts its rows back to their defaults
--- for the page's Defaults button. Kept until the module builds its page; nothing shows without it.
--- `group`, "chat" (switches for messages in chat) or "testing", puts the rows build adds under
--- that group's title, with every other module's, in `order` (the module's page order: Quests 1,
--- Gossip 2, Places 3, Readables 4); without it, build adds a section of its own.
function Spoken:AddDeveloperSettings(build, group, order)
    Developer:AddSettings(build, group, order)
end

--- The group and order a section handed in was given, or nil.
function Spoken:GetDeveloperGroup(build)
    return Developer.groups[build], Developer.orders[build]
end

--- For the module: every section handed in so far, in order.
function Spoken:GetDeveloperSettings()
    local list = {}
    for _, build in ipairs(Developer.settings) do table.insert(list, build) end
    return list
end

--- Public. An addon's diagnostics, for the debug log and its copies: fn(detailed) returns a list
--- of lines, what its own diagnostics command says, and with `detailed` what an AI agent reading
--- the log needs besides.
---@param name string
---@param fn fun(detailed: boolean): string[]
function Spoken:AddDiagnostics(name, fn)
    Require(type(name) == "string" and type(fn) == "function", "AddDiagnostics needs a name and a function")
    Developer:AddDiagnostics(name, fn)
end

--- What `/spoken diagnostics` says, then each feature addon's diagnostics, as lines; with
--- `detailed`, the state of the client, the narrator, the sound settings and the queue too.
function Spoken:Diagnostics(detailed)
    return Developer:Diagnostics(detailed)
end

-- A stand-in for the parts of the WoW client that the VoiceOver Redux player touches.
--
-- The player's quest dispatch is a 10 Hz timer reading client state, so testing it needs a
-- clock that can be stepped rather than waited on: Advance() moves time and fires the
-- AceTimer callbacks that fall inside the step, which makes a quest hand-off deterministic.
local M = {}

local world = {
    time = 0,
    questID = 0,
    title = "",
    questText = "",
    progressText = "",
    rewardText = "",
    npcName = "Innkeeper Test",
    npcGUID = "Creature-0-0-0-0-1234-0",
    -- False once the player has left the NPC: the client's "npc" and "questnpc" units last only
    -- while some window of that NPC (gossip, quest, trainer, vendor) is open.
    npcPresent = true,
    npcFriendly = false,  -- UnitCanAttack: false for townsfolk the player cannot fight
    playerDead = false,   -- UnitIsDeadOrGhost: dead or released as a ghost
    modelFileID = nil,    -- what a loaded PlayerModel answers for the unit on screen
    -- True between SetUnit and the model actually finishing loading: makes GetModelFileID
    -- answer nil even though the probe is shown, the way a real model does for however long
    -- the load takes. Without this the stub always answers immediately once shown, which is
    -- why an early-click read racing the load was never once exercised before this existed.
    modelStillLoading = false,
    -- npcId -> the appearance ids SetCreature can roll for it. Each call takes the next one in
    -- turn, so the addon's rolls see every appearance the way that many random ones almost
    -- always would, and a test stays deterministic.
    creatureDisplays = {},
    -- True for a creature the client has not cached yet: GetDisplayInfo reads 0.
    displaysUncached = false,
    unitSex = 2,          -- UnitSex: 1 unknown, 2 male, 3 female
    creatureType = "Humanoid",
    panels = {},
    played = {},
    -- Sound state the player addon is tested against. `played` keeps the path only, so
    -- the older quest tests read it unchanged; the channel of the nth play is beside it.
    playedChannels = {},
    stopped = {},      -- handles StopSound was asked to stop, in order
    kitSounds = {},    -- every PlaySound, as {kit, channel}: UI clicks and the item cue
    missing = {},      -- paths PlaySoundFile refuses, as a set
    outside = {},      -- paths under Sound\ that exist, as a set: the client refuses the rest
    cvars = {},        -- overrides; anything unset reads as "1"
    cvarLog = {},      -- every SetCVar, as {key, value}, so a toggle can be asserted

    -- The book frame, as ItemTextFrame reports it. `itemTextCreator` is what makes a
    -- letter mail rather than a book, and is nil for everything the game wrote itself.
    itemText = nil,       -- the page's words
    itemTextItem = nil,   -- the object's or item's name, i.e. the book's title
    itemTextPage = 1,
    itemTextCreator = nil,
    itemTextHasNext = false,
    itemTextMaterial = "Parchment",
}
M.world = world

local timers = {}
local allFrames = {}

--- Move the clock forward, firing every timer scheduled inside the interval.
function M.Advance(seconds, step)
    step = step or 0.05
    local target = world.time + seconds
    while world.time < target - 1e-9 do
        world.time = math.min(world.time + step, target)
        for _, timer in ipairs(timers) do
            while timer.at and world.time >= timer.at - 1e-9 do
                if timer.interval then
                    timer.at = timer.at + timer.interval
                else
                    timer.at = nil
                end
                if timer.args then timer.fn(unpack(timer.args, 1, timer.args.n)) else timer.fn() end
            end
        end
    end
end

--- Show one Blizzard quest panel, or none at all. Passing nil is what an addon that
--- replaces the quest frame - DialogueUI calls QuestFrame:UnregisterAllEvents() - leaves
--- behind: the client is in a quest dialog, but no Blizzard panel is ever shown.
function M.ShowPanel(name)
    world.panels = {}
    if name then
        world.panels[name] = true
        world.npcPresent = true
    end
end

--- Hide every Blizzard quest panel and clear gossip text: the client is showing no dialog at
--- all. Gossip has no panel of its own in this stub, so closing "nothing on screen" means
--- forgetting it too, the way GOSSIP_CLOSED leaves the client.
function M.HidePanels()
    M.ShowPanel(nil)
    world.gossipText = nil
    world.gossipOptions = nil
    world.npcPresent = false
end

--- The game's secret values: in an instance or in combat the Forever client hands addons some
--- values that their code cannot index, compare or join (#357). M.Secrets(a, b, ...) marks those
--- values secret, issecretvalue answers for them, and indexing a marked string throws, as the
--- client's does. M.Secrets() with nothing ends it: no issecretvalue, as outside Forever.
--- Returns its first value, so a test can mark one where it hands it over.
local secret = {}
local stringIndex = getmetatable("").__index
function M.Secrets(...)
    secret = {}
    local count = select("#", ...)
    if count == 0 then
        _G.issecretvalue = nil
        getmetatable("").__index = stringIndex
        return nil
    end
    for i = 1, count do
        local value = select(i, ...)
        if value ~= nil then secret[value] = true end
    end
    _G.issecretvalue = function(value) return value ~= nil and secret[value] == true end
    getmetatable("").__index = function(s, key)
        if secret[s] then error("attempt to index a secret string value", 2) end
        return stringIndex[key]
    end
    return (...)
end

--- Deliver a client event to every frame registered for it.
function M.FireEvent(event, ...)
    for _, frame in ipairs(allFrames) do
        if frame.events[event] and frame.scripts.OnEvent then
            frame.scripts.OnEvent(frame, event, ...)
        end
    end
end

-- A widget: enough of a Frame, Texture or FontString for the player's UI files to load
-- and to answer the questions a test asks (shown? what text? which texture?). Data
-- fields are lower-case and stay nil until set; any Capitalised method not listed is a
-- no-op, which is what lets the real UI code run against this without a client.
--- Methods the current client does not have. Widgets are built without them, and the
--- catch-all leaves them missing rather than answering with a no-op.
M.absentAPI = {}

local function Widget(kind, name)
    local w = { kind = kind, name = name, events = {}, scripts = {}, hooks = {}, shown = true,
        text = "", width = 300, height = 120, id = 0, alpha = 1, children = {} }
    function w:RegisterEvent(event) self.events[event] = true end
    function w:UnregisterEvent(event) self.events[event] = nil end
    function w:UnregisterAllEvents() self.events = {} end
    function w:SetScript(script, fn) self.scripts[script] = fn end
    function w:GetScript(script) return self.scripts[script] end
    -- Only OnClick is modelled per type; every other script reads as supported.
    function w:HasScript(script)
        if script == "OnClick" then
            local frameType = self.frameType or self.kind
            return frameType == "Button" or frameType == "CheckButton"
        end
        return true
    end
    function w:LockHighlight() self.highlightLocked = true end
    function w:UnlockHighlight() self.highlightLocked = false end
    -- A secure button's attributes (Spoken Developer's /reload macro), kept to be read back.
    function w:SetAttribute(key, value) self.attributes = self.attributes or {}; self.attributes[key] = value end
    function w:GetAttribute(key) return self.attributes and self.attributes[key] end
    function w:HookScript(script, fn)
        -- The client raises here too: "script type not supported by this object".
        if not self:HasScript(script) then
            error(("%s:HookScript(): Cannot assign script handler for '%s'"):format(self:GetObjectType(), script), 2)
        end
        self.hooks[script] = self.hooks[script] or {}
        table.insert(self.hooks[script], fn)
    end
    function w:IsVisible()
        if self.name == "UIParent" then return true end
        -- Only a frame's global name counts: an addon may keep its own `name` field on a frame.
        if type(self.name) == "string" then return world.panels[self.name] and true or false end
        return self.shown
    end
    function w:IsShown() return self:IsVisible() end
    function w:Show()
        self.shown = true
        if self.name then world.panels[self.name] = true end
        for _, fn in ipairs(self.hooks.OnShow or {}) do fn(self) end
    end
    -- As the client: a shown frame hidden runs OnHide.
    function w:Hide()
        local was = self.shown
        self.shown = false
        if self.name then world.panels[self.name] = nil end
        local hide = was and self.scripts and self.scripts.OnHide
        if hide then hide(self) end
    end
    function w:SetShown(v) if v then self:Show() else self:Hide() end end
    function w:SetText(t) self.text = t; self.lines = { t } end
    function w:AddLine(t) self.lines = self.lines or {}; table.insert(self.lines, t) end
    function w:NumLines() return self.lines and table.getn(self.lines) or 0 end
    function w:GetText() return self.text end
    -- A rough 7px a character, so a button sized to its label has a width to read back.
    function w:GetTextWidth() return string.len(self.text or "") * 7 end
    function w:SetWidth(v) self.width = v end
    function w:SetHeight(v) self.height = v end
    function w:SetBackdrop(backdrop) self.backdrop = backdrop end
    function w:GetBackdrop() return self.backdrop end
    function w:SetBackdropColor(r, g, b, a) self.backdropColor = { r, g, b, a } end
    function w:SetBackdropBorderColor(r, g, b, a) self.backdropBorderColor = { r, g, b, a } end
    function w:SetOrientation(v) self.orientation = v end
    function w:GetOrientation() return self.orientation end
    function w:SetSize(a, b) self.width, self.height = a, b end
    function w:SetRoundLayoutToNearestPixel(v) self.roundLayoutToNearestPixel = v end
    function w:GetWidth() return self.width end
    function w:EnableMouse(v) self.mouseEnabled = v and true or false end
    function w:EnableMouseWheel(v) self.wheelEnabled = v and true or false end
    function w:RegisterForClicks(...) self.clicks = { ... } end
    -- The client fires OnClick only for the clicks a button registered, the left button's release
    -- where it registered none.
    function w:PressMouse(button)
        for _, click in ipairs(self.clicks or { "LeftButtonUp" }) do
            if click == "AnyUp" or click == button .. "Up" then
                self:Click(button)
                return
            end
        end
    end
    -- False where the wheel goes on to the frame behind.
    function w:TurnWheel(delta)
        if not (self.wheelEnabled and self.scripts.OnMouseWheel) then return false end
        self.scripts.OnMouseWheel(self, delta)
        return true
    end
    function w:IsMouseEnabled() return self.mouseEnabled and true or false end
    function w:GetHeight() return self.height end
    function w:GetWidth() return self.width end
    -- A scroll frame's own state, which the settings panels' viewport reads back.
    function w:SetVerticalScroll(v) self.verticalScroll = v end
    function w:GetVerticalScroll() return self.verticalScroll or 0 end
    function w:SetScrollChild(child) self.scrollChild = child end
    function w:GetScrollChild() return self.scrollChild end
    -- Recorded rather than swallowed by the catch-all below: where a control sits is what
    -- a settings panel is, and a panel whose rows drift apart has no other symptom.
    function w:SetPoint(point, a, b, c, d)
        local x, y, relativeTo, relativePoint
        if type(a) == "number" then
            x, y = a, b
        elseif type(b) == "number" then
            -- (point, relativeTo, x, y): the relative point is the point itself.
            relativeTo, relativePoint, x, y = a, point, b, c
        else
            -- What it was anchored TO, not just where: a button placed against one of the
            -- client's own widgets is making a claim about that widget, and the claim is
            -- what a test has to be able to read back.
            relativeTo, relativePoint, x, y = a, b, c, d
        end
        self.anchor = { point = point, x = x, y = y,
            relativeTo = relativeTo, relativePoint = relativePoint }
        -- The client refuses to anchor a region to one that is itself placed by it.
        local function PlacedBy(region, seen)
            if region == self then return true end
            if type(region) ~= "table" or seen[region] then return false end
            seen[region] = true
            for _, to in pairs(rawget(region, "placedBy") or {}) do
                if PlacedBy(to, seen) then return true end
            end
            return false
        end
        if type(relativeTo) == "table" and PlacedBy(relativeTo, {}) then
            error("Cannot anchor to a region dependent on it", 2)
        end
        self.placedBy = rawget(self, "placedBy") or {}
        self.placedBy[point] = type(relativeTo) == "table" and relativeTo or nil
        return self
    end
    function w:ClearAllPoints() self.anchor, self.placedBy = nil, nil end
    function w:GetNumPoints() return self.anchor and 1 or 0 end
    function w:GetPoint()
        local anchor = self.anchor
        if not anchor then return end
        return anchor.point, anchor.relativeTo, anchor.relativePoint, anchor.x, anchor.y
    end
    -- Seven pixels a byte by default, which the caption and subtitle suites are measured in.
    -- A suite that measures translated text sets M.TextWidth to something closer to a font.
    -- U+0378, which no font has, is the box a missing glyph draws: as wide as a Han or Hangul
    -- character, so no font here draws them unless a suite says so.
    function w:GetStringWidth()
        if M.TextWidth then return M.TextWidth(self) end
        local text = tostring(self.text or "")
        local _, boxes = text:gsub("\205\184", "")
        return (#text + boxes) * 7
    end
    function w:SetWordWrap(on) self.wordWrap = on and true or false end
    -- A font file the client cannot load is refused, as the real one does by returning false; a
    -- suite lists such paths in M.refusedFonts. Every other file loads.
    function w:SetFont(path, size, flags)
        if M.refusedFonts and M.refusedFonts[path] then return false end
        self.fontFile, self.fontSize, self.fontFlags = path, size, flags
        return true
    end
    -- As on a client, a font object hands its face to the text, which GetFont then reports.
    function w:SetFontObject(font)
        self.font = type(font) == "table" and (font.name or font) or font
        self.fontObject = font
        if type(font) == "table" and font.fontFile then
            self.fontFile, self.fontSize, self.fontFlags = font.fontFile, font.fontSize, font.fontFlags
        end
    end
    function w:GetFontObject() return self.fontObject end
    function w:GetTop() return 100 end
    function w:GetBottom() return 0 end
    function w:GetLeft() return 0 end
    function w:GetRight() return self.width end
    function w:SetAlpha(v) self.alpha = v end
    function w:GetAlpha() return self.alpha or 1 end
    -- Drawn as one image, and parts that take no alpha from their parent.
    function w:SetIsFrameBuffer(v) self.frameBuffer = v and true or false end
    function w:IsFrameBuffer() return self.frameBuffer or false end
    function w:SetIgnoreParentAlpha(v) self.ignoreParentAlpha = v and true or false end
    function w:IsIgnoringParentAlpha() return self.ignoreParentAlpha or false end
    function w:SetID(v) self.id = v end
    function w:GetID() return self.id end
    -- A frame moved under another is among its children from then on, as GetChildren reports.
    function w:SetParent(p)
        local old = self.parent
        if old == p then return end
        if old and old.children then
            for i, child in ipairs(old.children) do
                if child == self then table.remove(old.children, i); break end
            end
        end
        self.parent = p
        if p and p.children then table.insert(p.children, self) end
    end
    function w:GetParent() return self.parent end
    -- A hosted player (Addon:ApplyHost) scales to keep its size on screen, and tests read the
    -- scale back. A test standing in for a host sets its own effective scale.
    function w:SetScale(v) self.scale = v end
    function w:GetScale() return self.scale or 1 end
    function w:GetEffectiveScale() return self.scale or 1 end
    -- What a frame was built with, and what hangs off it: the quest log's play buttons find
    -- the client's own objective icon by walking the list's children and asking both.
    function w:GetObjectType() return self.frameType or self.kind end
    function w:GetChildren() return unpack(self.children) end
    function w:GetFrameLevel() return 1 end
    -- A texture shows a file or an atlas, whichever was set last.
    function w:SetTexture(t) self.texture = t; self.atlas = nil; return true end
    function w:GetTexture() return self.texture end
    function w:SetAtlas(name) self.atlas = name; self.texture = nil end
    function w:SetHorizTile(on) self.horizTile = on end
    function w:SetVertTile(on) self.vertTile = on end
    -- A gradient stays on a texture until another replaces it, as the client keeps it.
    function w:SetGradient(orientation, from, to) self.gradient = { orientation = orientation, from = from, to = to } end
    function w:GetAtlas() return self.atlas end
    function w:SetTexCoord(...) self.texCoord = { ... } end
    -- Recorded: a greyed badge or toggle is all that says nothing is found or opens.
    function w:SetDesaturated(v) self.desaturated = v and true or false end
    function w:IsDesaturated() return self.desaturated or false end
    function w:SetVertexColor(r, g, b, a) self.vertexColor = { r, g, b, a } end
    -- White until tinted, as the client reports a texture nobody has coloured.
    function w:GetVertexColor()
        local c = self.vertexColor or {}
        return c[1] or 1, c[2] or 1, c[3] or 1, c[4] or 1
    end
    function w:CreateTexture(n, layer) local t = Widget("Texture", n); t.parent = self; t.layer = layer; return t end
    -- A mask, as the client hands one back: the small window rounds a portrait with it.
    function w:CreateMaskTexture(n) local t = Widget("MaskTexture", n); t.parent = self; return t end
    function w:CreateFontString(n, layer, template)
        local t = Widget("FontString", n)
        t.parent = self
        t.font = template
        table.insert(self.children, t)
        return t
    end
    function w:SetNormalTexture(t) self.normalTexture = self.normalTexture or Widget("Texture"); self.normalTexture:SetTexture(t) end
    function w:GetNormalTexture() self.normalTexture = self.normalTexture or Widget("Texture"); return self.normalTexture end
    function w:SetPushedTexture(t) self.pushedTexture = self.pushedTexture or Widget("Texture"); self.pushedTexture:SetTexture(t) end
    function w:GetPushedTexture() self.pushedTexture = self.pushedTexture or Widget("Texture"); return self.pushedTexture end
    function w:SetHighlightTexture(t) self.highlightTexture = self.highlightTexture or Widget("Texture"); self.highlightTexture:SetTexture(t) end
    function w:GetHighlightTexture() self.highlightTexture = self.highlightTexture or Widget("Texture"); return self.highlightTexture end
    function w:SetDisabledTexture(t) self.disabledTexture = self.disabledTexture or Widget("Texture"); self.disabledTexture:SetTexture(t) end
    function w:GetDisabledTexture() self.disabledTexture = self.disabledTexture or Widget("Texture"); return self.disabledTexture end
    -- Recorded rather than swallowed by the catch-all: a play button the client draws greyed
    -- out is a quest with no audio, and that is the whole of what the button says.
    function w:Enable() self.enabled = true end
    function w:Disable() self.enabled = false end
    function w:IsEnabled() return self.enabled ~= false end
    -- As the client: an alpha given with the colour replaces the one SetAlpha set.
    function w:SetTextColor(r, g, b, a)
        self.textColor = { r, g, b, a }
        if a then self.alpha = a end
    end
    function w:GetTextColor()
        local color = self.textColor or { 1, 1, 1, 1 }
        return color[1], color[2], color[3], color[4] or 1
    end
    function w:SetChecked(v) self.checked = v end
    function w:GetChecked() return self.checked end
    -- The face SetFont gave, as the client reports it; the game's font until one is set.
    function w:GetFont()
        if self.fontFile then return self.fontFile, self.fontSize, self.fontFlags end
        return "Fonts\\FRIZQT__.TTF", 12
    end
    -- Real objects rather than the catch-all's no-op: with hooks running, the player's
    -- fade-in builds an animation group and then drives it, and a nil there is an error.
    function w:CreateAnimationGroup(n)
        local group = Widget("AnimationGroup", n)
        group.parent = self
        return group
    end
    function w:CreateAnimation(kind, n)
        local animation = Widget("Animation", n)
        animation.animationType = kind
        animation.parent = self
        return animation
    end
    function w:SetCreature(idv) self.creature = idv; self.model = "creature/" .. tostring(idv) end
    function w:SetDisplayInfo(idv) self.displayID = idv; self.model = "display/" .. tostring(idv) end
    function w:ClearModel() self.creature = nil; self.model = nil end
    function w:SetModelScale(v) self.modelScale = v end
    function w:SetPortraitZoom(v) self.portraitZoom = v end
    function w:SetRotation(v) self.rotation = v end
    function w:SetPosition(x, y, z) self.position = { x, y, z } end
    function w:SetFacing(v) self.facing = v end
    function w:SetSequence(v) self.sequence = v end
    -- Model:GetModel returned a path and was removed; asking for it is an error rather than a
    -- nil, which is what absentAPI keeps the catch-all below from hiding.
    function w:GetModelFileID() return self.model and 119940 or nil end
    function w:GetOwner() return self.owner end
    function w:SetOwner(o) self.owner = o end
    function w:Click(button)
        button = button or "LeftButton"
        local fn = self.enabled ~= false and self.scripts.OnClick
        if fn then fn(self, button) end
        for _, h in ipairs(self.hooks.OnClick or {}) do h(self, button) end
    end
    setmetatable(w, { __index = function(_, k)
        -- A method this client does not have stays missing. Everything else a real widget
        -- answers is a no-op, which is what lets the UI code run with no client at all.
        if M.absentAPI[k] then return nil end
        if type(k) == "string" and k:match("^[A-Z]") then return function() end end
        return nil
    end })
    table.insert(allFrames, w)
    return w
end
M.Widget = Widget

-- The atlases the Compendium's list draws, at Forever's sizes, as C_Texture.GetAtlasInfo gives
-- them: each the whole of a file named after it, so a test reads which piece of which was drawn
-- from a texture's file and tex coords.
local LIST_ATLASES = {
    ["Professions-background-summarylist"] = { 512, 512 },
    ["glues-characterselect-card-singles-c60"] = { 321, 100 },
    ["glues-characterselect-card-singles-hover-c60"] = { 321, 100 },
    ["glues-characterselect-card-selected-c60"] = { 342, 122 },
    ["collections-itemborder-collected"] = { 56, 56 }, ["questlog-storylineicon"] = { 22, 22 },
    ["ui-frame-bar-fill-yellow"] = { 256, 17 }, ["PetJournal-ExpBar-Left"] = { 11, 11 },
    ["PetJournal-ExpBar-Mid"] = { 11, 11 }, ["PetJournal-ExpBar-Right"] = { 11, 11 },
    ["questlog-icon-expand"] = { 18, 18 }, ["questlog-icon-shrink"] = { 18, 18 },
    ["questlog-icon-checkmark-yellow"] = { 17, 14 }, ["LFG-lock"] = { 17, 21 },
}
function M.ListAtlas(name)
    local size = LIST_ATLASES[name]
    if not size then return nil end
    return { width = size[1], height = size[2], file = "file:" .. name,
        leftTexCoord = 0, rightTexCoord = 1, topTexCoord = 0, bottomTexCoord = 1 }
end

local function MakeFrame(name)
    return Widget("Frame", name)
end

local frames = {}
local function Frame(name)
    frames[name] = frames[name] or MakeFrame(name)
    return frames[name]
end
M.Frame = Frame

-- The client's named frames live as long as the session, and so do these. An addon
-- re-loaded by a test would otherwise keep building into the panel the last scenario
-- built, and its rows would be read alongside those. Forgets only what an addon named;
-- the client's own frames are created once, below, and stay.
local baseFrames
function M.ResetFrames()
    if not baseFrames then
        return
    end
    for name in pairs(frames) do
        if not baseFrames[name] then
            frames[name] = nil
            _G[name] = nil
        end
    end
end
function M.MarkBaseFrames()
    baseFrames = {}
    for name in pairs(frames) do baseFrames[name] = true end
end

local _G = _G

-- The Forever client by default, the one Spoken is made on. SetClient() swaps in another.
local CLIENTS = {
    ["20506"] = { "2.5.6", "60000", 20506, 5 },
    -- Forever: vanilla content on the modern engine, with a project id of its own, and the
    -- client whose quest log is the modern map-attached one rather than the named QuestLogFrame.
    ["16001"] = { "1.60.1", "70338", 16001, 18 },
    ["11509"] = { "1.15.9", "69109", 11509, 2 },
    -- Retail on Midnight: the player and its UI only, with content from content packs.
    ["120105"] = { "12.1.5", "70783", 120105, 1 },
}
function M.SetClient(label)
    local c = assert(CLIENTS[label], "unknown client " .. tostring(label))
    _G.GetBuildInfo = function() return c[1], c[2], "Jan 1 2026", c[3] end
    _G.WOW_PROJECT_ID = c[4]
    _G.Settings = M.modernSettings
    _G.C_GossipInfo = M.gossipAPI
    -- Model frames answer GetModelFileID; GetModel was removed.
    M.absentAPI.GetModel = true
    -- Back, after a test that took it away. Guarded: SetClient runs once as this file loads,
    -- before the menu API below exists.
    if M.SetMenuAPI then M.SetMenuAPI(true) end
end
_G.UIParent = MakeFrame("UIParent")
_G.WorldFrame = MakeFrame("WorldFrame")
_G.WOW_PROJECT_CLASSIC = 2
_G.WOW_PROJECT_BURNING_CRUSADE_CLASSIC = 5
_G.WOW_PROJECT_WRATH_CLASSIC = 11
_G.WOW_PROJECT_MAINLINE = 1

function _G.GetTime() return world.time end
function _G.GetQuestID() return world.questID end
function _G.GetTitleText() return world.title end
function _G.GetQuestText() return world.questText end
function _G.GetProgressText() return world.progressText end
function _G.GetRewardText() return world.rewardText end
function _G.UnitName(unit) return unit == "player" and (world.playerName or "Tester") or world.npcName end
-- The player's surname is nil except on Forever.
function _G.UnitNameUnmodified(unit) return _G.UnitName(unit), unit == "player" and world.playerSurname or nil end
_G.strlenutf8 = _G.strlenutf8 or function(text) return select(2, text:gsub("[^\128-\191]", "")) end
-- Nil unless a test sets them: a class or race the stub made up would be swapped out of every
-- text a test captures, and only the tests about that swap should see it happen.
function _G.UnitClass() return world.playerClass, world.playerClassFile, world.playerClassID end
function _G.UnitRace() return world.playerRace, world.playerRaceFile, world.playerRaceID end
function _G.GetRealmName() return "Realm" end
function _G.UnitGUID(unit)
    if unit == "mouseover" and world.mouseoverGUID then return world.mouseoverGUID end
    if unit == "player" and world.playerGUID then return world.playerGUID end
    if (unit == "npc" or unit == "questnpc") and not world.npcPresent then return nil end
    return world.npcGUID
end
-- [guid] = { englishRace, sex } of the players the client has met. It answers nothing for another one.
world.players = {}
function _G.GetPlayerInfoByGUID(guid)
    local player = world.players[guid]
    if player then return "Class", "CLASS", "Race", player[1], player[2], player.name or "Somebody", "" end
end
-- [guid] = "friend", "battlenet", "guild", "group" or "ignored": what the client says of a player to the one playing.
world.ties = {}
local function Tie(kind) return function(guid) return world.ties[guid] == kind end end
_G.C_FriendList = { IsFriend = Tie("friend"), IsIgnoredByGuid = Tie("ignored") }
_G.C_PartyInfo = { IsGUIDInGroup = Tie("group") }
_G.IsGuildMember = Tie("guild")
-- It answers for a Battle.net account met in play too, friend or not.
_G.C_BattleNet = { GetAccountInfoByGUID = function(guid)
    if world.ties[guid] then return { isFriend = world.ties[guid] == "battlenet" } end
end }
-- A message sent comes back to its own speaker a moment later, by the event every player near gets. One
-- the client blocks raises nothing and never comes back (world.chatBlocked).
-- world.chatChanged(text) is the game slurring or masking the words on their way.
world.chatSent = {}
_G.C_ChatInfo = { InChatMessagingLockdown = function() return world.chatLockdown == true end, SendChatMessage = function(text, kind)
    table.insert(world.chatSent, kind .. ":" .. text)
    if world.chatBlocked then return end
    C_Timer.After(0.1, function()
        M.FireEvent("CHAT_MSG_" .. kind, world.chatChanged and world.chatChanged(text) or text, (world.playerName or "Tester") .. "-Realm", "", "", "", "", 0, 0, "", 0, 1,
            world.playerGUID)
    end)
end }
function _G.UnitExists() return true end
function _G.UnitIsPlayer() return false end
function _G.UnitCanAttack() return not world.npcFriendly end
function _G.UnitSex(unit) return unit == "player" and world.playerSex or world.unitSex end
function _G.UnitIsDead() return world.npcDead or false end
function _G.UnitPlayerControlled() return world.npcControlled or false end
function _G.UnitIsDeadOrGhost() return world.playerDead end
function _G.UnitIsUnit(a, b) return a == b end
function _G.UnitCreatureType() return world.creatureType end
-- The mouse UI unless a test turns the gamepad's on: read as "1", every popup an addon raises
-- unasked would go to chat instead.
local CVAR_DEFAULTS = { InputDeviceInterfaceStyle = "0" }
function _G.GetCVar(key) return world.cvars[key] or CVAR_DEFAULTS[key] or "1" end
function _G.GetCVarBool(key) return _G.GetCVar(key) == "1" end
-- Every write fires CVAR_UPDATE at once, as the client does, whoever made it.
function _G.SetCVar(key, value)
    world.cvars[key] = tostring(value)
    table.insert(world.cvarLog, { key, tostring(value) })
    M.FireEvent("CVAR_UPDATE", key, tostring(value))
end
-- The Toggle Sound key binding (Ctrl+S), as every client's FrameXML has it: effects, ambience
-- and dialog together, keyed on effects, and Master left alone.
function _G.Sound_ToggleSound()
    if _G.GetCVar("Sound_EnableAllSound") == "0" then return end
    local on = _G.GetCVar("Sound_EnableSFX") == "0" and 1 or 0
    _G.SetCVar("Sound_EnableSFX", on)
    _G.SetCVar("Sound_EnableAmbience", on)
    _G.SetCVar("Sound_EnableDialog", on)
end
-- The client refuses every file on a channel switched off, as it does a missing one.
function _G.PlaySoundFile(path, channel)
    if _G.GetCVar("Sound_EnableAllSound") == "0" or _G.GetCVar("Sound_Enable" .. (channel or "SFX")) == "0" then return false end
    if world.missing[path] or (path:find("^Sound\\") and not world.outside[path]) then return false end
    table.insert(world.played, path)
    world.playedChannels[#world.played] = channel
    return true, #world.played
end
function _G.StopSound(handle, fadeMs) table.insert(world.stopped, handle); world.lastStopFade = fadeMs end
-- How many frames CreateFrame has built, across every name and kind: a model probe built
-- once and reused shows up here as one, however many times the code that reuses it runs.
local frameCount = 0
function M.FrameCount() return frameCount end
-- How many times a PlayerModel's SetUnit has been called: the frame count alone cannot see a
-- probe that is built once but re-primed on every refresh, which is the cost that actually
-- matters (SetUnit is what starts a model loading).
local setUnitCount = 0
local setCreatureCount = 0
function M.SetUnitCount() return setUnitCount end
function M.SetCreatureCount() return setCreatureCount end
--- A mouse press on `frame`. The game's DropdownButton has a handler of its own that opens its menu, and
--- one set with SetScript runs after it, not in its place.
function M.Press(frame, button)
    if frame.gameMenus then frame:SetMenuOpen(not frame:IsMenuOpen()) end
    local script = frame:GetScript("OnMouseDown")
    if script then script(frame, button or "LeftButton") end
end

function _G.CreateFrame(kind, name, parent, template)
    frameCount = frameCount + 1
    local f = name and Frame(name) or MakeFrame(nil)
    f.frameType = kind
    f.parent = parent
    -- The game's inset has its background as a texture of its own, tiled.
    if template == "InsetFrameTemplate" then
        f.Bg = f:CreateTexture(nil, "BACKGROUND"); f.Bg.horizTile = true; f.Bg.vertTile = true
    end
    if name then _G[name] = f end
    -- Recorded so a test can ask what a panel built, the way a player reads it: a row is
    -- a control with a label, and a panel that lost one is a setting nobody can reach.
    if parent and parent.children then table.insert(parent.children, f) end
    -- The edit box a contribution is copied out of is multi-line and unbounded, neither of
    -- which the report popup's box is. `highlighted` and `multiLine` are recorded because the
    -- point of the frame is that the player presses Ctrl+C and nothing else.
    if kind == "EditBox" then
        function f:SetMultiLine(on) self.multiLine = on and true or false end
        function f:SetMaxBytes(n) self.maxBytes = n end
        function f:GetMaxBytes() return self.maxBytes or 0 end
        function f:HighlightText() self.highlighted = true end
        function f:SetAutoFocus() end
        -- A real client ignores SetFocus on an edit box that is not on screen, which is how a
        -- copy box can open with its text selected and the keyboard still on the game.
        function f:SetFocus()
            local frame = self
            while frame do
                if frame.shown == false then return end
                frame = frame.parent
            end
            self.focused = true
        end
        function f:HasFocus() return self.focused == true end
        function f:SetScript(event, fn) self.handlers = self.handlers or {}; self.handlers[event] = fn end
    end
    -- A PlayerModel only loads while it is shown, and answers nothing until it has -- so the
    -- stub refuses to answer a frame that is not currently shown, the same way a real one
    -- answers nothing to a probe that never called Show. SetUnit is counted separately from
    -- CreateFrame: a probe built once and reused would still call SetUnit on every read, and
    -- that is the cost HasGap must never pay merely to answer a yes/no question. Tracked as
    -- M.playerModel (this addon only ever keeps one) so a test can fire OnModelLoaded itself,
    -- the way a live client's asynchronous model load would -- see M.FinishModelLoad.
    if kind == "PlayerModel" then
        M.playerModel = f
        function f:SetUnit(unit) self.unit = unit; setUnitCount = setUnitCount + 1 end
        function f:GetModelFileID()
            if not self.shown or world.modelStillLoading then return nil end
            return world.modelFileID
        end
        -- Set at call time, not frame-creation time, so a test can flip M.modelCallbackDisabled
        -- after the probe already exists (it is built once and kept for the addon's whole
        -- lifetime) and still simulate a client that has never once called the handler it was
        -- asked to install -- SetScript on an unrecognised script type is a real Lua error, not
        -- a silent no-op, which is what the addon's own pcall around SetScript is guarding.
        function f:SetScript(script, fn)
            if script == "OnModelLoaded" and M.modelCallbackDisabled then
                self.scripts.OnModelLoaded = nil
                error("OnModelLoaded is not a recognised script type on this client")
            end
            self.scripts[script] = fn
        end
    end
    -- A ModelScene keeps what its camera and light were last told, and CreateActor gives an actor that
    -- keeps what it was told, so a test reads them back the way the client would draw them. `nearCalls`
    -- counts SetCameraNearClip: a view that is not re-ranked must not touch it. An actor with a model set
    -- answers IsLoaded with M.actorLoaded (a boolean, or a function of the actor), and once loaded gives
    -- GetActiveBoundingBox as M.actorBox (six numbers in a table, or a function of the actor returning one;
    -- nil for a model with no box); before that it gives nothing, as the client does.
    if kind == "ModelScene" then
        f.camera = { nearCalls = 0 }
        f.light = {}
        f.actors = {}
        function f:SetCameraPosition(x, y, z) self.camera.position = { x, y, z } end
        function f:SetCameraOrientationByYawPitchRoll(yaw, pitch, roll) self.camera.yaw, self.camera.pitch, self.camera.roll = yaw, pitch, roll end
        function f:SetCameraFieldOfView(v) self.camera.fov = v end
        function f:SetCameraNearClip(v) self.camera.near = v; self.camera.nearCalls = self.camera.nearCalls + 1 end
        function f:SetCameraFarClip(v) self.camera.far = v end
        function f:SetLightVisible(v) self.light.visible = v end
        function f:SetLightType(v) self.light.type = v end
        function f:SetLightDirection(x, y, z) self.light.direction = { x, y, z } end
        function f:SetLightDiffuseColor(r, g, b) self.light.diffuse = { r, g, b } end
        function f:SetLightAmbientColor(r, g, b) self.light.ambient = { r, g, b } end
        function f:CreateActor()
            local actor = Widget("Actor")
            actor.shown = false
            function actor:SetUseCenterForOrigin(x, y, z) self.useCenter = { x, y, z } end
            function actor:SetPosition(x, y, z) self.position = { x, y, z } end
            function actor:SetYaw(v) self.yaw = v end
            function actor:SetScale(v) self.scale = v end
            function actor:SetModelByCreatureDisplayID(id) self.displayID = id; self.modelSets = (self.modelSets or 0) + 1 end
            function actor:SetAnimation(id) self.animation = id end
            function actor:ClearModel() self.displayID = nil end
            function actor:IsLoaded()
                local loaded = M.actorLoaded
                if type(loaded) == "function" then loaded = loaded(self) end
                return self.displayID ~= nil and loaded and true or false
            end
            function actor:GetActiveBoundingBox()
                if not self:IsLoaded() then return nil end
                local box = M.actorBox
                if type(box) == "function" then box = box(self) end
                if box then return unpack(box, 1, 6) end
            end
            table.insert(self.actors, actor)
            return actor
        end
    end
    -- Kept apart from the PlayerModel above on purpose: that one is the addon's model probe,
    -- tracked as M.playerModel, and the appearance roller must never replace it.
    if kind == "DropdownButton" then
        f.gameMenus = 0
        function f:IsMenuOpen() return self.menuOpen == true end
        function f:SetMenuOpen(on)
            if on then self.gameMenus = self.gameMenus + 1 end
            self.menuOpen = on
        end
    end
    if kind == "DressUpModel" then
        -- A model with nothing loaded, or a creature the client has not cached (world.unloaded),
        -- answers with the player's own appearance (world.ownDisplay).
        -- An NPC's unit hangs or crashes the Forever client.
        function f:SetUnit(unit)
            assert(unit == "player", "DressUpModel:SetUnit on an NPC hangs the Forever client")
            self.display, self.touched = world.ownDisplay, true
        end
        function f:SetCreature(id)
            self.creature, self.touched, self.model = id, true, "creature/" .. tostring(id)
            setCreatureCount = setCreatureCount + 1
            local displays = world.creatureDisplays[id]
            local display = displays and displays[(setCreatureCount - 1) % #displays + 1] or nil
            -- A real model keeps answering with the creature it held until the new one loads.
            if world.modelLags then
                self.pending, self.pendingAt = display, world.time
            else
                self.display = display
            end
        end
        function f:ClearModel() self.creature, self.model = nil, nil end
        -- A hidden model names no file.
        function f:GetModelFileID() return self.shown and self.model and 119940 or nil end
        function f:GetDisplayInfo()
            if world.displaysUncached then return 0 end
            if not self.touched then return world.blankDisplay or 0 end
            if self.creature and world.unloaded and world.unloaded[self.creature] then return world.blankDisplay or 0 end
            if self.pending and world.time > self.pendingAt then
                self.display, self.pending = self.pending, nil
            end
            return self.display or 0
        end
    end
    return f
end

-- The minimal player draws a quest-log giver's face from its appearance id with this.
function _G.SetPortraitTextureFromCreatureDisplayID(texture, display) texture.display = display end

-- Whether this client ever calls a PlayerModel's OnModelLoaded handler at all -- unknown for
-- real, since it has not been confirmed against a live client; a test sets this true to
-- exercise the addon's fallback for that possibility instead of the fast path.
M.modelCallbackDisabled = false
M.actorLoaded = true
M.actorBox = { -0.5, -0.5, 0, 0.5, 0.5, 2 }

--- Fire the model probe's OnModelLoaded script, the way a live client would once the file has
--- actually finished loading. Probed against a live client: SetUnit followed immediately by
--- GetModelFileID answers nothing, and the same read a moment later answers the real id -- so
--- a test drives that moment explicitly rather than the addon polling for it.
function M.FinishModelLoad()
    local probe = M.playerModel
    local handler = probe and probe.scripts and probe.scripts.OnModelLoaded
    if handler then
        handler(probe)
    end
end

--- Every label under this frame, however deep: a control's own text, and the font string
--- a checkbox hangs beside itself.
function M.LabelsUnder(frame, found)
    found = found or {}
    for _, child in ipairs(frame.children or {}) do
        if child.text and child.text ~= "" then table.insert(found, child.text) end
        M.LabelsUnder(child, found)
    end
    return found
end
function _G.CreateFont(name) return Widget("Font", name) end
_G.GameFontNormal = Widget("Font", "GameFontNormal")
_G.CreateColor = _G.CreateColor or function(r, g, b, a) return { r = r, g = g, b = b, a = a } end
_G.GameTooltip = Widget("Frame", "GameTooltip")
function _G.GameTooltip_Hide() end
function _G.MouseIsOver() return false end
function _G.SetCursor() end
function _G.PlaySound(kit, channel)
    table.insert(world.kitSounds, { kit = kit, channel = channel })
end
_G.SOUNDKIT = { U_CHAT_SCROLL_BUTTON = 1115, IG_QUEST_LOG_CLOSE = 845 }
_G.HIGHLIGHT_FONT_COLOR = { r = 1, g = 1, b = 1 }
_G.NORMAL_FONT_COLOR = { r = 1, g = 0.82, b = 0 }
_G.GRAY_FONT_COLOR = { r = 0.5, g = 0.5, b = 0.5 }
_G.UIDropDownMenu_Initialize = nil
-- The Settings API as 11509 exposes it.
M.settingsCategories = {}
-- A category folds its subcategories until something expands it (Blizzard_Category.lua).
local function SettingsCategory(c)
    c.expanded = false
    function c:SetExpanded(expanded) self.expanded = expanded end
    function c:IsExpanded() return self.expanded end
    return c
end
M.modernSettings = {
    RegisterCanvasLayoutCategory = function(frame, name) local c = SettingsCategory({ frame = frame, name = name, GetID = function() return name end }); table.insert(M.settingsCategories, c); return c end,
    RegisterCanvasLayoutSubcategory = function(parent, frame, name) local c = SettingsCategory({ frame = frame, name = name, parent = parent }); table.insert(M.settingsCategories, c); return c end,
    RegisterAddOnCategory = function() end,
    OpenToCategory = function() return true end,
}
_G.Settings = M.modernSettings
M.SetClient("16001")

-- What the Places addon's playback and autoplay files reach for.
M.chat = {}
_G.DEFAULT_CHAT_FRAME = { AddMessage = function(_, text) table.insert(M.chat, text) end }

-- EventRegistry as CallbackRegistryMixin keeps it: one callback per owner and event, called with
-- the owner first.
local registry = {}
_G.EventRegistry = {
    RegisterCallback = function(_, event, func, owner)
        assert(type(event) == "string", "RegisterCallback 'event' requires string type")
        assert(type(func) == "function", "RegisterCallback 'func' requires function type")
        registry[event] = registry[event] or {}
        owner = owner or {}
        registry[event][owner] = func
        return owner
    end,
    TriggerEvent = function(_, event, ...)
        for owner, func in pairs(registry[event] or {}) do func(owner, ...) end
    end,
}
-- SetItemRef as Forever, Classic Era and TBC Anniversary have it: only the "addon" type reaches
-- an addon, through EventRegistry; any other goes to the item tooltip (M.itemRefShown).
M.itemRefShown = {}
function _G.SetItemRef(link, text, button, frame)
    local linkType = link:match("^([^:]*)")
    if linkType == "addon" then
        _G.EventRegistry:TriggerEvent("SetItemRef", link, text, button, frame)
        return
    end
    table.insert(M.itemRefShown, link)
end
world.inCombat = false
function _G.UnitAffectingCombat() return world.inCombat end
function _G.GetSubZoneText() return world.subZone or "" end
function _G.GetRealZoneText() return world.zone or "" end
-- Forever names a few areas in the zone text too, where the subzone is blank.
function _G.GetZoneText() return world.zoneText or world.zone or "" end
-- The client's minimap names the area, else the zone.
function _G.GetMinimapZoneText()
    return world.minimap or (world.subZone ~= "" and world.subZone) or world.zone or ""
end
function _G.IsInInstance() return world.inInstance == true, world.instanceType end
-- Defaults to 1: the login greeting's one exception is a brand-new character, so a test
-- that says nothing about the level is testing that case.
function _G.UnitLevel() return world.playerLevel or 1 end
_G.C_Map = {
    GetMapInfo = function(id) return { mapType = 3 } end,
    GetBestMapForUnit = function() return world.playerMapID or 1411 end,
    -- A Vector2D stand-in: real C_Map.GetPlayerMapPosition returns one with :GetXY(), or nil
    -- off the map it was asked about. world.posX unset means "not on any map", not "at 0,0" --
    -- 0,0 is a real corner, so nil has to stay reachable rather than defaulting to it.
    GetPlayerMapPosition = function(mapID, unit)
        if world.posX == nil then
            return nil
        end
        return { GetXY = function() return world.posX, world.posY end }
    end,
}
_G.C_Timer = {
    After = function(delay, fn) table.insert(timers, { at = world.time + delay, fn = fn }) end,
}
--- Where the player is standing, for the Places addon's map/position reads: GetPlayerMapID,
--- GetRealZoneText, GetSubZoneText and C_Map.GetPlayerMapPosition. `x`/`y` are optional --
--- omitting them leaves world.posX nil, which GetPlayerMapPosition reads as off any map.
function M.SetZone(t)
    world.playerMapID = t.map
    world.zone = t.zone
    world.subZone = t.subzone
    world.minimap = t.minimap
    world.zoneText = t.zoneText
    world.posX = t.x
    world.posY = t.y
end
_G.ERR_ZONE_EXPLORED = "Discovered %s."
function _G.GetGossipText() return world.gossipText or "" end
--- Put words on screen from an NPC with nothing to offer but talk: gossip text with no quest
--- panel behind it.
--- `options` are the labels the page offers, each leading to another page of gossip; see
--- PickGossipOption.
function M.ShowGossip(text, options)
    world.gossipText = text
    world.gossipOptions = options
    world.panels.GossipFrame = true
    world.npcPresent = true
end
local function GossipOptionID(i) return 1000 + i end
--- The namespaced gossip API. SetClient hands it to the clients that have one.
M.gossipAPI = {
    GetText = function() return world.gossipText or "" end,
    GetNumActiveQuests = function() return 0 end,
    GetNumAvailableQuests = function() return 0 end,
    GetOptions = function()
        local infos = {}
        for i, name in ipairs(world.gossipOptions or {}) do
            infos[i] = { name = name, gossipOptionID = GossipOptionID(i), orderIndex = i }
        end
        return infos
    end,
    SelectOption = function() end,
    SelectOptionByIndex = function() end,
}
--- The pre-namespace pair: options come back flattened as name, type, name, type...
function _G.GetGossipOptions()
    local flat = {}
    for _, name in ipairs(world.gossipOptions or {}) do
        table.insert(flat, name)
        table.insert(flat, "gossip")
    end
    return unpack(flat)
end
function _G.SelectGossipOption() end

--- The player clicking one of the page's options, through whichever API the client has. DialogueUI
--- picks by index (`byIndex`), the game's own window by id.
function M.SelectGossipOption(name, byIndex)
    for i, option in ipairs(world.gossipOptions or {}) do
        if option == name then
            if _G.C_GossipInfo and byIndex then
                _G.C_GossipInfo.SelectOptionByIndex(i)
            elseif _G.C_GossipInfo then
                _G.C_GossipInfo.SelectOption(GossipOptionID(i))
            else
                _G.SelectGossipOption(i)
            end
            return
        end
    end
    error("no gossip option " .. tostring(name))
end

--- ...and the NPC answering with `nextText` on a fresh GOSSIP_SHOW.
function M.PickGossipOption(name, nextText, byIndex)
    M.SelectGossipOption(name, byIndex)
    M.ShowGossip(nextText)
    M.FireEvent("GOSSIP_SHOW")
end

-- The book UI, which is the same API on all three targets: Era, Anniversary and Forever.
-- ItemTextFrame serves mail as well as books, which is why a test can set a creator.
function _G.ItemTextGetText() return world.itemText end
function _G.ItemTextGetItem() return world.itemTextItem end
function _G.ItemTextGetPage() return world.itemTextPage or 1 end
function _G.ItemTextGetCreator() return world.itemTextCreator end
function _G.ItemTextHasNextPage() return world.itemTextHasNext and true or false end
function _G.ItemTextGetMaterial() return world.itemTextMaterial end

-- The frame itself, not just its getters: an addon that hangs a button on the book window
-- needs something to parent it to. One of the client's own frames, created here so
-- ResetFrames keeps it -- an addon that lost the book window between tests would be
-- rebuilding its button against a frame the client never replaces.
_G.ItemTextFrame = MakeFrame("ItemTextFrame")
_G.ItemTextFrame:Hide()

-- The page itself and the arrow above it, because those are what an addon anchors to.
-- Sized and placed as both frames in Gethe/wow-ui-source do -- Classic for Era and
-- Anniversary, Mainline for Forever, which agree on all of this: the arrow 32x32 centred 75
-- right and 41 down from the top-left corner, the page 280x355 anchored 33 in from the
-- top-right and 63 down.
_G.ItemTextPrevPageButton = Widget("Button", "ItemTextPrevPageButton")
_G.ItemTextPrevPageButton:SetParent(_G.ItemTextFrame)
_G.ItemTextPrevPageButton:SetWidth(32)
_G.ItemTextPrevPageButton:SetHeight(32)
_G.ItemTextPrevPageButton:SetPoint("CENTER", _G.ItemTextFrame, "TOPLEFT", 75, -41)

_G.ItemTextScrollFrame = Widget("ScrollFrame", "ItemTextScrollFrame")
_G.ItemTextScrollFrame:SetParent(_G.ItemTextFrame)
_G.ItemTextScrollFrame:SetWidth(280)
_G.ItemTextScrollFrame:SetHeight(355)
_G.ItemTextScrollFrame:SetPoint("TOPRIGHT", _G.ItemTextFrame, "TOPRIGHT", -33, -63)

--- Put a page on screen, as ITEM_TEXT_READY would find it.
function M.ShowPage(page)
    world.itemText = page.text
    world.itemTextItem = page.title
    world.itemTextPage = page.number or 1
    world.itemTextCreator = page.creator
    world.itemTextHasNext = page.hasNext or false
    _G.ItemTextFrame:Show()
end

--- Close it, as ITEM_TEXT_CLOSED leaves things.
function M.ClosePage()
    world.itemText, world.itemTextItem, world.itemTextCreator = nil, nil, nil
    world.itemTextPage, world.itemTextHasNext = 1, false
    _G.ItemTextFrame:Hide()
end
function _G.GetGreetingText() return world.greetingText or "" end
function _G.GetNumGossipActiveQuests() return 0 end
function _G.GetNumGossipAvailableQuests() return 0 end
_G.ERR_ZONE_EXPLORED_XP = "Discovered %s: %d experience gained."
--- The real semantics: the original runs, then the hook, with the same arguments. A no-op
--- stood here, so nothing an addon installed through it ever ran - and the quest log play
--- button is drawn entirely from one of these hooks.
---@overload fun(name: string, hook: function)
function _G.hooksecurefunc(owner, name, hook)
    if hook == nil then
        owner, name, hook = _G, owner, name
    end
    local original = owner[name]
    assert(type(original) == "function", "hooksecurefunc: " .. tostring(name) .. " is not a function")
    owner[name] = function(...)
        local results = { original(...) }
        hook(...)
        return unpack(results)
    end
    return true
end
function _G.IsLoggedIn() return true end
M.locale = "enUS"
--- The client's locale, as GetLocale reports it. A test sets this to run the addon on,
--- say, a Portuguese client.
function M.SetLocale(locale) M.locale = locale end
function _G.GetLocale() return M.locale end
M.print = print
function _G.print() end
-- With the client's `limit`: strsplit("-", "a-b-c", 2) is "a", "b-c". GetIDFromGUID
-- depends on that to keep the id-bearing tail of a GUID in one piece.
function _G.strsplit(sep, str, limit)
    local out = {}
    for piece in string.gmatch(str or "", "([^" .. sep .. "]*)" .. sep .. "?") do
        table.insert(out, piece)
    end
    if out[#out] == "" then table.remove(out) end
    if limit and #out > limit then
        local tail = table.concat(out, sep, limit)
        for i = #out, limit, -1 do out[i] = nil end
        out[limit] = tail
    end
    return unpack(out)
end
-- The client's own string helpers, which stock Lua lacks.
function string.trim(str) return (str:gsub("^%s+", ""):gsub("%s+$", "")) end
function _G.wipe(t) for k in pairs(t) do t[k] = nil end return t end
table.wipe = _G.wipe

-- The client's string.format takes positional arguments (%1$s), which translations use to
-- put words in their own order; stock Lua's does not. Reordered here, then formatted plainly.
-- Replaced on the string table itself, so ("..."):format and the format global get it too.
local plainFormat = string.format
string.format = function(fmt, ...)
    if type(fmt) ~= "string" or not fmt:find("%%%d+%$") then
        return plainFormat(fmt, ...)
    end
    local args, ordered, n = { ... }, {}, 0
    local plain = fmt:gsub("%%(%d+)%$", function(index)
        n = n + 1
        ordered[n] = args[tonumber(index)]
        return "%"
    end)
    return plainFormat(plain, unpack(ordered, 1, n))
end
_G.format = string.format
_G.strlower = string.lower
_G.time = os.time
_G.strupper = string.upper
_G.strtrim = function(s) return (s:gsub("^%s+", ""):gsub("%s+$", "")) end
_G.gsub = string.gsub
_G.strfind = string.find
_G.getn = function(t) return #t end
_G.NORMAL_FONT_COLOR_CODE = "|cffffffff"
_G.GRAY_FONT_COLOR_CODE = "|cff808080"
_G.OKAY = "Okay"
_G.ENABLE = "Enable"
_G.CANCEL = "Cancel"
_G.StaticPopupDialogs = {}
--- Every popup a scenario raised, newest last, as { key = ..., dialog = ... }.
M.popups = {}
function _G.StaticPopup_Show(key, ...)
    local dialog = _G.StaticPopupDialogs[key]
    table.insert(M.popups, { key = key, dialog = dialog, args = { ... } })
    return dialog
end

--- What the first popup raised under `key` says, or nil.
function M.PopupText(key)
    for _, popup in ipairs(M.popups) do
        if popup.key == key then return popup.args[1] end
    end
end

--- Addons enabled or disabled and UI reloads a scenario asked for. Disabling is recorded
--- rather than ignored: an addon switching another off when it has nothing to switch off is a
--- bug a test should be able to see.
M.enabledAddOns, M.disabledAddOns, M.reloads = {}, {}, 0
function _G.EnableAddOn(addon) table.insert(M.enabledAddOns, addon) end
function _G.ReloadUI() M.reloads = M.reloads + 1 end
_G.SlashCmdList = {}

-- The dropdown API, enough of it that a panel can be built and a choice made. A menu is
-- not a list of frames here: it is the initializer the addon registered, run on demand.
local openMenu
function _G.UIDropDownMenu_Initialize(frame, initializer) frame.dropdownInit = initializer end
function _G.UIDropDownMenu_CreateInfo() return {} end
function _G.UIDropDownMenu_AddButton(info) if openMenu then table.insert(openMenu, info) end end
function _G.UIDropDownMenu_SetText(frame, text) frame.dropdownText = text end
function _G.UIDropDownMenu_SetWidth() end
function _G.UIDropDownMenu_EnableDropDown(frame) frame.dropdownDisabled = false end
function _G.UIDropDownMenu_DisableDropDown(frame) frame.dropdownDisabled = true end

-- The context-menu half of the API: a menu is open or it is not, and opening it runs the
-- initializer the addon registered. ToggleDropDownMenu is what gives a Blizzard menu its
-- toggling, its highlight and its closing on a click elsewhere, none of which a frame of
-- buttons gets for free.
M.openDropDown = nil
M.dropDownEntries = {}
_G.DropDownList1 = Frame("DropDownList1")
_G.DropDownList1:Hide()
local menuAPI = {}

M.openNativeMenu = nil
M.nativeMenuEntries = {}
M.nativeMenuAnchor = nil
local nativeMenuManager = { open = false }
local nativeMenuAPI = {}

local function NativeDescription(kind, text, callback)
    local description = {kind = kind, text = text, callback = callback, children = {}, releaseCallbacks = {}}
    function description:CreateButton(childText, childCallback)
        local child = NativeDescription("button", childText, childCallback)
        table.insert(self.children, child)
        return child
    end
    function description:CreateTitle(childText)
        table.insert(self.children, NativeDescription("title", childText))
    end
    function description:CreateDivider()
        table.insert(self.children, NativeDescription("divider"))
    end
    function description:AddMenuReleasedCallback(released)
        table.insert(self.releaseCallbacks, released)
    end
    return description
end

function nativeMenuManager:CloseMenus()
    self.open = false
    if M.openNativeMenu then
        for _, released in ipairs(M.openNativeMenu.releaseCallbacks or {}) do released() end
    end
    M.openNativeMenu = nil
    M.nativeMenuEntries = {}
    M.nativeMenuAnchor = nil
    M.nativeMenuOwner = nil
end
function nativeMenuManager:IsAnyMenuOpen()
    return self.open
end
function nativeMenuManager:OpenMenu(owner, root, anchor)
    self.open = true
    M.openNativeMenu = root
    M.nativeMenuEntries = root.children
    M.nativeMenuAnchor = anchor
    M.nativeMenuOwner = owner
end

function M.OpenOtherNativeMenu()
    nativeMenuManager:CloseMenus()
    nativeMenuManager:OpenMenu(nil, nativeMenuAPI.CreateRootMenuDescription())
end

function nativeMenuAPI.CreateRootMenuDescription()
    return NativeDescription("root")
end
function nativeMenuAPI.CreateContextMenu(owner, generator)
    local root = nativeMenuAPI.CreateRootMenuDescription()
    generator(owner, root)
    nativeMenuManager:OpenMenu(owner, root)
end
function nativeMenuAPI.PopulateDescription(generator, owner, root)
    generator(owner, root)
end
function nativeMenuAPI.GetManager()
    return nativeMenuManager
end
function nativeMenuAPI.CreateAnchor(...)
    return {...}
end
function nativeMenuAPI.GetDefaultContextMenuMixin()
    return "default"
end
function M.SetNativeMenuAPI(present)
    if present then
        _G.MenuUtil = nativeMenuAPI
        _G.Menu = nativeMenuAPI
        _G.MenuVariants = nativeMenuAPI
        _G.MenuResponse = {CloseAll = 4}
        _G.CreateAnchor = nativeMenuAPI.CreateAnchor
    else
        _G.MenuUtil = nil
        _G.Menu = nil
        _G.MenuVariants = nil
        _G.MenuResponse = nil
        _G.CreateAnchor = nil
        nativeMenuManager:CloseMenus()
    end
end

--- Present the context-menu API, or take it away as a client without it does.
function M.SetMenuAPI(present)
    for name, fn in pairs(menuAPI) do
        _G[name] = present and fn or nil
    end
end
function _G.ToggleDropDownMenu(level, value, frame, anchor)
    if M.openDropDown == frame then
        M.openDropDown, M.dropDownEntries = nil, {}
        _G.DropDownList1:Hide()
        _G.UIDROPDOWNMENU_OPEN_MENU = nil
        return
    end
    M.openDropDown = frame
    M.dropDownEntries = M.OpenDropdown(frame)
    frame.dropdownAnchor = anchor
    _G.DropDownList1:Show()
    _G.UIDROPDOWNMENU_OPEN_MENU = frame
end
function _G.UIDropDownMenu_CreateFrame() end
function _G.UIDropDownMenu_AddSeparator()
    if openMenu then table.insert(openMenu, { isSeparator = true }) end
end
function _G.CloseDropDownMenus()
    M.openDropDown, M.dropDownEntries = nil, {}
    _G.DropDownList1:Hide()
    _G.UIDROPDOWNMENU_OPEN_MENU = nil
end

for _, name in ipairs({ "UIDropDownMenu_Initialize", "UIDropDownMenu_CreateInfo",
    "UIDropDownMenu_AddButton", "UIDropDownMenu_SetText", "UIDropDownMenu_SetWidth",
    "UIDropDownMenu_SetSelectedValue", "ToggleDropDownMenu", "CloseDropDownMenus",
    "UIDropDownMenu_CreateFrame", "UIDropDownMenu_AddSeparator" }) do
    menuAPI[name] = _G[name]
end
function _G.UIDropDownMenu_SetSelectedValue() end

--- What opening `frame`'s menu would show: one entry per choice, in order, each with the
--- `text` a player reads, whether it is `checked`, and a `func` that picks it.
function M.OpenDropdown(frame)
    openMenu = {}
    frame.dropdownInit(frame, 1)
    local entries = openMenu
    openMenu = nil
    return entries
end

--- Pick the entry reading `text`. Returns false if the menu does not offer it.
function M.PickDropdown(frame, text)
    for _, entry in ipairs(M.OpenDropdown(frame)) do
        if entry.text == text then
            entry.func()
            return true
        end
    end
    return false
end

for _, name in ipairs({ "QuestFrameRewardPanel", "QuestFrameProgressPanel", "QuestFrameDetailPanel",
    "QuestFrameGreetingPanel", "QuestLogDetailFrame", "GossipFrame", "QuestFrame" }) do
    _G[name] = Frame(name)
end

-- The bottom-row buttons UI/ContributeButton.lua anchors beside, one pair per quest panel, as
-- Blizzard's own QuestFrame.xml names them on every client generation this addon targets.
for _, name in ipairs({ "QuestFrameAcceptButton", "QuestFrameDeclineButton", "QuestFrameCompleteButton",
    "QuestFrameGoodbyeButton", "QuestFrameCompleteQuestButton", "QuestFrameCancelButton" }) do
    _G[name] = Frame(name)
end

-- The gossip frame's Goodbye button, reachable the way current Blizzard clients (Classic Era,
-- Anniversary, and Mainline) expose it: nested under a parentKey rather than a separate
-- global. See UI/ContributeButton.lua's GossipGoodbyeButton for why a plain global is also
-- tried.
_G.GossipFrame.GreetingPanel = Frame("GossipFrameGreetingPanel")
_G.GossipFrame.GreetingPanel.GoodbyeButton = Frame("GossipFrameGreetingPanelGoodbyeButton")

-- The installed addons, as the client's addon-management API sees them. One sound pack
-- carrying the key it has always carried, until a test says otherwise.
local PACK = "TestPack"

--- Replace the installed addon list. Each entry is { folder, meta = { [tocKey] = value } }.
function M.SetAddOns(list)
    M.addons = list
end

--- The default: one loaded pack declaring the inherited TOC key.
--- Forget the popups, enables and reloads a scenario caused.
--- Forget any open context menu.
function M.ResetDropDowns()
    M.openDropDown, M.dropDownEntries = nil, {}
    nativeMenuManager:CloseMenus()
end

function M.ResetUIActions()
    for i = #M.popups, 1, -1 do M.popups[i] = nil end
    for i = #M.chat, 1, -1 do M.chat[i] = nil end
    for i = #M.enabledAddOns, 1, -1 do M.enabledAddOns[i] = nil end
    for i = #M.disabledAddOns, 1, -1 do M.disabledAddOns[i] = nil end
    M.reloads = 0
    for key in pairs(_G.StaticPopupDialogs) do _G.StaticPopupDialogs[key] = nil end
end

function M.ResetAddOns()
    M.SetAddOns({ { folder = PACK, meta = {
        ["X-VoiceOver-DataModule-Version"] = "1", Version = "1.2.1", Title = PACK } } })
end
M.ResetAddOns()

local function AddOnAt(addon)
    if type(addon) == "number" then
        return M.addons[addon]
    end
    for _, entry in ipairs(M.addons) do
        if entry.folder == addon then
            return entry
        end
    end
end

function _G.GetNumAddOns() return #M.addons end
function _G.GetAddOnInfo(i)
    local entry = AddOnAt(i)
    -- name, title, notes, loadable, reason. An entry may set loadable/reason to stand in
    -- for an addon the player has switched off or has not installed.
    if entry then
        local loadable = entry.loadable
        if loadable == nil then loadable = true end
        return entry.folder, entry.title or entry.folder, "", loadable, entry.reason
    end
end
function _G.GetAddOnMetadata(addon, key)
    local entry = AddOnAt(addon)
    -- The client's tonumber tolerates nil, LuaJIT's does not. An entry describing an addon
    -- that is not a pack carries no metadata at all.
    return entry and entry.meta and entry.meta[key] or ""
end
function _G.IsAddOnLoadOnDemand(addon)
    local entry = AddOnAt(addon)
    return entry and entry.loadOnDemand or false
end
-- Character first, the pre-11.0 order. Given a name, the client answers for all characters, so
-- an entry switched off only for this one (reason "DISABLED") is still on for some (1).
function _G.GetAddOnEnableState(character, addon)
    local entry = AddOnAt(addon or character)
    return (entry and entry.reason == "DISABLED") and 1 or 2
end
function _G.DisableAddOn(addon) table.insert(M.disabledAddOns, addon) end
-- An entry's onLoad stands in for the pack's own code running, which is where it registers.
function _G.LoadAddOn(addon)
    local entry = AddOnAt(addon)
    if entry and entry.onLoad then return entry.onLoad() end
    return true
end

local libs = {}
M.ldbObjects = {}
libs["LibDataBroker-1.1"] = { NewDataObject = function(_, name, obj) M.ldbObjects[name] = obj; return obj end }
M.dbIcons = {}
libs["LibDBIcon-1.0"] = {
    Register = function(self, name, obj, db)
        -- The real lib builds (and keeps) a button frame for every registered object,
        -- named the same way; the addon stores GetMinimapButton's answer as the anchor
        -- its compartment clicks open on. The name cache makes this the same frame a
        -- reload would see.
        local button = M.Frame("LibDBIcon10_" .. name)
        M.dbIcons[name] = { obj = obj, db = db, button = button }
        -- The real lib registers the button's compartment entry when the flag is set,
        -- through the same hook the player's toggle calls.
        if db and db.showInCompartment then
            self:AddButtonToCompartment(name)
        end
    end,
    GetMinimapButton = function(self, name)
        local icon = M.dbIcons[name]
        return icon and icon.button
    end,
    Show = function() end, Hide = function() end, Lock = function() end, Unlock = function() end, Refresh = function() end,
    -- Enough of the addon compartment for the player's wrapper to be testable: entries
    -- join the frame's list and leave it again, and nothing happens on the clients
    -- (every one before the modern) without the frame. Like the real lib, adding sets the
    -- db's flag and removing clears it to nil.
    AddButtonToCompartment = function(self, name)
        if not _G.AddonCompartmentFrame then return end
        local icon = M.dbIcons[name]
        if not icon then return end
        if icon.db then icon.db.showInCompartment = true end
        icon.compartmentData = { text = name, icon = icon.obj.icon or "" }
        table.insert(_G.AddonCompartmentFrame.registeredAddons, icon.compartmentData)
    end,
    RemoveButtonFromCompartment = function(self, name)
        if not _G.AddonCompartmentFrame then return end
        local icon = M.dbIcons[name]
        if icon and icon.compartmentData then
            local list = _G.AddonCompartmentFrame.registeredAddons
            for i = 1, #list do
                if list[i] == icon.compartmentData then
                    table.remove(list, i)
                    icon.compartmentData = nil
                    if icon.db then icon.db.showInCompartment = nil end
                    return
                end
            end
        end
    end,
}
_G.LibStub = setmetatable({
    -- Real enough to let a genuinely-vendored LibStub library (LibDeflate, so far) register
    -- itself when its own source is dofile'd in a test, unlike the no-op this used to be: that
    -- no-op only ever went unnoticed because every other library here is hand-faked above
    -- rather than loaded for real, so nothing had called NewLibrary and expected a table back.
    NewLibrary = function(_, major) libs[major] = libs[major] or {}; return libs[major] end,
    GetLibrary = function(_, name) return libs[name] end,
}, { __call = function(_, name) return libs[name] end })

local function EmbedTimers(addon)
    function addon:ScheduleTimer(fn, delay, ...)
        local timer = { at = world.time + delay, fn = fn, args = { n = select("#", ...), ... } }
        table.insert(timers, timer)
        return timer
    end
    function addon:ScheduleRepeatingTimer(fn, interval)
        local timer = { at = world.time + interval, fn = fn, interval = interval }
        table.insert(timers, timer)
        return timer
    end
    function addon:CancelTimer(timer)
        if timer then timer.at = nil end
    end
    return addon
end
libs["AceTimer-3.0"] = { Embed = function(_, target) return EmbedTimers(target) end }

-- The addons registered with AceAddon, by name. SpokenQuests asks after the players of its
-- own lineage here and stops the ones it finds, so a scenario describing an old install has
-- to register it before loading the addon: see M.SetLoadedPlayers.
M.aceAddons = {}
libs["AceAddon-3.0"] = {
    GetAddon = function(_, name) return M.aceAddons[name] end,
    NewAddon = function(_, name)
        local addon = EmbedTimers({ name = name })
        function addon:RegisterEvent() end
        function addon:UnregisterEvent() end
        M.aceAddons[name] = addon
        return addon
    end,
}

--- The old players a scenario has loaded, by AceAddon name, replacing any from the last one.
--- Each records the Disable call the way the real addon's own would be asked to stop.
function M.SetLoadedPlayers(names)
    M.aceAddons = {}
    for _, name in ipairs(names or {}) do
        M.aceAddons[name] = { name = name, Disable = function(self) self.stopped = true end }
    end
end

local function DeepCopy(value)
    if type(value) ~= "table" then return value end
    local copy = {}
    for key, item in pairs(value) do copy[key] = DeepCopy(item) end
    return copy
end
M.DeepCopy = DeepCopy

-- Enough of AceDB for migrations to be testable: an existing saved table named `name`
-- is read the way AceDB reads it -- profiles.Default over the defaults, the first char
-- entry over the char defaults, global as is -- and the db keeps a handle to it.
local function Merge(base, over)
    local out = DeepCopy(base or {})
    for k, v in pairs(over or {}) do
        if type(v) == "table" and type(out[k]) == "table" then out[k] = Merge(out[k], v) else out[k] = DeepCopy(v) end
    end
    return out
end
-- What AceDB does to a section at logout: drop every value equal to its default and every
-- table left empty by that.
local function StripDefaults(section, defaults)
    if type(section) ~= "table" or type(defaults) ~= "table" then return end
    for key, default in pairs(defaults) do
        local value = section[key]
        if type(value) == "table" and type(default) == "table" then
            StripDefaults(value, default)
            if next(value) == nil then section[key] = nil end
        elseif value == default then
            section[key] = nil
        end
    end
end
local databases = {}
libs["AceDB-3.0"] = {
    New = function(_, name, defaults)
        local sv = type(_G[name]) == "table" and _G[name] or {}
        _G[name] = sv
        sv.profiles = sv.profiles or {}
        sv.profiles.Default = Merge(defaults.profile, sv.profiles.Default)
        -- The profile this character starts on: a test sets M.StartProfile to be another character.
        local startName = M.StartProfile or "Default"
        sv.profiles[startName] = Merge(defaults.profile, sv.profiles[startName])
        sv.char = sv.char or {}
        local charKey = next(sv.char) or "Tester - Realm"
        sv.char[charKey] = Merge(defaults.char, sv.char[charKey])
        sv.global = sv.global or {}
        local db = { profile = sv.profiles[startName], char = sv.char[charKey], global = sv.global, sv = sv,
            keys = { char = charKey }, defaults = defaults }
        -- Fired as AceDB's CallbackHandler fires them: a method name is called on its target.
        local handlers = {}
        db.RegisterCallback = function(target, event, method)
            handlers[event] = handlers[event] or {}
            table.insert(handlers[event], { target = target, method = method })
        end
        local function Fire(event, ...)
            for _, handler in ipairs(handlers[event] or {}) do
                if type(handler.method) == "string" then
                    handler.target[handler.method](handler.target, event, ...)
                else
                    handler.method(event, ...)
                end
            end
        end
        function db:Shutdown()
            StripDefaults(self.profile, defaults.profile)
            StripDefaults(self.global, defaults.global)
        end
        table.insert(databases, db)
        -- The profile half of AceDB, which the settings panels offer inline.
        local current = startName
        function db:GetCurrentProfile() return current end
        function db:GetProfiles()
            local names = {}
            for name in pairs(sv.profiles) do table.insert(names, name) end
            table.sort(names)
            return names
        end
        function db:SetProfile(name)
            sv.profiles[name] = sv.profiles[name] or Merge(defaults.profile, nil)
            current = name
            self.profile = sv.profiles[name]
            Fire("OnProfileChanged", self, name)
        end
        function db:ResetProfile()
            sv.profiles[current] = Merge(defaults.profile, nil); self.profile = sv.profiles[current]
            Fire("OnProfileReset", self)
        end
        function db:CopyProfile(name)
            sv.profiles[current] = Merge(sv.profiles[name], nil); self.profile = sv.profiles[current]
            Fire("OnProfileCopied", self, name)
        end
        function db:DeleteProfile(name) sv.profiles[name] = nil end
        return db
    end,
}

--- A logout or /reload as the client runs it: AceDB's own PLAYER_LOGOUT handler is registered
--- when the library loads, before any addon's, so every database has stripped its defaults
--- before the addons' PLAYER_LOGOUT handlers run.
function M.Logout()
    for _, db in ipairs(databases) do db:Shutdown() end
    M.FireEvent("PLAYER_LOGOUT")
end

--- Load the Spoken player addon against this stub and return its private environment.
--- Loads exactly what its addon.xml and then Contribute.xml list, in order (a Blizzard-client
--- .toc's order), then initialises the saved variables the way ADDON_LOADED would.
function M.LoadSpoken(addonDirectory)
    for _, file in ipairs({ "Environment", "Version", "Core", "Languages", "Texts", "Interface", "Content", "SoundUtils", "Callbacks", "SoundQueue", "Sources", "Developer", "OtherSounds",
        "BackgroundSound", "Strings", "Locale/deDE", "Locale/esES", "Locale/frFR", "Locale/ptBR", "Locale/ruRU", "Locale/koKR", "Locale/zhCN",
        "Locale/zhTW", "Data/DeveloperList", "PackUpdates", "UI/DeveloperTooltip", "UI/Layout", "UI/DialogueUITheme", "UI/Transcript", "UI/Subtitle", "UI/WordMarks", "UI/Search", "UI/Portrait", "UI/StaticPortrait", "UI/Actions", "UI/PlaybackControl", "UI/Snap", "UI/Face", "UI/Narrators", "UI/PlayerFrame",
        "UI/MinimalPlayer", "UI/Ellesmere", "UI/DialogueUIPlayer", "UI/DialogueUITransitions", "UI/MinimapButton", "UI/History",
        -- Real LibDeflate, not a hand-faked stub library: Contribute:Encode's round trip through
        -- actual compression is the point of testing it at all.
        "UI/Options", "UI/DialogueUIOptions", "UI/Welcome", "API", "Data/LanguageWords", "Unreadable", "Libs/LibDeflate/LibDeflate", "Compat", "UI/ContributeBox", "Contribute", "Gather", "Chat", "Feedback", "VoiceNotice", "SlowReload" }) do
        dofile(addonDirectory .. file .. ".lua")
    end
    -- Azeroth's Compendium, its dungeons and its text view (Compendium.xml).
    dofile(addonDirectory .. "Data/Dungeons.lua")
    dofile(addonDirectory .. "UI/TextView.lua")
    dofile(addonDirectory .. "UI/Compendium.lua")
    local env = _G.SpokenEnv
    env.Addon:InitDB()
    env.Texts:Load()
    env.Interface:Load()
    env.Content:Load()
    -- The suites time the queue by each module's own gap; the player's pause between lines has
    -- a test of its own (queue_test).
    env.Addon.db.profile.Audio.LineGap = 0
    -- These suites exercise the original layout, not the subtitles a first install shows
    -- (defaults_test pins those). The Minimal Classic layout, including switching back to
    -- this one, has its own UI/timer fixture.
    env.Addon.db.profile.Frame.Style = "classic"
    -- The world is entered at once in these suites: pages register as they are asked for.
    -- parts_test sets holdPages to see them held until then.
    if not M.holdPages then env.Options:ReleasePages() end
    return env
end

--- The Spoken_Developer module, loaded as the client loads it: its .toc's Lua files in order, each
--- handed the folder's name and one table, then its ADDON_LOADED. Its saved variables start empty.
--- Load Spoken first: the module registers with it as its files load.
function M.LoadDeveloper(addonDirectory)
    _G.SpokenDeveloperDB = nil
    local ns = {}
    local toc = assert(io.open(addonDirectory .. "Spoken_Developer.toc")):read("*a")
    for line in toc:gmatch("[^\r\n]+") do
        if line:match("%.lua$") and not line:match("^#") then
            local path = line:gsub("\\", "/")
            assert(loadfile(addonDirectory .. path))("Spoken_Developer", ns)
        end
    end
    M.FireEvent("ADDON_LOADED", "Spoken_Developer")
    return ns
end

--- Forget every scheduled timer. A test that loads a fresh player must call this, or the
--- previous player's clip timers and retry ticker keep firing into the new one.
function M.ResetTimers()
    for i = #timers, 1, -1 do timers[i] = nil end
end

--- Load the Places addon's playback files the way the client would -- each chunk receives
--- the addon name and the shared table as varargs -- against a hand-built SpokenPlaces table
--- carrying the few Core.lua facts Audio.lua and Autoplay.lua read. Returns that table.
--- Spoken's UI/Compendium.lua too where Spoken has not loaded it: a clip's header is the place
--- above, from its tree.
function M.LoadPlaces(addonDirectory, SpokenPlaces)
    if not _G.SpokenCompendium then dofile(addonDirectory .. "../Spoken/UI/Compendium.lua") end
    for _, file in ipairs({ "History", "Audio", "Autoplay" }) do
        local chunk = assert(loadfile(addonDirectory .. file .. ".lua"))
        chunk("Spoken_Places", SpokenPlaces)
    end
    return SpokenPlaces
end

--- Reset every piece of sound state a test can observe.
function M.ResetSound()
    for _, key in ipairs({ "played", "playedChannels", "stopped", "kitSounds", "missing", "outside", "cvars", "cvarLog" }) do
        world[key] = {}
    end
end

--- The quest log of a client that draws the modern map-attached one: no QuestLogFrame, no
--- QuestLog_Update and no GetQuestLogTitle, rows out of an unnamed frame pool, and one
--- global function that redraws the list. `quests` is a list of { questID, title, level, tag,
--- storyline, typeIcon, titleY, shortAnchor }: `tag` is the type in words ("(Elite)"), the next
--- two the icons; the title is anchored `titleY` pixels off its end, in the form of SetPoint
--- that leaves the relative point out when `shortAnchor` is set.
function M.SetModernQuestLog(quests)
    local scroll = _G.CreateFrame("ScrollFrame", "QuestScrollFrame")
    scroll.Contents = _G.CreateFrame("Frame", nil, scroll)

    -- Every row the pool has made, and the ones a redraw has handed out, in order.
    local rows, active = {}, {}
    scroll.titleFramePool = {
        active = active,
        GetNumActive = function(self) return getn(self.active) end,
        Acquire = function(self)
            local row = rows[getn(self.active) + 1]
            table.insert(self.active, row)
            return row
        end,
        ReleaseAll = function(self)
            for index = getn(self.active), 1, -1 do self.active[index] = nil end
        end,
        EnumerateActive = function(self)
            local index = 0
            return function()
                index = index + 1
                return self.active[index]
            end
        end,
    }

    local titles = {}
    local descriptions = {}
    for _, quest in ipairs(quests) do
        local row = _G.CreateFrame("Button", nil, scroll.Contents)
        row.quest = quest
        row.questID = quest.questID
        row.Text = row:CreateFontString()
        row.Checkbox = _G.CreateFrame("Frame", nil, row)
        row.TagText = row:CreateFontString()
        row.StorylineTexture = row:CreateTexture()
        row.TagTexture = row:CreateTexture()
        table.insert(rows, row)
        titles[quest.questID] = quest.title
        descriptions[getn(rows)] = quest.description
    end
    world.cvars.questPOI = "0"

    -- The details view the list opens a quest into, and the one function that opens it.
    local map = _G.CreateFrame("Frame", "QuestMapFrame")
    map.DetailsFrame = _G.CreateFrame("Frame", nil, map)
    map.DetailsFrame.BackFrame = _G.CreateFrame("Frame", nil, map.DetailsFrame)
    -- The strip's own button, which is what anything else put on that line is measured against.
    map.DetailsFrame.BackFrame.BackButton = _G.CreateFrame("Button", nil, map.DetailsFrame.BackFrame)
    map.DetailsFrame.BackFrame.BackButton:SetSize(90, 22)
    map.DetailsFrame.BackFrame.BackButton:SetPoint("LEFT", map.DetailsFrame.BackFrame, "LEFT", 11, 4)
    function _G.QuestMapFrame_ShowQuestDetails(questID)
        map.DetailsFrame.questID = questID
    end

    _G.C_QuestLog = {
        GetTitleForQuestID = function(questID) return titles[questID] end,
        GetNumQuestLogEntries = function() return getn(rows) end,
        GetLogIndexForQuestID = function(questID)
            for index, row in ipairs(rows) do
                if row.quest.questID == questID then return index end
            end
        end,
    }
    -- The modern log's text is asked for by entry index; it has no selection to read it from.
    _G.GetQuestLogQuestText = function(index)
        return descriptions[index], ""
    end
    -- What the client redraws the list through, and what the overlay hooks. Each row is laid out
    -- as Forever's QuestLogQuests_AddQuestButton does: handed out with its quest, the title
    -- ended against the type in words or else the storyline icon, which is placed left of the
    -- type icon or at the checkbox, and hidden at the left of the icons when the quest has none.
    _G.QuestLogQuests_Update = function()
        scroll.titleFramePool:ReleaseAll()
        for _ = 1, getn(rows) do
            local row = scroll.titleFramePool:Acquire()
            local quest = row.quest
            row.questID = quest.questID
            -- The row's own text carries the level prefix the quest log draws with it.
            row.Text:SetText(format("[%d] %s", quest.level or 1, quest.title))
            row.TagText:SetShown(quest.tag ~= nil)
            local end_ = quest.tag and row.TagText or row.StorylineTexture
            if quest.tag then
                row.TagText:SetText(quest.tag)
            end
            if quest.shortAnchor then
                row.Text:SetPoint("RIGHT", end_, -4, quest.titleY or 0)
            else
                row.Text:SetPoint("RIGHT", end_, "LEFT", -4, quest.titleY or 0)
            end
            row.TagTexture:SetShown(quest.typeIcon and true or false)
            row.StorylineTexture:SetShown(quest.storyline and true or false)
            row.StorylineTexture:ClearAllPoints()
            if quest.storyline and quest.typeIcon then
                row.StorylineTexture:SetPoint("RIGHT", row.TagTexture, "LEFT", -2, 0)
            elseif quest.storyline then
                row.StorylineTexture:SetPoint("RIGHT", row.Checkbox, "LEFT", -4, 0)
            elseif quest.typeIcon then
                row.StorylineTexture:SetPoint("LEFT", row.TagTexture, "LEFT", 0, 0)
            else
                row.StorylineTexture:SetPoint("LEFT", row.Checkbox, "LEFT", 0, 0)
            end
        end
    end

    M.questLogRows = rows
    M.questLogPOIButtons = {}
    return scroll
end

--- The objective icons the quest log draws beside its rows when "Quest objectives" is on:
--- one small button per quest, pooled beside the rows rather than parented to them.
function M.SetQuestLogPOIIcons(shown)
    for _, poiButton in ipairs(M.questLogPOIButtons or {}) do
        poiButton:Hide()
    end
    M.questLogPOIButtons = {}
    -- The setting the client asks before it hands a row its icon.
    world.cvars.questPOI = shown and "1" or "0"
    if not shown then
        return
    end
    for _, row in ipairs(M.questLogRows or {}) do
        local poiButton = _G.CreateFrame("Button", nil, row:GetParent())
        poiButton.questID = row.questID
        poiButton:SetSize(20, 20)
        poiButton:SetPoint("TOPLEFT", row, "TOPLEFT", 6, -4)
        table.insert(M.questLogPOIButtons, poiButton)
    end
end

--- Load the quests addon against this stub, on top of a booted Spoken player, and return
--- its private environment. The three UI modules the dispatch path touches but which
--- decide nothing about which line is read are stubbed with answer-everything tables.
function M.LoadQuests(addonDirectory, spokenDirectory)
    local env = M.LoadSpoken(spokenDirectory)
    env.Addon:Enable()

    dofile(addonDirectory .. "Environment.lua")
    local VO = _G.VoiceOver
    for _, module in ipairs({ "QuestOverlayUI", "Options" }) do
        VO[module] = setmetatable({}, { __index = function() return function() end end })
    end
    for _, file in ipairs({ "Version", "Enums", "Utils", "NPCModel", "Language", "Debug", "Strings", "Locale/deDE", "Locale/esES",
        "Locale/frFR", "Locale/ptBR", "Locale/ruRU", "Locale/koKR", "Locale/zhCN", "Locale/zhTW", "FuzzySearch",
        "EasterEggs", "Variants", "DataModules", "ReportButton", "Player", "GreetingFirst", "Barks", "VoiceOver", "Contribute" }) do
        dofile(addonDirectory .. file .. ".lua")
    end
    return VO, env
end

--- The quests addon with its real quest log overlay and its compatibility branches, which
--- LoadQuests stubs out: what draws the play button beside a quest in the quest log. Build
--- the client's quest log first - the overlay branches are chosen as Compatibility loads.
function M.LoadQuestsOverlay(addonDirectory, spokenDirectory)
    local VO, env = M.LoadQuests(addonDirectory, spokenDirectory)
    dofile(addonDirectory .. "QuestOverlayUI.lua")
    dofile(addonDirectory .. "Compatibility.lua")
    return VO, env
end

--- The quests addon with no player at all: what a hand-install without the optional
--- dependency loads. LoadQuests boots the player first; this deliberately does not.
function M.LoadQuestsAlone(addonDirectory)
    dofile(addonDirectory .. "Environment.lua")
    local VO = _G.VoiceOver
    for _, module in ipairs({ "QuestOverlayUI", "Options" }) do
        VO[module] = setmetatable({}, { __index = function() return function() end end })
    end
    for _, file in ipairs({ "Version", "Enums", "Utils", "NPCModel", "Language", "Debug", "Strings", "FuzzySearch", "EasterEggs", "Variants",
        "DataModules", "ReportButton", "Player", "GreetingFirst", "Barks", "VoiceOver", "Contribute" }) do
        dofile(addonDirectory .. file .. ".lua")
    end
    return VO
end

--- The quests addon's settings pages, quests', gossip's and NPC chat's (VO.GossipSettingsPanel), which the
--- dispatch tests have no use for: their files, on top of an addon already loaded by
--- LoadQuests or LoadQuestsAlone. Returns the quests page.
function M.LoadQuestsPanel(addonDirectory, VO)
    -- SettingsPanel builds its DialogueUI section only with the bridge loaded; a bridge test
    -- has loaded and hooked its own already.
    if not VO.DialogueUIBridge then dofile(addonDirectory .. "UI/DialogueUIBridge.lua") end
    dofile(addonDirectory .. "UI/SettingsPanel.lua")
    dofile(addonDirectory .. "UI/MutedList.lua")
    dofile(addonDirectory .. "UI/GossipSettingsPanel.lua")
    dofile(addonDirectory .. "UI/ChatterSettingsPanel.lua")
    return VO.SettingsPanel
end

--- Kept for one release: the pre-cutover loader name.
M.LoadPlayer = function(addonDirectory)
    local VO = M.LoadQuests(addonDirectory, addonDirectory .. "../Spoken/")
    return VO
end

-- Everything named up to here is the client's own; ResetFrames keeps these.
M.MarkBaseFrames()

return M

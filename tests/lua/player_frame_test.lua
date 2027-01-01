-- The player's UI, as far as it can be seen without a client: the frame loads, shows and
-- hides with the queue, names the head and lists
-- the rows with their held reason, picks a portrait renderer and falls back, lays out the
-- actions a clip brings, owns the one minimap button, and registers its settings.
-- Run with `make test-player`. Layout and pixels are checked in game.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local world = stub.world
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)
--- Expect on what `fn` returns. A part the window lacks fails the expectation, not the run.
local function ExpectOf(name, fn, want)
    local ok, got = pcall(fn)
    if not ok then got = "error: " .. tostring(got) end
    Expect(name, got, want)
end

local function Boot(client)
    stub.SetClient(client or "16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
    stub.settingsCategories = {}; stub.ldbObjects = {}; stub.dbIcons = {}
    local env = stub.LoadSpoken(SPOKEN)
    env.Addon:Enable()   -- what PLAYER_LOGIN does: builds the frame, the button, the panel
    local quests = env.Sources:Register("quests", { title = "Quests", addon = "Spoken_Quests", order = 1 })
    local places = env.Sources:Register("places", { title = "Places", addon = "Spoken_Places", order = 2 })
    return env, quests, places
end

---------------------------------------------------------------- loads, shows, hides
local env, quests, places = Boot()
-- Refresh greys a slider out with SetEnabled, and without it where a slider has none.
do
    local test = _G.SpokenLayout.New(CreateFrame("Frame"), 25, -16)
    local live = false
    local slider = test:Slider("Test", 0, 1, 0.1, function() return 0.5 end, function() end)
    test:Requires(slider, function() return live end, "off")
    stub.absentAPI.SetEnabled = true
    local ok = pcall(test.Refresh, test)
    stub.absentAPI.SetEnabled = nil
    Expect("a slider greys out where sliders have no SetEnabled", ok and slider.layoutSlider.enabled, false)
end
local F = env.PlayerFrame
Expect("the frame exists after Enable", F.frame ~= nil, true)
Expect("hidden while the queue is empty", F.frame:IsShown(), false)
local a = H.Clip({ present = { header = "Eagan Peltskinner", label = "Wolves Across the Border",
    bullet = "quest-accept", portrait = { kind = "none" } } })
quests:Enqueue(a)
Expect("shown once something is queued", F.frame:IsShown(), true)
Expect("the header is the clip's", F.frame.container.name:GetText(), "Eagan Peltskinner")
ExpectOf("...and the line's name after it and a dot, as the other windows show both", function()
    local label = F.frame.container.label
    return tostring(label:IsShown()) .. "|" .. label:GetText() .. "|" .. tostring(label.anchor.relativeTo == F.frame.container.name)
end, "true|• Wolves Across the Border|true")
env.SoundQueue:RemoveAllSoundsFromQueue()
Expect("hidden again when the queue empties", F.frame:IsShown(), false)
quests:Enqueue(H.Clip({ key = "b:1", present = { header = "A Letter Home", portrait = { kind = "none" } } }))
Expect("a line with no label is named by its header, never by its key",
    F.frame.container.name:GetText(), "A Letter Home")
env.SoundQueue:RemoveAllSoundsFromQueue()
ExpectOf("...said once: nothing after it", function() return F.frame.container.label:IsShown() end, false)
-- A quest event with no title, neither a greeting nor gossip, has an empty label.
quests:Enqueue(H.Clip({ key = "q:1", present = { header = "Thrall", label = "", portrait = { kind = "none" } } }))
ExpectOf("an empty label is no label: the speaker alone, no dot after him", function()
    return F.frame.container.name:GetText() .. "|" .. tostring(F.frame.container.label:IsShown())
end, "Thrall|false")
ExpectOf("...and the Small Window's title and speaker read the same", function()
    local clip = env.SoundQueue:GetCurrentSound()
    return env.Actions.Label(clip) .. "|" .. env.Actions.Speaker(clip)
end, "Thrall|")
env.SoundQueue:RemoveAllSoundsFromQueue()
ExpectOf("a line with neither a header nor a label has no title, its key never shown", function()
    local key = "q:123:accept:456"
    return env.Actions.Label({ key = key, present = {} }) .. "|" .. env.Actions.Label({ key = key }) .. "|"
        .. env.Actions.Speaker({ key = key, present = {} })
end, "||")
-- A place's story: the zone, then the subzone whose story it is (#543).
places:Enqueue(H.Clip({ key = "s:1436:moonbrook", present = { header = "Westfall", label = "Moonbrook", bullet = "zone",
    portrait = { kind = "none" } } }))
ExpectOf("a subzone's story names the zone, then the subzone", function()
    return F.frame.container.name:GetText() .. " " .. F.frame.container.label:GetText()
end, "Westfall • Moonbrook")
env.SoundQueue:RemoveAllSoundsFromQueue()
-- A zone's own story is headed by its continent.
places:Enqueue(H.Clip({ key = "z:1436", present = { header = "Eastern Kingdoms", label = "Westfall", bullet = "zone",
    portrait = { kind = "none" } } }))
ExpectOf("a zone's own story names the continent, then the zone", function()
    return F.frame.container.name:GetText() .. " " .. F.frame.container.label:GetText()
end, "Eastern Kingdoms • Westfall")
env.SoundQueue:RemoveAllSoundsFromQueue()
-- An area whose zone has no name is headed by its own name.
places:Enqueue(H.Clip({ key = "s:1436:moonbrook", present = { header = "Moonbrook", label = "Moonbrook", bullet = "zone",
    portrait = { kind = "none" } } }))
ExpectOf("...a place named twice is named once", function() return F.frame.container.label:IsShown() end, false)
env.SoundQueue:RemoveAllSoundsFromQueue()

-- A short row: the line's name gives way first, then the speaker's.
local function Row(header, label)
    quests:Enqueue(H.Clip({ present = { header = header, label = label, portrait = { kind = "none" } } }))
end
local name, title = F.frame.container.name, F.frame.container.label
local long = string.rep("The Defias Brotherhood ", 6)
Row("Gryan Stoutmantle", long)
ExpectOf("a long line's name is cut to the room left, past the speaker's name in full", function()
    return tostring(name.width == #"Gryan Stoutmantle" * 7 + 1) .. " " .. tostring(title:IsShown())
        .. " " .. tostring(title.width < #(". " .. long) * 7 + 1) .. " " .. tostring(title.anchor.x == name.width + 6)
end, "true true true true")
local room = name.width + 6 + title.width
ExpectOf("...and pointing at it shows the whole of it", function()
    local hover = F.frame.container.labelHover
    hover:GetScript("OnEnter")(hover)
    return tostring(hover:IsShown()) .. " " .. _G.GameTooltip.text
end, "true " .. long)
env.SoundQueue:RemoveAllSoundsFromQueue()
Row("Gryan Stoutmantle", "Wolves Across the Border")
ExpectOf("...which a line's name in full does not need", function() return F.frame.container.labelHover:IsShown() end, true)
env.SoundQueue:RemoveAllSoundsFromQueue()
Row(string.rep("W", math.floor((room - 27) / 7)), long)
ExpectOf("...not drawn at all where only a fragment of it would fit", function()
    -- As an addon that recolours the window's text would.
    title:SetTextColor(1, 1, 1, 1)
    return title:IsShown()
end, false)
ExpectOf("...and back once the row has room for it", function()
    name:SetText("W")
    F:LayoutHeader()
    return title:IsShown()
end, true)
env.SoundQueue:RemoveAllSoundsFromQueue()
Row(string.rep("W", 200), long)
ExpectOf("...nor where the speaker's name takes the whole row, which is cut to it", function()
    return tostring(title:IsShown()) .. " " .. tostring(name.width == room)
end, "false true")
env.SoundQueue:RemoveAllSoundsFromQueue()
-- A short line's name is drawn where it fits whole, though less room is left than the least a cut one
-- takes ("...").
Row(string.rep("W", math.floor((room - 6 - 1 - 40) / 7)), "A")
ExpectOf("a line's name shorter than the least that is cut is drawn whole in the room it fits", function()
    return tostring(title:IsShown()) .. " " .. tostring(title.width == #"• A" * 7 + 1)
end, "true true")
env.SoundQueue:RemoveAllSoundsFromQueue()
-- The count of lines waiting takes its room from the line's name, which is cut to what is left.
env, quests, places = Boot(); F = env.PlayerFrame
places:AddGate(function() return "in combat" end)
places:Enqueue(H.Clip({ present = { header = "Durotar", label = "Valley of Trials", bullet = "zone", portrait = { kind = "none" } } }))
Row("Gryan Stoutmantle", long)
name, title = F.frame.container.name, F.frame.container.label
ExpectOf("with a line waiting, the line's name is cut short of the count, which stands on the row", function()
    local tail = F.tail:Room()
    return tostring(tail > 0) .. " " .. tostring(name.width + 6 + title.width + tail == room)
end, "true true")
env.SoundQueue:RemoveAllSoundsFromQueue()

env.Addon:SetPlayerStyle("none")
quests:Enqueue(H.Clip())
Expect("Voice Only keeps it hidden with a queue", F.frame:IsShown(), false)
env.Addon:SetPlayerStyle("classic")
env.SoundQueue:RemoveAllSoundsFromQueue()

---------------------------------------------------------------- fading in and out
-- The window fades in as a line starts and out when the queue empties, its 3D portrait with it (a
-- model takes no alpha from its parent), the words staying until it has gone.
env, quests, places = Boot(); F = env.PlayerFrame
quests:Enqueue(H.Clip({ present = { header = "Thrall", transcript = "Lok'tar ogar.",
    portrait = { kind = "model", creatureID = 4949 } } }))
Expect("a line starting: the window shown, from clear", tostring(F.frame:IsShown()) .. " " .. F.frame:GetAlpha(), "true 0")
F.fader:Step(0.125)
ExpectOf("...halfway in, the model as faded as the window", function()
    return tostring(F.frame:GetAlpha() > 0 and F.frame:GetAlpha() < 1) .. " "
        .. tostring(F.frame.portrait.model:GetAlpha() == F.frame:GetAlpha())
end, "true true")
F.fader:Step(1)
Expect("...then whole", F.frame:GetAlpha(), 1)
env.SoundQueue:RemoveAllSoundsFromQueue()
ExpectOf("the queue empty: still shown, fading out, the words held for it", function()
    return tostring(F.frame:IsShown()) .. " " .. tostring(env.Transcript.held)
end, "true true")
F.fader:Step(0.2)
ExpectOf("...the model fading with it", function() return F.frame.portrait.model:GetAlpha() < 1 end, true)
F.fader:Step(1)
ExpectOf("...then hidden, the words let go", function()
    return tostring(F.frame:IsShown()) .. " " .. tostring(env.Transcript.held)
end, "false nil")

-- From one line to the next: the window fades out whole with the first line's name and words,
-- and fades in with the next's.
env, quests, places = Boot(); F = env.PlayerFrame
local first = H.Clip({ present = { header = "Thrall", transcript = "Lok'tar ogar.", portrait = { kind = "none" } } })
local second = H.Clip({ present = { header = "Cairne", transcript = "Walk with the Earth Mother.", portrait = { kind = "none" } } })
quests:Enqueue(first); quests:Enqueue(second)
F.fader:Step(1)
env.SoundQueue:RemoveSoundFromQueue(first)
ExpectOf("the next line: the window fading out, still the first line's, its words held", function()
    return tostring(F.frame:IsShown()) .. " " .. F.frame.container.name:GetText() .. " " .. tostring(env.Transcript.held)
        .. " " .. tostring(F.fader:Leaving())
end, "true Thrall true true")
F.fader:Step(1)
ExpectOf("...then fading in with the next line's", function()
    return tostring(F.frame:IsShown()) .. " " .. F.frame.container.name:GetText() .. " " .. tostring(env.Transcript.held)
        .. " " .. tostring(F.fader:Leaving()) .. " " .. tostring(F.frame:GetAlpha() < 1)
end, "true Cairne nil false true")
F.fader:Step(1)
Expect("...all the way", F.frame:GetAlpha(), 1)
env.SoundQueue:RemoveAllSoundsFromQueue()

-- DialogueUI hides the interface while its dialog is open, and the window with it, but not the
-- 3D portrait: the whole window goes, and comes back when the dialog closes on a line playing on.
_G.DUIQuestFrame = CreateFrame("Frame")
_G.DUIQuestFrame:Hide()
env, quests, places = Boot(); F = env.PlayerFrame
quests:Enqueue(H.Clip({ present = { header = "Thrall", portrait = { kind = "none" } } }))
F.fader:Step(1)
_G.DUIQuestFrame:Show()
F:Update()
F.fader:Step(1)
Expect("a DialogueUI dialog open: the window gone", F.frame:IsShown(), false)
_G.DUIQuestFrame:Hide()
F:Update()
F.fader:Step(1)
Expect("...back when it closes on the line playing", tostring(F.frame:IsShown()) .. " " .. F.frame:GetAlpha(), "true 1")
_G.DUIQuestFrame:Show()
env.Addon:SetPlayerHost(_G.DUIQuestFrame)
F.fader:Step(1)
Expect("...and kept with Show Spoken Over DialogueUI on, the window put over the dialog", F.frame:IsShown(), true)
env.Addon:SetPlayerHost(nil)
_G.DUIQuestFrame = nil
env.SoundQueue:RemoveAllSoundsFromQueue()

-- Immersion shows the quest, gossip or book in its own box and keeps the interface: the window and
-- the subtitles step aside while its window is open, and come back once it has closed.
_G.ImmersionFrame = CreateFrame("Frame")
_G.ImmersionFrame:Hide()
env, quests, places = Boot(); F = env.PlayerFrame
quests:Enqueue(H.Clip({ present = { header = "Thrall", portrait = { kind = "none" } } }))
F.fader:Step(1)
_G.ImmersionFrame:Show()
F:Update()
F.fader:Step(1)
Expect("Immersion's window open: the window gone", F.frame:IsShown(), false)
_G.ImmersionFrame:Hide()
F:Update()
F.fader:Step(1)
Expect("...back once it closes on the line playing", tostring(F.frame:IsShown()) .. " " .. F.frame:GetAlpha(), "true 1")
_G.ImmersionFrame:Show()
env.Addon:SetPlayerHost(CreateFrame("Frame"))
Expect("...and gone with the windows put over DialogueUI, which is not the window open", env.Actions.DialogCovers(), true)
env.Addon:SetPlayerHost(nil)
env.Addon:SetPlayerStyle("minimal")
env.MinimalPlayer:Update()
Expect("...the small window too", env.MinimalPlayer.wanted and true or false, false)
env.Addon:SetPlayerStyle("subtitle")
env.Transcript.clip, env.Transcript.text, env.Transcript.hasStarted = env.SoundQueue:GetCurrentSound(), "Lok'tar.", true
Expect("...and the subtitles", env.Subtitle:Wanted() and true or false, false)
_G.ImmersionFrame:Hide()
Expect("...which come back with it closed", env.Subtitle:Wanted() and true or false, true)
env.Addon:SetPlayerStyle("classic")
_G.ImmersionFrame = nil
env.SoundQueue:RemoveAllSoundsFromQueue()

---------------------------------------------------------------- the lines waiting are counted, not listed
env, quests, places = Boot(); F = env.PlayerFrame
places:AddGate(function() return "in combat" end)
local held = H.Clip({ present = { header = "Durotar", label = "Valley of Trials", bullet = "zone", portrait = { kind = "none" } } })
local free = H.Clip({ present = { header = "Thrall", label = "Warchief", bullet = "quest-accept", portrait = { kind = "none" } } })
places:Enqueue(held); quests:Enqueue(free)
Expect("the speaking clip heads the window even if queued second", F.frame.container.name:GetText(), "Thrall")
ExpectOf("a waiting line gets no row: the header counts it after the name, as the DialogueUI window does", function()
    return tostring(F.frame.container.buttons) .. " " .. tostring(F.count:IsShown()) .. " " .. F.count:GetText()
        .. " " .. tostring(F.count.anchor.relativeTo == F.frame.container.name)
end, "nil true • +1 true")
ExpectOf("...past the line's name", function()
    local label = F.frame.container.label
    return F.count.anchor.x > label.anchor.x + label.width
end, true)
ExpectOf("...fading in as the line is added", function() return F.count:GetAlpha() < 1 end, true)
local measured = 0
local Measure = F.frame.container.label.GetStringWidth
F.frame.container.label.GetStringWidth = function(...) measured = measured + 1; return Measure(...) end
pcall(F.Tick, F, 0.3)
ExpectOf("...all the way", function() return F.count:GetAlpha() end, 1)
Expect("the line's name is measured once a line, not on every poll", measured, 0)
F.frame.container.label.GetStringWidth = Measure
env.SoundQueue:RemoveSoundFromQueue(held)
F:Update()
ExpectOf("...and gone with no line waiting", function() return F.count:IsShown() end, false)

-- A line held at the head says why after its name, or it looks like narration that failed.
env, quests, places = Boot(); F = env.PlayerFrame
places:AddGate(function() return "in combat" end)
places:Enqueue(H.Clip({ present = { header = "Durotar", bullet = "zone", portrait = { kind = "none" } } }))
ExpectOf("a held line says why after its name", function()
    return tostring(F.held:IsShown()) .. " " .. F.held:GetText()
end, "true • (in combat)")
env.Addon.db.profile.Transcript.SubtitleProgress = false
F:RefreshConfig()
Expect("Show Progress off hides the large window's progress line", F.progress.track:IsShown(), false)
env.Addon.db.profile.Transcript.SubtitleProgress = true
F:RefreshConfig()
Expect("...and on shows it", F.progress.track:IsShown(), true)
env.SoundQueue:RemoveAllSoundsFromQueue()

-- A reason can be longer than the row: it must not take the name's room or run under the controls.
do
    local reason, brief = "Waiting for the NPC to finish speaking.", nil
    env, quests = Boot(); F = env.PlayerFrame
    quests:AddGate(function() return reason, brief end)
    local function Hold()
        env.SoundQueue:RemoveAllSoundsFromQueue()
        Row("City Guard", "Gossip")
    end
    local function Tip()
        F.tail.heldHover:GetScript("OnEnter")(F.tail.heldHover)
        return tostring(F.tail.heldHover:IsShown()) .. " " .. _G.GameTooltip.text
    end
    Hold()
    ExpectOf("a long reason leaves the speaker's name whole", function() return F.frame.container.name.width end,
        #"City Guard" * 7 + 1)
    ExpectOf("...and is cut short of the controls", function()
        local room = 570 - 22 - F.controls:GetWidth() - 8 - 150
        return F.held.anchor.x + F.held.width <= room and F.held.width > 0
    end, true)
    ExpectOf("...the whole of it under the pointer", Tip, "true " .. reason)
    reason, brief = "Waiting for the NPC to finish speaking.", true
    Hold()
    ExpectOf("a brief wait shows dots after the name and the line's name", function()
        return F.frame.container.name:GetText() .. " " .. F.frame.container.label:GetText() .. " " .. F.held:GetText()
            .. " " .. tostring(F.frame.container.label:IsShown())
    end, "City Guard • Gossip • ... true")
    ExpectOf("...and says why under the pointer", Tip, "true " .. reason)
    reason, brief = "in combat", nil
    Hold()
    ExpectOf("a reason in full needs no tooltip", function() return F.tail.heldHover:IsShown() end, false)
    env.SoundQueue:RemoveAllSoundsFromQueue()
end

---------------------------------------------------------------- portrait dispatch
env, quests, places = Boot(); F = env.PlayerFrame
local P = env.Portrait
places:Enqueue(H.Clip({ present = { header = "h", label = "l", bullet = "b",
    portrait = { kind = "texture", texture = [[Interface\AddOns\Spoken\Textures\Book]] } } }))
Expect("kind=texture shows a texture", F.frame.portrait.active, "texture")
Expect("...the one asked for", F.frame.portrait.texture:GetTexture(), [[Interface\AddOns\Spoken\Textures\Book]])
env.SoundQueue:RemoveAllSoundsFromQueue()

quests:Enqueue(H.Clip({ present = { header = "h", label = "l", bullet = "b",
    portrait = { kind = "model", creatureID = 196 } } }))
Expect("kind=model shows the model renderer", F.frame.portrait.active, "model")
Expect("...with the creature set", F.frame.portrait.model.creature, 196)
env.SoundQueue:RemoveAllSoundsFromQueue()

quests:Enqueue(H.Clip({ present = { header = "h", label = "l", bullet = "b",
    portrait = { kind = "model", creatureID = nil,
        fallback = { kind = "texture", texture = [[Interface\AddOns\Spoken\Textures\Book]] } } } }))
Expect("a model with nothing to load falls back", F.frame.portrait.active, "texture")
env.SoundQueue:RemoveAllSoundsFromQueue()

quests:Enqueue(H.Clip({ present = { header = "h", label = "l", bullet = "b", portrait = { kind = "unknown" } } }))
Expect("an unknown kind draws nothing rather than erroring", F.frame.portrait.active, "none")
env.SoundQueue:RemoveAllSoundsFromQueue()

-- Creature 68, the Stormwind City Guard, is a man or a woman by even chance: its id alone draws
-- either, so the portrait is the face of the guard met.
do
    local FIRST, SECOND = "Creature-0-1-0-1-68-0000000001", "Creature-0-1-0-1-68-0000000002"
    local PLAYER = "Player-1-00000001"
    local saved, setPortrait = world.npcGUID, _G.SetPortraitTexture
    _G.SetPortraitTexture = function(texture, unit) texture.face = _G.UnitGUID(unit) end
    local function Line(guid, creatureID, displayID)
        return H.Clip({ unitGUID = guid, present = { header = "Guard", label = "l", bullet = "b",
            portrait = { kind = "model", creatureID = creatureID, displayID = displayID,
                fallback = { kind = "texture", texture = [[Interface\AddOns\Spoken\Textures\Book]] } } } })
    end
    local portrait = F.frame.portrait
    local function Drawn()
        if portrait.active == "static" then return "face " .. tostring(portrait.activeFrame.face) end
        return tostring(portrait.active)
    end
    world.npcGUID = FIRST
    quests:Enqueue(Line(FIRST, 68))
    Expect("a creature of several looks shows the face of the one met", Drawn(), "face " .. FIRST)
    world.npcGUID = SECOND
    quests:Enqueue(Line(SECOND, 68))
    F:Update()
    Expect("...still so while the player talks to another", Drawn(), "face " .. FIRST)
    world.npcGUID = nil
    F:Update()
    Expect("...and once they are gone", Drawn(), "face " .. FIRST)
    env.SoundQueue:RemoveAllSoundsFromQueue()
    quests:Enqueue(Line(SECOND, 68))
    Expect("another of the same id keeps their own face", Drawn(), "face " .. SECOND)
    env.SoundQueue:RemoveAllSoundsFromQueue()

    world.npcGUID = FIRST
    quests:Enqueue(Line(FIRST, 68, 12923))
    Expect("a creature whose appearance is known is a 3D model", Drawn(), "model")
    local setDisplay, setCreature = portrait.model.SetDisplayInfo, portrait.model.SetCreature
    portrait.model.SetDisplayInfo = function(model, id) model.loaded = id; setDisplay(model, id) end
    portrait.model.SetCreature = function(model, id) model.loaded = "any"; setCreature(model, id) end
    env.Portrait:Configure(portrait, Line(SECOND, 68, 5446))
    Expect("...and another of its id with another appearance is drawn anew", portrait.model.loaded, 5446)
    portrait.model.model, portrait.model.loaded = nil, nil
    portrait.model.hooks.OnUpdate[1](portrait.model, 0.1)
    Expect("...asked for again by appearance, not by id, while it loads", portrait.model.loaded, 5446)
    portrait.model.SetDisplayInfo, portrait.model.SetCreature = setDisplay, setCreature
    env.SoundQueue:RemoveAllSoundsFromQueue()

    world.npcGUID = nil
    quests:Enqueue(Line("Creature-0-1-0-1-68-0000000003", 68))
    Expect("one never seen is drawn from the id", Drawn(), "model")
    env.SoundQueue:RemoveAllSoundsFromQueue()

    world.npcGUID = PLAYER
    quests:Enqueue(Line(PLAYER))
    Expect("a player sharing a quest is not its speaker: the book shows", Drawn(), "texture")
    env.SoundQueue:RemoveAllSoundsFromQueue()
    world.npcGUID, _G.SetPortraitTexture = saved, setPortrait
end

env.Addon.db.profile.Frame.HidePortrait = true
F:RefreshConfig()
quests:Enqueue(H.Clip({ present = { header = "h", label = "l", bullet = "b", portrait = { kind = "model", creatureID = 1 } } }))
Expect("HidePortrait hides the portrait", F.frame.portrait:IsShown(), false)
ExpectOf("...the name and words starting as far in as they end on the right, with no second Stop in the face's place",
    function()
        return F.frame.container.anchor.x .. " " .. tostring(F.frame.miniPause) .. " "
            .. F.frame:GetWidth()
    end, "42 nil 570")
ExpectOf("...the mover still at hand, at the window's corner", function()
    return F.frame.mover:GetParent() == F.frame and F.frame.mover.anchor.relativePoint
end, "BOTTOMLEFT")
env.Addon.db.profile.Frame.HidePortrait = false
F:RefreshConfig()

---------------------------------------------------------------- actions
env, quests, places = Boot(); F = env.PlayerFrame
local clicked
places:Enqueue(H.Clip({ present = { header = "h", label = "l", bullet = "b", portrait = { kind = "none" },
    actions = {
        { id = "read", icon = "Read", onClick = function(clip) clicked = "read:" .. clip.key end },
        { id = "report", icon = "Report", onClick = function() clicked = "report" end },
    } } }))
Expect("two actions make two buttons", #F.frame.actions.buttons, 2)
Expect("...each its round icon", F.frame.actions.buttons[1].glyph:GetTexture() .. "|"
    .. F.frame.actions.buttons[2].glyph:GetTexture(), "Read|Report")
ExpectOf("...in the header's controls after Previous, Stop, Skip and Eject", function()
    return #F.row == 6 and F.row[1] == F.previous and F.row[2] == F.play and F.row[3] == F.skip
        and F.row[4] == F.eject and F.row[5] == F.frame.actions.buttons[1] and F.row[6]:GetParent() == F.controls
end, true)
F.frame.actions.buttons[1]:Click()
Expect("clicking passes the clip", clicked ~= nil and clicked:sub(1, 5), "read:")
env.SoundQueue:RemoveAllSoundsFromQueue()
quests:Enqueue(H.Clip({ present = { header = "h", label = "l", bullet = "b", portrait = { kind = "none" } } }))
ExpectOf("no actions, Previous, Stop, Skip and Eject alone", function() return #F.frame.actions.buttons .. " " .. #F.row end, "0 4")

---------------------------------------------------------------- the Talking Head's layout
-- The window is the game's Talking Head frame as TalkingHeadUI.xml lays it out: 570 by 155, the
-- portrait 21 in from the top left, the name beside it, the words 3 under the name ending 42 from
-- the right and 12 from the foot, and the round controls 12 in from the top right corner, where
-- the Talking Head has its close button.
env, quests, places = Boot(); F = env.PlayerFrame
local T = env.Transcript
local words = "One two three four five six seven eight nine ten eleven twelve thirteen fourteen."
quests:Enqueue(H.Clip({ length = 10, present = { header = "Thrall", label = "Warchief",
    transcript = words, portrait = { kind = "none" } } }))
local column = F.frame.container
Expect("the Talking Head's size", F.frame:GetWidth() .. "x" .. F.frame:GetHeight(), "570x155")
ExpectOf("...the portrait 115 across, 21 in from the top left", function()
    local anchor = F.frame.portrait.anchor
    return F.frame.portrait:GetWidth() .. " " .. anchor.point .. " " .. anchor.x .. " " .. anchor.y
end, "115 TOPLEFT 21 -21")
ExpectOf("the name 2 right of the portrait's frame and 19 under its top, at the column's top", function()
    return column.anchor.x .. " " .. column.anchor.y .. " " .. column.name.anchor.point
        .. " " .. tostring(column.name.anchor.relativeTo == column)
end, "150 -25 TOPLEFT true")
ExpectOf("...the column ending 42 from the right, and 10 inside the box's shadow at the foot", function()
    return column:GetWidth() .. " " .. column:GetHeight()
end, "378 107")
-- The captions' frame starts a line's room over the words, which a line leaving fades through.
local function WordsTop() return -T.frame.anchor.y + (T.style and T.style.padTop or 0) end
Expect("the words in the column, 3 under the name", T.frame:GetParent() == column
    and T.frame.anchor.relativeTo == column and WordsTop(), 25)
ExpectOf("...white, with the captions' shadow, as the Talking Head's", function()
    local color = T.style.color
    return color[1] .. color[2] .. color[3] .. " " .. tostring(T.style.shadow)
end, "111 nil")
ExpectOf("...in three lines, with no expand button", function()
    return T.style.lines .. " " .. tostring(T.expand:IsShown())
end, "3 false")
ExpectOf("...above the progress line", function()
    return WordsTop() + 3 * 20 <= column:GetHeight() - F.progress.height
end, true)
ExpectOf("the round controls 10 inside the box's shadow at the top and the right, Previous, Stop or Replay, Skip then Eject", function()
    local anchor = F.controls.anchor
    return anchor.point .. " " .. tostring(anchor.relativeTo == F.frame) .. " " .. anchor.x .. " " .. anchor.y
        .. " " .. tostring(F.row[1] == F.previous and F.row[2] == F.play and F.row[3] == F.skip
            and F.row[4] == F.eject) .. " " .. F.play.state
end, "TOPRIGHT true -22 -25 true stop")
ExpectOf("...Skip in the subtitle's art", function() return F.skip.bar ~= nil end, true)
ExpectOf("the progress line along the column's foot, as wide as the words", function()
    return F.progress.track:GetParent() == column and F.progress.track.anchor.point == "BOTTOMLEFT"
        and F.progress.track.anchor.relativeTo == column and F.progress.track:GetWidth() == T.frame:GetWidth()
end, true)
env.SoundQueue:TogglePauseQueue()
pcall(F.UpdateControls, F)
ExpectOf("Stop stops the line, its glyph turning to Replay", function() return F.play.state end, "replay")
ExpectOf("...and the header says it is stopped, after the name and a dot", function()
    return tostring(F.stopped:IsShown()) .. "|" .. F.stopped:GetText() .. "|" .. tostring(F.stopped.anchor.relativeTo == column.name)
end, "true|• (" .. env.L.SUBTITLE_STOPPED .. ")|true")
ExpectOf("...fading in", function() return F.stopped:GetAlpha() < 1 end, true)
pcall(F.Tick, F, 0.3)
ExpectOf("...all the way", function() return F.stopped:GetAlpha() end, 1)
env.SoundQueue:TogglePauseQueue()
pcall(F.UpdateControls, F)
pcall(F.Tick, F, 0.1)
ExpectOf("...fading out as it plays again", function() return F.stopped:IsShown() and F.stopped:GetAlpha() < 1 end, true)
pcall(F.Tick, F, 0.3)
ExpectOf("...then gone", function() return F.stopped:IsShown() end, false)

-- The box keeps the Talking Head's size whatever it holds; larger words fit fewer lines in it.
env.Addon.db.profile.Transcript.FontSize = 26
F:RefreshConfig()
Expect("the largest Text Size: the window the same size", F.frame:GetWidth() .. "x" .. F.frame:GetHeight(), "570x155")
ExpectOf("...the words in the two lines that fit over the progress line", function() return T.style.lines end, 2)
env.Addon.db.profile.Transcript.FontSize = 16
env.Addon.db.profile.Transcript.Lines = 1
F:RefreshConfig()
ExpectOf("Lines Shown is not the large window's: still three lines with it at one", function() return T.style.lines end, 3)
env.Addon.db.profile.Transcript.Lines = 2
F:RefreshConfig()

-- The line's name stands in for the speaker where nobody speaks.
env.SoundQueue:RemoveAllSoundsFromQueue()
quests:Enqueue(H.Clip({ present = { label = "A Letter", portrait = { kind = "none" } } }))
Expect("a line with no speaker shows its own name there", column.name:GetText(), "A Letter")
env.SoundQueue:RemoveAllSoundsFromQueue()
local long = string.rep("Long ", 40)
quests:Enqueue(H.Clip({ present = { header = long, portrait = { kind = "none" } } }))
ExpectOf("...a long name cut short before the controls", function()
    return column.name.width < #long * 7
        and 150 + column.name.width <= 570 - 22 - F.controls:GetWidth()
end, true)

---------------------------------------------------------------- the Talking Head's art
-- The game's own atlases where the client has them, whether Bronze Border is on or off (it tints
-- the round buttons); Spoken's own art in the same places where any is missing.
local function Atlases(names)
    local set = {}
    for _, name in ipairs(names) do set[name] = true end
    _G.C_Texture = { GetAtlasInfo = function(name) return set[name] and { width = 1, height = 1 } or nil end }
end
local ERA = { "TalkingHeads-PortraitFrame", "TalkingHeads-TextBackground", "TalkingHeads-PortraitBg" }
local FOREVER = { "TalkingHeads-Alliance-PortraitFrame", "TalkingHeads-Neutral-PortraitFrame",
    "TalkingHeads-TextBackground", "TalkingHeads-Neutral-TextBackground", "TalkingHeads-PortraitBg" }
local function ArtOf(frame)
    local function Of(texture) return tostring(texture:GetAtlas() or texture:GetTexture()) end
    return Of(frame.background) .. "|" .. Of(frame.portrait.border.texture) .. "|" .. Of(frame.portrait.background)
end
local OWN = [[Interface\AddOns\Spoken\Textures\BackgroundGradient|Interface\AddOns\Spoken\Textures\PortraitFrameAtlas|]]
    .. [[Interface\AddOns\Spoken\Textures\PortraitFrameBackground]]

Atlases(ERA)
env, quests = Boot("11509"); F = env.PlayerFrame
quests:Enqueue(H.Clip({ present = { header = "Thrall", label = "Warchief", portrait = { kind = "none" } } }))
Expect("the Talking Head's dark box, its portrait frame and the face's background", ArtOf(F.frame),
    "TalkingHeads-TextBackground|TalkingHeads-PortraitFrame|TalkingHeads-PortraitBg")
ExpectOf("...the portrait frame 143 across, 5 in and 6 down from the window's corner", function()
    local ring = F.frame.portrait.border.texture
    return ring:GetWidth() .. " " .. (21 + ring.anchor.x) .. " " .. (-21 + ring.anchor.y)
end, "143 5 -6")
ExpectOf("...the box behind the whole window", function()
    return tostring(F.frame.background.allPoints or F.frame.background.anchor == nil)
end, "true")
env.Addon.db.profile.Frame.BronzeTint = false
F:RefreshConfig()
Expect("Bronze Border off: the same art", ArtOf(F.frame),
    "TalkingHeads-TextBackground|TalkingHeads-PortraitFrame|TalkingHeads-PortraitBg")
env.Addon.db.profile.Frame.BronzeTint = true

Atlases(FOREVER)
env, quests = Boot("16001"); F = env.PlayerFrame
quests:Enqueue(H.Clip({ present = { header = "Thrall", label = "Warchief", portrait = { kind = "none" } } }))
Expect("on the Forever client the dark box and its gold portrait frame, not the Neutral parchment", ArtOf(F.frame),
    "TalkingHeads-TextBackground|TalkingHeads-Alliance-PortraitFrame|TalkingHeads-PortraitBg")

Atlases({ "TalkingHeads-TextBackground", "TalkingHeads-PortraitBg" })
env, quests = Boot("11509"); F = env.PlayerFrame
quests:Enqueue(H.Clip({ present = { header = "Thrall", label = "Warchief", portrait = { kind = "none" } } }))
Expect("an atlas missing: Spoken's own art throughout", ArtOf(F.frame), OWN)
Expect("...in the Talking Head's size", F.frame:GetWidth() .. "x" .. F.frame:GetHeight(), "570x155")
_G.C_Texture = nil

---------------------------------------------------------------- one minimap button
env, quests, places = Boot()
Expect("exactly one LDB object, named Spoken", stub.ldbObjects.Spoken ~= nil and stub.dbIcons.Spoken ~= nil, true)
Expect("...registered against the player's saved position", stub.dbIcons.Spoken.db, env.Addon.db.profile.Minimap.LibDBIcon)
-- The frame the lib keeps for the addon; the lib's clicks pass it, and it is the anchor
-- the addon holds for the compartment's clicks too.
local mmButton = stub.dbIcons.Spoken.button
env.Minimap:AddEntry("places", { id = "lore", text = "Open lore window", order = 1, onClick = function() end })
env.Minimap:AddEntry("quests", { id = "opts", text = "Quest settings", order = 1, onClick = function() end })
local menu = env.Minimap:BuildMenu()
local labels = {}
for _, entry in ipairs(menu) do table.insert(labels, entry.text) end
Expect("the menu is the player's entries then each source's in order", table.concat(labels, "|"),
    "Stop or Replay|Previous Line|Next Line|Stop All|Settings|Playback History|Quest settings|Open lore window")
local ids = {}
for _, entry in ipairs(menu) do table.insert(ids, entry.id) end
Expect("the player's menu IDs use standard media terms", table.concat(ids, "|"),
    "PlayPause|SkipBackward|SkipForward|Eject|Settings|History|opts|lore")
Expect("old Previous IDs still resolve for saved minimap assignments",
    env.Minimap:FindEntry("Previous").id .. "|" .. env.Minimap:FindEntry("Skip").id
        .. "|" .. env.Minimap:FindEntry("Stop").id, "SkipBackward|SkipForward|Eject")
env.Minimap:RemoveEntry("places", "lore")
Expect("RemoveEntry", getn(env.Minimap:BuildMenu()), 7)

-- A click on the icon opens the settings at once; the menu is a right-click away.
local openSettings, settingsOpened = env.Options.Open, false
env.Options.Open = function() settingsOpened = true end
stub.ResetDropDowns()
stub.ldbObjects.Spoken.OnClick(mmButton, "LeftButton")
Expect("left-clicking the button opens the settings", settingsOpened, true)
Expect("...and no menu", stub.openDropDown, nil)
env.Options.Open = openSettings

-- Opening it on a Blizzard client: the client's own context menu, which brings its
-- background, its highlight under the cursor, its closing on a click elsewhere and its
-- toggling with it. Nothing here reimplements any of that.
stub.ResetDropDowns()
stub.ldbObjects.Spoken.OnClick(mmButton, "RightButton")
Expect("right-clicking opens the client's menu", stub.openDropDown ~= nil, true)
local shown = {}
for _, entry in ipairs(stub.dropDownEntries) do
    table.insert(shown, entry.isSeparator and "---"
        or (entry.isTitle and "[" .. entry.text .. "]" or entry.text))
end
-- A rule before each addon's heading. Without one the headings are the only thing
-- separating the groups, and a heading reads as a row of the group above it.
Expect("...listing the player's entries, then each source's under its name, ruled apart",
    table.concat(shown, "|"), "Stop or Replay|Previous Line|Next Line|Stop All|Settings|Playback History|---|[Quests]|Quest settings")
Expect("...anchored to the button", stub.openDropDown.dropdownAnchor, mmButton)

-- The menu opens under the cursor, which is still on the button, so the button's tooltip
-- is still up and the two overlap. The tooltip goes.
local tip = _G.GameTooltip
tip:SetText("stale")
tip:Show()
stub.ldbObjects.Spoken.OnTooltipShow(tip)
Expect("the tooltip says nothing while the menu is open", tip:NumLines(), 1)
Expect("...and hides itself if the cursor goes back over the button", tip:IsShown(), false)

stub.ldbObjects.Spoken.OnClick(mmButton, "RightButton")
stub.ldbObjects.Spoken.OnTooltipShow(tip)
Expect("with the menu closed it says what the clicks do again", tip:NumLines() > 3, true)
Expect("...and the version, above the clicks", tip.lines[2], "v" .. env.AddonVersion)
local playing = env.SoundQueue.GetCurrentSound
env.SoundQueue.GetCurrentSound = function() return { present = { label = "Azeroth" } } end
stub.ldbObjects.Spoken.OnTooltipShow(tip)
Expect("a line with nothing over its name has no empty line over it in the tooltip",
    tip.lines[1] .. "|" .. tip.lines[2], "Spoken|Azeroth")
env.SoundQueue.GetCurrentSound = playing
stub.ldbObjects.Spoken.OnClick(mmButton, "RightButton")

stub.ldbObjects.Spoken.OnClick(mmButton, "RightButton")
Expect("clicking the button again closes it", stub.openDropDown, nil)

stub.ldbObjects.Spoken.OnClick(mmButton, "RightButton")
local chose = false
for _, entry in ipairs(stub.dropDownEntries) do
    if entry.text == "Quest settings" then
        entry.func = entry.func
        local original = entry.func
        entry.func = function() chose = true; original() end
        entry.func()
    end
end
Expect("choosing an entry runs it", chose, true)
Expect("...and the menu closes itself", stub.openDropDown, nil)

---------------------------------------------------------------- the menu where there is no menu API
-- Without UIDropDownMenu the player draws its own: a background, a highlight, a catcher for
-- the click that dismisses it.
env, quests, places = Boot()
stub.SetMenuAPI(false)
mmButton = stub.dbIcons.Spoken.button
env.Minimap:AddEntry("quests", { id = "opts", text = "Quest settings", order = 1, onClick = function() end })
stub.ldbObjects.Spoken.OnClick(mmButton, "RightButton")
local frame = _G.SpokenMinimapMenu
Expect("a menu of its own opens", frame ~= nil and frame:IsShown(), true)
Expect("...on a background of its own", frame and frame:GetBackdrop() ~= nil, true)
Expect("...with an edge", frame and frame:GetBackdrop() and frame:GetBackdrop().edgeFile ~= nil, true)
local firstRow = frame.rows[1]
Expect("...rows that clear the border", firstRow and firstRow.anchor and firstRow.anchor.x >= 12, true)
Expect("...that highlight under the cursor", firstRow and firstRow:GetHighlightTexture() ~= nil
    and firstRow:GetHighlightTexture():GetTexture() ~= nil, true)
stub.ldbObjects.Spoken.OnClick(mmButton, "RightButton")
Expect("clicking the button again closes it", frame:IsShown(), false)
stub.ldbObjects.Spoken.OnClick(mmButton, "RightButton")
Expect("something catches a click outside", _G.SpokenMinimapMenuCatcher:IsShown(), true)
_G.SpokenMinimapMenuCatcher:Click()
Expect("...and that click closes the menu", frame:IsShown(), false)
stub.SetMenuAPI(true)

---------------------------------------------------------------- settings
env = Boot()
-- Spoken's one entry in the game's settings: this page is its Home, and each feature addon's
-- page is nested under it.
Expect("a Settings category is registered, named for the whole family",
    stub.settingsCategories[1] and stub.settingsCategories[1].name, "Spoken")
Expect("...and exposed for feature addons to nest under", _G.Spoken:GetSettingsCategory(), stub.settingsCategories[1])

---------------------------------------------------------------- the panel keeps one rhythm
-- Every row used to place itself by adding a hand-tuned fudge to a running offset, so no
-- two sections were spaced alike. One layout owns the offset now: a row knows its own
-- height and the gap that follows it, and no caller does arithmetic.
Boot("16001")
-- On the settings canvas the rows live in the scroller's content, never on the panel itself.
local host = _G.SpokenOptionsPanel.content
local rows, headings = {}, {}
for _, child in ipairs(host.children) do
    if child.anchor and child.anchor.y then
        if child.layoutHeading then
            table.insert(headings, { y = child.layoutY, height = child.layoutHeight })
        elseif child.layoutHeight then
            -- A cell -- a module, a narrator style -- reaches past its row on every side, as a
            -- row's hover band does.
            local reach = (child.layoutCard or child.layoutTile) and 5 or 0
            table.insert(rows, { y = child.layoutY, height = child.layoutHeight, anchor = child.anchor.y, reach = reach,
                cell = reach > 0, own = child.GetHeight and child:GetHeight() or 0 })
        end
    end
end

local function Distinct(values)
    local seen, count = {}, 0
    for _, value in ipairs(values) do
        -- Rounded: the fractional halves of a row height are not a difference anyone sees.
        local key = string.format("%.1f", value)
        if not seen[key] then seen[key] = true; count = count + 1 end
    end
    return count
end

Expect("the panel has rows to space", #rows > 4, true)
-- The settings canvas neither scrolls nor clips, so the rows sit in a scroller whose content
-- reaches past the last of them; the contributions rows once pushed the minimap section off
-- the bottom of the window and over the game world.
Expect("on the settings canvas the rows sit in a scroller", host ~= nil, true)
local lowest = 0
for _, row in ipairs(rows) do lowest = math.max(lowest, -row.y + row.height) end
Expect("...tall enough to reach the last row", host:GetHeight() >= lowest, true)
local gaps = {}
for index = 2, #rows do
    local previous = rows[index - 1]
    -- Top-anchored and downward, so the gap is the drop less the height already used.
    local gap = previous.y - rows[index].y - previous.height
    -- Only within a section: a heading in between adds its own space.
    -- Two settings side by side share one line: there is no gap between them to measure.
    local crossesHeading = previous.y == rows[index].y
    for _, heading in ipairs(headings) do
        if heading.y < previous.y and heading.y > rows[index].y then crossesHeading = true end
    end
    if not crossesHeading then
        table.insert(gaps, gap)
    end
end
Expect("every row sits the same distance below the one above it", Distinct(gaps), 1)

-- Each control sits on its own row, centred on it as the game's settings centre theirs -- the 3
-- they nudge a slider and a dropdown up by aside (SettingsSliderControlMixin) -- which is how the
-- scale slider's label used to land on the row above. A card is its row, reaching past it.
local NUDGE = 3
local escaped = 0
for _, row in ipairs(rows) do
    if row.cell then
        if row.anchor > row.y + row.reach or row.anchor < row.y - row.height - row.reach then escaped = escaped + 1 end
    else
        local centre, middle = row.anchor - row.own / 2, row.y - row.height / 2
        if math.abs(centre - middle) > NUDGE + 1 then escaped = escaped + 1 end
    end
end
Expect("no control escapes the row it was given", escaped, 0)

-- Label on the left, control on the right, ending at the same edge for every row: a panel
-- whose controls end at different places reads as several panels. The narrator style's box
-- narrows its rows by its padding on both sides, so their middle, where the controls start,
-- stays where every other row's is.
local columns, captioned = {}, 0
for _, child in ipairs(host.children) do
    if child.layoutColumn then
        captioned = captioned + 1
        columns[string.format("%.1f", child.layoutColumn)] = true
    end
end
Expect("there are labelled controls to line up", captioned > 1, true)
local distinctColumns, columnsSeen = 0, nil
for key in pairs(columns) do distinctColumns = distinctColumns + 1; columnsSeen = tonumber(key) end
Expect("...and every one of them ends at the same edge, inside the box too", distinctColumns, 1)

-- From where each section ends -- the bottom of its box, or of its cards where it has no box --
-- to the next one's title.
local headingGaps, last = {}, nil
for _, item in ipairs(_G.SpokenOptionsPanel.layout.items) do
    if item.kind == "section" and item.shown then
        if last and last.bottom and item.heading then
            table.insert(headingGaps, last.bottom - item.heading.layoutY)
        end
        last = item
    end
end
Expect("every heading the same distance below the section or box above", Distinct(headingGaps), 1)
do
    local layout = _G.SpokenOptionsPanel.layout
    -- The rows under the narrator styles' tiles have no title of their own: they follow the
    -- tiles a row's gap below, where every other section's rows are.
    local tiles, under
    for _, item in ipairs(layout.items) do
        if item.kind == "section" then
            if tiles and not under then under = item end
            if item.text == env.L.OPT_PLAYER_STYLE then tiles = item end
        end
    end
    Expect("the narrator style's rows follow its tiles with no title, where every other section's rows are",
        under and tostring(under.heading) .. " " .. under.left .. " " .. under.width or "no section",
        "nil " .. layout.left .. " " .. layout:Width())
    Expect("...a row's gap under the tiles", under and tiles.bottom - under.top, 9)
    local list
    for _, item in ipairs(layout.items) do
        for _, row in ipairs(item.rows or { item }) do
            if row.control and row.control.layoutRows and not list then list = row.control end
        end
    end
    local preview
    for _, item in ipairs(layout.items) do
        if item.button and item.kind == "section" then preview = item.button end
    end
    Expect("the Preview button by the styles' title ends where the lists do",
        preview ~= nil and preview.anchor.x, list.anchor.x + list.width)
end

-- A heading introduces the section under it. Sit it midway and it reads as belonging to
-- neither: the space above its words has to be the larger of the two. As the game's section
-- header has them, its words start 16 down its 45 and run 16 tall, so to 32.
local below
for _, heading in ipairs(headings) do
    local first
    for _, row in ipairs(rows) do
        if row.y < heading.y and (not first or row.y > first.y) then first = row end
    end
    if first then below = below or (heading.y - 32 - first.y) end
end
local above = headingGaps[1] and (headingGaps[1] + 16)
Expect("a heading sits nearer its own section than the one above",
    below ~= nil and above ~= nil and above > below, true)

---------------------------------------------------------------- every sound setting is on this panel
-- The two feature addons each used to carry a channel control of their own, so a player
-- with both had two settings for one thing and no way to tell which won. Everything about
-- how a line is played is read here, whichever addon queued it.
-- A feature addon declares its optional actions as it loads; the player builds its panel
-- at login. Same order here, or the panel is built before there is anything to put on it.
local function PanelLabelsSetup(client)
    stub.SetClient(client or "11509"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
    stub.settingsCategories = {}; stub.ldbObjects = {}; stub.dbIcons = {}
    env = stub.LoadSpoken(SPOKEN)
    _G.Spoken:RegisterOptionalAction("report", "Report")
    env.Addon:Enable()
end

--- The panel's labels in the order they are drawn.
local function PanelOrder(client)
    PanelLabelsSetup(client)
    local ordered = {}
    for _, text in ipairs(stub.LabelsUnder(_G.SpokenOptionsPanel)) do
        if type(text) == "string" and text ~= "" then table.insert(ordered, text) end
    end
    return ordered
end

local function PanelLabels(client)
    PanelLabelsSetup(client)
    local labels = {}
    for _, text in ipairs(stub.LabelsUnder(_G.SpokenOptionsPanel)) do
        labels[text] = true
    end
    return labels
end

local labels = PanelLabels("16001")
-- "Up next" is the queue window's own title. As a settings heading it named nothing.
Expect("the finer settings are in sections named for what they hold",
    tostring(labels["Look"] and labels["Words"] and labels["Playback"]), "true")
Expect("...not the queue's title", labels["Up next"], nil)
-- The scale slider was built with no height and no orientation, so it drew nothing: the
-- setting sat on the panel invisible, with a gap where it should have been. The Places
-- addon's own sliders, which do render, set both.
-- Label on the left, control on the right, value beside it: one row, not two.
Expect("the scale slider is labelled", labels["Window Size"], true)
Expect("...with its value beside the bar", labels["70%"], true)
local scale
for _, child in ipairs(_G.SpokenOptionsPanel.content.children) do
    if child.layoutSlider and child.layoutSlider.frameType == "Slider" then scale = scale or child.layoutSlider end
end
Expect("the scale slider is a slider", scale ~= nil, true)
Expect("...with a height, or it draws nothing", scale and scale.height, 16)
Expect("...and an orientation", scale and scale:GetOrientation(), "HORIZONTAL")
-- Report shows on the quest log, DialogueUI's window and the lore pages as well as on the
-- windows, so its switch is a general one, beside Contribute's on its page, not among the window's.
local contributeOrder = {}
for _, text in ipairs(stub.LabelsUnder(_G.SpokenContributeOptionsPanel)) do
    if type(text) == "string" and text ~= "" then table.insert(contributeOrder, text) end
end
local order = table.concat(contributeOrder, "|")
Expect("Report has one switch for every window", string.find(order, "Hide Report Buttons", 1, true) ~= nil, true)
Expect("...not among the window's own settings", labels["Hide Report Button"], nil)
Expect("...beside hiding the Contribute buttons", string.find(order,
    "Hide Contribute Buttons|Hide Report Buttons", 1, true) ~= nil, true)
-- Nothing on screen at all is a way of showing lines, chosen with the others, not a switch
-- among the window's settings.
Expect("voice only is still one of the ways to show lines", _G.SpokenEnv.Options:Styles()[4], "none")
Expect("...and a narrator card of its own, a sound's bars rising and falling", labels["Voice Only"], true)
Expect("...and there is no separate switch to hide the window", labels["Hide Window"], nil)
Expect("the channel is chosen here", labels["Volume Follows"], true)
Expect("...and the voices, once for every module", labels["Voices, in Order"], true)
Expect("...and so is silencing the game's own dialogue",
    labels["Silence NPC Voices"], true)

---------------------------------------------------------------- an action in the corner, and hiding them
-- A button that only ever says "Report" earns an icon rather than a word, and it belongs
-- out of the way of the line being read: the top right corner, not the strip under it.
local ICON = [[Interface\HelpFrame\HelpIcon-Bug]]
local reported = 0
local function CornerClip()
    return H.Clip({ present = { header = "h", label = "l", bullet = "b",
        portrait = { kind = "none" }, actions = {
            { id = "report", icon = ICON, anchor = "topright",
              onClick = function() reported = reported + 1 end },
        } } })
end

env, quests, places = Boot("16001")
quests:Enqueue(CornerClip())
env.PlayerFrame:Update()
local corner = env.PlayerFrame.frame.actions.buttons[1]
Expect("the action is a button", corner ~= nil, true)
Expect("...showing its icon, not a word, in the player's round button", corner.glyph:GetTexture(), ICON)
Expect("...the ring round it, as the subtitle's controls have", corner.ring ~= nil, true)
Expect("...with no label", corner:GetText() or "", "")
ExpectOf("...in the header after Eject, as the DialogueUI window shows it", function()
    return corner:GetParent() == env.PlayerFrame.controls and env.PlayerFrame.row[5] == corner
end, true)
-- Sized to be aimed at. Pinned as a floor rather than a number, so it can be tuned but
-- cannot drift back to something you have to hunt for.
Expect("...big enough to hit", corner.width >= 20 and corner.height >= 20, true)
ExpectOf("...as large as Stop and Skip", function()
    return corner.width - env.PlayerFrame.play:GetWidth() .. " " .. corner.height - env.PlayerFrame.play:GetHeight()
end, "0 0")
Expect("...and it still does what it is for", (corner:Click() or reported), 1)

env, quests, places = Boot("16001")
quests:Enqueue(CornerClip())
env.PlayerFrame:Update()
corner = env.PlayerFrame.frame.actions.buttons[1]
-- An addon may declare an action optional and name it; the player then offers a setting
-- for that action by name, without learning what the action does.
_G.Spoken:RegisterOptionalAction("report", "Report")
env.Addon.db.profile.Frame.HiddenActions.report = true
env.PlayerFrame:Update()
Expect("hidden by its own setting", corner:IsShown(), false)
env.Addon.db.profile.Frame.HiddenActions.report = false
env.PlayerFrame:Update()
Expect("...and back", corner:IsShown(), true)

---------------------------------------------------------------- one addon's actions are not another's
-- Both shipped addons call their action "report". Keyed by id alone they are one button,
-- so whichever addon created it first owns its click: reporting a quest line would file a
-- zone. Keyed by source they are two, and the other addon's are hidden when the head moves.
env, quests, places = Boot()
local zoneClicks, questClicks = 0, 0
local function Clip(source, label, actions)
    return H.Clip({ present = { header = "h", label = label, bullet = "b",
        portrait = { kind = "none" }, actions = actions } })
end
local zoneClip = Clip(places, "Durotar", {
    { id = "read", icon = "ZoneRead", onClick = function() end },
    { id = "report", icon = "ZoneReport", onClick = function() zoneClicks = zoneClicks + 1 end },
})
local questClip = Clip(quests, "Cutting Teeth", {
    { id = "report", icon = "QuestReport", onClick = function() questClicks = questClicks + 1 end },
})
places:Enqueue(zoneClip)
env.PlayerFrame:Update()
Expect("the zone line brings two actions", #env.PlayerFrame.frame.actions.buttons, 2)
env.SoundQueue:RemoveSoundFromQueue(zoneClip)
quests:Enqueue(questClip)
env.PlayerFrame:Update()
Expect("the quest line brings one", #env.PlayerFrame.frame.actions.buttons, 1)
local visible = {}
for _, button in pairs(env.PlayerFrame.frame.actions.byId) do
    if button:IsShown() then table.insert(visible, button.glyph:GetTexture() or "?") end
end
Expect("...and only one is on screen", table.concat(visible, "|"), "QuestReport")
env.PlayerFrame.frame.actions.buttons[1]:Click()
Expect("...whose click belongs to the addon that is speaking", questClicks, 1)
Expect("...not to the other one", zoneClicks, 0)

-- An addon may build its own button, and such a button keeps its own click handler. Shared
-- under one id, the first addon to build one would answer for both.
env, quests, places = Boot()
local built = 0
local ownClip = Clip(quests, "Cutting Teeth", {
    { id = "report", create = function(parent)
        built = built + 1
        local button = CreateFrame("Button", nil, parent)
        button.builtBy = "quests"
        return button
    end },
})
local plainClip = Clip(places, "Durotar", {
    { id = "report", text = "Report", onClick = function() zoneClicks = zoneClicks + 1 end },
})
quests:Enqueue(ownClip)
env.PlayerFrame:Update()
env.SoundQueue:RemoveSoundFromQueue(ownClip)
places:Enqueue(plainClip)
env.PlayerFrame:Update()
Expect("the other addon does not inherit a button built by this one",
    env.PlayerFrame.frame.actions.buttons[1].builtBy, nil)

---------------------------------------------------------------- a model portrait on a current client
-- The portrait is configured before the rows, so an error raised while resolving it
-- abandons the rest of the update: the header, every row and the actions. The frame then
-- shows a portrait over an empty band, which reads as an empty queue.
for _, client in ipairs({ "16001", "11509" }) do
    env, quests, places = Boot(client)
    local clip = H.Clip({ present = { header = "Gornek", label = "Cutting Teeth", bullet = "b",
        portrait = { kind = "model", creatureID = 3143, animation = 60,
            fallback = { kind = "texture", texture = "Book" } } } })
    local ok, err = pcall(function() quests:Enqueue(clip) end)
    Expect(client .. ": a model portrait does not abandon the update", ok, true)
    if not ok then Expect(client .. ": ...", tostring(err), "no error") end
    Expect(client .. ": ...so the header is still drawn",
        env.PlayerFrame.frame.container.name:GetText(), "Gornek")
end

---------------------------------------------------------------- the slash command reaches the client
-- Every file here runs inside a private environment whose metatable falls back to _G.
-- Reads fall through; writes do not. A bare `SLASH_SPOKEN1 = "/spoken"` therefore lands in
-- the environment and the client never hears of the command.
env = Boot()
Expect("the handler is registered", type(SlashCmdList.SPOKEN), "function")
Expect("...and so is the word that reaches it", rawget(_G, "SLASH_SPOKEN1"), "/spoken")

---------------------------------------------------------------- what the frame reports
-- A header that is set but drawn nowhere looks, from outside, exactly like one that was never
-- set. /spoken diagnostics tells the two apart.
env, quests, places = Boot()
quests:Enqueue(H.Clip({ present = { header = "Gornek", label = "Cutting Teeth", bullet = "b",
    portrait = { kind = "none" } } }))
env.PlayerFrame:Update()
local report = table.concat(env.PlayerFrame:Describe(), "\n")
Expect("it reports the header it drew", string.find(report, 'header="Gornek"', 1, true) ~= nil, true)
Expect("...the line's name after it, and whether it is drawn",
    string.find(report, 'label="• Cutting Teeth" shown=true alpha=1.00', 1, true) ~= nil, true)
Expect("...which portrait renderer is in use", string.find(report, "portrait kind=none", 1, true) ~= nil, true)
Expect("...and how much is queued", string.find(report, "queue=1", 1, true) ~= nil, true)

---------------------------------------------------------------- after PLAYER_LOGOUT
-- AceDB strips a subtable that holds only defaults when the player logs out, and the frame
-- goes on resizing while the UI is torn down. Its layout used to index the missing table.
env, quests = Boot()
quests:Enqueue(H.Clip({ present = { header = "Gornek", label = "Cutting Teeth", bullet = "b",
    portrait = { kind = "none" } } }))
env.PlayerFrame:Update()
env.Addon.db.profile.Frame = nil
local ok, err = pcall(function()
    env.MinimalPlayer:Layout()
    env.PlayerFrame:Update()
end)
Expect("the layout survives the logout's stripped settings", ok and "no error" or tostring(err), "no error")

---------------------------------------------------------------- the layout outlives the login
-- AceDB keys the profile by the name UnitName gave when its file loaded, and the Forever
-- client answers "Unknown" there on some logins and the name on others. A place, a width or
-- an expanded caption kept in the profile came back on one login and not the next.
_G.SpokenSettings = nil
env = Boot()
local frame = env.PlayerFrame.frame
frame.mover.hooks.OnMouseUp[1]()
local saved = _G.SpokenSettings.global.Layout.Player
Expect("a drag saves where the player sits", saved and saved.left .. "," .. saved.top, "0,100")
Expect("...and its width, the Talking Head's", saved and saved.width, 570)
env.Transcript:ToggleExpanded()
Expect("expanding the captions is saved account-wide", _G.SpokenSettings.global.Layout.CaptionsExpanded, true)
_G.SpokenSettings.profiles = {}   -- the next login's profile is a different one
env = Boot()
frame = env.PlayerFrame.frame
local point, relative, relativePoint, x, y = frame:GetPoint()
Expect("the next login puts the player back", table.concat({ point, relativePoint, x, y }, " "), "TOPLEFT BOTTOMLEFT 0 100")
Expect("...against the screen", relative, _G.UIParent)
Expect("...at the Talking Head's width", frame:GetWidth(), 570)
Expect("...with the captions still expanded", env.Transcript.expand:GetNormalTexture():GetTexture(),
    [[Interface\Buttons\UI-MinusButton-Up]])
env.PlayerFrame:Reset()
Expect("reset forgets the saved place", _G.SpokenSettings.global.Layout.Player, nil)
-- The minimal player saves its own place beside this one: tests/minimal-classic.

---------------------------------------------------------------- a sample line, for the welcome window
-- Choosing a window as the narrator style shows it at once with a sample line in it, as the
-- subtitles show theirs; the first real line puts the sample away.
local quests
env, quests = Boot()
local F = env.PlayerFrame
local function Shown(f) return f:IsShown() and true or false end
Expect("with nothing playing the window is hidden", Shown(F.frame), false)
F:ShowSample(true)
Expect("a sample shows the window", Shown(F.frame), true)
Expect("...with the sample speaker", F.frame.container.name:GetText(), env.L.SAMPLE_SPEAKER)
quests:Enqueue(H.Clip({ present = { header = "Thrall", label = "Warchief", portrait = { kind = "none" } } }))
Expect("a real line puts the sample away", F:IsShowingSample(), false)
Expect("...and the window shows the line", F.frame.container.name:GetText(), "Thrall")
env.SoundQueue:RemoveAllSoundsFromQueue()
Expect("...and closes after it, with no sample left to come back to", Shown(F.frame), false)

_G.UISpecialFrames = _G.UISpecialFrames or {}
env.Addon:SetPlayerStyle("minimal")
F:RefreshConfig()
F:ShowSample(true)
Expect("the small window shows the sample too", env.MinimalPlayer.clip == F.sample, true)
Expect("...its speaker", env.MinimalPlayer.name:GetText(), env.L.SAMPLE_SPEAKER)
F:ShowSample(false)
Expect("...and puts it away", env.MinimalPlayer.wanted, false)
quests:Enqueue(H.Clip({ key = "b:1", present = { header = "A Letter Home", portrait = { kind = "none" } } }))
Expect("a line with no label: the small window titles it by its header",
    env.MinimalPlayer.title.text:GetText(), "A Letter Home")
Expect("...said once: no name over it", env.MinimalPlayer.name:GetText(), "")
env.SoundQueue:RemoveAllSoundsFromQueue()

-- The welcome window's narrator tiles: a click chooses, and a Preview button on each style but
-- Voice Only shows that style with a sample line, whichever is chosen, until it is hidden again,
-- a style is chosen or the window closes.
local W = env.Welcome
-- The subtitle's own sample is drawn in tests/captions; here only what the welcome asks of it.
local subtitleSample = false
env.Subtitle.ShowSample = function(_, shown) subtitleSample = shown and true or false end
env.Subtitle.IsShowingSample = function() return subtitleSample end
W:Build()
local tiles = W.styles
local function Tile(value)
    for _, tile in ipairs(tiles) do if tile.layoutTile.value == value then return tile end end
end
local preview = W.preview
local function Label() return preview:GetText() end
Expect("one Preview button for the styles", preview ~= nil and Tile("classic").previewButton == nil, true)
Expect("...at the end of their question's line, as on Spoken's settings page", (function()
    local section = W.layout.items[#W.layout.items]
    local heading = section.heading
    if section.button ~= preview or not (heading and preview.anchor) then return false end
    -- Their middles level: the question's 17-high line, the button's 22.
    return preview.anchor.point == "TOPRIGHT"
        and math.abs((preview.anchor.y - 11) - (heading.anchor.y - 8.5)) <= 1
end)(), true)
env.Addon:SetPlayerStyle("subtitle")
W.layout:Refresh()
Expect("...reading Preview", Label(), env.L.STYLE_PREVIEW)
Tile("classic"):Click()
Expect("choosing a style shows no sample", F:IsShowingSample() or subtitleSample, false)
preview:Click()
Expect("Preview turns preview mode on: the chosen style with a sample line", F:IsShowingSample() and Shown(F.frame), true)
Expect("...and the button turns it off again", Label(), env.L.STYLE_PREVIEW_HIDE)
Tile("subtitle"):Click()
Expect("in preview mode, choosing another style swaps to it", subtitleSample and not F:IsShowingSample(), true)
Expect("...and the mode stays on", Label(), env.L.STYLE_PREVIEW_HIDE)
Tile("none"):Click()
Expect("Voice Only in preview mode shows nothing", subtitleSample or F:IsShowingSample(), false)
Expect("...and the button can still turn the mode off", preview:IsEnabled() and true or false, true)
Tile("minimal"):Click()
Expect("...until another style is chosen", env.MinimalPlayer.clip == F.sample and F:IsShowingSample(), true)
preview:Click()
Expect("Hide Preview turns the mode off and the samples go", F:IsShowingSample() or subtitleSample or env.Addon.previewStyle ~= nil, false)
Expect("...and it reads Preview again", Label(), env.L.STYLE_PREVIEW)
Tile("none"):Click()
Expect("with Voice Only chosen and the mode off there is nothing to preview", preview:IsEnabled() and true or false, false)
Tile("classic"):Click()
preview:Click()
W.frame:GetScript("OnHide")(W.frame)
Expect("closing the welcome turns preview mode off", env.Options.previewing or env.Addon.previewStyle ~= nil or F:IsShowingSample(), false)

---------------------------------------------------------------- a click on the words
-- A right-click on the words skips the line, a target larger than Skip (#606); Shift-right-click
-- opens the window's menu or the settings.
env, quests = Boot()
local words = env.Transcript.frame
local opened = 0
env.Options.Open = function() opened = opened + 1 end
quests:Enqueue(H.Clip({ key = "q:1:accept", present = { header = "Thrall", label = "Warchief", portrait = { kind = "none" } } }))
quests:Enqueue(H.Clip({ key = "q:2:accept", present = { header = "Cairne", label = "Bloodhoof", portrait = { kind = "none" } } }))
quests:Enqueue(H.Clip({ key = "q:3:accept", present = { header = "Baine", label = "Thunder Bluff", portrait = { kind = "none" } } }))
local hadShift, shift = _G.IsShiftKeyDown, false
_G.IsShiftKeyDown = function() return shift end
local function Head() return opened .. " " .. env.SoundQueue:GetCurrentSound().present.header end
shift = true
ExpectOf("a Shift-right-click on the words opens the settings, the line playing on", function()
    words.scripts.OnClick(words, "RightButton")
    return Head()
end, "1 Thrall")
shift = false
local clicks = #world.kitSounds
ExpectOf("a right-click on the words skips the line", function()
    words.scripts.OnClick(words, "RightButton")
    return Head()
end, "1 Cairne")
ExpectOf("...with the Skip button's click", function()
    local last = world.kitSounds[#world.kitSounds]
    return tostring(#world.kitSounds - clicks) .. " " .. tostring(last and last.kit)
end, "1 1115")
env.Transcript:Hold()
ExpectOf("...but not the next line while the window fades out on the skipped line's words", function()
    words.scripts.OnClick(words, "RightButton")
    return Head()
end, "1 Cairne")
env.Transcript:Release()
local hadCursor, cursor = _G.GetCursorPosition, { 100, 100 }
_G.GetCursorPosition = function() return cursor[1], cursor[2] end
local function RightClick(dx, dy)
    cursor = { 100, 100 }
    words.scripts.OnMouseDown(words, "RightButton")
    cursor = { 100 + dx, 100 + (dy or 0) }
    words.scripts.OnClick(words, "RightButton")
    return Head()
end
ExpectOf("...nor at the end of a right-drag begun on the words, as to turn the camera",
    function() return RightClick(60) end, "1 Cairne")
ExpectOf("...whichever way it travels, up and down too", function() return RightClick(0, 60) end, "1 Cairne")
local playing = env.Transcript.clip
env.Transcript.clip = {}
ExpectOf("...nor a click on words that are not the line playing, though the window is not fading out", function()
    words.scripts.OnClick(words, "RightButton")
    return Head()
end, "1 Cairne")
env.Transcript.clip = playing
ExpectOf("...where a right-click that barely moves still skips", function() return RightClick(3) end, "1 Baine")
_G.GetCursorPosition = hadCursor
ExpectOf("...and the words' tooltip says what each right-click does", function()
    words.scripts.OnEnter(words)
    return table.concat(GameTooltip.lines, "|")
end, table.concat({ env.L.TRANSCRIPT, env.L.TRANSCRIPT_HINT, env.L.TRANSCRIPT_SETTINGS_HINT }, "|"))
env.SoundQueue:RemoveAllSoundsFromQueue()
env.SoundQueue:SetPaused(true)
local beforeClicks = #world.kitSounds
ExpectOf("...and does nothing with no line playing: no settings, still stopped, nothing queued, no click", function()
    words.scripts.OnClick(words, "RightButton")
    return opened .. " " .. tostring(env.SoundQueue:IsPaused()) .. " " .. env.SoundQueue:GetQueueSize()
        .. " " .. (#world.kitSounds - beforeClicks)
end, "1 true 0 0")
env.SoundQueue:SetPaused(false)
-- The Small Window: the same right-click skips; Shift-right-click opens its menu, not the settings.
env.Addon:SetPlayerStyle("minimal")
env.PlayerFrame:RefreshConfig()
local M = env.MinimalPlayer
quests:Enqueue(H.Clip({ key = "q:4:accept", present = { header = "Thrall", label = "Warchief", portrait = { kind = "none" } } }))
quests:Enqueue(H.Clip({ key = "q:5:accept", present = { header = "Cairne", label = "Bloodhoof", portrait = { kind = "none" } } }))
ExpectOf("in the Small Window a right-click on the words skips the line, no menu opened", function()
    words.scripts.OnClick(words, "RightButton")
    return Head() .. " " .. tostring(M.menu:IsShown())
end, "1 Cairne false")
shift = true
ExpectOf("...and a Shift-right-click opens its menu, the line playing on", function()
    words.scripts.OnClick(words, "RightButton")
    return Head() .. " " .. tostring(M.menu:IsShown())
end, "1 Cairne true")
shift = false
M.menu:Hide()
ExpectOf("...and the words' tooltip names the menu there", function()
    words.scripts.OnEnter(words)
    return table.concat(GameTooltip.lines, "|")
end, table.concat({ env.L.TRANSCRIPT, env.L.TRANSCRIPT_HINT, env.L.TRANSCRIPT_MENU_HINT }, "|"))
env.SoundQueue:RemoveAllSoundsFromQueue()
quests:Enqueue(H.Clip({ key = "q:6:accept", present = { header = "Thrall", label = "Warchief", portrait = { kind = "none" } } }))
quests:Enqueue(H.Clip({ key = "q:7:accept", present = { header = "Cairne", label = "Bloodhoof", portrait = { kind = "none" } } }))
local skipButton = env.Actions.SkipButton(CreateFrame("Frame"))
local before = #world.kitSounds
ExpectOf("the Skip button skips the line with the click's sound", function()
    skipButton.scripts.OnClick(skipButton)
    return Head() .. " " .. (#world.kitSounds - before)
end, "1 Cairne 1")
env.SoundQueue:RemoveAllSoundsFromQueue()
before = #world.kitSounds
ExpectOf("...and with no line to skip makes no sound", function()
    skipButton.scripts.OnClick(skipButton)
    return #world.kitSounds - before
end, 0)
env.SoundQueue:RemoveAllSoundsFromQueue()
env.Addon:SetPlayerStyle("classic")
_G.IsShiftKeyDown = hadShift

do
    env, quests, places = Boot()
    F = env.PlayerFrame
    local eject = F.eject
    Expect("the player has an eject button after Skip", F.buttons[4], eject)
    Expect("eject draws its own glyph", eject.glyph:GetTexture(), [[Interface\AddOns\Spoken\Textures\GlyphEject]])
    Expect("...with no separate bar", eject.bar, nil)
    eject.scripts.OnEnter(eject)
    Expect("eject explains the Eject action", GameTooltip.lines[1], env.L.BIND_EJECT)
    for _, style in ipairs({ "classic", "minimal", "subtitle" }) do
        env.Addon:SetPlayerStyle(style)
        F:RefreshConfig()
        local view = style == "classic" and F or style == "minimal" and env.MinimalPlayer or env.Subtitle
        local controls = view.buttons or { view.pause, view.previous, view.skip, view.eject }
        quests:Enqueue(H.Clip({ present = { transcript = "A single narrated quest line." } }))
        stub.Advance(0.1)
        if style == "subtitle" then
            Expect("subtitle puts Stop after Previous Line", view.pause.anchor.x > view.previous.anchor.x, true)
            Expect("subtitle puts Next Line after Stop", view.skip.anchor.x > view.pause.anchor.x, true)
            Expect("subtitle puts Stop All after Next Line", view.eject.anchor.x > view.skip.anchor.x, true)
        end
        env.Actions.SetPausable(controls)
        Expect(style .. " keeps Next Line enabled on the only line", view.skip:IsEnabled(), true)
        Expect(style .. " draws Next Line at full strength on the only line", view.skip:GetAlpha(), 1)
        view.skip:Click()
        Expect(style .. " Next Line ends the only queued line", Spoken:GetQueueSize(), 0)
        env.Actions.SetPausable({ view.skip })
        Expect(style .. " disables Next Line with no queue", view.skip:IsEnabled(), false)
        quests:Enqueue(H.Clip({ present = { transcript = "A single narrated quest line." } }))
        stub.Advance(0.1)
        env.Actions.SetPausable(controls)
        Expect(style .. " keeps Eject enabled for the current line", view.eject:IsEnabled(), true)
        view.eject:Click()
        Expect(style .. " Eject ends the only queued line", Spoken:GetQueueSize(), 0)
        local stopped = 0
        local function OnStop() stopped = stopped + 1 end
        quests:Enqueue(H.Clip({ stopCallback = OnStop, present = { transcript = "A narrated quest line." } }))
        places:Enqueue(H.Clip({ stopCallback = OnStop, present = { transcript = "A narrated place line." } }))
        stub.Advance(0.1)
        Spoken:Pause()
        Expect(style .. " enables eject for a stopped queue", view.eject:IsEnabled(), true)
        view.eject:Click()
        Expect(style .. " eject clears every source's queued lines", Spoken:GetQueueSize(), 0)
        Expect(style .. " eject stops both lines through the normal callbacks", stopped, 2)
        Expect(style .. " eject clears the paused flag like the minimap Eject", Spoken:IsPaused(), false)
        env.Actions.SetPausable({ view.eject })
        Expect(style .. " disables eject with no queue", view.eject:IsEnabled(), false)
    end
end

---------------------------------------------------------------- Pause, where a line is kept as pieces
-- Twelve sentences of a few seconds each, a piece to each sentence: more lines than the
-- window's captions show at once.
local function Kept(pieces)
    local said = {}
    for n = 1, 12 do said[n] = "Sentence number " .. n .. " has a few more words in it." end
    return H.Clip({ pieces = pieces, length = 36, present = { header = "Grull", transcript = table.concat(said, " "),
        portrait = { kind = "none" } } })
end
env, quests, places = Boot(); F = env.PlayerFrame
quests:Enqueue(Kept(nil))
ExpectOf("a line kept whole: Stop follows Skip Backward, and no Pause", function()
    return tostring(F.row[1] == F.previous and F.row[2] == F.play) .. " " .. tostring(F.pauseButton:IsShown()) end, "true false")
env.SoundQueue:RemoveAllSoundsFromQueue()
quests:Enqueue(Kept("3 3 3 3 3 3 3 3 3 3 3 3"))
ExpectOf("a line kept as pieces: Pause just before Stop", function()
    return tostring(F.row[2] == F.pauseButton) .. " " .. tostring(F.row[3] == F.play) .. " "
        .. tostring(F.pauseButton:IsShown()) end, "true true true")
stub.Advance(31)
env.SoundQueue:TogglePauseQueue()
ExpectOf("...paused, the window says Paused", function() return F.tail.stopped:GetText() end,
    "• (" .. env.L.SUBTITLE_PAUSED .. ")")
env.SoundQueue:TogglePauseQueue()
Expect("...and Play starts the sentence it was paused in", world.played[#world.played],
    F:Current().path:gsub("%.ogg$", "") .. "\\11.ogg")
env.SoundQueue:StopQueue()
ExpectOf("stopped, it says Stopped", function() return F.tail.stopped:GetText() end, "• (" .. env.L.SUBTITLE_STOPPED .. ")")
-- Following the voice, the captions show the lines up to the eleventh sentence; one sentence to a line.
local T = env.Transcript
local top = T.topTarget
Expect("...the captions following the voice down the line", top > 1 and top < 11, true)
env.SoundQueue:TogglePauseQueue()
Expect("...and Play goes back to the first sentence the captions show", world.played[#world.played],
    F:Current().path:gsub("%.ogg$", "") .. string.format("\\%02d.ogg", top))
-- Scrolled back up a page, by the wheel.
T:TurnPage(1)
Expect("...scrolled up", T.topTarget < top, true)
top = T.topTarget
env.SoundQueue:StopQueue()
env.SoundQueue:TogglePauseQueue()
Expect("...or, scrolled, the first sentence of the passage scrolled to", world.played[#world.played],
    F:Current().path:gsub("%.ogg$", "") .. string.format("\\%02d.ogg", top))
-- A paragraph's gap at the top, as DialogueUI's style puts between paragraphs: a row of no words.
T.manualScroll = true
top = T.topTarget
table.insert(T.lines, top, {})
env.SoundQueue:StopQueue()
env.SoundQueue:TogglePauseQueue()
Expect("...past a paragraph's empty row at the top", world.played[#world.played],
    F:Current().path:gsub("%.ogg$", "") .. string.format("\\%02d.ogg", top))
table.remove(T.lines, top)
-- Nothing but empty rows from the top down: no text on screen, so Stop backs up as far as Pause.
local lines, speaking = T.lines, nil
T.lines = {}
for i = 1, top do T.lines[i] = {} end
env.SoundQueue:TogglePauseQueue()
speaking = F:Current().piece
local stopped = pcall(env.SoundQueue.StopQueue, env.SoundQueue)
env.SoundQueue:TogglePauseQueue()
Expect("...and with only empty rows on screen, the sentence it was in", tostring(stopped) .. " " .. world.played[#world.played],
    "true " .. F:Current().path:gsub("%.ogg$", "") .. string.format("\\%02d.ogg", speaking))
T.lines = lines
env.SoundQueue:RemoveAllSoundsFromQueue()

-- A join a frame hitch made late holds the voice back; the captions wait as long, or their words
-- and the subtitle's pages run ahead of it for the rest of the line.
local late = Kept("2 3 1.5")
quests:Enqueue(late)
stub.Advance(2.8, 2.8)
Expect("a join a hitch made late: the captions wait as long as the voice",
    string.format("%.3f %.3f", T:AudioElapsed(), env.SoundQueue:VoiceElapsed(late)), "2.000 2.000")
stub.Advance(1.0)
Expect("...and keep pace after", string.format("%.3f", T:AudioElapsed()), "3.000")
env.SoundQueue:RemoveAllSoundsFromQueue()

env.Addon:SetPlayerStyle("subtitle")
local S = env.Subtitle
quests:Enqueue(Kept(nil))
stub.Advance(0.1)
S:UpdateControls()
ExpectOf("the subtitles: no Pause for a line kept whole", function()
    return tostring(S.pauseButton:IsShown()) end, "false")
env.SoundQueue:RemoveAllSoundsFromQueue()
quests:Enqueue(Kept("3 3 3 3 3 3 3 3 3 3 3 3"))
stub.Advance(0.1)
S:UpdateControls()
ExpectOf("...and for a line kept as pieces, Pause between Skip Backward and Stop", function()
    return tostring(S.pauseButton:IsShown()) .. " " .. tostring(S.previous.anchor.x < S.pauseButton.anchor.x)
        .. " " .. tostring(S.pauseButton.anchor.x < S.pause.anchor.x) end, "true true true")
env.SoundQueue:RemoveAllSoundsFromQueue()
env.Addon:SetPlayerStyle("classic")

env.SoundQueue:RemoveAllSoundsFromQueue()
Expect("StaticPortrait watcher is unregistered when queue is empty",
    env.StaticPortrait.watcher.events.UNIT_PORTRAIT_UPDATE, nil)
quests:Enqueue(H.Clip({ present = { header = "Thrall", portrait = { kind = "model", creatureID = 4949 } } }))
Expect("...registers when a model clip is queued",
    env.StaticPortrait.watcher.events.UNIT_PORTRAIT_UPDATE, true)
env.SoundQueue:RemoveAllSoundsFromQueue()
Expect("...and unregisters again when the queue empties",
    env.StaticPortrait.watcher.events.UNIT_PORTRAIT_UPDATE, nil)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll player frame tests passed")

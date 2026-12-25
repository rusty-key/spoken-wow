-- A recording that says something before the caption's first word: a book's first page reads its
-- title, which the captions do not show. Run with `make test-player`.
--
-- The failure this guards against is the first word lit, or typed, while the title is still read.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"

local GOLD = "|cffffd100"

local function Boot(settings)
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
    stub.settingsCategories = {}; stub.ldbObjects = {}; stub.dbIcons = {}
    _G.UISpecialFrames = _G.UISpecialFrames or {}
    local env = stub.LoadSpoken(SPOKEN)
    env.Addon.db.profile.Frame.Style = "minimal"
    env.Addon.db.profile.Frame.MinimalBackground = "dark"
    for key, value in pairs(settings) do env.Addon.db.profile.Transcript[key] = value end
    env.Addon:Enable()
    return env, env.Sources:Register("readables", { title = "Readables", addon = "Spoken_Readables", order = 1 })
end

local function Read(source, env, timings)
    source:Enqueue(H.Clip({ length = 10, present = { header = "William's Shipment", label = "Page 1",
        transcript = "Dear William, hello", portrait = { kind = "none" }, timings = timings } }))
    env.Transcript:Sync()
end

local function At(env, seconds)
    stub.Advance(seconds)
    env.Transcript:Update()
end
local function Shown(env) return env.Transcript.labels[1]:GetText() or "" end
local LEAD = { 2, 4, 6 }

---------------------------------------------------------------- the caption other windows read
local env, source = Boot({ HighlightWord = true, Typewriter = false })
Read(source, env, LEAD)
At(env, 1)
local caption = _G.Spoken:GetCaption()
Expect("while the title is read the caption is timed and speaking", tostring(caption.timed) .. " "
    .. tostring(caption.speaking), "true true")
Expect("...with no word active", caption.activeWord, nil)
Expect("...no word lit, all of them shown", Shown(env), "Dear William, hello")
Expect("...and the captions resting on the first line", env.Transcript.topTarget, 1)
At(env, 1.1)
Expect("once the voice reaches the first word it is active", _G.Spoken:GetCaption().activeWord, 1)
Expect("...and lit with the next", Shown(env), GOLD .. "Dear|r " .. GOLD .. "William,|r hello")

---------------------------------------------------------------- Type Words Out
for _, by in ipairs({ "letter", "word" }) do
    env, source = Boot({ HighlightWord = false, Typewriter = true, TypewriterBy = by })
    Read(source, env, LEAD)
    At(env, 1)
    Expect("typed by " .. by .. ", nothing shows while the title is read", Shown(env), "")
    At(env, 1.1)
    Expect("...and the first word starts with the voice", Shown(env), by == "letter" and "D" or "Dear")
end

---------------------------------------------------------------- an estimated caption
env, source = Boot({ HighlightWord = true, Typewriter = false })
Read(source, env, nil)
At(env, 0)
Expect("estimated, the first word is active from the start", _G.Spoken:GetCaption().activeWord, 1)

---------------------------------------------------------------- another window's text
local Marks = _G.Spoken:WordMarks()
local text = "Dear William, hello"
local paragraphs = { { text = text, words = Marks.MarkLinks(text, _G.Spoken:SplitCaption(text)) } }
for _, by in ipairs({ "letter", "word" }) do
    env, source = Boot({ HighlightWord = true, Typewriter = true, TypewriterBy = by })
    Read(source, env, LEAD)
    At(env, 1)
    caption, Marks = _G.Spoken:GetCaption(), _G.Spoken:WordMarks()
    local map, span = Marks.Align(caption.words, paragraphs)
    Expect("another window lights nothing while the title is read, by " .. by, Marks.Pick(map, caption.activeWord), nil)
    local p, byte = Marks.Cut(caption, map, span, paragraphs)
    Expect("...and types nothing", p .. ":" .. byte, "1:0")
end

if Failures() > 0 then stub.print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
stub.print("\nAll caption lead tests passed")

-- A line kept as sentence pieces plays them back to back as one line, and a stopped one plays on
-- from the piece it was stopped in rather than from its start. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local world = stub.world
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

local env, quests, places, Q, rec
local function Fresh(client)
    env, quests, places = H.Fresh(stub, SPOKEN, client)
    Q = env.SoundQueue
    rec = H.Recorder(env)
end

local function Piece(clip, index)
    return clip.path:gsub("%.ogg$", "") .. string.format("\\%02d.ogg", index)
end

---------------------------------------------------------------- back to back, as one line
Fresh()
local line = H.Clip({ pieces = "2 3 1.5", length = 6.4 })
quests:Enqueue(line)
Expect("a line kept as pieces starts with its first", world.played[1], Piece(line, 1))
Expect("...its length is its pieces' sum", line.length, 6.5)
stub.Advance(2.05)
Expect("the second piece follows the first's length", world.played[2], Piece(line, 2))
stub.Advance(3)
Expect("...then the third", world.played[3], Piece(line, 3))
Expect("...announced once, as one line", rec:Count("CLIP_STARTED"), 1)
Expect("...and never stopped between pieces", rec:Count("CLIP_STOPPED"), 0)
local after = H.Clip()
quests:Enqueue(after)
stub.Advance(1.5)
Expect("the next line waits for the last piece", world.played[4] == after.path, false)
stub.Advance(1.0)
Expect("...and follows it", world.played[4], after.path)

---------------------------------------------------------------- pause and resume from the sentence
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Q:PauseQueue()
Expect("paused in the second piece, it is stopped", world.stopped[#world.stopped], 2)
Expect("...and keeps that piece", line.piece, 2)
Q:ResumeQueue()
Expect("resumed, it plays on from the second piece's start", world.played[#world.played], Piece(line, 2))
Expect("...its progress picks up there", Q:VoiceElapsed(line), 2)
Expect("...where its words do", Q:PieceOffset(line), 2)
Expect("...and it resumes rather than replays", Q:Resumes(line), true)
stub.Advance(3.05)
Expect("...and goes on to the third", world.played[#world.played], Piece(line, 3))

---------------------------------------------------------------- Stop plays again from the start
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Q:ToggleStopQueue()
Expect("Stop halts the line as a stop", Q:HaltedBy(), "stop")
Q:ToggleStopQueue()
Expect("...and Replay plays it from its first piece", world.played[#world.played], Piece(line, 1))
Expect("...from its start", Q:VoiceElapsed(line), 0)

Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Q:TogglePauseQueue()
Expect("Pause halts the line as a pause", Q:HaltedBy(), "pause")
Q:StopQueue()
Expect("a paused line stopped becomes stopped", Q:HaltedBy(), "stop")
Q:TogglePauseQueue()
Expect("...and with no section on screen, Play goes back only its sentence", world.played[#world.played], Piece(line, 2))
Expect("playing, it is halted by nothing", Q:HaltedBy(), nil)

---------------------------------------------------------------- Stop backs up to the section on screen
-- Pieces start at 0, 2, 5 and 6.5; the voice is in the third when stopped.
local section
local function Stopped(at)
    Fresh()
    Q:AddSectionFinder(function() return section end)
    line = H.Clip({ pieces = "2 3 1.5 2" })
    quests:Enqueue(line)
    stub.Advance(at or 6.0)
end
section = 2.1
Stopped()
Q:ToggleStopQueue()
Q:TogglePauseQueue()
Expect("Play after Stop goes back to the first sentence of the section on screen", world.played[#world.played], Piece(line, 2))
Expect("...its progress there too", Q:VoiceElapsed(line), 2)

Stopped()
Q:ToggleStopQueue()
Q:ToggleStopQueue()
Expect("Replay after Stop goes back to the line's start", world.played[#world.played], Piece(line, 1))

section = 5.2
Stopped()
Q:ToggleStopQueue()
Q:TogglePauseQueue()
Expect("a section estimated a little late still counts its first sentence", world.played[#world.played], Piece(line, 3))

section = 6.9
Stopped()
Q:ToggleStopQueue()
Q:TogglePauseQueue()
Expect("a section never sends the line past the sentence speaking", world.played[#world.played], Piece(line, 3))

section = 2.1
Stopped()
Q:TogglePauseQueue()
stub.Advance(30)
Q:StopQueue()
Q:TogglePauseQueue()
Expect("paused, then stopped later, it backs up to the section it was paused in", world.played[#world.played], Piece(line, 2))

---------------------------------------------------------------- a sentence already heard is not repeated
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(4.8)
Q:PauseQueue()
Q:ResumeQueue()
Expect("paused in a piece's last moment, it plays on from the next", world.played[#world.played], Piece(line, 3))

Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(6.3)
Q:PauseQueue()
Q:ResumeQueue()
Expect("...but never past its last piece", world.played[#world.played], Piece(line, 3))

---------------------------------------------------------------- a sentence kept as several pieces
-- Pieces 2 to 4 are one sentence, and piece 3 is said for this player.
local function Joined(more)
    Fresh()
    line = H.Clip({ pieces = "2 1 1 1 2", joined = { [3] = true, [4] = true } })
    for key, value in pairs(more or {}) do line[key] = value end
    quests:Enqueue(line)
end
local function Take(clip, name)
    return clip.path:gsub("%.ogg$", "") .. "\\" .. name .. ".ogg"
end

Joined()
local sentences = Q:Sentences(line)
Expect("joined pieces are one sentence", #sentences, 3)
Expect("...from its first piece's start", sentences[2].start * line.length, 2)
Expect("...to its last piece's end", sentences[2].finish * line.length, 5)
stub.Advance(3.5)
Q:PauseQueue()
Q:ResumeQueue()
Expect("paused inside a sentence, it plays on from the sentence's start", world.played[#world.played], Piece(line, 2))
Expect("...its progress too", Q:VoiceElapsed(line), 2)

Joined()
stub.Advance(2.9)
Q:PauseQueue()
Q:ResumeQueue()
Expect("a piece's last moment is not its sentence's", world.played[#world.played], Piece(line, 2))

Joined()
stub.Advance(4.8)
Q:PauseQueue()
Q:ResumeQueue()
Expect("a sentence's last moment plays on from the next", world.played[#world.played], Piece(line, 5))

Joined()
stub.Advance(2.5)
Q:SetMuted(true)
stub.Advance(1)
Q:SetMuted(false)
Expect("unmuted inside a sentence, it plays on from the sentence's start", world.played[#world.played], Piece(line, 2))
Expect("...its progress too", Q:VoiceElapsed(line), 2)

Joined()
Expect("a hold is set by the sentence", Q:HoldAfter(line, 2), true)
stub.Advance(4.9)
Expect("...and lets the whole of it be said", Q:IsPaused(), false)
stub.Advance(0.2)
Expect("...before it holds", Q:IsPaused(), true)
Expect("the last sentence holds nothing", Q:HoldAfter(line, 3), false)
Expect("there is no sentence past the last", Q:PlayFrom(line, 4), false)
Q:PlayFrom(line, 3)
Expect("a line is played from a sentence by its number", world.played[#world.played], Piece(line, 5))

Joined()
Q:AddSectionFinder(function() return 3.2 end)
stub.Advance(4.5)
Q:StopQueue()
Q:TogglePauseQueue()
Expect("Stop never goes back to the middle of a sentence", world.played[#world.played], Piece(line, 2))

Joined({ takes = { [3] = { file = "03-r5", base = 1.5 } } })
stub.Advance(3.05)
Expect("a piece with a recording of its own plays that", world.played[3], Take(line, "03-r5"))
stub.Advance(1)
Expect("...and the next follows by that one's length", world.played[4], Piece(line, 4))

Fresh()
line = H.Clip({ pieces = "2 1 2", takes = { [2] = { file = "02-c1", base = 1.5 } } })
world.missing[Take(line, "02-c1")] = true
quests:Enqueue(line)
stub.Advance(2.05)
Expect("one that is missing gives way to the piece it stands in for", world.played[#world.played], Piece(line, 2))
Expect("...whose length the line takes", line.length, 5.5)
stub.Advance(1.4)
Expect("...so the next piece waits for it", world.played[#world.played], Piece(line, 2))
stub.Advance(0.2)
Expect("...and follows", world.played[#world.played], Piece(line, 3))

Fresh()
line = H.Clip({ length = 3 })
line.base = { path = line.path, length = 2 }
line.path = Take(line, "01-r5")
local base = line.base.path
world.missing[line.path] = true
quests:Enqueue(line)
Expect("a whole clip that is missing gives way to the one it stands in for", world.played[#world.played], base)
Expect("...with its length", line.length, 2)

---------------------------------------------------------------- a gate keeps the place too
Fresh()
local hold = nil
quests:AddGate(function() return hold end)
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(2.5)
hold = "in combat"
Q:RecheckGates(quests)
hold = nil
stub.Advance(1.05)
Expect("a line a gate cut off plays on from its sentence once it opens", world.played[#world.played], Piece(line, 2))

Fresh()
hold = nil
quests:AddGate(function() return hold end)
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(2.5)
hold = "in combat"
Q:RecheckGates(quests)
Q:StopQueue()
hold = nil
Q:ResumeQueue()
stub.Advance(1.05)
Expect("...and so does one Stop then stopped, in the sentence the gate cut", world.played[#world.played], Piece(line, 2))

---------------------------------------------------------------- the client cutting the voice
Fresh()
local playing = true
_G.C_Sound = { IsPlaying = function() return playing end }
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(1.0)
Expect("the watch does not mistake a join for a cut", Q:IsPaused(), false)
stub.Advance(1.5)
playing = false
stub.Advance(0.55)
Expect("a voice the client cut stops the line", Q:IsPaused(), true)
playing = true
Q:ResumeQueue()
Expect("...which resumes from the piece cut", world.played[#world.played], Piece(line, 2))
_G.C_Sound = nil

---------------------------------------------------------------- missing pieces
Fresh()
local tested = env.Sources:Register("tested", { title = "Tested", addon = "Spoken_Quests", order = 3,
    testBeforeQueue = true })
line = H.Clip({ pieces = "2 3" })
world.missing[Piece(line, 1)] = true
local ok, why = tested:Enqueue(line)
Expect("a line whose first piece is missing is refused", ok, nil)
Expect("...as missing", why, "missing")

Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
world.missing[Piece(line, 2)] = true
quests:Enqueue(line)
after = H.Clip()
quests:Enqueue(after)
stub.Advance(2.05)
Expect("a piece missing later ends the line where it is", Q:GetCurrentSound() == line, true)
stub.Advance(1.5)
Expect("...and the next line plays", world.played[#world.played], after.path)

---------------------------------------------------------------- not kept as pieces
Fresh()
line = H.Clip({ pieces = "2 x 3" })
quests:Enqueue(line)
Expect("a malformed pieces row plays the line as one file", world.played[1], line.path)
Expect("...and says it replays", Q:Resumes(line), false)

Fresh()
line = H.Clip({ pieces = "4" })
quests:Enqueue(line)
Expect("one piece is one file", world.played[1], line.path)

---------------------------------------------------------------- sentences in other languages
local function AnchorWord(text, offset)
    Fresh()
    local clip = H.Clip({ pieces = "2 2 2", length = 6 })
    clip.present.transcript = text
    env.Transcript:SetClip(clip)
    local _, index = env.Transcript:ResumeAnchor(offset)
    return index and env.Transcript.words[index].text
end
Expect("German: a sentence closed inside „...“ quotes ends there",
    AnchorWord("„Hallo, Fremder.“ Ich brauche Hilfe. Bring mir sechs Felle.", 2.0), "Ich")
Expect("French: a sentence closed before » ends there",
    AnchorWord("« Bonjour, étranger. » Il me faut de l'aide. Rapportez six peaux.", 2.0), "Il")
Expect("Chinese: a sentence ends at 。 with no space after it",
    (AnchorWord("你好，陌生人。我需要你的帮助。给我带六张皮来。", 2.0) or ""):sub(1, 3), "我")

---------------------------------------------------------------- the subtitle's pages are its sections
Fresh()
line = H.Clip({ pieces = "2 3 1.5 2" })
env.Addon.DisplayStyle = function() return "subtitle" end
env.Subtitle.clip, env.Subtitle.sample = line, nil
-- Three sentences to a page: the second page's words are estimated to start at 4.9 s.
env.Subtitle.pages = { { start = 0 }, { start = 4.9 } }
quests:Enqueue(line)
stub.Advance(7.0)
Q:ToggleStopQueue()
Q:TogglePauseQueue()
Expect("with subtitles, Play after Stop goes back to the start of the page on screen", world.played[#world.played], Piece(line, 3))
env.Subtitle.clip, env.Subtitle.pages = nil, nil

---------------------------------------------------------------- the words resume at the sentence, not the word before
local SAID = "One two three. Four five six. Seven eight nine."
local function Said(fields)
    local clip = H.Clip(fields)
    clip.present.transcript = SAID
    return clip
end
Fresh()
local T = env.Transcript
-- Six seconds, as the queue makes a line of its pieces' sum when it admits it.
line = Said({ pieces = "2 2 2", length = 6 })
T:SetClip(line)
local at, word = T:ResumeAnchor(2.0)
Expect("estimated, a resume picks up at the sentence nearest the piece", word, 4)
Expect("...at that word's own time, not the pause before it", at > 0 and T:WordAt(at / line.length) == 4, true)

Fresh()
T = env.Transcript
-- Timed: the second sentence's first word starts 0.3 s after the pause the piece starts in.
line = Said({ pieces = "2 2 2", length = 6,
    present = { header = "h", label = "l", portrait = { kind = "none" },
        timings = "0 .5 1 2.3 2.8 3.3 4.3 4.8 5.3" } })
line.present.transcript = SAID
T:SetClip(line)
at, word = T:ResumeAnchor(2.0)
Expect("timed, a resume picks up at the first word after the pause", word .. " " .. at, "4 2.3")

Fresh()
T = env.Transcript
line = Said({ pieces = "2 2 2" })
quests:Enqueue(line)
T:Started(line)
stub.Advance(3.0)
Q:PauseQueue()
T:Sync()
Q:ResumeQueue()
T:Started(line)
Expect("resumed, the word lit is the sentence's first, never the one before", T:WordAt(T:GetProgress()), 4)

---------------------------------------------------------------- a piece may start at a clause
-- A voice can pause at a comma as long as at a full stop, and the converter cuts at pauses, so a
-- piece may start after a comma, semicolon, colon or dash: its words pick up there too.
local CLAUSES = "Listen well, stranger: the road north is dangerous. Take this blade, and go now."
local function ClauseAnchor(text, place)
    Fresh()
    local clip = H.Clip({ pieces = "10 10", length = 20 })
    clip.present.transcript = text
    env.Transcript:SetClip(clip)
    local words = env.Transcript.words
    local scale = 20 / env.Transcript.totalWeight
    local _, index = env.Transcript:ResumeAnchor(place(function(i) return words[i].start * scale end))
    return index and words[index].text
end
Expect("estimated, a piece that starts after a colon picks up at the clause",
    ClauseAnchor(CLAUSES, function(at) return at(4) end), "the")
Expect("...after a comma, too",
    ClauseAnchor(CLAUSES, function(at) return at(12) end), "and")
-- Between "Take" and "and": a clause start more than a second nearer than the sentence's wins.
Expect("...where the clause is over a second nearer than the sentence",
    ClauseAnchor(CLAUSES, function(at) return (at(9) + at(12) + 1.1) / 2 end), "and")
Expect("a clause under a second nearer leaves the sentence: the estimate is off by that much anywhere",
    ClauseAnchor(CLAUSES, function(at) return (at(9) + at(12) + 0.9) / 2 end), "Take")
Expect("a clause starts after closing quotes",
    ClauseAnchor("\"I know,\" he said, \"where the key lies. Go now.\"", function(at) return at(3) end), "he")
Expect("...and after a dash set apart with spaces",
    ClauseAnchor("The key — hidden well — lies below. Find it.", function(at) return at(4) end), "hidden")
Expect("...or written as two hyphens, as quest text often does",
    ClauseAnchor("Slay the centaur -- our guards saw them. Go now.", function(at) return at(5) end), "our")
Expect("...or one spaced hyphen",
    ClauseAnchor("Seek out Nefarian - the cunning son of Deathwing. Go now.", function(at) return at(5) end), "the")
Expect("...but a number with a comma in it starts nothing",
    ClauseAnchor("Bring me 1,000 copper ore at once. Go now.", function(at) return at(4) end), "Bring")
Expect("Chinese: a clause starts after ，",
    (ClauseAnchor("你好，陌生人。我需要你的帮助。", function(at) return at(3) end) or ""):sub(1, 3), "陌")

Fresh()
T = env.Transcript
line = H.Clip({ pieces = "5 5", length = 10 })
line.present.transcript = CLAUSES
T:SetClip(line)
-- The second piece starts where the words estimate "the", the colon's clause, to start.
local cut = T.words[4].start * 10 / T.totalWeight
line = H.Clip({ pieces = string.format("%.3f %.3f", cut, 10 - cut) })
line.present.transcript = CLAUSES
quests:Enqueue(line)
T:Started(line)
stub.Advance(cut + 1)
Q:PauseQueue()
T:Sync()
Q:ResumeQueue()
T:Started(line)
Expect("resumed in a piece cut at a colon, the word lit is the clause's first", T.words[T:WordAt(T:GetProgress())].text, "the")

---------------------------------------------------------------- captions released into a window still turning
Fresh()
T = env.Transcript
local shown, coming = Said({ pieces = "2 2 2" }), Said({ pieces = "2 2 2" })
T:SetClip(shown)
T.startedAt = nil
T.held, T.heldStart = true, { clip = coming, at = GetTime() }
local holdFor = T.holdFor
T.holdFor = function(clip) return clip == coming end
local released = pcall(T.Release, T)
Expect("captions released while the window still turns to the next line hold it again, without an error",
    tostring(released) .. " " .. tostring(T.held), "true true")
T.holdFor, T.held, T.heldStart = holdFor, nil, nil

-- Released after pieces went by while held: the words pick up where the voice began, plus the hold.
Fresh()
T = env.Transcript
line = Said({ pieces = "2 2 2" })
T:Hold()
quests:Enqueue(line)
T:Started(line)
stub.Advance(2.5)
T:Release()
Expect("captions released after a piece went by count the hold once", string.format("%.1f", T:AudioElapsed()), "2.5")

---------------------------------------------------------------- Pause only where a line is kept as pieces
Fresh()
local whole = H.Clip({ length = 5 })
quests:Enqueue(whole)
stub.Advance(1.0)
Q:TogglePauseQueue()
Expect("a line kept whole is stopped by Pause, as before", Q:HaltedBy() .. " " .. env.Actions.HeadState(), "stop replay")
Expect("...and says Stopped", env.Actions.HaltWord(), env.L.SUBTITLE_STOPPED)

local function Button()
    local b = { shown = nil }
    function b:SetShown(on) self.shown = on end
    return b
end
local pauseButton, stopButton, skipButton = Button(), Button(), Button()
local row = env.Actions.WithPause(pauseButton, { stopButton, skipButton }, stopButton, whole)
Expect("a window shows no Pause for a line kept whole", #row .. " " .. tostring(row[1] == stopButton) .. " " .. tostring(pauseButton.shown), "2 true false")
row = env.Actions.WithPause(pauseButton, { stopButton, skipButton }, stopButton, H.Clip({ pieces = "2 3" }))
Expect("...and Pause first for a line kept as pieces", #row .. " " .. tostring(row[1] == pauseButton) .. " " .. tostring(pauseButton.shown), "3 true true")

local function MenuWords()
    local words = {}
    for _, entry in ipairs(env.Minimap:BuildMenu()) do table.insert(words, entry.text) end
    return table.concat(words, "|")
end
Expect("the minimap menu has no Pause for a line kept whole", MenuWords():find(env.L.BIND_PAUSE, 1, true), nil)
Fresh()
quests:Enqueue(H.Clip({ pieces = "2 3" }))
Expect("...and Pause or Resume first for a line kept as pieces", MenuWords():sub(1, #env.L.BIND_PAUSE + 1), env.L.BIND_PAUSE .. "|")

---------------------------------------------------------------- /sp stops as it always has; /sp pause pauses
Fresh()
env.Addon:Enable()
quests:Enqueue(H.Clip({ pieces = "2 3 1.5" }))
stub.Advance(3.0)
_G.SlashCmdList.SPOKEN("")
Expect("/sp stops", Q:HaltedBy(), "stop")
_G.SlashCmdList.SPOKEN("")
_G.SlashCmdList.SPOKEN("pause")
Expect("/sp pause pauses", Q:HaltedBy(), "pause")
_G.SlashCmdList.SPOKEN("resume")
Expect("/sp resume resumes", Q:HaltedBy(), nil)
_G.SlashCmdList.SPOKEN("resume")
Expect("...and playing, it leaves the line playing", tostring(Q:HaltedBy()) .. " " .. tostring(Q:IsPaused()), "nil false")

---------------------------------------------------------------- a join a frame hitch made late
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
-- One long frame: the timer due at 2 s fires at 2.8 s.
stub.Advance(2.8, 2.8)
Expect("a piece started late by a hitch", world.played[2], Piece(line, 2))
Expect("...ends the piece before it, its pause all that was left", world.stopped[#world.stopped], 1)
stub.Advance(2.9)
Expect("...and the next waits for it to finish, not talking over it", world.played[3], nil)
stub.Advance(0.1)
Expect("...then follows it", world.played[3], Piece(line, 3))
Expect("...the line's end pushed back as far", math.abs(Q:VoiceElapsed(line) - 5.0) < 1e-6, true)

---------------------------------------------------------------- a piece missing mid-line
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
world.missing[Piece(line, 2)] = true
quests:Enqueue(line)
quests:Enqueue(H.Clip())
stub.Advance(2.05)
Expect("the line a missing piece ended can still be stopped and skipped", Q:CanBePaused(), true)
Expect("...its voice counted as over", Q:VoiceElapsed(line), line.length)

---------------------------------------------------------------- added again while it waits
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Q:PauseQueue()
local again, reason = quests:Enqueue(line)
Expect("a line added again while queued is refused", tostring(again) .. " " .. tostring(reason), "nil duplicate")
Q:ResumeQueue()
Expect("...and keeps the sentence it was paused in", world.played[#world.played], Piece(line, 2))

---------------------------------------------------------------- words alone
Fresh()
local words = env.Sources:Register("words", { title = "Words", addon = "Spoken_Quests", order = 4, textOnly = true })
line = H.Clip({ pieces = "2 3 1.5", length = 9 })
words:Enqueue(line)
Expect("a line of words alone with pieces data plays no piece", world.played[1], nil)
Expect("...keeps its own length", line.length, 9)
Expect("...and offers no Pause, as it restarts from 0", Q:Resumes(line), false)

---------------------------------------------------------------- the Stop or Replay buttons other windows have
-- The Compendium's and the quest log's buttons call Spoken:TogglePause, named for when Stop was
-- the only halt: it stops, and replays from the start, as it always has; a line paused at a
-- sentence plays on from it.
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
_G.Spoken:TogglePause()
Expect("Spoken:TogglePause stops, never pauses", Q:HaltedBy(), "stop")
_G.Spoken:TogglePause()
Expect("...and replays from the line's start", world.played[#world.played], Piece(line, 1))
stub.Advance(3.0)
Q:PauseQueue()
_G.Spoken:TogglePause()
Expect("...but a line paused elsewhere plays on from its sentence", world.played[#world.played], Piece(line, 2))

---------------------------------------------------------------- the sentence to resume in gone from the folder
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
after = H.Clip()
quests:Enqueue(after)
stub.Advance(3.0)
Q:PauseQueue()
world.missing[Piece(line, 2)] = true
local resumed = pcall(Q.ResumeQueue, Q)
Expect("Play on a sentence whose piece has gone drops the line as missing, without an error",
    tostring(resumed) .. " " .. tostring(Q:GetCurrentSound() == line), "true false")
Expect("...and the next line plays", world.played[#world.played], after.path)

---------------------------------------------------------------- /sp resume from a Stop, and with nothing to resume
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Q:StopQueue()
_G.SlashCmdList.SPOKEN("resume")
Expect("/sp resume after Stop plays as Play does, from the section (here the sentence)",
    world.played[#world.played], Piece(line, 2))
Q:RemoveAllSoundsFromQueue()
local played = #world.played
local quiet = pcall(_G.SlashCmdList.SPOKEN, "resume")
Expect("...and with nothing queued it does nothing, without an error",
    tostring(quiet) .. " " .. tostring(#world.played == played), "true true")

---------------------------------------------------------------- a line marked as words alone, from any source
Fresh()
line = H.Clip({ pieces = "2 3 1.5", length = 9, textOnly = true })
quests:Enqueue(line)
Expect("a line itself marked words alone plays no piece", world.played[1], nil)
Expect("...keeps its own length", line.length, 9)
Expect("...and offers no Pause", Q:Resumes(line), false)

---------------------------------------------------------------- captions held while the voice is late
Fresh()
T = env.Transcript
local held, other = Said({ pieces = "2 3" }), Said({ pieces = "2 3" })
T.heldStart = { clip = held, at = 10 }
T:Delayed(held, 0.5)
Expect("words held for a window still turning wait as long as their voice was late", T.heldStart.at, 10.5)
T:Delayed(other, 0.5)
Expect("...and another line's lateness moves nothing", T.heldStart.at, 10.5)
T.heldStart = nil

---------------------------------------------------------------- on each client Spoken is released for
for _, client in ipairs({ "16001", "11509", "20506" }) do
    local function On(scenario) return client .. ": " .. scenario end
    Fresh(client)
    line = H.Clip({ pieces = "2 3 1.5" })
    quests:Enqueue(line)
    Expect(On("a line kept as pieces starts with its first"), world.played[1], Piece(line, 1))
    stub.Advance(3.0)
    Expect(On("...and plays the next after it"), world.played[2], Piece(line, 2))
    Q:TogglePauseQueue()
    Expect(On("Pause stops the piece speaking"), world.stopped[#world.stopped], 2)
    Q:TogglePauseQueue()
    Expect(On("...and Play starts that sentence again"), world.played[#world.played], Piece(line, 2))
    Q:ToggleStopQueue()
    Q:ToggleStopQueue()
    Expect(On("Stop then Replay starts the line over"), world.played[#world.played], Piece(line, 1))

    Fresh(client)
    Q:AddSectionFinder(function() return 2.1 end)
    line = H.Clip({ pieces = "2 3 1.5 2" })
    quests:Enqueue(line)
    stub.Advance(6.0)
    Q:ToggleStopQueue()
    Q:TogglePauseQueue()
    Expect(On("Play after Stop goes back to the section on screen"), world.played[#world.played], Piece(line, 2))

    Fresh(client)
    local kept = H.Clip({ length = 5 })
    quests:Enqueue(kept)
    stub.Advance(1.0)
    Q:TogglePauseQueue()
    Expect(On("a line kept whole is only ever stopped"), Q:HaltedBy() .. " " .. env.Actions.HeadState(), "stop replay")
end

---------------------------------------------------------------- another addon's pages: GetSentences and HoldAfter
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
local sentences = _G.Spoken:GetSentences(line)
Expect("GetSentences lists a line's sentences", #sentences, 3)
Expect("...as shares of the line, the scale of the caption's progress",
    string.format("%.3f %.3f %.3f", sentences[2].start, sentences[2].finish, sentences[3].finish), "0.308 0.769 1.000")
Expect("...and nil for a line kept whole", _G.Spoken:GetSentences(H.Clip({ length = 5 })), nil)
Expect("HoldAfter refuses a line kept whole", _G.Spoken:HoldAfter(H.Clip({ length = 5 }), 1), false)
Expect("...the last sentence, with nothing after it", _G.Spoken:HoldAfter(line, 3), false)
Expect("...and a sentence the line does not have", _G.Spoken:HoldAfter(line, 0), false)
Expect("HoldAfter takes a sentence before the last", _G.Spoken:HoldAfter(line, 1), true)
stub.Advance(2.05)
Expect("held after its first sentence, the line pauses there", Q:IsPaused(), true)
Expect("...as a pause, which plays on", Q:HaltedBy(), "pause")
Expect("...without starting the second", world.played[#world.played], Piece(line, 1))
Expect("...and keeps its place at the second", line.piece, 2)
stub.Advance(10)
Expect("...waiting for as long as the page is read", world.played[#world.played], Piece(line, 1))
Q:ResumeQueue()
Expect("Resume plays on from the second sentence", world.played[#world.played], Piece(line, 2))
Expect("...the hold used once", line.holdAfter, nil)
stub.Advance(3.05)
Expect("...and goes on to the third, held no more", world.played[#world.played], Piece(line, 3))
Expect("...not paused", Q:IsPaused(), false)

Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Expect("HoldAfter refuses a sentence the voice is past", _G.Spoken:HoldAfter(line, 1), false)
Expect("...takes the one speaking", _G.Spoken:HoldAfter(line, 2), true)
_G.Spoken:HoldAfter(line, nil)
stub.Advance(2.05)
Expect("...and nil takes the hold off", Q:IsPaused() or world.played[#world.played] ~= Piece(line, 3), false)

Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
_G.Spoken:HoldAfter(line, 2)
stub.Advance(0.5)
Q:Skip()
Q:Previous()
stub.Advance(5.05)
Expect("a line skipped before its hold and heard again plays through", Q:IsPaused() or world.played[#world.played] ~= Piece(line, 3), false)

---------------------------------------------------------------- PlayFromSentence: a page turned ahead or back
Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(0.5)
Expect("PlayFromSentence jumps a speaking line to the sentence asked", _G.Spoken:PlayFromSentence(line, 3), true)
Expect("...which plays at once", world.played[#world.played], Piece(line, 3))
Expect("...as the same line, never stopped", rec:Count("CLIP_STOPPED"), 0)
Expect("...its progress there", Q:VoiceElapsed(line), 5)
Expect("...and back to the first", _G.Spoken:PlayFromSentence(line, 1) and world.played[#world.played], Piece(line, 1))
_G.Spoken:HoldAfter(line, 1)
stub.Advance(2.05)
Expect("held after a sentence", Q:IsPaused(), true)
Expect("PlayFromSentence plays a paused line on", _G.Spoken:PlayFromSentence(line, 2) and world.played[#world.played], Piece(line, 2))
Expect("...not paused any more", Q:IsPaused(), false)
Expect("...a sentence the line does not have is refused", _G.Spoken:PlayFromSentence(line, 4), false)
Expect("...as is a line kept whole", _G.Spoken:PlayFromSentence(H.Clip({ length = 5 }), 1), false)
local other = H.Clip({ pieces = "2 3" })
quests:Enqueue(other)
Expect("...and a line that is not at the head", _G.Spoken:PlayFromSentence(other, 1), false)

Fresh()
hold = nil
quests:AddGate(function() return hold end)
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(0.5)
Q:PauseQueue()
hold = "in combat"
other = H.Clip()
places:Enqueue(other)
Expect("PlayFromSentence refuses a line a gate holds", _G.Spoken:PlayFromSentence(line, 2), false)
Expect("...and plays no other line in its place", world.played[#world.played] ~= other.path and Q:IsPaused(), true)

---------------------------------------------------------------- on clients in other languages
for _, case in ipairs({ { "deDE", "Pausiert" }, { "frFR", "En pause" }, { "zhCN", "已暂停" }, { "koKR", "일시정지됨" } }) do
    stub.SetLocale(case[1])
    Fresh()
    line = H.Clip({ pieces = "2 3 1.5" })
    quests:Enqueue(line)
    stub.Advance(3.0)
    Q:TogglePauseQueue()
    local word = env.Actions.HaltWord()
    Q:ResumeQueue()
    Expect(case[1] .. ": paused reads in the client's language, and resumes from the sentence",
        word .. " " .. tostring(world.played[#world.played] == Piece(line, 2)), case[2] .. " true")
end

---------------------------------------------------------------- Previous, the Play buttons and the reminder
Fresh()
local earlier = H.Clip({ length = 1 })
quests:Enqueue(earlier)
stub.Advance(1.6)
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(5.5)
Q:Previous()
Expect("Previous plays the line heard before", world.played[#world.played], earlier.path)
stub.Advance(1.6)
Expect("...and the line it cut speaks again from its start, not its sentence", world.played[#world.played], Piece(line, 1))

Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Q:PauseQueue()
Expect("a line paused at a sentence shows Play, which goes on from it", Q:PlayState(line), "play")
Q:StopQueue()
Expect("...and Replay once stopped", Q:PlayState(line), "replay")

Fresh()
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Q:PauseQueue()
-- What WhyRefused reads, set alone: switching the part off for real would drop its lines.
env.Addon.db.profile.Parts[quests.key] = false
Expect("Play on a line paused at its sentence goes on from it, though a new line would be refused",
    tostring(Q:PlayNow(line, quests)) .. " " .. world.played[#world.played], "true " .. Piece(line, 2))
env.Addon.db.profile.Parts[quests.key] = nil

Fresh()
stub.FireEvent("PLAYER_LOGIN")
line = H.Clip({ pieces = "2 3 1.5" })
quests:Enqueue(line)
stub.Advance(3.0)
Q:PauseQueue()
local printed = {}
local print0 = _G.print
_G.print = function(text) printed[#printed + 1] = text end
-- Voice Only with its playback controls off: no button on screen says what to press.
local frame = env.Addon.db.profile.Frame
frame.PlaybackControl = frame.PlaybackControl or {}
frame.PlaybackControl.Enabled = false
local queued = pcall(function()
    env.Addon:SetPlayerStyle("none")
    quests:Enqueue(H.Clip())
end)
frame.PlaybackControl.Enabled = nil
_G.print = print0
Expect("...queued without an error", queued, true)
Expect("a line queued while paused names /sp resume, not Replay",
    tostring((printed[#printed] or ""):find(env.L.PAUSED_REMINDER, 1, true) ~= nil), "true")

stub.SetLocale("enUS")

---------------------------------------------------------------- pieces kept outside AddOns
Fresh()
line = H.Clip({ pieces = "2 3", path = [[Interface\AddOns\SpokenQuestsAudioShared\generated\sounds\quests\5-accept.ogg]] })
local OUTSIDE = [[Sound\Spoken\SpokenQuestsAudioShared\generated\sounds\quests\5-accept]]
for i = 1, 2 do
    world.missing[Piece(line, i)] = true
    world.outside[OUTSIDE .. string.format("\\%02d.ogg", i)] = true
end
quests:Enqueue(line)
Expect("a line's pieces play from outside AddOns", world.played[1], OUTSIDE .. "\\01.ogg")
stub.Advance(2.05)
Expect("...each of them", world.played[2], OUTSIDE .. "\\02.ogg")

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll queue pieces tests passed")

# Spoken's API for other addons

Spoken puts one global, `Spoken`, for other addons to call. This page is the reference for an
author whose addon is not part of Spoken: a quest log with a Play button, a dialogue window that
marks the words being read, a text pack, a tool that collects debug logs. The code is
`addons/Spoken/API.lua`.

## Two tiers

**Public** functions are a contract. Any addon may call them. Each one's doc comment in `API.lua`
starts with `Public.`, and `tests/lua/api_contract_test.lua` holds the set to the list on this
page.

**Module** functions are everything else on `Spoken`: about 120 functions that Spoken's own
modules (Spoken Quests, Places, Readables, Bosses and Developer) use to reach the player. They
ship and version with Spoken and may change in any release. Some are documented in a section's
own README because that module uses them, which does not make them a contract. If your addon
needs one, [ask for it to be made Public](https://github.com/rusty-key/spoken-wow/issues/new?template=api-request.yml)
instead of calling it. The same form asks for a function or event the API lacks.

### The promise

- A Public function is never removed or renamed, and never changes what it accepts or returns
  in a way that breaks a caller written against this page.
- A Public event keeps its name and its payload. A later release may add a value after the
  documented ones.
- When a Public function has to go, it is deprecated: this page says so and names what replaces
  it, and the old name keeps working, as a shim over the new one, for as long as the major
  version stays 1.
- New Public functions and events are added without moving `API_VERSION`.

### Detecting Spoken and its features

```lua
if not (Spoken and Spoken.IsCompatible and Spoken:IsCompatible(1)) then return end
```

`Spoken.API_VERSION` is the frozen major. It is 1, and moves only if a Public function had to
break, which the policy above rules out. `Spoken:IsCompatible(required)` is true where
`required` is a number no greater than it.

Everything added after the first release is guarded on the field, not on a version:

```lua
if Spoken.PlayStory then
    -- this Spoken has stories
end
```

A player with an older Spoken then sees your addon without the feature rather than an error.

`Spoken:Supports(feature)` names features too, for a Spoken that has it
(`if Spoken.Supports and Spoken:Supports("story:boss") then`). It answers true for:

| `feature` | |
|---|---|
| `"story:<kind>"` | A kind of story whose module is installed and has registered: `"story:instance"`, `"story:boss"`, `"story:quest"`. |
| `"stories"`, `"captions"`, `"callbacks"`, `"log"`, `"narrators"`, `"text-packs"`, `"interface-packs"`, `"content-packs"` | The sections of this page. |
| `"content-quests"` | Content packs may bring quests: the `quests` section of `RegisterContent`. |
| `"pack-content"` | A voice pack may carry content of its own (`SpokenPackContent`, [CONTENT-PACKS.md](../contributors/CONTENT-PACKS.md)). |

and false for anything else, a name it does not know included. `"log"` means the log calls
exist; `HasLog()` says whether the log does, with Spoken Developer installed. A name, once listed, is never
taken away.

### Mistakes

A registration with the wrong kind of value (`RegisterCallback`, `AddGate`, `AddPlayerButton`,
`AddLogSource`, `AddDiagnostics`) raises an error at your line, so you find it while writing the addon rather
than when Spoken later calls what you handed it. A query with the wrong kind of value answers
false or nil and never raises. `RegisterText`, `RegisterInterfaceStrings` and `RegisterContent` are the exception:
they answer false, so a pack never breaks a login.

### Tables Spoken hands out

`GetCaption`, `GetNowPlaying` and the events hand you Spoken's own tables, the same ones the
queue and the captions use, because they are read every frame or compared by identity. Read
them and never change them. `GetQueue` returns a new table holding those same clips.
`SplitCaption`, `CaptionWords` and `WordMarks` return new tables, yours to keep.
`Spoken.ADDON_VERSION` is Spoken's release (`"3.13.1"`), for a log line; never compare it to
decide what to call.

## Stories

A dungeon's story, a boss's story or a quest's voice-over, for another addon's Play button. Keyed
by the game's own ids, so a caller needs none of Spoken's keys.

| `kind` | `id` | Told by |
|---|---|---|
| `"instance"` | the instance map id, `GetInstanceInfo()`'s 8th value | Spoken Places |
| `"boss"` | the encounter id, `ENCOUNTER_START`'s first argument | Spoken Bosses |
| `"quest"` | the quest id | Spoken Quests |

| Call | Returns |
|---|---|
| `Spoken:HasStory(kind, id)` | `boolean`: whether the story can be played now. |
| `Spoken:PlayStory(kind, id)` | `boolean`: plays it as the Compendium's Play does, at once where nothing speaks, else behind the line speaking. True if it plays or waits. |
| `Spoken:IsPlayingStory(kind, id)` | `boolean`: whether it is speaking, not waiting, held or paused. |
| `Spoken:StopStory(kind, id)` | `boolean`: stops it, speaking or waiting, and leaves every other line alone. True if it was queued. |

Only a voiced story counts, with its module installed and switched on and the story not locked
for this character. A kind whose module is missing, or an `id` that is not a number, answers
false to all four.

No event covers every change to `HasStory`. Ask it as your button shows, and again on
`AUDIO_CHANGED` and `PART_SWITCHED`; a quest's also on the game's `QUEST_ACCEPTED`,
`QUEST_REMOVED` and `QUEST_TURNED_IN`. Spoken Bosses meets a boss in its own `ENCOUNTER_START`
handler, which may run after yours, so ask a frame later.

A boss fight of two bosses plays the first that has a story. A quest plays the first part a pack
voices of its offer, its progress and, once handed in, its hand-in; every part a pack voices
counts as the story for `IsPlayingStory` and `StopStory`. A story played this way is tagged on
its caption (`story` below), so your addon knows the line is its own.

## Captions

For an addon that shows the line being read in its own window and marks the word being spoken,
the way Spoken's captions do.

| Call | Returns |
|---|---|
| `Spoken:GetCaption()` | The caption of the line speaking or paused, or `nil`. |
| `Spoken:GetCaptionOptions()` | `highlight, typewriter, typewriterBy`: the player's Highlight Words, Type Words Out (both false with Show Words off) and Type Out By (`"letter"` or `"word"`), with or without a line. |
| `Spoken:SplitCaption(text)` | `words, totalWeight`: `text` cut into words as the captions cut it, a Chinese character being a word. Escape sequences are kept. `nil` for anything but a string. |
| `Spoken:CaptionWords(transcript)` | The same for the words the captions show: escape sequences removed. A source's `present.timings` lists one time per word of this. |

`GetCaption` stays current while Spoken's captions are hidden or off. Caption views call it every
frame, so it returns **the same table on every call**, and its `clip` and `words` are Spoken's
own. Read them; never change or keep them past the frame.

```lua
caption = {
    clip         = clip,    -- the line, see Clips below
    words        = { word, ... },
    totalWeight  = 12.4,    -- the words' span; the clip's length when `timed`
    progress     = 0.35,    -- share of the recording played, 0 to 1; nil for a clip with no length
    speaking     = true,
    activeWord   = 4,       -- index into words, only while speaking; nil until the voice reaches the first word
    timed        = false,   -- the words' times are the recording's own, not an estimate
    highlight    = true,    -- as GetCaptionOptions
    typewriter   = false,
    typewriterBy = "letter",
    story        = { kind = "quest", id = 33 }, -- what PlayStory was asked for when it played this line, else nil
}

word = {
    text   = "Wolves",
    start  = 0.6,           -- where it starts and ends, in units of totalWeight
    finish = 1.92,
    first  = 1,             -- its first and last byte in the clip's text
    last   = 6,
    joined = false,         -- cut from the same run of text as the word before, with no space (Chinese)
}
```

`activeWord` can be nil while `speaking` is true: a book's first page often reads the title, which
is not among `words`, before the page's text. Light nothing then, and with `typewriter` on show
none of the words yet.

To mark the same words in your own copy of the line, split it with `SplitCaption` and match by
`first`/`last`. Spoken Quests does this inside DialogueUI
([DIALOGUEUI-BRIDGE.md](../quests/DIALOGUEUI-BRIDGE.md)), and [CAPTIONS.md](CAPTIONS.md) says how
the captions time the words.

### Marking the line in your own window

`Spoken:WordMarks()` returns the matching the captions use, in a new table of the calls below
(call it once and keep the table), for a window that shows the line in
its own words, with a name in front or a hint after. You hand it the window's paragraphs, draw
what it returns, and put your text back when the line ends. A paragraph is `{ text, words }`:
its text as your window shows it, and its words from `SplitCaption(text)` passed through
`MarkLinks`.

| Call | Returns |
|---|---|
| `Marks.MarkLinks(text, words)` | `words`, those inside a link flagged so they are never lit or cut. |
| `Marks.Align(words, paragraphs)` | `map, span`: the caption's `words` matched to the paragraphs, and the paragraphs matched, `{ first, last }`. `nil` where too few words match: the window shows something else. Keep `map` as it is, for the calls below. |
| `Marks.Pick(map, index)` | `lit, neighbor`: the pair to light for caption word `index`. `nil` where the window has no word for it. |
| `Marks.Cut(caption, map, span, paragraphs)` | `p, byte`: how far the line is typed out, paragraph and last byte shown. `nil` for all of it. |
| `Marks.Spans(map, paragraphs, lit, neighbor)` | The lit words, by paragraph, for `Want`. |
| `Marks.Want(para, p, span, cutP, cutByte, spans, color)` | The text paragraph `p` should show: typed out to `cutByte` of `cutP`, its lit words in `color`. `cutP` nil shows it whole. |
| `Marks.ColorFor(r, g, b)` | The mark's colour on text drawn in `r, g, b`: gold on pale text, deep red on dark. |
| `Marks.ON_DARK`, `Marks.ON_LIGHT` | The mark's colour on a dark background and on a light one, for a window that knows its page rather than its text colour. |

## The queue

| Call | Returns |
|---|---|
| `Spoken:GetNowPlaying()` | The clip speaking or paused, or `nil`. A line held at the head, waiting on a gate such as combat, makes no sound and is not returned. |
| `Spoken:GetQueue()` | The lines queued, head first, in a new table: changing it changes nothing. The clips are Spoken's own. |
| `Spoken:GetQueueSize()` | `integer`: lines queued, the head included. |
| `Spoken:IsPlaying(clip?)` | `boolean`: whether a line is speaking; with `clip`, whether that one is. |
| `Spoken:IsPaused()` | `boolean`: whether the player paused. It stays paused across a reload. |
| `Spoken:Pause()` | `boolean`: false where already paused, or with nothing queued. To hold lines not queued yet, use `AddGate`. The client has no seek, so the line stops and `Resume` replays it from the start. |
| `Spoken:Resume()` | `boolean`: false where not paused. |
| `Spoken:GetSentences(clip)` | A queued line's sentences, in order, as `{ start, finish }` shares of the line on the scale of the caption's `progress`; `nil` where its pack does not keep it as sentences, so Resume can only replay it from its start. |
| `Spoken:PlayFromSentence(clip, index)` | `boolean`: plays the line speaking or paused from its sentence `index`, as for a page of your window turned to before the voice reached it, or back to. False where the line has no sentences, `index` is not one of them, or `clip` is not the line at the head or a gate holds it. |
| `Spoken:HoldAfter(clip, index)` | `boolean`: pauses the line once its sentence `index` has been spoken, so `Resume` plays on from the next, as for a page of your window that ends there. One hold per line, used once; `nil` takes it off. False where the line has no sentences, `index` is its last or not one of them, or the voice is past it. |
| `Spoken:Skip()` | `boolean`: ends the line at the head, speaking or held, and goes on. False where nothing was skipped, and for a line the client gave no handle to stop, which plays on. |
| `Spoken:Remove(clip)` | `boolean`: takes `clip` out of the queue, as the player does from the queue menu; a line speaking stops and the next plays. False where `clip` is not queued, and for a line speaking that the client gave no handle to stop, which plays on. |
| `Spoken:Previous()` | `boolean`: replays the line before the current one, or the last line heard once the queue is empty. False where there is none. |
| `Spoken:CanPrevious()` | `boolean`: whether `Previous` has a line to go back to. |
| `Spoken:GetWaitingCount()` | `integer`: lines waiting behind the head. |
| `Spoken:GetHeldReason(clip)` | Why `clip` waits at the head without speaking, such as combat, in the player's language; nil where nothing holds it. |
| `Spoken:StopAll()` | Stops and clears every line of every source, and unpauses. A line speaking that the client gave no handle to stop stays and plays to its end. |
| `Spoken:AddGate(fn)` | Holds a queued line while `fn(clip)` returns a reason, a string in the player's language that `GetHeldReason` gives; nil lets it play. Applies to every source. Asked about every queued line, as often as the queue moves and the windows redraw, so keep it cheap. A line it does not hold plays ahead of one it holds; a line already speaking normally plays on. A gate stays for the session. With `true` as a second value, for a wait of seconds, the windows show dots and give the reason in a tooltip. Any other true value reads as "waiting", and a gate that raises holds nothing. |
| `Spoken:Recheck(gate)` | `boolean`: asks your `gate`, the function you gave `AddGate`, again after it changed its mind; gates are otherwise asked only before a line starts. A line speaking that it now holds stops and waits at the head while one no gate holds plays; a line it let go plays if nothing is speaking and the player has not paused. Other gates are not asked about the line speaking. True where a speaking line was stopped; false for anything but a function. |

### Clips

A clip is one line in Spoken's queue. `GetNowPlaying`, `GetCaption` and the events hand you
Spoken's own clip tables; read them, never change them. These fields are Public:

| Field | |
|---|---|
| `key` | `string`, unique within its source. On a `quests` line it is the name of the sound file that plays, without its extension (`"33-accept"`), the name voice packs list the line under. A recording made for the player's sex or the giver's own voice has its own name (`"f-33-accept"`). |
| `source.key` | `"quests"`, `"places"`, `"readables"` or `"bosses"`. |
| `source.title` | The part's name as Spoken's page shows it. |
| `length` | Seconds, or nil. |
| `textOnly` | True for a line with no recording, shown in the narrator for `length`. |
| `present.header` | Who or where: an NPC's name, a place, a book's title. May be nil. |
| `present.label` | What: a quest's title, a subzone, a page. May be nil. |
| `present.transcript` | The words read. May be nil. |
| `present.portrait.creatureID` | The creature speaking, where the line has one. May be nil. |
| `story` | `{ kind, id }` as on the caption. |
| `book` | On a `readables` line, `{ id, page }`: the book and the page number the line starts on. With Read Book as One Line on, one line reads on to the end of the book. |

Every other field belongs to the module that queued the clip.

## Parts

`Spoken:IsPartOn(key)` is whether the player has the part `key` (`"quests"`, `"places"`,
`"readables"` or `"bosses"`) switched on in Spoken's settings. A part never switched off is on,
whether its module is installed or not, so check `HasStory` before offering a story. Anything
but a string answers false.

`Spoken:ShowsPlayButtons(place)` is whether the player wants Play buttons in `place`:
`"tracker"` (any quest tracker) or `"quest-log"`, as chosen under Show Play Button on the
Quests page. A tracker or quest log that draws its own Play button for Spoken's quest lines
checks it as well as `IsPartOn("quests")`, and redraws on `PLAY_BUTTONS_SWITCHED`. A place the
player never switched off is shown, Spoken Quests installed or not. Anything but a string
answers false.

## The player's windows

For an addon that dresses or places its own windows as Spoken's are, keeps them beside Spoken's, or
adds a button to Spoken's.

| Call | Returns |
|---|---|
| `Spoken:GetPlayerOptions()` | A table: `style` (as shown now, a preview included: `"subtitle"`, `"minimal"`, `"classic"`, `"dialogueui"`, `"none"` or a narrator's id), `scale` (Window Size), `locked` (Lock Windows), `hidePortrait`, `lines` (caption lines, 1 or 2), `subtitleScale` (Subtitle Size), `subtitleShadow` (0 to 1). A new table each call, yours to keep. |
| `Spoken:SetPlayerDefaultPlace(window, point, x, y)` | Where `window` (`"minimal"`, `"classic"` or `"dialogueui"`) rests while the player has not placed it: its `point` `x`, `y` from the same point of `UIParent`, in `UIParent`'s units, at any Window Size. `nil` for `point` gives Spoken's default back. `false` for an unknown window or point. |
| `Spoken:IsPlayerPlaced(window)` | Whether the player placed that window themselves. |
| `Spoken:AddPlayerButton(id, spec)` | Puts a round button of yours first in the row of buttons of each of Spoken's windows and of the subtitles. `spec` is `{ addon, label, icon, onClick }`: your addon's folder, the button's name, a texture and `function(button, mouse)`; and, optional, `iconCoords = { l, r, t, b }`, `iconSize`, `onEnter = function(button)` for a tooltip of your own instead of `label`, and `setup = function(button)`, run once on each button made, one per row. The player can hide it on Spoken's page: a checkbox named `label`, under your addon's title. Start `id` with your addon's name (`"MyAddon.queue"`): adding an `id` that is taken replaces that button, on the buttons already made too, whose `setup` does not run again. Raises for a wrong argument. |
| `Spoken:RemovePlayerButton(id)` | Takes it away, from every row and from the settings. `false` where there is none. |
| `Spoken:GetPlayerWindows()` | `{ window, subtitles, menu }`: where the window in use (Voice Only's controls in that style), the subtitles and the small window's queue menu are on screen, each `{ left, bottom, width, height }` in `UIParent`'s units from its bottom left, or `nil` while hidden, by the player hiding the whole interface too. A narrator's own window is not reported: `window` is `nil` while one is on screen. New tables each call, yours to keep. |

The names `"minimal"`, `"classic"` and `"dialogueui"` are part of the contract, like a function's.
Each window has one default place, shared by every addon: where two addons call
`SetPlayerDefaultPlace` for the same window, the last call wins.

The player's own place always comes first: a window they dragged stays there, and a drag after
`SetPlayerDefaultPlace` saves a place as usual. To send a window back to its default, point the
player at Reset Positions in Spoken's settings. `PLAYER_OPTIONS_CHANGED` (no payload) fires when one
of `GetPlayerOptions`' options changes, so a window dressed from them can follow at once.

`PLAYER_FRAMES_CHANGED` (no payload) fires a frame after one of `GetPlayerWindows`' windows is shown or
hidden, once it has its size, and not while the player drags one.

## Books

For an addon with its own book window or library, over the game's book window or apart from it.
Spoken Readables answers these; without it they answer `nil`, `0` or nothing. A book's id is a
number, or a string (`"n…"`) for a book only players' clients have shown.

| Call | Returns |
|---|---|
| `Spoken:GetBookPage()` | The page on the game's book window: `{ book, page, pages, title, reading }`, `reading` being whether a page of this book is queued or speaking. A new table each call. `nil` with no book open or a page Spoken does not know. |
| `Spoken:ReadBookFrom(page, book?)` | Reads `book` (the open one by default) from its page number `page` on, as its Play button does from there: behind the line speaking, what was queued of it taken out first. Returns how many pages are queued, `0` where nothing can be read. |
| `Spoken:StopBook(book?)` | Takes `book`'s pages out of the queue, or every book's with `nil`. Other lines stay. |
| `Spoken:FindBook(title, firstPage?)` | The id of the book Spoken knows by `title` (case and outer spaces aside) as the game's book window shows it in the player's language, for a book you keep by its title and words, as a library does; `nil` where Spoken has none. Where several share the title, the one whose first page is `firstPage`, its text as the book window showed it. |
| `Spoken:IsReadingBook(book)` | Whether a page of `book` is queued or speaking. |
| `Spoken:SetBookButtonsHidden(hidden)` | Hides Spoken's Play and Open in the Compendium on the game's book window while your window covers it; `false` gives them back, and so does the book window closing, so hide them each time a book opens. |

## Events

```lua
local handle = Spoken:RegisterCallback("CLIP_STARTED", function(clip) ... end)
Spoken:UnregisterCallback(handle)
```

`RegisterCallback(event, fn)` returns a handle for `UnregisterCallback`, and raises where `event`
is not a string or `fn` not a function. An error in your `fn` is caught and kept for
`/spoken diagnostics`; the other handlers still run. `UnregisterCallback` ignores anything that is
not a handle.

| Event | Payload | When |
|---|---|---|
| `AUDIO_CHANGED` | none | After any change to the queue: coarse, so redraw from the calls above. |
| `CLIP_QUEUED` | `clip` | A line joined the queue. |
| `CLIP_STARTED` | `clip` | A line started speaking. |
| `CLIP_STOPPED` | `clip, finishedPlaying` | A line left the queue through `Skip`, `StopAll` or its module, started or not. `finishedPlaying` is true only for a line that played to its end. |
| `CLIP_DROPPED` | `clip, reason` | Spoken took a queued line out itself, unheard. `reason` is `"queue-limit"`, `"outranked"`, `"missing"` (the client could not play the file), `"inaudible"` (the game's sound is off and the words are hidden), `"refused"`, or a module's own word. |
| `QUEUE_EMPTY` | none | The last line left the queue. |
| `PART_SWITCHED` | `key, on` | The player switched a part on or off in Spoken's settings. |
| `PLAY_BUTTONS_SWITCHED` | `place, shown` | Play buttons in `place` were switched on or off, by the setting or a profile change (`ShowsPlayButtons`). |
| `SPEAKER_CHANGED` | `clip` | Spoken knows more of who speaks a queued line (`GetSpeaker`). |
| `PLAYER_OPTIONS_CHANGED` | none | One of `GetPlayerOptions`' options changed. |
| `PLAYER_FRAMES_CHANGED` | none | One of `GetPlayerWindows`' windows was shown or hidden. |

Spoken fires other events for its modules (`SOURCE_REGISTERED`, `CONTRIBUTE_SETTINGS_CHANGED`,
`REPORT_SETTINGS_CHANGED`, `VOICE_PACKS_LOADED`, `COMPENDIUM_FONT_CHANGED`,
`DEVELOPER_REGISTERED`, `DEVELOPER_SETTINGS_ADDED`). They are Module tier: listed in `API.lua`,
not frozen.

## Narrator styles

A narrator style of your own: a card among Spoken's narrator styles, with your title, description
and picture, and a window your addon draws itself. While it is the style, Spoken shows none of its
own windows and tells yours which line to show. Everything else you read and do through the calls
on this page, so your style keeps working however Spoken's own windows change.

| Call | |
|---|---|
| `Spoken:RegisterNarrator(id, info)` | Adds the style. `info.addon` is your addon's folder: Spoken names it by its title on the style's card and where it offers the style. `info.title` and `info.description` are its card's words, in the player's language; `info.picture`, optional, a texture for the card. `info.Update(clip)` is called whenever the line to show changes: the clip, or nil to show nothing. `info.settings(layout)`, optional, adds a section of rows to Spoken's page, shown while it is the style. Register while your addon loads, so the card is there when the page is built. Raises for a wrong argument, or an `id` that is one of Spoken's own styles. Registering `id` again replaces it. |
| `Spoken:SuggestNarrator(id)` | Offers your style to the player, once ever, whatever style they have now; not if it is already theirs. Offers made while the addons load, and offers made within a second of each other later, from any addon, come in one window that names the addons offering them: a card for each, a "Keep" card for the player's current style, and Preview. Choosing one applies it. At a first login the welcome window lists every style instead, and counts as the offer. |
| `Spoken:SuggestOption(id, offer)` | Asks the player, once ever, whether to turn on a setting of yours: in the welcome window if they have yet to see it, in a window of its own if not. `offer` is `{ title, text, accept, decline, isAvailable, isOn, set }`; nothing is asked while `isAvailable()` is false or `isOn()` is true, and `set(true)` is called if they accept. |

`Update` is told a line only when there is one to show: the line at the head of the queue, unless
the player turned the narrator off for its part, or DialogueUI's dialog covers the screen. While
the player previews your style with nothing playing, it is told a sample line. If `Update` raises,
the line still plays and the error goes to the debug log.

These give your window the parts Spoken's own windows have, drawn and kept current by Spoken:

| Call | |
|---|---|
| `Spoken:ShowCaptions(parent, width, style?)` | Spoken's captions of the line shown, in `parent` from its top left, `width` wide: the player's Word Size, Rows at Once, Highlight Words and Type Words Out, scrolling as the line is read. Returns the height they take, 0 where the line shows no words. Call it on each `Update` and size your window to it. `style`, optional, draws them your way while your narrator is the one on screen, and is ignored otherwise: `{ color = { r, g, b }?, shadow = false?, font = path?, size = n?, lineGap = n?, lines = n?, highlight = "\|cff..."? }`, `lines` being the page's lines, which hides the expand button, and `highlight` the colour of the word being read. |
| `Spoken:CreateControl(parent, kind)` | One of Spoken's round buttons: `"previous"`, `"pause"` (Pause, then Resume from the sentence; shown only on a line its pack keeps as sentences), `"stop"` (Stop, then Replay), `"skip"` or `"stopall"`. It acts when clicked, has its tooltip, and greys out while it can do nothing. Anchor it yourself. Raises for another `kind`. |
| `Spoken:CreatePortrait(parent, size)` | Spoken's round portrait. `portrait:SetClip(clip)` shows the line's speaker with the line's badge on the ring, and draws the face again once the game has it. `portrait:SetRingColor(r, g, b)` tints the ring; no colour gives Spoken's back. |
| `Spoken:CreateActions(parent)` | A row for the line's own buttons: Report, and whatever the module that queued the line adds, minus those the player hid. `row:SetClip(clip)` fills it and sizes the row to them. |

The rest of what a window usually needs, all Public:

- **The reading position:** `GetCaption()`, every frame, for a progress bar of your own (`progress`).
- **Who and what:** the clip's `present.header` and `present.label`.
- **Who speaks:** `Spoken:GetSpeaker(clip)` returns `{ creatureID, guid, sex, body, race }`, each
  nil where Spoken does not know it: `sex` is `"male"` or `"female"`, `body` the voice packs' name
  for it (`"nightelf-female"`), `race` its first part (`"nightelf"`, `"scourge"`). A body comes
  from the packs or from a model Spoken read for its own needs; `SPEAKER_CHANGED (clip)` fires
  when one arrives for a queued line, possibly more than once.
- **Status:** `IsPaused()`, `GetWaitingCount()`, `GetHeldReason(clip)`, and `AUDIO_CHANGED` to
  redraw them.
- **Controls:** `Pause()`, `Resume()`, `Skip()`, `Previous()` with `CanPrevious()`, `StopAll()`.

`settings(layout)` gets the page's layout. These of its methods are part of the contract; build
your rows with them only:

| Method | |
|---|---|
| `layout:Section(title)` | Starts your section. Call it first. |
| `layout:Checkbox(label, tooltip, read, write, apply)` | `read()` gives the value, `write(value)` stores it, then `apply()` runs. |
| `layout:Slider(label, min, max, step, read, write, apply)` | The same, for a number. |
| `layout:Dropdown(label, tooltip, values, read, write, apply, describe)` | One of `values`, a list or a function returning one; `describe(value)` names each. |

If the player removes your addon, Spoken shows its Small Window. Their choice is kept and comes
back with the addon.

## Text, interface and content packs

| Call | Returns |
|---|---|
| `Spoken:RegisterText(code, section, data)` | `boolean`: whether the words were kept. A text pack's words of `section` (`"quests"`, `"readables"`, `"bosses"` or `"places"`) in the language `code`. Kept only where `code` is the player's Text Language; English is never kept. |
| `Spoken:RegisterInterfaceStrings(code, module, strings)` | `boolean`: whether they were kept. An interface pack's strings for `module` (`"Spoken"`, `"Quests"`, `"Places"`, `"Readables"`, `"Bosses"` or `"Developer"`), keyed as that module's English. Kept only where `code` is the session's Interface Language. |

| `Spoken:RegisterContent(section, data)` | `boolean`: whether any of it was taken. A content pack's tables of `section` (`"dungeons"`, `"bosses"`, `"readables"`, `"places"` or `"quests"`), merged by id over Spoken's own and every other pack's. |

All three return false, and raise nothing, for a value of the wrong kind, so a pack never breaks a
login. What the tables hold is in [TEXT-PACKS.md](../contributors/TEXT-PACKS.md),
[INTERFACE-PACKS.md](../contributors/INTERFACE-PACKS.md) and
[CONTENT-PACKS.md](../contributors/CONTENT-PACKS.md).

## The debug log

Spoken keeps no log itself: Spoken Developer does, when installed. Without it every call here
does nothing and answers false or nil, so an addon may call them unguarded once `Spoken.HasLog`
exists.

| Call | Returns |
|---|---|
| `Spoken:HasLog()` | `boolean`: whether Spoken Developer, and the log with it, is installed. |
| `Spoken:IsLogOn()` | `boolean`: whether the log keeps lines now. |
| `Spoken:Log(category, message, a, b, c, d)` | One line while the log is on. `message` is a format string when arguments follow, four at most; `category` a short word of your own. |
| `Spoken:AddLogSource(list, clear?)` | Logs to read beside this one, such as other computers'. `list()` returns `{ { name, lines, offset }, ... }`: lines as the log writes them, on their own clock, `offset` the seconds that put them on this one. `clear()` drops them when the log is cleared. |
| `Spoken:AddDiagnostics(name, fn)` | `fn(detailed)` returns a list of lines: what your own diagnostics command says, and with `detailed` what an AI agent reading the log needs besides. |

[DEBUG-LOG.md](DEBUG-LOG.md) describes the log and the Module calls Spoken Developer and the
modules use.

## Checks

```sh
make test-player   # runs tests/lua/api_contract_test.lua among the rest
```

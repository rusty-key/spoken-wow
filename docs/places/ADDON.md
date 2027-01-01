# How the Places module works

## Spoken and the module

Spoken owns the player: the queue, the windows (Small Window, subtitles, DialogueUI window), the
minimap button and the settings. Places registers one source on it (`Spoken:RegisterSource("places",
...)` in `Audio.lua`) with a queue limit of 3 waiting lines and a gap of 0.25 seconds between
clips. `docs/spoken/PLAYER-STYLES.md` describes the windows.

What Places adds to Spoken:

- A source, so its lines wait their turn behind the other modules'. Stop here stops Places lines
  only (`source:StopAll()`).
- A page in Spoken's settings (`UI/Options.lua`), under Spoken in the game's settings list.
- The Places tab of Azeroth's Compendium and a panel beside the world map ([COMPENDIUM.md](COMPENDIUM.md)).
- A Report button on each line being read. There is no Read button of its own.
- A global, `SpokenPlaces`, for other addons, as `SpokenBossesAddon` is: whether a place has a
  story (`GetLore`, `GetSubzoneLore`), whether it is found (`IsLocked`) and voiced (`HasAudio`),
  and reading it (`PlayLore`, `StopLore`, `IsPlayingLore`) or showing it (`ShowLoreFor`). Feature
  modules can also reuse the story panel beside the map with `ShowMapStory(mapID, entry)`, where
  `entry` may provide its own `target`, `play` and `reportAction` actions.
  `PlayLore` and `ShowLoreFor` check neither the lock nor the part, so an addon checks
  `Spoken:IsPartOn("places")` and `IsLocked` before calling them.
  These methods are not frozen. An addon that only wants a dungeon's story read calls Spoken's
  `HasStory`, `PlayStory`, `IsPlayingStory` and `StopStory` with `"instance"` and the instance
  map ([docs/spoken/API.md](../spoken/API.md)); Places builds the clip (`InstanceClip` in `Audio.lua`), checking
  the part, the lock and the voice pack itself.

The Enable switch on the Places page is Spoken's switch for the part (`Spoken:IsPartOn("places")`).
With it off the map panel, its side tab and the Compendium tab go away.

## Settings

One page, Game Menu, Options, AddOns, Spoken, Places:

| Section | Setting | Saved as | Default |
| --- | --- | --- | --- |
| When to Read | Read Automatically | `autoplay` | on |
| | Read Each Place | `autoplayExplored`, `autoplayEveryVisit`, `autoplayEveryVisitGap` | Only When Discovered |
| | Include Smaller Areas | `autoplaySubzones` | on |
| | Stop When Combat Starts | `autoplayStopInCombat` | off |
| Stories | Show Story Beside Map | `showMapPanel` | on |
| | Story Panel Width | `panelWidth` | 360 |
| | Show Pictures | `showPictures` | on |
| | Read Stories Aloud | `voiceEnabled` | on |
| Voice Packs | one row per language, Play a Test Line | | |
| Reading History | Share Across Characters | `SpokenPlacesAccountHistory.shared` | off |
| Reading History | Forget Visited Places | | |
| Reading History | Forget This Zone | | |

Defaults resets the settings in the table, the tab's two filters, the folded panel and the two
Developer settings. It leaves the chosen voice pack, Share Across Characters (an account setting, outside
the profile), Unlock Undiscovered Places and Text Size. Three Compendium settings are on Spoken's own page, in its Compendium section: Text Size (`Spoken:CompendiumFontSize()`, one size
for every tab and the map panel), Theme (Parchment or Dark, `CompendiumTheme` in Spoken's profile, for the same pages) and Unlock Undiscovered Places (`showUndiscovered`, off by
default). Spoken's Language section holds Voice Language, If a Voice Is Missing and Text Language,
which every module reads (`Spoken:TextLanguage()`, Spoken's `Texts.lua`). This page had its own
Text Language (`language`) until then. Spoken takes a profile's choice before it fixes the
session's language (`Texts:TakePlacesChoice`), unless the profile has one of its own already, and
this page drops its copy the first time the profile is bound (`SpokenPlaces:MoveLanguageToSpoken`),
moving it there itself where Spoken could not see it. On Forever a character can be unknown until
login: Spoken and Places then load every language a saved profile reads, and keep one at login
(`Texts:Settle`, `SpokenPlaces:SettleLanguage`). Its While
Spoken Reads section holds Read in Battlegrounds. Under Spoken's Developer page are Places Debug
Messages (`debug`) and Offer Unfinished Translations (`languagePreview`).

Four settings have no row. `loreDiscoveredOnly`, `loreUndiscoveredOnly` and `loreVoicedOnly` (all off by default) are the tab's filter menu,
`mapPanelCollapsed` is the panel's close button and side tab, and `audioPack` is `/spp audio`.

### Where they are saved

`SpokenPlacesSettings` (saved variable) holds the settings. At load, `Spoken:BindModuleSettings`
swaps in the `Zones` table of Spoken's current profile (`Language.lua`, `Core.lua` `InitConfig`).
The first time, the old table is kept in Spoken's `global.ModulesLegacy`, and a profile with no
`Zones` table takes a copy of it at login, so every character has the values the account had.
Choosing another profile in Spoken, copying one over or resetting it rebinds the table, and a
profile made or reset then starts from the defaults. The `dump` key written by `/spp dump` is not
copied, and sits in the profile's table, which is also what `SpokenPlacesSettings` is saved as. `SpokenPlacesCharacter` (per character) holds
`greeted`, `heard`, `readAt` and `visited`. With sharing enabled, `SpokenPlacesAccountHistory` remembers visited and heard
places for the whole account. Old character records merge on login without changing the
client's exploration flags or a character's SavedVariables.

`## LoadSavedVariablesFirst: true` is needed. The data files under `Data/` ask `Language.lua`
which language to build while they load, and it answers from the saved variable. Without the line
every player reads English and nothing errors.

## Three kinds of language

| Kind | Setting | What it decides |
| --- | --- | --- |
| Client locale | the game's own | The area names the game reports (so which `Data/<locale>/Aliases.lua` is used). |
| Interface language | Spoken's Interface Language | The interface strings: an interface pack's (`Locale/Interface.lua`), then the built-in language's `Locale/<locale>.lua` (the client's on Auto), then English. |
| Text language | Spoken's Text Language, `/spp lang` | The words of the stories on the map panel, the Compendium and the lookup tables, and of the captions and subtitles of the line playing, whatever the voice. English where the Text Language has none for the place, never the voice's language. |
| Voice language | Spoken's Voice Language | The voice pack that reads. |

Places follows Spoken's Voice Language and If a Voice Is Missing (`Audio.lua`, `GetVoiceLanguage`,
`GetFallbackLanguage`). Text Language changes the words only and takes effect after `/reload`,
because the data files for a language that was not active at load were never built.
Auto follows the client's language once that language is ready, English until then. Choosing
a language pins it on every client.

- A language is offered only when `Data/Languages.lua` marks it ready (any story translated, and
  an alias table where a client runs in it) and the client's fonts can draw it (`CanRenderLanguage`, Spoken's `Texts:CanRender`). Spoken's Text Language lists every built-in
  language the fonts can draw, plus any language an installed voice pack or a text pack brings
  (`docs/contributors/TEXT-PACKS.md`). Places reads one only where it is ready here, or a pack
  says `X-SpokenPlaces-Lore: 1`, and Auto otherwise. A text pack's `places` tables are taken as a lore pack's are,
  through `RegisterLoreData`, so a text pack with no places leaves the stories on Auto.
  Interface strings are not required, because each key falls back to English.
  The fonts are asked by drawing the language's own name, and for the two Chinese the characters
  only that one has (a language's `sample` in Spoken's list, none of them in a Korean font's
  Hanja), measured against as many U+0378, a code point no font has; each Han or Hangul character
  must also measure differently from it alone, so a Korean font with some Hanja does not pass for
  Chinese. A private-use character would not do: a Traditional Chinese font can draw those. A font
  file the client cannot load (`SetFont` returns false) draws nothing. The test is Spoken's
  (`Spoken:LanguageDraws`), the one that names languages in every module's lists.
  Whether a voice pack is installed does not decide it: the voice follows Voice Language.
- Where a page sets a font file, `FontFor` picks the client's font for the script: `2002.TTF` for
  Korean, `ARKai_T.ttf` for Simplified Chinese, `blei00d.TTF` for Traditional Chinese (the font the
  game's `GameFontNormal` family uses for it), else `bKAI00M.TTF`, which an English Forever client
  ships in its place, and `FRIZQT___CYR.TTF` for Cyrillic.
- Text has no per-line fallback to English: a place the language lacks is not listed or told. Audio does fall back, clip by clip: the active
  pack first, then the fallback language's packs, unless If a Voice Is Missing is Stay Silent.
- `/spp lang <code> force` and the Developer page's Offer Unfinished Translations show an
  unfinished language. Every login prints a warning while the override is on.
- Spoken's registry (`addons/Spoken/Languages.lua`) lists the built-in client languages and every
  language an installed pack declares. A lore pack registers its text with
  `SpokenPlaces:RegisterLoreData(code, kind, data)`, and must set `X-Spoken-LanguageNative`: the
  language is offered only once its name draws, and with no native name it is never offered. The
  pack's `.toc` must also say `X-SpokenPlaces-Language: <code>`, even with no `Sounds.lua`, because
  `ShouldLoadLanguage` reads that key before it accepts the text. A
  pack's `X-Spoken-LanguageFont` draws its name and lore pages; without one, Places tries the
  stock `ARIALN.TTF`, which draws most accented Latin on most clients but no script the game lacks. Right-to-left text is the pack's job: ship it in visual order.
  The built-in list must equal the client languages in `pipelines/lib/locales.mjs`; `validate.mjs`
  checks it.

## How a story is read

`SpokenPlaces:NewLoreSound(mapID, areaKey)` builds the clip: its key is `z:<mapID>` for a zone and
`s:<mapID>:<key>` for an area (frozen, see the root `AGENTS.md`), the file and length from the
voice pack's lookup, and the `present` table Spoken's windows draw: header (the zone), label,
words (the story in the pack's language), a font where that script needs one, the zone badge,
the zone's icon as the face (Spoken's book without one), the place's picture and the Report action.

- Play on a page and `/spp play` use `PlayNow`: the story starts at once, ahead of the queue.
- A shift-click on a row in the Compendium queues the story behind what is playing (`QueueLore`),
  and does nothing for a place not yet found.
- Reading on discovery appends to the queue. A line with no clip in the installed pack is not
  queued, so it cannot take one of the three slots.
- Before a clip starts, Places' gate (`Autoplay.lua`, `HoldReason`) holds what reading on discovery
  queued while reading is off, in combat or during a cinematic. A held line waits and shows why.
  Play and shift-click lines are never held.
- While dead or a ghost nothing is discovered: no line is queued and no visit recorded. A line
  already speaking plays on, and Play still works.
- A cinematic that starts after a clip has stops it, and it replays from the start when the
  cinematic ends. Combat does the same with Stop When Combat Starts on; off, the default, a line
  already speaking plays through the fight, and one not yet started still waits for it to end.
  Only a line reading on discovery queued is stopped: Play keeps speaking.
- Reading on discovery queues nothing while the player is on a taxi or flying, and nothing for a
  continent.
- The client can start and stop a sound file and nothing in between. Stop and Replay exist, Pause
  does not.
- With nothing installed that plays a place, Play prints why: no voice pack, or a pack without
  that story.

### Read in Battlegrounds

Spoken's Read in Battlegrounds (on by default) decides whether lines nobody asked for are read in
battlegrounds and arenas. Off, `Sources:Enqueue` refuses them, which covers reading on discovery,
the login greeting and the already-found sweep, and it clears what was already queued. Play and a
shift-click still read there.

## Voice packs

A pack is an addon folder with `Data/Sounds.lua`, which registers itself in
`SpokenPlacesAudioPacks[<folder>]`. The addon also reads `ZoneLoreAudioPacks` and
`ZoneLoreAudioData`, which packs published before the rename write to.

- `Sounds.lua` has `version = 1`. `PACK_FORMAT` in `Audio.lua` is 1. A pack with another number
  is skipped with a message in chat, because guessing at an unknown layout plays silence and says
  nothing. Bump `PACK_FORMAT` only when the pack's data shape changes.
- The pack reads its folder name, `X-SpokenPlaces-Quality`, `X-SpokenPlaces-Bitrate`,
  `X-SpokenPlaces-Language` and `Version` from its `.toc`, so one generated `Sounds.lua` serves
  every pack. A pack with no language key is English. The language is any code of the form
  `xxYY`; `X-Spoken-LanguageName`, `X-Spoken-LanguageNative` and `X-Spoken-LanguageFont` are
  optional and name the language in Spoken's menus.
- The pack that reads is the best one in the voice language, else the best in the fallback
  language. Between two packs of one language, `/spp audio <folder>` chooses (stored per language
  as a folder name), else the higher bitrate.
- Durations come from the lookup, because the client cannot report how long a file is. Spoken's
  queue needs them to know when a clip has ended.
- An entry may carry `times`, its take's word times packed as `clip.present.timings` takes them. The captions
  follow them only where they show the recording's own words. The field is optional, so it did
  not change `PACK_FORMAT`.
- An entry may carry `text`, the words its take was voiced from, else the line's current ones.
  `PackLoreText` shows them over the lore where the pack is in the Text Language
  (`docs/spoken/CAPTIONS.md`). The lore tables are not changed. It did not change `PACK_FORMAT` either.
- An entry may carry `pieces`, the lengths of the sentence pieces its clip is kept as: a folder,
  `<file>/01.ogg`, `02.ogg`, ..., in place of `<file>.ogg`, so a paused line resumes from its sentence.
  Places, Readables and Bosses write it the same way (`pipelines/lib/pieces.mjs`), only for a line a
  release shipped as pieces. Optional, so `PACK_FORMAT` stays 1.
- No clip stands in for a missing one. A quest line used to, and players reported the lore as
  wrong.

Spoken's page lists one row per language: the version where the pack is installed, and a button
with its address where it is not (`Spoken:VoicePack` in `addons/Spoken/API.lua`, kept in step with the
store pages by `tests/lua/packs_test.lua`).

## Reading on discovery

The game announces a discovery once per character, and Places reads that message
(`Autoplay.lua`).

- The patterns are built at run time from the client's own `ERR_ZONE_EXPLORED_XP` and
  `ERR_ZONE_EXPLORED`, so every client locale works. Four events are watched
  (`CHAT_MSG_SYSTEM`, `CHAT_MSG_COMBAT_XP_GAIN`, `UI_INFO_MESSAGE`, `UI_ERROR_MESSAGE`), and the
  handler takes whichever argument is a string. `/spp` says how many message forms the client
  defines.
- An area with the zone's name is a zone discovery. Any other is an area, read only with Include
  Smaller Areas on.
- A discovery happens once ever, so re-entering an explored area proves nothing. `/spp discover
  [area]` runs the same path, and `/spp debug` prints every message on the four events.
- The login greeting. A new character's spawn area is announced before the map is settled, so
  two seconds after login a greeting reads it instead, up to eight tries, only for a level 1
  character standing in one of the six starting areas (`STARTING_AREAS`). `greeted` in
  `SpokenPlacesCharacter` makes it happen once, and `/spp forget` clears it.
- Read Each Place is one dropdown over three saved settings. Only When Discovered is
  `autoplayExplored` and `autoplayEveryVisit` both off, Once is `autoplayExplored` on, and Once a
  Day, Week or Month is `autoplayEveryVisit` on with that `autoplayEveryVisitGap`.
- On a zone change the zone's story is read only where the client names no smaller area, or names the
  zone itself: on walking out of an area, not on entering one. An area with no story still counts as
  one. A city is read in any of its districts, as it has little ground outside them. The login
  greeting never reads the zone.
- For the first seconds after login the client names neither the subzone nor the minimap's area. A
  blank subzone counts as open ground only once the minimap has a name, so until then nothing is read.
- Once a Day, Week or Month reads the zone, or the area with Include Smaller Areas on, on every zone change
  and on entering a dungeon, unless that place started reading within the chosen wait: 1 day,
  1 week or 1 month of 30 days (`EVERY_VISIT_GAPS` in `Autoplay.lua`). Without the wait,
  riding along a zone border reads both zones over and over, and nothing shorter than a day
  is offered for the same reason. `readAt` keeps when each place last
  started reading, from any route, by the wall clock (`time()`): `GetTime()` starts from zero at
  every restart, and a month outlasts one. A time ahead of the clock counts as long ago. With it on,
  a discovery of a place read within the wait reads nothing, and `autoplayExplored` makes
  no difference. Forget Visited Places clears `readAt` too.
- Share Across Characters (off by default) joins each character's visited
  places and heard stories on login and shares new ones as they occur. Once a Day, Week or
  Month still repeats stories. Forget Visited Places clears the shared heard record and
  replay times, not the list of visited places, while sharing is on.
- Once (`autoplayExplored`) also reads on zone change, once per place, for a character that
  explored before installing. `heard` records places when a clip starts, not when it is queued.
  It is off by default. It was on until 3.17.1, and every profile stores its value, so a profile
  made before then keeps Once.
  With it on, a discovery of a place already heard reads nothing: at login a new character hears
  its valley and then its zone, which the game announces only later. Nothing reads the zone or a
  subzone, on a zone change or at login, until the greeting is settled (it queued, or there is
  nothing it will queue, or its eight tries are spent), so the zone never plays ahead of the
  valley; a valley already waiting in the queue counts as the greeting. Forget Visited Places
  shows how many places are in `heard` and asks first, then (as `/spp forget` does) clears `heard`
  and `greeted`. Despite its name it never clears `visited`. The button is greyed while Read
  Automatically or Read Stories Aloud is off, as nothing reads the list then.
- Forget This Zone does the same for the zone the player is in: its own story, the areas and
  dungeons the client puts in it (`AreaZone`, `FoundOn`), and a city inside it (`CityIn`) with its
  areas. In the city, it forgets the city alone. With Share Across Characters on it records the
  time in the account's `zoneResetAt`, so an alt's older record does not bring the zone back at
  login. It clears `greeted` only for a starting zone, and is greyed at sea and inside a dungeon.
- Entering a dungeon or raid reads its story, once per character (`heard`), with Read
  Automatically and Include Smaller Areas on. Inside an instance the client gives no map for the
  player and announces no discovery, so on every loading screen, zone change and two seconds
  after login Places asks for the instance's map (`select(8, GetInstanceInfo())`) and reads the
  area `story` that `addons/Spoken/Data/Dungeons.lua` names for it. Battlegrounds and arenas are
  not asked. An instance with no `story` reads nothing.
- The queue refuses a duplicate of a line already queued or playing.

## Reports and contributions

The game cannot open a link, so a Report button shows an address to copy
(`UI/CopyLink.lua`). `SpokenPlaces:ReportURL` builds it with `Spoken:ReportURL`:
`https://spoken.rusty.one/places/r/<mapID>/<slug>` for English and
`https://spoken.rusty.one/<lang>/places/r/<mapID>/<slug>` for another language. Released older
addons built `/zones/r/…`, which the site sends on to `/places/r/…`
(`apps/web/src/lib/section-routes.ts`). The language is
the one the clip is read in for Report on the player's window, and the text language for
Report on a page. The slug is the key with spaces as hyphens and other
characters dropped, and `zone` for a zone. `validate.mjs` fails the build if the Lua slug and
`slugFor` in `pipelines/places/tools/voice/naming.mjs` disagree, or two areas in a zone share one.

A place with no story shows Contribute under the sentence saying so. It sends the place the page
shows, not where the player stands: the addon version, build, locale, the pack's language, the map,
the zone and the area (`Contribute.lua`), through `Spoken.Contribute:Envelope("places", ...)` to
`/contribute` on the site. The page asks for a description of at least 20 characters
(`DESCRIPTION_MIN` in `apps/web/src/lib/contributions/contributions.ts`). Spoken's Hide Report
Buttons and Hide Contribute Buttons settings hide both.

## Checks for this part

`tests/lua/places_*_test.lua`, run by `make test-player`. They cover the source and its queue, language,
options, the greeting, discovery, the tab, the map click and highlight, areas, dungeons, cities,
Forever-only places and contributions.

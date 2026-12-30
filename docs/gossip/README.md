# Gossip

Gossip is what an NPC says when the player talks to them: the gossip page, and the greeting a quest
giver opens with. It is a part of Spoken, and its code is in `addons/Spoken_Quests`, which reads
every NPC window. Players see it as Gossip on Spoken's list of parts and as its own page under
Spoken's settings. Quests, the other part of that addon, reads the text of a quest.

The voices are the quests packs. A gossip line is a file in the Gossip pack (English) or in a
language's one pack (`SpokenQuestsAudio_<lang>`). There is no sound pack of its own, and the
lines are made on the site's gossip explorer (`/gossip`), next to the quest lines
(`docs/quests/README.md`).

## Where it is

| File | What it does |
| --- | --- |
| `VoiceOver.lua` | The two windows it reads (`QUEST_GREETING`, `GOSSIP_SHOW`), their events and hooks, and the rules for when a line plays (`ShouldPlayGossip`, `MuteGreetingAhead`). `PartOfPage` says which part a window belongs to. |
| `Player.lua` | Registers the `gossip` source beside `quests`, hands lines to the right one (`SourceOf`, `Owns`), and holds the Stop Gossip control. |
| `UI/GossipSettingsPanel.lua` | The Gossip page under Spoken's settings. |
| `GreetingFirst.lua` | NPC Voice Before Reading: the NPC's own greeting plays first. |
| `EasterEggs.lua`, `Sounds/og-thrall.mp3` | The original Thrall recording, played in place of the pack's when its setting is on. |
| `Gossip/<lang>.lua`, `Gossip/Aliases.lua` | Generated. Every line's text in the client's language, and the files one moment is also recorded under. |
| `UI/DialogPlayButton.lua`, `UI/DialogueUIBridge.lua`, `UI/ContributeButton.lua` | The Listen, Report and Contribute controls on the NPC windows and on DialogueUI's. |

Both parts run in one environment, the global `VoiceOver` table. The name stays: every sound
pack calls into it.

## How a line is read

1. The client opens a window. The addon hears `QUEST_GREETING` or `GOSSIP_SHOW` on its event
   frame, and also hooks the windows' `OnShow` and `QuestFrame_OnEvent`, because the globals that
   hold the text can lag the event. Each signal waits 0.1 s and the last one for a window wins.
2. In the frame the window opens, `MuteGreetingAhead` cuts the NPC's own spoken greeting, but
   only where a pack has a line for this speaker and the settings say it will be read. Any
   other NPC keeps its own voice. On a first talk the client may not have the NPC's text yet when
   the window is read: a read that finds the text empty keeps the mute and reads the window again
   every 0.2 s, up to five times (`WaitsForGreetingText`). A read that finds text and no line, or
   a greeting already heard, gives the voice back at once. With the game's dialogue left alone or
   the queue paused nothing is muted and the window is read once. A greeting can start before the
   window's event, so a right-click on an NPC a pack voices takes the same mute first
   (`MuteGreetingOnClick`). The window that opens then decides: nothing to read lifts it at once,
   and with no window it lifts at its 1.5 s deadline. The click has no text to go by, so an NPC
   heard before is muted only under Every Time, or under Once for Quest Givers when its last window
   listed no quests and the greeting it showed is not a muted line (`npcsRepeatingGreeting`, that
   line's `mutedLines` key per NPC, kept per character). The Interact key and a
   controller's button take the same mute through a hook on
   `C_PlayerInteractionManager.InteractUnit` (`MuteGreetingOnInteract`). The Interact key does not
   say whether it goes to the NPC offered or to the target, so with both in reach it mutes only
   when both would be read. An NPC a pack voices only quests for is still muted at the window: the
   client does not tell which quests it has, and with none it just greets.
3. `GetNPCGossipTextHash` finds the line from the speaker and the words. It looks in the
   tables written in the client's language first (`Gossip/<lang>.lua`, then the packs'), and only
   if no pack in that language knows the NPC does it try the others. The closest match by shared
   words wins. Chinese has no spaces between words, so Chinese and Korean text is compared by
   pairs of neighbouring characters, and a curly apostrophe or a no-break space counts as the
   plain one. In the client's language a line must also be close enough to the text
   (`GOSSIP_MATCH_FLOOR`, after the player's name, class, race and sex are filled into it), since
   an NPC whose text depends on who asks (a trainer's profession, a guard's faction) may have
   only some of its variants in the packs. A variant it lacks plays nothing and offers Contribute.
   The other languages' words cannot match the screen's, so there an NPC with one line plays it,
   and an NPC with several plays one only where it clears the floor; otherwise nothing plays and
   the window offers Contribute.
4. `PrepareSound` finds the file in the voice language, then the fallback language. Within
   each voice, the pack's recording for the specific NPC or object takes precedence over
   the line's original recording and its aliases. It tries the player's `m-` or `f-` variant
   and applies the Thrall recording if that setting is on.
5. The line is queued on the `gossip` source with priority `low`. A greeting waits for the
   NPC's own greeting to finish where NPC Voice Before Reading is on. With DialogueUI's window up,
   the read waits until the window is fully shown.

When the player picks an option, the next page is read whatever Read Greetings says: the
once-per settings hold back only the greeting an NPC opens with. The page is labelled with the
option picked.

After a pack update and reload, Listen and automatic playback use the updated recording.

A greeting in a language the character does not know is not looked up. A notice is read instead
(`docs/readables/README.md`, "A language the character cannot read").

## Settings

Everything the Quests addon stores is in `SpokenQuestsSettings`, in the profile chosen on
Spoken's own page. Gossip adds no saved variable.

- On Spoken's page: Gossip's switch and Show Narrator. Off, no NPC window is read and Quests
  keeps reading quests. The switches are saved with the profile.
- Read Automatically, on the Quests page, decides whether any NPC window reads by itself, as
  it did before Gossip had a page. Read Greetings waits on it, and says so. So does NPC Voice
  Before Reading, on the same page: the NPC's own greeting plays first, for quest windows and
  gossip windows.
- On Gossip's page, Read Greetings: Every Time, Once for Quest Givers (the default), Once per
  Greeting (saved as `OncePerNPC`), Once per Session or Never. The once-per settings remember
  each text an NPC greets with, so an NPC with several greetings reads each new one once. Once for
  Quest Givers holds back a repeat only where the NPC has quests. Once per Session keeps what it
  heard in memory only, so every NPC greets again after a reload or relog. Greetings are kept per
  NPC, not per spawn: guards that share an NPC ID share what they have said. At Never nothing reads
  itself and the NPC windows show a Listen button.
- Original Thrall Speech, shown only while English is among the voices a line may play in (the
  recording is English, and it never replaces another language's take), and Forget Greetings
  Heard, which makes every NPC greet this character again, this session's greetings included.
  That matters only for the once-per settings. Heard
  greetings are kept per character in `hasSeenGossipForNPC`: under each creature's ID, or `o` and
  the ID for a game object, whose IDs overlap creatures' (any other speaker keeps its GUID), a
  short hash of every text heard from it, marked when the line starts playing. The ID and not the
  GUID, because the GUID's last part is the spawn: it changes on a respawn or a server restart,
  and Forever clients see one that holds only for the session. Every spawn of one ID therefore
  shares what was heard.
  Entries kept under a creature's or object's GUID, as they were before, move to that key as the
  addon loads. A key marked `true` dates from when only the NPC was kept, and counts as unheard.
  The character is AceDB's `Name - Realm`, or `First Last` on Forever, whose names are unique across
  its rulesets and whose client reports no realm. Where the client had no name yet as AceDB loaded,
  the character is put back under it. What was saved under the first name alone (`First - `,
  `First - <server ID>` or `First - <realm>`) is copied to the full name once, both lists kept, and
  the old entry stays saved: characters with the same first name shared it (`KeepFullName` in
  `addons/Spoken/Core.lua`).
- Muted NPCs and Lines: muting an NPC covers its greetings, gossip and World Chatter, not its quests. An NPC
  is muted by the speaker button on its gossip or greeting window (shown only for an NPC a pack
  voices), by Mute NPC in Playback History, or by targeting it and typing `/spq mute`. Mute Line in
  Playback History mutes one line, whoever says it, a quest's offer, progress or reward included. NPCs are kept in `ignoredGossipNPCs` under the
  same key as `hasSeenGossipForNPC`, with the NPC's name; lines in `mutedLines`, a chatter line by
  its broadcast text id (`f184`), as is a quest's follow-up, a quest's by id and moment (`q33:complete`), a greeting by a hash of the text on screen (`g…`), so one that
  names the player is another line on another character. Mutes Apply To keeps both lists per
  character (the default) or in the account's `global`; `SettleMutes` moves a character's lists
  when the choice changes. Playback History's Muted NPCs and Lines button opens World Chatter's page. This page and that one list them, each with Unmute, and Unmute All
  clears them. A muted window shows the Listen button, which still reads its line.
- Stop When Window Closes is on the Quests page and covers the quest, gossip and greeting windows.
  A greeting is treated as gossip: closing its window stops it the same way. For both, the stop
  waits half a second and skips a line whose NPC is still being talked to, so moving on to the
  NPC's trainer or vendor window keeps the line playing. New text in the window (another gossip page,
  or one of the NPC's quests) stops it at once, whether or not the new text has a line.

## Commands

Gossip has no commands of its own. `/spq read` reads whichever NPC window is open, `/spq test`
plays a known line, `/spq diagnostics` prints the client, the settings and the packs that hold
gossip, and `/sp settings` opens Spoken's page.

## Where the text and the packs come from

- A pack's `TextByFileName` is what a gossip subtitle shows where the pack is in the client's
  language, and it is for display only: the tables below still find the line
  (`docs/spoken/CAPTIONS.md`).
- Each client language but English has its gossip text in `Gossip/<lang>.lua`. Forever's `.toc`
  loads only the client's own with `[AllowLoadTextLocale]`.
- `docs/quests/README.md` explains how the lines, their BroadcastText ids and the aliases are
  made: "Gossip text for every client" and "Which greeting a text is".
- The Report address for a greeting is `…/quests/r/npc/{creatureID}`, and a gameobject has
  `…/quests/r/object/{objectID}`. The Contribute button appears where no pack has the line, on the
  gossip window and on the quest frame's greeting panel alike.

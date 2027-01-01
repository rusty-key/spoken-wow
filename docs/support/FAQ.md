# Spoken FAQ

Answers to the tech-support questions players ask most about Spoken, its voice packs and the
Spoken Manager. The Discord bot answers from this file and nothing else, and stays silent on a
question it does not cover, so every entry here is kept short and exact. Settings are named as the
English game client shows them.

## How do I install Spoken?

There are three ways, all listed at https://spoken.quest/#install:

- **Spoken Manager** (recommended): a desktop app for Windows, macOS and Linux that finds your game and installs Spoken and the voice packs you pick. Download it from https://spoken.quest/#install
- **CurseForge app**: install the meta addon for your language, such as **Spoken: English**, which pulls in Spoken and every voice pack.
- **By hand**: on https://spoken.quest/#install choose "By hand", pick your language, and download Spoken and each voice pack (Quests and Gossip, Places, Readables, Bosses). The zips are also at https://github.com/rusty-key/spoken-wow/releases. Unzip them into your game's `Interface/AddOns` folder.

Restart the game afterwards.

## I installed Spoken but nothing is read aloud

Spoken is only the player: the voices are not included. Install the voice pack for each part you want to hear (Quests, Places, Readables, Bosses), or the addon stays silent. The Manager and the meta addons such as **Spoken: English** install the packs for you; a download of Spoken on its own does not. After you install or update Spoken or a voice pack, restart the game: a pack that was just installed or updated can stay silent until you do.

If the window or subtitles show but you hear nothing, Spoken may be muted: type `/sp mute off`. If you pressed the game's Toggle Sound key (Ctrl+S), press it again: on Spoken 3.14.0 and 3.15.0 it always mutes Spoken, and on 3.15.1 only with "Toggle Sound Key Mutes Spoken" turned on (under Keys in Spoken's settings). On versions after 3.15.1, that setting is **Mute With the Game's Sound** (under Playback): with it on, Spoken is muted while the game's Sound Effects are off, so turn them back on.

## Which voice packs do I need?

- **Quests**: an Alliance character needs **Alliance** + **Shared**, a Horde character **Horde** + **Shared**. **Shared** holds the quests both sides can take, including neutral hubs such as Booty Bay and Gadgetzan.
- **Gossip**: optional, what NPCs say when you talk to them without a quest. One pack for both factions.
- **All** installs all four quest packs at once.
- **Places**: zone and area lore.
- **Bosses**: dungeon and raid boss stories.
- **Readables**: books, letters, notes and plaques.

## Where is the Bosses voice pack?

Boss stories have a pack of their own, **Bosses**, separate from **Places**. Install it like the other packs, from the Spoken Manager, CurseForge or https://github.com/rusty-key/spoken-wow/releases. A boss's story plays in its dungeon after you defeat that boss for the first time. Boss stories need Spoken 3.7.0 or later.

## I downloaded "All" or "Spoken: English" by hand and got almost nothing

Those are meta addons: a few kilobytes that only name the real packs as dependencies, so the CurseForge app fetches them. A manual download of the zip gets you the stub alone. Install them through the CurseForge app, use the Spoken Manager, or download each pack directly.

## Can I install the voice packs from Wago?

Spoken itself is on Wago, but none of the voice packs are: they are all too large for Wago's upload limit. Take the packs from the Spoken Manager, from CurseForge, or from https://github.com/rusty-key/spoken-wow/releases and unzip them into `Interface/AddOns`.

## Where does a manual install go?

Unzip every folder into the `Interface/AddOns` folder of the game you play: `World of Warcraft/_forever_/Interface/AddOns`, `_classic_era_` or `_anniversary_`. Leave the folder names exactly as shipped (for example `Spoken`, `Spoken_Quests`, `SpokenPlacesAudio`): Spoken finds its packs by folder name. Restart the game afterwards.

## Which game versions does Spoken support?

WoW: Forever, Classic Era and TBC Anniversary. Spoken is made and tested on WoW: Forever. On TBC Anniversary only the classic zones are voiced: Outland and the other zones TBC added have no voices. Spoken itself loads on Retail (Midnight), but there are no official Retail voice packs. Retail's voices come from community packs, which the Spoken Manager lists on its **Community** page for a Retail game folder. The later Classic expansions are not supported.

## Does Spoken work on 1.12 or WotLK 3.3.5 private servers?

Not this version: Spoken supports WoW: Forever, Classic Era and TBC Anniversary. Community forks, maintained by others, cover those clients:

- 1.12: https://github.com/z1xel/SoftSpoken
- 3.3.5: https://github.com/PatchFoundry335/spoken-wow

We don't support them, so questions about them go to their maintainers.

## The Spoken Manager does not find my game

Press **Add Game Folder** and choose the game folder, one of its `_forever_`, `_classic_era_`, `_anniversary_` or `_retail_` folders, or the `Interface/AddOns` folder. On Linux the Manager looks inside Wine prefixes (`$WINEPREFIX`, `~/.wine`, `~/Games/*`, Lutris, Bottles, Steam/Proton and Heroic); anywhere else, add the folder yourself.

## The Spoken Manager will not start or my system blocks it

- **Windows**: if SmartScreen asks, choose "More info", then "Run anyway". Windows Smart App Control blocks the Manager and its updates, because the Manager is not certified for it; it runs once Smart App Control is off.
- **macOS**: if macOS says it cannot verify the app, open System Settings → Privacy & Security and choose Open Anyway (once). Version 0.1.1 and older were not signed and show as damaged: download the newest version.
- **Linux**: on Ubuntu 24.04 and later the AppImage window may not open; start it with `--no-sandbox`, or install the `.deb` or `.rpm` instead.

## How do I update Spoken and the voice packs?

In the Spoken Manager, a game's card shows an **Update** button when Spoken or any installed voice pack has a newer version; one press updates them all. Turn on **Keep Spoken Up to Date** in the Manager's settings and it installs these updates by itself. If you move from CurseForge to the Manager, it finds the addons already installed and updates over them; turn off the CurseForge app's updates for Spoken so the Manager handles them all. Otherwise, the CurseForge app updates its own installs. By hand, download the new zips and unzip them over the old folders.

## Spoken says my voice packs are out of date, but CurseForge has no update

New voice pack versions come out in the Spoken Manager first. CurseForge gets them about once a week, and some hours later than the Manager, since every upload there passes CurseForge's moderation. Until then Spoken's notice points at the newer version, and nothing is broken. Update through the Spoken Manager, wait for CurseForge, or turn the notice off with **Hide Voice Pack Update Notice** on the **Contribute & Report** page of Spoken's settings.

## How do I see which version of Spoken I have?

In the game, open the AddOns list from the Game Menu and hover over Spoken or a voice pack: it shows the version. Spoken's settings show it too. In the CurseForge app, the version is in the file names; the Game Version column there is the version of WoW, not of Spoken.

## The game freezes for many seconds on /reload

The game looks through every file in `Interface/AddOns` on each `/reload`, and voice packs hold tens of thousands. Switching a pack off in the AddOns list does not help, because its files are still there. What does:

- Remove the voice packs you do not listen to, such as another language or the other faction's quests.
- With the Spoken Manager and Spoken 3.17.0 or later, turn on **Keep Voice Files Outside AddOns** under Settings, Game Folders, then restart the game.
- Without the Manager, on Spoken 3.17.0 or later, move the voice files to the game's `Sound/Spoken` folder yourself, again after each voice pack update. The steps, and a script that does it: https://spoken.quest/reload

## Can I go back to the old voices?

The quest and gossip voices changed in a recent voice pack update, and there will be no official pack with the old voices. You can keep using an older version of the voice packs, since older versions are not removed. The Spoken Manager cannot install an older voice pack, so use the CurseForge app: there, open each **Quests** pack and the **Gossip** pack, choose an earlier version under Versions, and set them to ignore updates. Spoken itself and the **Places** and **Readables** packs can stay up to date. An older pack does not get the lines added since.

## Spoken says it switched off folders left by an older version

Spoken Quests, Spoken Zones and Spoken Books used to be separate downloads and are now part of Spoken. Delete the `SpokenQuests`, `SpokenZones` and `SpokenBooks` folders (and `Spoken_Books` or `Spoken_Writings` if named) from `Interface\AddOns`, uninstall the old addons from your addon manager, and reload. Your voice packs keep working.

## How do I check that a voice pack works?

Open Spoken's settings (Game Menu → Options → AddOns → **Spoken**, or `/sp settings`) and go to the module's page. **Voice Packs** shows whether a pack is installed, and **Play a Test Line** plays a line. `/spq test` does the same for quests. If a pack shows **Not loaded**, check that it is enabled in the game's AddOns list.

## I can't find a Spoken setting by searching the game's Options

The search box at the top of the game's Options only searches Blizzard's own settings. To find a Spoken setting, open Spoken's settings (Game Menu → Options → AddOns → **Spoken**, or `/sp settings`) and use the search box at the top of Spoken's own frame.

## I get "No usable voice packs were loaded"

That message is about quest voice packs. What to do depends on what you want to hear:

- You want quests read aloud: install the quest packs for your faction (or **All**) and restart the game. If they are already installed, `/spq diagnostics` prints which packs were detected and why one did not load.
- You only want **Places**, **Readables** or **Bosses**: nothing is wrong, and you do not need a quest pack. Up to Spoken 3.17.1 the message shows at every login without a quest pack, even though your other packs work. Close it, or turn off Spoken Quests in the game's AddOns list if you do not want quests or gossip. Versions after 3.17.1 do not show it when another voice pack is installed, unless a quest pack is installed and did not load.

## Spoken says "Spoken is stopped, so new lines wait"

Spoken's queue is stopped, so nothing new plays until you carry on. Press **Replay** or **Skip** on the window or subtitles, type `/sp replay`, or use the **Stop or Replay** key. `/sp stopall` clears the queue.

## How do I hear a line again after it finished?

**Replay** only works on a line that is still in the queue, such as one you stopped. To hear the line that just played, press **Previous Line** on the player, type `/sp previous`, or bind a key to it. To hear an older quest, place, book or boss story again, open Azeroth's Compendium (`/sp compendium`) and play it from its page.

## How do I open Azeroth's Compendium?

Type `/sp compendium`, or right-click Spoken's minimap button and choose it from the menu. You can also set a key for it in Spoken's settings.

## Can I read the Compendium on a dark background?

Yes. In Spoken's settings, set **Theme** under Azeroth's Compendium to **Dark**. It also darkens the story panel beside the map. The game's own book window does not change.

## An NPC or quest is silent

Spoken has no recording of that line yet. This is common for quests and NPCs that WoW: Forever added or changed. When Spoken has no voice for something on screen, it shows a **Contribute** button: send the line and it can be voiced in a later pack update. Also check that the matching pack is installed: gossip needs the **Gossip** pack, and a quest needs your faction's pack and **Shared**.

## Quests do not start reading by themselves

Turn on **Read Automatically** on the **Quests** page of Spoken's settings. **Read After Accepting** waits until you accept or hand in the quest, and reads nothing for a quest you close without either. **Stop When Window Closes** stops a line as its window closes or its text gives way to another page: the NPC's next gossip page, one of its quests, or a quest's reward page (untick **Stop Progress Text on Reward Page** under it to hear the progress text to its end). Gossip and greetings read on while the NPC's trainer or vendor window is open. **Read Quest Progress Text** decides whether the "not done yet" page reads itself. If what the NPC says is gossip rather than a quest, check the **Gossip** page instead. Every quest in the Quest Log, Blizzard's objective tracker and, on WoW: Forever, Kaliel's Tracker has a Play button either way (**Show Play Button**); Questie's tracker has a Play button of its own, switched in Questie's tracker options.

## Why does an NPC only greet me once?

**Read Greetings**, on the **Gossip** page, is **Once for Quest Givers** by default: a quest giver's greeting is read once, and other NPCs greet every time. Choose **Every Time**, **Once per Greeting**, **Once per Session** or **Never** instead. **Forget Greetings Heard** clears the list for this character. To silence one NPC for good, see "How do I mute one NPC or one line?".

## How do I change or turn off the subtitles?

**Narrator Style** on Spoken's settings page picks how lines show: **Subtitles Only**, **Small Window**, **Large Window**, **DialogueUI** (with that addon installed) or **Voice Only**. `/sp style subtitles | small | large | dialogueui | voice` switches from chat. **Show Narrator** turns the words off for everything or for one part, and the voice still plays. `/sp reset` puts the window and subtitles back in place, and **Lock Position** stops them moving.

## How do I move the subtitles or the window?

Drag the window with the left mouse button. The subtitles let clicks pass through them: hover over them and drag the arrow button that appears underneath. If they don't move, turn off **Lock Position** in Spoken's settings. `/sp reset` puts them back in place.

## How do I control Spoken's volume?

Spoken plays through the game's **Master Volume** by default; **Volume Follows**, under Sound on Spoken's settings page, picks another slider. While a line plays, **Turn Other Sounds Down** lowers music, ambience and effects, and **Silence NPC Voices** mutes the game's own NPC voices. If the game window is in the background the client mutes itself; turn on **Keep Reading in Background** under Playback to keep hearing Spoken.

## Can Spoken go quiet when I'm in Discord voice chat?

No: the game gives addons no way to see a Discord voice channel. Stop it yourself with the **Stop or Replay** or **Stop All** keys (in the Spoken category of Key Bindings), `/sp stopall`, or the minimap button. To stop a part reading at all, turn it off under **What Spoken Reads**. **Read in Battlegrounds**, under While Spoken Reads, keeps Spoken quiet in battlegrounds and arenas.

## How do I mute one NPC or one line?

On versions after 3.15.1, open **Playback History** (`/sp history`) and press **Mute Line** or **Mute NPC** beside what you heard, or target the NPC and type `/spq mute`. **Mute Line** works on quests too, one text at a time: the offer, the progress text or the reward text. A muted NPC's greetings and World Chatter stop; its quests are still read, and the game's own chat bubble and text stay. **Muted NPCs and Lines**, on the **Gossip** and **World Chatter** pages and opened by the button at the top of Playback History, lists them, each with **Unmute**, and **Mutes Apply To** there chooses this character or all characters. On 3.10.1 to 3.15.1, only an NPC's greetings can be muted, with the speaker button on its gossip or greeting window.

## How do I mute Spoken without turning it off?

Type `/sp mute` (or `/sp mute on` and `/sp mute off`), or press the **Mute Spoken Audio** key. Lines still queue and show their subtitles while muted. The **Mute Spoken Audio** key has no default: set it in Spoken's settings or in the game's Key Bindings. To have the game's Toggle Sound key (Ctrl+S) mute Spoken too on 3.15.1, turn on "Toggle Sound Key Mutes Spoken" under Keys in Spoken's settings; pressing the key again brings Spoken back. On versions after 3.15.1, turn on **Mute With the Game's Sound** under Playback instead: Spoken is then muted while the game's Sound Effects are off, whichever key or setting turns them off. Both are off by default; on Spoken 3.14.0 and 3.15.0, Ctrl+S always mutes Spoken.

## Place stories stop when I enter combat

**Stop When Combat Starts**, under Read Automatically on the **Places** page, is off by default; when it is on, a story that started on its own stops when a fight begins and plays again from the start once it ends. Either way, a story that has not started yet waits for the fight to end, and a story you start with Play keeps going.

## Places are only read once

By default, Places reads a zone or area only when your character discovers it. To hear places you explored before installing Spoken, set **Read Each Place** under When to Read on the **Places** page to **Once**. To hear them again and again, choose **Once a Day**, **Once a Week** or **Once a Month**. **Forget Visited Places** (`/spp forget`) clears this character's list, and **Forget This Zone** only the zone you are in, so with **Once** each place is read again.

## What are the slash commands?

- `/sp`: stop or replay the line
- `/sp skip`: skip the current line
- `/sp previous`: play the line that just played again
- `/sp stopall`: stop and clear the queue
- `/sp mute`: silence Spoken, or turn its sound back on (`/sp mute on` or `/sp mute off`)
- `/sp compendium`: open Azeroth's Compendium
- `/sp settings`: settings
- `/sp reset`: put the window and subtitles back in place
- `/sp diagnostics`: print what Spoken sees, for a bug report
- `/sp help`: every command

`/spq`, `/spp` and `/spr` are the Quests, Places and Readables commands.

## Does Spoken work with DialogueUI or Immersion?

Yes. With **DialogueUI**, pick the **DialogueUI** Narrator Style to show lines in DialogueUI's art; Spoken adds a Listen button to its window and marks the words being read (**Mark Words in DialogueUI**). With **Immersion**, Spoken's window and subtitles hide while Immersion's window is open, the voice plays on, and Immersion turns its pages with the voice.

## Does Spoken work with auto-accept addons like Leatrix Plus or Zygor?

Yes. When Leatrix Plus, Zygor, RestedXP or Enhance QoL accepts or hands in a quest for you, Spoken still reads it, as long as that addon leaves the quest's data in place. If quests stopped reading with one of them, update Spoken first.

## Does Spoken work with map addons like Leatrix Maps or OpenMap?

Yes. The Place Story panel sits beside Leatrix Maps' map frame, and its dungeon maps open Spoken's lore. On OpenMap's world map, areas light up under the cursor and a click opens that area's story; with Spoken Bosses, OpenMap's dungeon and boss panels open the boss stories.

## Which languages are there?

Voice packs exist in English, German, Spanish (Spain and Latin America), French, Portuguese (Brazil), Russian, Korean and both Chinese scripts; other languages, such as Italian, are made by their own teams. Spoken speaks your client's language by default. To hear another, install that language's packs and add it under **Voices, in Order** on Spoken's settings page, moving it to the top. A line plays in the first voice in that list that has it, so the voices after the first decide what plays for a line it has no recording of; past the last, Spoken stays silent. Language packs install beside the English ones rather than replacing them.

No game client runs in languages such as Italian or Polish, so Spoken never picks them by itself: install the pack (the Spoken Manager lists community packs on its **Community** page), then add the language under **Voices, in Order**.

## The subtitles are in another language than the voice

**Text Language**, in the Language section of Spoken's settings page, picks the language of the words in captions, subtitles and Azeroth's Compendium, apart from the voice. It offers the language of every voice pack you have installed. Set it to the language you hear, such as French, to read along in that language.

## Can I hear another team's voices for my language?

Yes, where a language has packs from more than one team. Install them from the Spoken Manager's **Voice Packs** page, where each team's packs say who made them. Each team's pack is a voice of its own under **Voices, in Order**, named "Deutsch · {team}", beside the language's own "Deutsch". Put the one you want first; the voices after it fill in the lines it has not recorded.

## What is the difference between Auto and English in Voices, in Order?

An entry such as "Auto (English)" under **Voices, in Order** follows your game client's language, so on an English client it is the same voice as "English". Keep only one of them in the list.

## A line has the wrong voice, a mispronounced name or wrong text

Press the **Report** (bug) button on the subtitles or the window while the line plays, or on its page in Azeroth's Compendium. It gives you a short link to that exact line on spoken.quest, with the text, the audio and a form. Copy the link and open it in your browser.

## The voices are bad, or I don't like them

Voices do get redone, and specific feedback is what helps most: which character or race, in which language, and what is off, such as the accent, the age, the tone, the pace or how a name is said. An example of a line or NPC helps too. Post it here on the Discord.

You can also rate the English voices at https://spoken.quest/listen: play each one, vote on whether it fits the character, and add a note on what would make it right. It needs no account. If you designed a voice that fits better, send a sample at https://spoken.quest/listen/offer (this one needs an account). For a single bad line, press the **Report** (bug) button while it plays.

## How do I report a bug or a Lua error?

First update Spoken, since many errors are already fixed. Then post in the **#bugs** forum on the Discord (https://spoken.quest/discord) with your client (Forever, Classic Era or Anniversary), your Spoken version, the full error text and the steps that cause it. The output of `/sp diagnostics` helps. Issues are also welcome on GitHub: https://github.com/rusty-key/spoken-wow/issues

## How can I send lines that have no voice?

- The easiest: install the Spoken Manager, the desktop app (https://spoken.quest/#install), and turn on **Sharing** in its Settings. It sends the collected lines for you after each logout or `/reload`, with no link to open, and the lines it has sent leave `SpokenContributions.lua` at your next login. It sends lines that have no voice and lines whose text differs from what you saw in game. The Manager sends lines only while it is running; it has an option to start with your computer and minimize to the tray. The **Contribute** button still shows, but you need not press it. Sharing is not in the in-game addon's settings.
- Or press **Contribute** when Spoken shows it, open the link and press Send.
- Or turn on **Collect Missing Lines** in Spoken's settings (or `/sp collect`), play as usual, log out or `/reload`, then upload `WTF/Account/<your account>/SavedVariables/SpokenContributions.lua` at https://spoken.quest/contribute

Nothing leaves your game until you send it. `/sp send` shows these steps in game.

## How can I help with voices, translations or code?

Voices and translations are worked on with the team on the Discord: https://spoken.quest/discord. To offer a voice you designed yourself, send a sample at https://spoken.quest/listen/offer; it needs an account. The addon is open source at https://github.com/rusty-key/spoken-wow, and issues and pull requests are welcome.

Anyone can also make a voice pack, for example in a new language or with other voices. The guide is at https://github.com/rusty-key/spoken-wow/blob/master/community/README.md, and the voices are generated with your own key. Submit the pack at https://spoken.quest/packs: once it is approved, it shows on the Spoken Manager's **Community** page.

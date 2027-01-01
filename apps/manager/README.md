# Spoken Manager

A small app for Windows, macOS and Linux that installs and updates the Spoken addon and its voice
packs for World of Warcraft: Forever, Classic Era, Anniversary and Retail. It finds your game, shows what
is installed and what is new, and installs, updates or removes it with one button. It has no
account and no login. The network traffic is GitHub (the release list, older versions of Spoken,
a retry when packs.spoken.quest fails, and the manager's own updates) and packs.spoken.quest
(recent versions of Spoken, and the voice packs, updated file by file), plus, only when you turn
on Sharing, spoken.quest (see [Sharing](#sharing)).

The plan and the rules the installer follows are in [PLAN.md](PLAN.md).

## Install

Download the file for your system from the newest release named `manager-latest` or
`manager/v...` on the [releases page](https://github.com/rusty-key/spoken-wow/releases).

Windows: run `Spoken-Manager-Setup-<version>.exe`. If SmartScreen asks, choose "More info", then
"Run anyway". The manager updates itself after that.

macOS: open `Spoken-Manager-<version>-mac-arm64.dmg` (Apple silicon) or `-mac-x64.dmg` (Intel) and
drag the app to Applications. The app is signed and updates itself from there. If macOS says it
cannot verify the app, open System Settings → Privacy & Security and choose Open Anyway (once).
Version 0.1.1 and older were not signed: macOS calls them damaged. Run this once in Terminal to
open one, or download the newest version instead:

    xattr -dr com.apple.quarantine "/Applications/Spoken Manager.app"

Linux: download `Spoken-Manager-<version>-linux.AppImage`, make it runnable and start it:

    chmod +x Spoken-Manager-*-linux.AppImage
    ./Spoken-Manager-*-linux.AppImage

The AppImage updates itself. On Ubuntu 24.04 and later the AppImage's window may not open because
AppArmor blocks the browser sandbox. Start it with `--no-sandbox` in that case; this turns the
sandbox off for that run. The `.deb` and `.rpm` set up the sandbox when they install and do not
need it. Debian/Ubuntu users can install the `.deb` with `sudo apt install ./Spoken-Manager-*-linux.deb`;
Fedora users can install the `.rpm` with `sudo dnf install ./Spoken-Manager-*-linux.rpm`. The
`.tar.gz`, `.deb` and `.rpm` builds work without the AppImage updater and should be updated through
their package manager or by downloading a newer release.

### Add the AppImage to your Linux application menu

Choose **Add to Applications** when Spoken Manager asks on its first visible launch. You can
then search for **Spoken Manager** or pin its icon from your desktop's application menu. To remove
the launcher, delete `spoken-manager.desktop` from `$XDG_DATA_HOME/applications` (usually
`~/.local/share/applications`).

## Where it looks for the game

Windows: the registry, Battle.net's install list, the usual `Program Files` folders and every fixed
drive.

macOS: `/Applications/World of Warcraft`, `~/Applications/World of Warcraft` and the same two
places on every mounted volume.

Linux: the game runs under Wine, so it looks inside Wine prefixes: `$WINEPREFIX`, `~/.wine`,
`~/Games/*`, and the prefixes of Lutris, Bottles, Steam (Proton) and Heroic.

If your game is somewhere else, press "Add Game Folder" and choose it. You can choose the game
folder, one of its `_forever_`, `_classic_era_`, `_anniversary_` or `_retail_` folders, or the
`Interface/AddOns` folder. PTR and beta folders are not supported.

To take a game off the list, press Remove under Settings > Game Folders. The Manager stops updating it
and deletes nothing from it. "Add Game Folder" brings it back.

## Voice packs

The Voice Packs page lists every language that has a release, today's twelve first and then any
other language the channel carries, named in its own words (日本語). Its packs come from the
channel's signed `index-v2.json`, which also names the team that made each pack and its people,
the team's admins first. Every row credits its people ("by Ada, Bo"); a pack by a team that is not
official names the team first ("by Stimmen (Ada, Bo)"). Past three names, the row counts the rest ("by Ada, Bo, Cy, +2"). A pack released before the channel named
anyone shows only a team that is not official. A row shows the icon the game shows beside the pack,
which the index names by hash and the Manager fetches from the channel's `blobs/`. A pack whose
team named a donation page shows Donate, which opens it in the browser; the Manager opens only the
page the signed index lists for that pack. A manager
whose channel has no `index-v2.json` reads `index.json`, as it did before team packs.

A game is offered only the packs made for it, and the Manager refuses to install any other there. A
pack's entry in `index-v2.json`, and in the community registry, may name its games in `clients`: a list
of `forever`, `classic_era`, `anniversary` and `retail`. An entry with no `clients` is made for Forever,
Classic Era and Anniversary, so a Retail install is offered a pack only when its list names `retail`. A
name the Manager does not know is ignored, and an entry whose `clients` is not a list of names is
dropped. A team's four quests packs must name the same games: installed whole they act as one pack, and
one that drops a game takes Update away from the other three there. Managers from before `clients` ignore it, and `index.json` is read without it.
So Retail's packs are in a list of their own in `index-v2.json`, `retailPacks`, which those Managers do not
read. An entry there must name `retail` and nothing else, or it is dropped.

A language with packs from more than one team shows an Author row under Voice Language: All, then
each team, official teams first. The choice is kept per language. All packs sit in one list, each
team's together in the order Quests, Places, Readables, Bosses, headed by the team's name when
there is more than one. Packs of one section from several teams install side by side, each in its
own folder, and removing one leaves the others alone.

A team's quests are one row, Quests. Its cog lists the parts (Alliance, Horde, Shared, Gossip) to
tick. The ticks start on the parts installed, or on all of them, and last until the window closes.
With every part ticked and none installed, Install downloads the whole quests pack; otherwise it
installs the ticked parts missing, and Update, Repair and Remove act on the ticked parts. A whole quests pack is removed only with every part ticked.

A pack installed earlier that the channel no longer lists stays on the page, under its team's slug,
with Remove only.

Install All installs the chosen author's packs. With All chosen and more than one team, it installs
the official packs; where the language has none, it asks which team's packs to install and
downloads nothing until one is picked. One press never installs two teams' packs of one section. Where some of a
team's quests sides are installed already, it installs the sides missing instead of the whole quests pack.

A team's pack needs a Spoken that knows team packs (`requires.Spoken` in the index); installing one
updates Spoken first when the installed one is older.

## Voice files outside AddOns

The game looks through every file in `AddOns` on each `/reload`, so a few voice packs, with a file per
sentence, freeze it for seconds. Settings > Game Folders > Keep Voice Files Outside AddOns moves the
packs' sound files to `Sound/Spoken/<pack>/` in that game's folder, which the game does not look
through. The rest of each pack stays in `AddOns`. It is off until you turn it on, for each game.

- Nothing is downloaded again: the installed packs move, and later installs and updates go there.
  Turning it off moves them back. With the game open the Manager asks first, because voices may stop
  until the game restarts. If Windows holds a file open, everything stays where it was.
- The game finds new files in `Sound` only when it starts, so restart it after a move or a pack
  update. `/reload` is not enough.
- A move waits for other downloads and installs on that game, and says which. Cancel stops it, waiting
  or moving, and puts the files back. If the Manager quits or crashes first, the move starts again at
  the next start, without asking again.
- The switch needs Spoken 3.17.0 or newer, the first that plays from there. It is greyed out, with the
  reason below it, until then, and also when the `AddOns` folder cannot be written to, when it
  is linked to a development checkout, or when two listed games share one `AddOns` folder.
- When `AddOns` or `Interface` is a link, the Manager asks before turning it on: a game it does not list
  may use that folder too, and would play no voices.
- Only packs the Manager installed from the Voice Packs page's channel move. Community packs, packs
  another addon manager installed, and an older version installed from its zip stay in `AddOns`. The
  switch names those of the channel's packs that stayed; Install or Repair moves them.
- Use the Manager to update and remove these packs. Another addon manager does not know about
  `Sound/Spoken`: a pack it updates plays from `AddOns` again, and one it removes leaves its clips in
  `Sound/Spoken`.
- Clips a player moved there by hand (`docs/spoken/RECORDINGS-FOLDER.md`) are taken over when the
  switch is turned on. With it off, a pack's next update or repair moves them back into `AddOns`.
- Do not link a second game to this `AddOns` folder while the switch is on: that game finds no clips
  in its own `Sound` folder and stays silent. Turn the switch off first.

## Run it from source

You need Node 22 and npm. Work in this folder (`apps/manager/`):

    npm ci
    npm run dev          # the app, with live reload
    npm run dev:web      # only the window in a browser, with made-up data, for design work
                         # (add ?teams=1 to the address for teams' packs: German, Japanese, Polish)
    npm test             # unit tests
    npm run typecheck

## Build the installers

Each installer is built on its own system, because electron-builder cannot make a macOS app on
Windows or Linux:

    npm run dist:win     # on Windows: release/Spoken-Manager-Setup-<version>.exe
    npm run dist:mac     # on macOS: .dmg and .zip for x64 and arm64
    npm run dist:linux   # on Linux: .AppImage and .tar.gz

The files and the `latest*.yml` update feed files land in `release/`. Releases are built by GitHub
Actions (`.github/workflows/manager.yml`) when a tag like `manager/v0.1.0` is pushed.

## Where it keeps its data

The data folder holds the settings, the record of what was installed, the downloads and the log:

| System | Folder |
| --- | --- |
| Windows | `%APPDATA%\Spoken Manager` |
| macOS | `~/Library/Application Support/Spoken Manager` |
| Linux | `~/.config/Spoken Manager` |

The log is `logs/manager.log` in that folder, and the last older log is `manager.log.1`. The
manager also keeps a hidden `.spoken-manager` folder inside each game's `Interface/AddOns` folder
for working files and for the backup of what an update replaced, and one in `Sound/Spoken` while it
works on voice files kept there. It never writes to `WTF` or to any
addon it did not install. With Sharing on it reads one file there, below. `share.json` in the data
folder is Sharing's: the manager's random id and a fingerprint of each line already sent.

## Sharing

Spoken keeps every quest, gossip and book line it had no voice for in
`WTF/Account/<account>/SavedVariables/SpokenContributions.lua`. You can upload that file at
spoken.quest/contribute, or let the manager send it: the first time it starts it asks, and
Settings > Sharing changes the answer. It is off until you say yes.

With Sharing on, the manager reads that file of each account of each game (it never writes it)
when it starts and every five minutes after, and sends the lines it has not sent before. The game
writes the file when you log out or type `/reload`. What is sent: the collected lines as Spoken
wrote them (the text on screen, the quest or NPC, the game's version, the language and version of
your voice packs) and a random id the manager made for itself, which Settings can replace. Nothing
about your Battle.net account or your characters is in it. The site uses lines it does not have to
add them, and counts the ones it has but your pack could not play, to know what to voice next.

**Send What Spoken Collects** also sends BroadcastText IDs and text from the registered
games' `Cache/ADB/<language>/DBCache.bin` and session files. The manager parses those files
locally and uses the same anonymous sharing endpoint for both sources. The rows go with the
lines, after a logout, and are not counted in "Last sent". The site uses the
cache rows to link NPC greetings across languages. A greeting without a BroadcastText match
can still play when your voice pack has a recording for it.

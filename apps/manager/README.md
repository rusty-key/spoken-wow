# Spoken Manager

A small app for Windows, macOS and Linux that installs and updates the Spoken addon and its voice
packs for World of Warcraft: Forever, Classic Era and Anniversary. It finds your game, shows what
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

## Where it looks for the game

Windows: the registry, Battle.net's install list, the usual `Program Files` folders and every fixed
drive.

macOS: `/Applications/World of Warcraft`, `~/Applications/World of Warcraft` and the same two
places on every mounted volume.

Linux: the game runs under Wine, so it looks inside Wine prefixes: `$WINEPREFIX`, `~/.wine`,
`~/Games/*`, and the prefixes of Lutris, Bottles, Steam (Proton) and Heroic.

If your game is somewhere else, press "Add Game Folder" and choose it. You can choose the game
folder, one of its `_forever_`, `_classic_era_` or `_anniversary_` folders, or the
`Interface/AddOns` folder.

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

## Run it from source

You need Node 22, npm, and a stable Rust toolchain installed with `rustup`. The app's development
command and tests build the voice-pack scanner before running. Work in this folder (`apps/manager/`):

    npm ci
    npm run dev          # the app, with live reload
    npm run dev:web      # only the window in a browser, with made-up data, for design work
                         # (add ?teams=1 to the address for teams' packs: German, Japanese, Polish)
    npm test             # unit tests
    npm run typecheck

## Build the installers

Install the stable Rust toolchain with `rustup` for the voice-pack scanner. On macOS, add both
installer targets with `rustup target add aarch64-apple-darwin x86_64-apple-darwin`. Build on the
installer's own operating system:

    npm run dist:win     # on Windows: release/Spoken-Manager-Setup-<version>.exe
    npm run dist:mac     # on macOS: .dmg and .zip for x64 and arm64
    npm run dist:linux   # on Linux: .AppImage and .tar.gz

The files and the `latest*.yml` update feed files land in `release/`. Releases are built by GitHub
Actions (`.github/workflows/manager.yml`) when a tag like `manager/v0.1.0` is pushed.

To compare voice-pack update planning on Linux, run this from `apps/manager/` in a Git checkout
that includes the baseline commit. Pass one or more installed voice-pack folders. The benchmark
loads the original TypeScript scanner from Git history and uses a synthetic manifest
with 1% changed file hashes. It checks that both scanners return the same metadata and planner
output, then alternates 40 timed runs per scanner after five warm-ups. Output includes each sample,
median, and p95. Downloads and installer writes are outside the measurement.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-pack-scanner.mjs /path/to/AddOns/SpokenQuestsAudio*_esMX

To compare batch hashing for fresh installs and repairs, run the same command with
`benchmark-pack-hashing.mjs`. It hashes every file in each folder and checks that both planners
produce the same result.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-pack-hashing.mjs /path/to/AddOns/SpokenQuestsAudio*_esMX

To measure ZIP scanning and extraction, pass the baseline revision, a local ZIP, and its
allowed root folder names. The benchmark checks extracted SHA-256 hashes and times 20
alternating runs per implementation after three warm-ups.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-zip.mjs e5ec19332 /path/to/pack.zip SpokenReadablesAudio_esMX

To measure download writing and verification, pass the baseline revision and a local ZIP.
The benchmark serves it over loopback, checks the resulting hash, and compares fresh and
halfway-resumed downloads across the baseline, a larger Node read buffer, and Rust.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-download.mjs 1e152d399 /path/to/pack.zip

To compare installed-status refreshes, pass the baseline revision, a cached Manager `catalog.json`,
and one or more live `Interface/AddOns` folders. The benchmark reads the folders and checks that
both implementations return identical product statuses on 40 alternating runs per implementation.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-status.mjs 6d9581b33 "/path/to/catalog.json" "/path/to/Interface/AddOns"

The game discovery benchmark compares scans over known candidate roots. Pass one or more live
game roots or flavor folders. It includes a missing root and an incomplete install, checks
that both scans find the same games and metadata, and runs 40 alternating trials.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-games.mjs fad7b3e77 "/path/to/World of Warcraft"

The discovery benchmark times startup scans with Linux prefix and macOS volume fixtures, and
with the native registry and drives on Windows. It accepts an optional live Wine prefix.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-discovery.mjs 90b953aa1

The contributor ZIP benchmark creates archives from a live pack and compares entry names, bytes,
compression methods and timestamps. It writes only to a temporary directory and sends no uploads.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-publish-zip.mjs ba1971001 "/path/to/AddOns/SpokenReadablesAudio_esMX"

The blob cache benchmark checks a fresh cache and a half-populated cache with one corrupt file.
It compares the download plan and verifies the corrupt file is discarded.

    npm run build:native
    ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron build/benchmark-blob-cache.mjs ec3da1e18 "/path/to/AddOns/SpokenReadablesAudio_esMX"

## Where it keeps its data

The data folder holds the settings, the record of what was installed, the downloads and the log:

| System | Folder |
| --- | --- |
| Windows | `%APPDATA%\Spoken Manager` |
| macOS | `~/Library/Application Support/Spoken Manager` |
| Linux | `~/.config/Spoken Manager` |

The log is `logs/manager.log` in that folder, and the last older log is `manager.log.1`. The
manager also keeps a hidden `.spoken-manager` folder inside each game's `Interface/AddOns` folder
for working files and for the backup of what an update replaced. It never writes to `WTF` or to any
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

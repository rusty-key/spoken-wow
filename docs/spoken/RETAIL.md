# Retail: what is left

Spoken on Retail (Midnight) as it stands, and what remains after the first three PRs: the player
loading on Retail (#1478), content packs (#1532) and the testers' player fixes (#1533). Gathered from
the `retail` Discord channel (2026-12-01 to 04) and Metalgie's fork report "Spoken: Midnight: how it
differs from Spoken". Remove an item when it lands.

## The add-on

- **Not tried in game.** The four modules load on Retail as code, with only what content packs
  bring. Nobody has run them in a Retail client yet.
- **The download rows on the modules' settings pages** name Classic's packs, as does the "No usable
  voice packs" dialog, which opens on Retail only when an installed pack fails to load.
- **Classic's voice packs copied into Retail by hand.** `Spoken_Quests/DataModules.lua` turns
  `checkAddonVersion` off while it loads a pack. Check in game whether Retail then loads a pack whose
  .toc leaves it out: a quest that shares a Classic id would play Classic's recording.
- **The Zones tab's page is blank with no content pack.** It should say that one is needed.
- **Places has no fallback to English place by place,** so a pack or text pack with some places in the
  player's language hides those that are only in English (`docs/contributors/CONTENT-PACKS.md`).
- **What a content pack cannot bring yet:** area names in other languages, so an area is matched
  only on an English client; gossip text; and the lines NPCs say after a quest or in the world.
- **Other continents.** Zones off Kalimdor, the Eastern Kingdoms and Quel'Thalas are listed under
  Other Lands.
- **Retail fixes the fork has:**
  - Boss portraits: Retail's model scene takes the horizontal field of view, so models draw 1.25
    times too large (`Spoken/UI/TextView.lua` `SetCameraFieldOfView`).
  - Pause while the game's own voice acting plays: talking heads, cutscenes and movies.
  - The quest buttons sit under Retail's warband "Completed" mark (`AccountCompletedNotice`).
  - The map's Place Story side tab loses its picture: Retail's `SetChecked` sets the tab's atlas.
  - Dungeon, raid and delve entrances are the game's own pins on Retail, so Leatrix draws none
    and a click opens nothing.
  - Play and Open in Compendium in the Adventure Guide; a Delves tab; a Dungeons/Raids filter.
  - A quest chain the character did that the game reports as not done stays locked in the
    Quests tab.
  - The phased copies of a zone (Silvermoon 2443, Voidstorm 2479, Harandar 2480) take the zone's
    stories.
  - Speed packs do not bind their renamed module on Windows (`Spoken_Quests/DataModules.lua`).
    Check whether master has this too.
- **`$p` and `$t` in gossip and books** are not filled in before matching
  (`Spoken_Quests/Utils.lua` `FillPlayerTokens`). Our corpus has neither; Retail's has both. Confirm
  in game what each becomes (`$t` looks like `$T a : b;`) before filling them.
- **Book pages with tokens.** A readables pack finds a page with `$n` or `$c` only through the
  module's own corpus. A content pack's `readables` section now brings pages; check that its
  tokens are found.
- **One chat tag.** Content packs' "update Spoken" line has a tag of its own; once #1533 lands,
  it uses `Chat:Line` as Feedback's and the voice notice's do.
- **Other dots.** EllesmereUI's style draws the subtitle's "·" in its own font. Not reported, not
  checked.

## Ids

- **Retail book pages.** New books have no pageTextID, so Metalgie minted `n{uuid}` ids and
  SpeakStone made its own; 38 SpeakStone pages went silent, and one page under two ids breaks
  found and read. Proposal: the site is the one source of page ids. Import Metalgie's minted ids as
  the canonical `b:n{uuid}` and publish them, rather than matching pages by checksum in each pack.
- **Gossip names for outside converters.** `pipelines/quests/tts_cli/naming.py` defines
  `b{id}-{race}-{gender}-{flavor}` and `md5(text + race + gender)`. Publish it as the spec, so a
  converter is not written from a Discord message again.

## The site and Spoken Manager

- An API, per team, for reports and missing lines, and a way to mark them done (SpeakStone asks).
- Book reports for a page id the site does not know are refused.
- A Retail database: import Metalgie's Midnight text (quests, gossip, books, places, bosses) and
  SpeakStone's, then rely on contributions. Decide where Retail's own kinds go: delves, scenarios,
  PvP and housing quests.
- A Retail build of the platform, so the fork has somewhere to gather feedback.
- Spoken Manager: content packs. It installs Spoken on Retail and offers a Retail game only the voice
  packs whose entry names `retail` in `clients` (`apps/manager/README.md`, "Voice packs"). A
  community pack gets it from the game its author picks.

## Policy

- **Cloned voices.** SpeakStone keeps voices cloned from the game and will host its pack itself if
  spoken.quest will not list it. Decide whether the packs page lists, links or leaves out cloned
  packs; CurseForge's copyright claim is why Spoken moved away from them.
- **Unofficial builds.** The fork hands out "Spoken 3.13.2, updated", a different add-on under
  master's number, so its bug reports look like master's. Ask that fork builds carry a suffix or
  `X-Spoken-Fork`.

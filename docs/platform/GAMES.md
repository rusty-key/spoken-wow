# Games

Design, 2026-12-25. Steps 1 to 4 are built on the site; the rest is planned.

## Why

The site voices Classic: Era, Forever and TBC Anniversary, which share one set of quests. Retail
shares its ids but not its words. Quest 783, an NPC or a dungeon can exist in both with other text,
another race or other bosses, so a Retail text accepted as a correction would overwrite Classic's.

Retail is also a trial. It must not slow Classic down, and it must be possible to merge it in or to
drop it.

So the site gains a **game**, beside team and language: one site and one process, with each game's
text in tables of its own.

## The rules

- **A team belongs to one game** (`team.game`, migration 0173). It can change only while the team
  has no takes, recordings, text overrides or plain packs. One person still works in one team per
  language, so somebody voicing German for Classic cannot also join a Retail team for German.
- **Classic is the default.** An address that names no team is Classic's, and a Retail team is never
  a language's core team, even where it alone voices the language.
- **A Retail team joins a language that already has a Classic team.** The language's own pages are
  Classic's, so without one they would have nothing to show.
- **Each game's text has its own maintainers.** Retail's are in `retail.language_grant`, and the
  admins of its teams appoint them.
- **TBC is Classic.** It adds to Classic's content, so it needs no tables of its own.
- **A query says its game.** `lib/tables.ts` names a game's table (`tableOf(game, "quest_line")`).
  Nothing switches the connection's `search_path`: a query that forgot to say would read Classic
  without an error.

## What is separate and what is shared

| A set per game | One set, shared |
| --- | --- |
| quest lines and speakers, spawns, levels | users, sessions, grants |
| NPCs, bodies, sightings, names | teams, and their voices, lexicon, settings and text overrides |
| books, places, bosses | takes, recordings, the archive |
| broadcast text and gossip links | the generation queue |
| contributions and missing-audio counts | reports, releases and the limit on uploads per sender |

`GAME_TABLES` in `lib/tables.ts` is the full list of the first column. The second column needs no
copy, because its rows belong to a team and a team to a game.

Classic's tables stay in the `public` schema. Retail's go in a `retail` schema of the same database,
with the same shapes. Both draw row ids from the same sequences, so a merge never renumbers a
contribution. A migration that changes one game's table changes the other's too, and
`lib/tables.schema.test.ts` fails when it does not. Line ids keep the frozen formats in `AGENTS.md`.

## How a request knows its game

| Request | Game |
| --- | --- |
| `/{team}/{lang}/...` | the team's |
| an address with no team | Classic |
| an upload at `/contribute` | the client build in it (`gameOfBuild`), so one file can hold both games' lines |
| a game text cache at `/contribute` | the one its sender picks, since a cache holds no version |
| a report link from the addon | the pack's team, else `?game=retail`, which only Spoken on Retail sends |
| an action on a contribution or a report | the game of the acting team; a row of the other game answers 404 |
| the API | the game of the team its token acts as |

A report link with `?game=retail` shows the language's first Retail team's text and takes to anyone,
as an address with no team shows the core team's.

English read beside another language is read in that language's game: English's own readers may be in
the other one (`corpus(lang, game)`, `gameCatalogue(game, lang)`).

In the tables both games share, a row's game is its team's, and a row with no team is Classic's
(`teamGameSql`). So only Classic has ignores for every language or for a whole one; a Retail team's
ignores are its own.

There is no `/retail` prefix: a team's slug is unique, so it would repeat what the slug says and
could contradict it.

## Performance

Each worker holds a language's whole quests catalogue in memory and rebuilds it when its tables move.
Measured on a copy of production, with English grown six times to about 139,000 lines, a simplified
catalogue query took 1.3 to 1.6 s instead of 0.2 to 0.3 s, and sorting it 186 ms instead of 21 ms.

Separate tables keep Classic's catalogue and its rebuilds at today's size. One process still shares
its memory, so **before Retail's text is imported**:

- a catalogue nobody has read for an hour is dropped, and a worker keeps at most 16 of a kind
  (`lib/memo.ts`);
- the droplet moves to 8 GB and 4 vCPUs, by a resize of CPU and RAM only, since a larger disk cannot
  be undone.

## Steps

1. **Games in teams and code.** `team.game`, `tableOf`, and the quests catalogue reading by game.
   Every team is Classic's, so nothing changes on the site. `lib/tables.test.ts` fails on a
   file that names a game's table directly.
2. **Convert the rest**, section by section: quests and names, NPCs,
   readables, places and bosses, contributions, reports and releases. The pipelines' exports and
   imports take a game too.
3. **Retail's tables.** The `retail` schema, its grants, triggers and foreign keys, a check in CI
   that both games' tables have one shape, and the memory work above.
4. **Retail on the site.** Contributions go to the game of their build, reports take `?game=`, the
   team switch groups teams by game, a request for a team names its game, and text maintainers get
   a game. A Retail team never has plain packs, whose folders are Classic's.
5. **Retail's text**, imported from the packs of the people who made it, each line with its build.
6. **Retail's packs**, in a list of their own, so a Manager that does not read `clients` never
   offers one to a Classic player.

No team may become Retail's on production before step 4 is out.

## Later

**Merging.** The same line id with the same words becomes one line, marked as in both games. The same
id with other words becomes another wording (`:w{n}`), its takes move to the new id, and players
download those lines again. Until then a line both games have is voiced twice.

**Dropping.** Back up and drop the `retail` schema, then delete Retail's teams. Classic has nothing to
clean up.

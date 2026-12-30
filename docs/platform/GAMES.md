# Games

Design, 2026-12-25. Every step is built.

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
  admins of its teams appoint them. A grant of `text` is for the game of the page it is given on,
  an invite's for the game of the team it joins. Barks are Classic's, so only its maintainers edit
  them.
- **TBC is Classic.** It adds to Classic's content, so it needs no tables of its own.
- **Each game says its own player words**, what a recording says for `$N`, `$C` and `$R`: Classic's
  are in `language."playerWords"`, Retail's in `language."retailPlayerWords"` (migration 0187).
  Neither falls back to the other. A game with none says Spoken's own words, or refuses the line in a
  language Spoken has none for.
- **A speaker's voice is named from its own game's roster**: English's first team's for Classic, and
  the oldest English team's for Retail, whose races Classic's teams have no voices for. A Retail type
  that team has no voice for is named from the team accepting the line (`loadSpeakerRosters`).
- **A query says its game.** `lib/tables.ts` names a game's table (`tableOf(game, "quest_line")`).
  Nothing switches the connection's `search_path`: a query that forgot to say would read Classic
  without an error.

## What is separate and what is shared

| A set per game | One set, shared |
| --- | --- |
| quest lines and speakers, spawns, levels | users, sessions, grants |
| NPCs, bodies, sightings, names, and the types an NPC can be | teams, and their voices, lexicon, settings and text overrides |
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
   readables, places and bosses, contributions, reports and releases. What a release runs reads its
   team's game (*The pipelines*, below).
3. **Retail's tables.** The `retail` schema, its grants, triggers and foreign keys, a check in CI
   that both games' tables have one shape, and the memory work above.
4. **Retail on the site.** Contributions go to the game of their build, reports take `?game=`, the
   team switch groups teams by game, a request for a team names its game, and text maintainers get
   a game. A Retail team never has plain packs, whose folders are Classic's.
5. **Retail's text**, imported from the packs of the people who made it, each line with its build
   (*Importing Retail's text*, below).
6. **Retail's packs**, in a list of their own, so a Manager that does not read `clients` never
   offers one to a Classic player.

No team may become Retail's on production before step 4 is out.

## The pipelines

A release names its team in `SPOKEN_RELEASE_TEAM`, and every step reads the tables of that team's
game. A build that names no team is Classic's. `pipelines/lib/games.mjs` and
`pipelines/quests/tts_cli/games.py` name the tables, as `lib/tables.ts` does for the site, and
`pipelines/lib/games.test.mjs` fails when the three disagree.

The files a build reads from the repo are Classic's: `ignored.json`, the quest
sides, gossip aliases and Compendium corrections, the places' Lua and `Books.lua`. So a Retail
release:

- exports its ignore list to `build/quests/retail/<lang>/`, and reads its corpus from Retail's
  tables, which says `"game": "retail"` and so tells the build to use none of the above;
- reads its places from `retail.lore_line`;
- indexes every page it has in its readables pack, since `Books.lua` does not;
- leaves out only the lines its own team ignored;
- ships quests as Shared and Gossip, since nothing says which side a Retail quest is on.

The extractors, the `*-sync` targets, the locale and world-database importers and the exports the
addons ship are Classic's alone.

### Retail's packs

A Retail pack's `.toc` names Retail's clients, and `pipelines/lib/games.mjs` holds each game's
`## Interface` line (`tts_cli/games.py` for the quests; a test holds the two and the addons' own
`.toc` files to each other).

On the channel it is in `retailPacks`, a list of its own in `index-v2.json`, and says
`clients: ["retail"]`. Every Manager ignores a top-level key it does not know, while one from before
`clients` would offer a pack it finds in `packs` to a Classic player. Classic's packs stay in `packs`
and say nothing. `index.json` never lists a Retail pack.

The publisher refuses a Retail pack in a folder with no team slug, and a folder that would change its
game. Team packs go only to the Manager's channel, never to CurseForge or Wago, so no Retail game
version is sent there.

## Importing Retail's text

```sh
cd pipelines/quests
python cli-main.py import-corpus --game retail --build 12.0.7/65432 --corpus retail.json
```

`--build` is the client the text came from, `<version>/<build number>` as `GetBuildInfo` gives it.
It is kept per line, in `quest_line.clientBuild`. The file is JSON, gzipped if its name ends in `.gz`:

```json
{
  "game": "retail",
  "lines": [
    {
      "lineId": "q:783:accept",
      "source": "accept",
      "questId": 783,
      "questTitle": "The quest's title",
      "npcType": "creature",
      "npcId": 823,
      "npcName": "The speaker's name",
      "race": "human",
      "gender": "male",
      "flavor": null,
      "voice": "human-male-standard",
      "originalText": "The text as the game holds it, $N and all.",
      "text": "The text to speak, if it differs.",
      "build": "11.2.5/63906"
    }
  ],
  "npcs": [],
  "npcBodies": [],
  "spawns": {}
}
```

- A line is one NPC saying one text. A second NPC saying it is another line with the same `lineId`.
- `lineId` follows the frozen formats in `AGENTS.md`, and `:m` or `:f` at its end is the player's
  gender. The importer works out the file name and whether the line can be voiced.
- `npcType` is `creature`, `gameobject` or `item`.
- `flavor`, `text` and `build` are optional, and so are `questId` and `questTitle` where no quest is
  behind the line. A line's own `build` wins over `--build`.
- `npcs`, `npcBodies` and `spawns` are optional, in the shape of `corpus.json.gz`. Without `npcs`,
  each NPC is answered from its lines. Leave the key out rather than give an empty list, which
  takes back the answers of the last import.
- Every race and gender the lines name becomes a type, and each Retail team reads it in the voice its
  lines name, unless the team already reads it in another. The types are Retail's own (migration
  0188), so Classic's lists of them and its teams' voices stay as they were.

Make the team Retail's on the Teams page before the import. A team that becomes Retail's afterwards
has no voice for most lines until the same file is imported again.

The file holds all of Retail's quest text, not the changes. Import the next build's the same way: the
same words change nothing but their build, new words become a new version, and an edit made on the
site stands. A file that lacks a line an earlier one brought is refused, since the line would lose
its speakers; `--force` takes it.

Nothing crosses between games. Retail's import refuses a file that does not say
`"game": "retail"` and any line from a client below 10, and Classic's refuses a file that says it or
that holds a line from Retail's.

### Places, bosses and books

```sh
node pipelines/places/tools/import-retail.mjs retail-lore.json.gz      # places, instances, bosses
node pipelines/readables/tools/import-retail.mjs retail-books.json.gz
```

Each file says `"game": "retail"`, as the quests' does, and `DATABASE_URL` names the database.

- `places`: `kind` (`zone` or `subzone`), `mapID`, `key`, `name`, `full`, `source`.
- `instances`: `map`, `kind` (`dungeon` or `world`), `name`, `zone`, `storyMap`, `storyKey`, `position`.
- `bosses`: `id` (its encounter), `map`, `key`, `position`, `name`, `encounterIds`, `displayId`, `text`,
  `source`. One with no encounter has a null `id` and gets a negative one from its map and key.
- `entries` and `minted`: the pages the readables extract writes; `minted` holds those with no page id
  in the client's tables.

Import a later file the same way: the same words change nothing, new words become a new version, and
an edit made on the site stands. What a file leaves out stays as it is. A minted page is not folded into
a real one with the same words, as Classic's import does.

## Later

**Merging.** The same line id with the same words becomes one line, marked as in both games. The same
id with other words becomes another wording (`:w{n}`), its takes move to the new id, and players
download those lines again. Until then a line both games have is voiced twice.

**Dropping.** Back up and drop the `retail` schema and `language."retailPlayerWords"`, then delete Retail's
teams. Classic has nothing to clean up.

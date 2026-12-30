# AGENTS.md: quests

The root `AGENTS.md` applies. This file covers only the quests section. `docs/quests/README.md`
is the detailed reference: check it before inferring behaviour from code, and update it when
behaviour changes.

## What it is

- `pipelines/quests/` (`tts_cli/`, `cli-main.py`): the Python pipeline. It builds the corpus
  and the addon's data modules and packs. It makes no audio; the site does.
- `apps/web/` quests section: browsing the corpus, regeneration, triage, reports.
- `addons/Spoken_Quests/`: a module of Spoken that ships inside `Spoken-<v>.zip`. It reads
  quest dialogue and is the Quests tab of Azeroth's Compendium. Its commands are
  `/spokenquests`, `/spq` (`read`, `test`, `followup`, `chatter`, `diagnostics`, `options`) and `/spqread`.
  It is three parts of Spoken, each with its own source, switch and settings page: Quests, which
  reads a quest's text, Gossip, which reads the greeting a quest giver opens with
  (`QUEST_GREETING`) and the gossip page (`GOSSIP_SHOW`), and World Chatter, which voices what NPCs say
  out loud in the world (`Chatter.lua`, README "What NPCs say in the world"). `docs/gossip/AGENTS.md`
  is Gossip's guide.
- Sound packs `SpokenQuestsAudio{Alliance,Horde,Shared,Gossip}`, plus the `All` meta addon,
  which depends on those four and `spoken`. Every other language has the same four, each folder
  plus `_<lang>` (`LOCALE=xx`). Pack metadata,
  CurseForge and Wago ids live in `publishers/quests/audio-*.md` and are read by
  `scripts/lib/packs.mjs`.

## Commands

From `pipelines/quests/` with `.venv` active:

```sh
pip install -r requirements-dev.txt      # + requirements-extract.txt only for MySQL work
pytest                                   # or tests/test_build.py::test_name
python cli-main.py --help
```

From `apps/web/`, or `pnpm --filter @spoken/web <script>` at the root: `pnpm dev`,
`pnpm typecheck`, `pnpm test [file]`.

Web tests run against a real Postgres. `DATABASE_URL` comes from the environment, then the
root `.env`, then `apps/web/.env.local`. Migrate with `deploy/web/bin/migrate.sh "$PWD/apps/web"`
and seed with `python cli-main.py import-corpus`. Queue claiming is global, so files run side by
side only when the role may create databases: each worker then gets a clone. Without CREATEDB
the suite runs one file at a time.

## Packs and releases

- `make quests-full-release VERSION=…` is the end-to-end pack release: sync, pull live takes,
  build, upload. `package-audio` refuses to run until local data matches the droplet's
  (`check-synced`), and `make quests-sync` is destructive.
- `pipelines/quests/tts_cli/factions.py` owns the four-way split, using the race masks of the
  committed `Data/Compendium.lua`, then `corpus/factions.json` for quests the Compendium does not
  list. Every pack carries the full lookup tables except the gossip text and speaker lookups
  (`GOSSIP_LOOKUP_TABLES` in `tts_cli/build.py`), which ship only in a pack holding gossip audio
  (`carries_gossip`: Gossip and All), beside the audio they name.
- A pack ships one audio format, `ogg-q0-44k`; `store.py:audio_extension` refuses a store
  holding two.
- The meta addon must never carry a `DataModule-Version` key. If it does, the player counts it
  as an installed pack and stops offering the real ones.
- `scripts/quests/release.sh` uploads what is already in `dist/` and never builds. Its targets
  are `spoken` (the bundle, to `spoken`), the four packs and `audio-all`; `spoken-all` is
  accepted by name only. A failing target does not stop the rest.
- Packs list every client in `## Interface:` (`tts_cli/build.py`). Forever rejects an Interface
  it does not list, so a new client's number must be added there.

## Architecture

**The corpus is Postgres `quest_line`.** `corpus/corpus.json.gz` is a committed export of it
(`make quests-export-corpus`), written by nothing else: a new dump goes into the database
(`extract`), never into the file. Never hand-edit or merge-build it; change the database and
export. `import-corpus` only seeds an empty database (it refuses a filled one); never run it
against a live one. `--game retail` is another thing: Retail's text into Retail's tables, for each new
client build (`docs/platform/GAMES.md`). **Every build reads Postgres, never that file:** the packs,
`Compendium.lua`, `QuestText.lua` and the readables' `BookInfo.lua`, through `corpus_db.read_corpus`
(the readables by their own query). With no database they stop; never add a fallback to the file,
which lags the site and is only for seeding and tests. MySQL (vmangos) is touched only
by the rare extract and import targets.

**Filenames come from `tts_cli/naming.py` alone.** `apps/web/src/lib/audio.ts` mirrors its
subfolder rule. The addon finds a sound through a generated lookup table, so a filename that
is off by one character plays silence.

**An NPC has a type; a voice reads it.** Types (races, plus `gameobject`, `item` and
`creature`), their genders and flavors, and the voice each combination is read by live in the
`race`, `gender`, `flavor`, `voice` and `voice_assignment` tables (migration 0071), which an
admin edits at `/npcs` → Types. Types, genders and flavors are per game, Retail's in the `retail`
schema; an edit reaches every team of the game it is made in. `npc` is the only record of who an NPC is; `quest_line_speaker`
keeps the names its files were made under. Every voice that existed before is named
`race-gender-flavor`, and a voice name is frozen once it has takes. The `voice` table is the
whitelist that keeps a voice name safe as a path segment, and `voices.test.ts` fails on a corpus
voice it lacks.

**A job is a file, not a line.** Over a thousand files are shared by several NPCs, so
regenerating one changes every line that points at it. The queue is keyed on the file.

**The queue** lives in `apps/web/src/lib/generation/`. `leader.ts` elects one pm2 worker with
a Postgres advisory lock, and `queue.ts` is the only module that knows the column names. There
are three providers, ElevenLabs, fish.audio and VoiceStudio (`providers.ts`). `apps/web/src/lib/db.ts`
explains why `POOL_MAX` is 30.

**Reports never queue jobs.** `POST /api/reports` is the only unauthenticated write in the
app. A job spends credits, so a collaborator reads the report and queues the file by hand.

**Ignored lines** (`line_ignore`) are keyed on `lineId`, not on the file, because a dead line
can share a file with a live one. `make quests-export-ignores` writes `corpus/ignored.json`
for the English pack build. With `LOCALE` it writes `build/quests/<lang>/ignored.json`, which adds
that language's own ignores and which its pack build requires.

**Stage directions:** a capitalised `<…>` span is read by the narrator. A lowercase one is a
sound the NPC makes. ElevenLabs and fish.audio receive it as an audio tag; VoiceStudio receives
plain text and uses its request instructions field. `staleFiles` must apply the same transforms
in the same order, or every tagged take reads as outdated.

**Generation settings have two layers.** `voice/generation.json` and `voice/pronunciation.json`
are file defaults. The rows edited at `/voices` override them for the site. The lexicon exists
only in Postgres.

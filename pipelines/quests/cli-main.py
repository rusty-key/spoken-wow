"""Command line entry point for the voiceline production pipeline.

Audio is not made here: every take is cut by the site and archived there. What is left is
the corpus, and building a pack from audio/ once `make quests-sounds` has assembled it:

    init-db       download and import the vmangos dump      maintainer, rare
    extract       world DB -> Postgres                      maintainer, rare
    import-corpus corpus/corpus.json.gz -> Postgres         DANGEROUS: once, into an empty database
    import-npc-bodies  world DB -> Postgres npc_body         after init-db, or into production
    import-npc-types   world DB -> Postgres npc, creatures it lacks   after init-db, or into production
    export-barks  Postgres -> corpus/barks.json, the Gossip pack's barks   before a build
    import-barks  npc-sounds.json + transcripts -> Postgres npc_bark   when the game's clips change
    export-corpus Postgres -> corpus/corpus.json.gz         the committed file's only writer; no pack is built from it
    export-locale-text  Postgres -> one language's gossip text and names   before its Gossip pack
    export-giver-names  Postgres -> the addon's translated quest-giver names   after import-locale
    export-gossip-text  Postgres -> the addon's gossip text per client locale, and aliases
    export-chatter-lines  Postgres -> the addon's World Chatter lines
    export-followup-text  Postgres -> what NPCs say after a quest, per client locale
    build         Postgres + audio/ -> dist/<module>        per release
    install       dist/<module> -> WoW AddOns               per release
"""
import argparse
import json
import os

from tts_cli.build import (DEFAULT_ADDONS_DIR, DEFAULT_DIST_DIR,
                           DEFAULT_MODULE_NAME, build_module, install_module)
from tts_cli.compendium import read_existing
from tts_cli.corpus import DEFAULT_CORPUS_PATH, load_corpus
from tts_cli.factions import (DEFAULT_COMPENDIUM_PATH, DEFAULT_FACTIONS_PATH, PACKS, load_sides,
                              pack_stems, pack_title)
from tts_cli.games import DEFAULT_GAME, SCHEMAS
from tts_cli.gossip_text import DEFAULT_ALIASES_PATH, load_aliases
from tts_cli.ignores import BASE_LANG, DEFAULT_OVERRIDES_PATH, ignored_path, load_pack_ignored
from tts_cli.locale_text import load_locale_text
from tts_cli.quest_text import DEFAULT_QUEST_TEXT_PATH, worded_quests
from tts_cli.store import DEFAULT_STORE_DIR

# init-db and extract are imported inside their branches: they pull in
# pandas and PyMySQL, which a build does not need.

parser = argparse.ArgumentParser(description="Voiceline production pipeline for WoW dialog")
subparsers = parser.add_subparsers(dest="mode", help="Available modes")

subparsers.add_parser(
    "init-db",
    help="Download the vmangos dump and import it. Needed only before 'extract'.")
subparsers.add_parser(
    "extract",
    help="Query the world DB into Postgres; export-corpus then writes the file. Needs MySQL "
         "and DATABASE_URL.")
imp = subparsers.add_parser(
    "import-corpus",
    help="DANGEROUS. corpus.json.gz -> Postgres, once, to seed an empty database. Refuses a "
         "database that already holds the corpus.")
imp.add_argument("--corpus", default=None, help=f"default: {DEFAULT_CORPUS_PATH}; Retail has none")
imp.add_argument("--force", action="store_true",
                 help="Import into a filled database anyway, putting back the file's text and "
                      "speakers. Only to rebuild a database on purpose. For Retail, also take "
                      "a file that lacks lines an earlier one had.")
imp.add_argument("--game", default=DEFAULT_GAME, choices=SCHEMAS,
                 help="Whose text the file holds and whose tables it goes in. Retail's may be "
                      "imported again for each new build (docs/platform/GAMES.md).")
imp.add_argument("--build", default=None,
                 help="Retail only: the client build the text came from, e.g. 12.0.7/65432")
loc = subparsers.add_parser(
    "import-locale",
    help="The world DB's *_locN text for one language -> Postgres. Needs MySQL and DATABASE_URL.")
loc.add_argument("--lang", required=True, help="e.g. deDE; one the dump carries columns for")
subparsers.add_parser(
    "import-npc-bodies",
    help="The world DB's creatures drawn as two or more bodies -> Postgres npc_body, splitting each NPC "
         "by body. Needs MySQL and DATABASE_URL.")
subparsers.add_parser(
    "import-npc-types",
    help="Every one-body world DB creature the npc table lacks -> npc, its type from its "
         "displays. Needs MySQL and DATABASE_URL.")
brk = subparsers.add_parser(
    "import-barks",
    help="The game's NPC voice sets and our text for their clips -> Postgres npc_bark_set and "
         "npc_bark. Needs DATABASE_URL.")
brk.add_argument("--sounds", default="voice/npc-sounds.json")
brk.add_argument("--transcripts", required=True,
                 help="the clips' text by file id, made locally from the game's audio")
xbk = subparsers.add_parser(
    "export-barks",
    help="npc_bark, npc_bark_set and npc -> corpus/barks.json. Needs DATABASE_URL.")
xbk.add_argument("--path", default=None)
xbk.add_argument("--check", action="store_true", help="fail if the file differs from the database")
ign = subparsers.add_parser(
    "export-ignores",
    help="line_ignore -> one language's ignore list, which its build reads.")
ign.add_argument("--lang", default=BASE_LANG)
ign.add_argument("--ignored", default=None, help="default: corpus/ignored.json, or build/quests/<lang>/ignored.json")
ign.add_argument("--check", action="store_true",
                 help="Compare instead of writing; exits 1 if they differ.")

exp = subparsers.add_parser(
    "export-corpus",
    help="Postgres -> corpus.json.gz. The committed file is an export of the table.")
exp.add_argument("--corpus", default=DEFAULT_CORPUS_PATH)
exp.add_argument("--check", action="store_true",
                 help="Compare instead of writing; exits 1 if they differ.")

lxt = subparsers.add_parser(
    "export-locale-text",
    help="One language's gossip text as its client shows it, and its names -> a file build --locale-text reads.")
lxt.add_argument("--lang", required=True, help="e.g. esMX")
lxt.add_argument("--out", required=True, help="e.g. build/quests/esMX/locale-text.json.gz")

gvn = subparsers.add_parser(
    "export-giver-names",
    help="Every other language's quest-giver names -> the addon's Locale/Names/<lang>.lua.")
gvn.add_argument("--out-dir", required=True, help="e.g. ../../addons/Spoken_Quests/Locale/Names")

gst = subparsers.add_parser(
    "export-gossip-text",
    help="Every client locale's gossip text and the moments' aliases -> the addon's Gossip/.")
gst.add_argument("--out-dir", required=True, help="e.g. ../../addons/Spoken_Quests/Gossip")
gst.add_argument("--aliases", default=DEFAULT_ALIASES_PATH,
                 help="Where the pack build reads the aliases from")

chl = subparsers.add_parser(
    "export-chatter-lines",
    help="What NPCs say in the world (source chatter) -> the addon's ChatterLines.lua.")
chl.add_argument("--out", default=None, help="default: addons/Spoken_Quests/ChatterLines.lua")

fut = subparsers.add_parser(
    "export-followup-text",
    help="What NPCs say in chat after a quest, in every client locale -> the addon's FollowupText.lua.")
fut.add_argument("--out", default=None, help="default: addons/Spoken_Quests/FollowupText.lua")

bld = subparsers.add_parser(
    "build",
    help="Assemble the addon data module from Postgres and audio/ (make quests-sounds). Needs "
         "DATABASE_URL.")
bld.add_argument("--store", default=DEFAULT_STORE_DIR)
bld.add_argument("--corpus", default=None, help="a corpus file to build instead, for tests; never a release's")
bld.add_argument("--dist", default=DEFAULT_DIST_DIR)
bld.add_argument("--module", default=DEFAULT_MODULE_NAME)
bld.add_argument("--version", default="1.0.1")
bld.add_argument("--ignored", default=None, help="default: --language's export-ignores list")
bld.add_argument("--barks", default=None,
                 help="corpus/barks.json (make quests-export-barks); the Gossip pack's bark tables")
bld.add_argument("--overrides", default=DEFAULT_OVERRIDES_PATH,
                 help="the Compendium's hand corrections: a quest they remove ships no audio")
bld.add_argument("--pack", default="all", choices=PACKS,
                 help="which slice of the audio to ship (default: all)")
bld.add_argument("--factions", default=DEFAULT_FACTIONS_PATH)
bld.add_argument("--aliases", default=DEFAULT_ALIASES_PATH)
bld.add_argument("--module-title", default=None,
                 help="TOC title; defaults to one naming the pack")
bld.add_argument("--language", default=None,
                 help="The language the pack speaks, e.g. esMX. Omitted means English, and "
                      "leaves the TOC as every English pack has it.")
bld.add_argument("--icon-language", default=None,
                 help="The badge the pack wears, --language's unless given: enUS for a team's "
                      "pack in a language with no badge drawn.")
bld.add_argument("--toc-extra", action="append", default=[], metavar="KEY=VALUE",
                 help="A TOC line to add, repeatable: a team's pack names its team (X-Spoken-Team) "
                      "and a language Spoken does not build in its names.")
bld.add_argument("--author", default=None,
                 help="The TOC's Author line: a voice actor team's pack credits its actors.")
bld.add_argument("--compendium", default=DEFAULT_COMPENDIUM_PATH,
                 help="the addon's Data/Compendium.lua: the pack carries the quests it lacks as content")
bld.add_argument("--quest-text", default=DEFAULT_QUEST_TEXT_PATH,
                 help="the addon's Data/QuestText.lua: the pack carries the words it lacks as content")
bld.add_argument("--locale-text", default=None,
                 help="A file export-locale-text wrote for --language; adds that language's "
                      "gossip and name tables, loaded only on a client in it. Gossip pack only.")

ins = subparsers.add_parser(
    "install", help="Copy the built module into a WoW AddOns folder.")
ins.add_argument("--addons", default=DEFAULT_ADDONS_DIR)
ins.add_argument("--dist", default=DEFAULT_DIST_DIR)
ins.add_argument("--module", default=DEFAULT_MODULE_NAME)
ins.add_argument("--force", action="store_true",
                 help="Replace an existing install, moving it aside first")

args = parser.parse_args()
# The team a release builds for: its game's tables are the ones the exports read.
release_team = os.environ.get("SPOKEN_RELEASE_TEAM") or None

if args.mode == "init-db":
    from tts_cli.init_db import (download_and_extract_latest_db_dump,
                                 import_sql_files_to_database)
    download_and_extract_latest_db_dump()
    import_sql_files_to_database()
    print("Database initialized successfully.")

elif args.mode == "extract":
    from tts_cli.corpus import extract
    from tts_cli.corpus_db import import_corpus_data
    corpus = extract()
    print(f"Extracted {corpus['lineCount']} lines and spawns for {len(corpus['spawns'])} NPCs")
    import_corpus_data(corpus)
    print("Now write the committed file from the database: make quests-export-corpus")

elif args.mode == "import-corpus":
    from tts_cli.corpus_db import DatabaseNotEmpty, LinesMissing, import_corpus, import_retail
    from tts_cli.retail_corpus import WrongGame
    try:
        if args.game == DEFAULT_GAME:
            if args.build:
                raise SystemExit("--build is for --game retail")
            import_corpus(args.corpus or DEFAULT_CORPUS_PATH, force=args.force)
        elif not args.corpus or not args.build:
            raise SystemExit(f"--game {args.game} needs --corpus and --build")
        else:
            import_retail(args.corpus, args.build, force=args.force)
    except (DatabaseNotEmpty, LinesMissing, WrongGame, ValueError) as refused:
        raise SystemExit(f"refused: {refused}")

elif args.mode == "import-locale":
    # Imported here, the way import-corpus is: it needs PyMySQL, pandas and psycopg2, none
    # of which the everyday path installs.
    from tts_cli.locale_import import extract_and_import
    counts = extract_and_import(args.lang)
    for what, n in sorted(counts.items()):
        print(f"  {what:<32} {n:>6}")

elif args.mode == "import-npc-bodies":
    from tts_cli.corpus_db import import_npc_bodies
    from tts_cli.sql_queries import query_creature_displays
    import_npc_bodies(query_creature_displays())

elif args.mode == "import-npc-types":
    from tts_cli.corpus_db import import_npc_types
    from tts_cli.creature_sets import creature_sets, forever_display_sounds
    from tts_cli.sql_queries import query_creature_display_ids, query_creature_displays
    import_npc_types(query_creature_displays(),
                     creature_sets(query_creature_display_ids(), forever_display_sounds()))

elif args.mode == "import-barks":
    from tts_cli.corpus_db import import_barks
    import_barks(args.sounds, args.transcripts)

elif args.mode == "export-barks":
    from tts_cli.corpus_db import DEFAULT_BARKS_PATH, export_barks
    if not export_barks(args.path or DEFAULT_BARKS_PATH, check=args.check) and args.check:
        raise SystemExit(1)

elif args.mode == "export-ignores":
    from tts_cli.corpus_db import export_ignores
    path = args.ignored or ignored_path(args.lang)
    if not export_ignores(path, args.lang, release_team, check=args.check) and args.check:
        raise SystemExit(1)

elif args.mode == "export-corpus":
    from tts_cli.corpus_db import export_corpus
    same = export_corpus(args.corpus, check=args.check, team=release_team)
    if args.check and not same:
        raise SystemExit(1)

elif args.mode == "export-locale-text":
    from tts_cli.corpus_db import export_locale_text
    export_locale_text(args.lang, args.out, team=release_team)

elif args.mode == "export-giver-names":
    from tts_cli.corpus_db import export_giver_names
    export_giver_names(args.out_dir)

elif args.mode == "export-gossip-text":
    from tts_cli.corpus_db import export_gossip_text
    export_gossip_text(args.out_dir, args.aliases)

elif args.mode == "export-chatter-lines":
    from tts_cli.chatter_lines import DEFAULT_OUT, export_chatter_lines
    from tts_cli.corpus_db import read_corpus
    lines, speakers = export_chatter_lines(read_corpus(), args.out or DEFAULT_OUT)
    print(f"wrote {lines} lines across {speakers} speakers")

elif args.mode == "export-followup-text":
    from tts_cli.corpus_db import export_followup_text
    from tts_cli.followup_text import DEFAULT_OUT
    export_followup_text(args.out or DEFAULT_OUT)

elif args.mode == "build":
    language = args.language or BASE_LANG
    ignored = args.ignored or ignored_path(language)
    # English's list is committed, but another language's is written only by its export: with
    # none, the build would leave out nothing at all, not even the lines ignored everywhere.
    if not args.ignored and language != BASE_LANG and not os.path.isfile(ignored):
        raise SystemExit(f"no {args.language} ignore list at {ignored} -- run: "
                         f"cli-main.py export-ignores --lang {args.language}")
    def toc_extra(pair):
        key, sep, value = pair.partition("=")
        if not sep or not key.startswith("X-") or "\n" in value:
            raise SystemExit(f"--toc-extra is X-KEY=VALUE on one line, not '{pair}'")
        return key, value

    locale_text, locale_names = None, []
    if args.locale_text:
        # The client-locale tables ship once per language, in the pack that holds its gossip -
        # its Gossip pack, or its All pack when it ships as one: a faction pack carrying them
        # too would be the same megabytes three more times.
        if args.pack not in ("gossip", "all"):
            raise SystemExit(f"--locale-text is for the gossip or all pack, not '{args.pack}'")
        lang, locale_text, locale_names = load_locale_text(args.locale_text)
        if lang != args.language:
            raise SystemExit(f"{args.locale_text} holds {lang} text, not --language "
                             f"{args.language}'s")
        if not locale_text:
            print(f"warning: no {lang} gossip lines with client text; on a {lang} client "
                  "gossip will be matched against the English text")
    from tts_cli.store import stored_files
    from tts_cli.voice_files import stored_stems, with_voice_files
    # Each NPC in its own voice's file, wherever the store has that file's audio.
    if args.corpus:
        corpus = load_corpus(args.corpus)
    else:
        from tts_cli.corpus_db import read_corpus
        corpus = read_corpus(release_team, language)
    classic = corpus.get("game", DEFAULT_GAME) == DEFAULT_GAME
    if not classic and not args.ignored:
        raise SystemExit(f'a {corpus["game"]} corpus needs --ignored: {ignored} is Classic\'s')
    # The aliases, the sides and the hand corrections are committed for Classic's quests, and
    # Retail's have the same ids.
    aliases = load_aliases(args.aliases) if classic else {}
    sides = load_sides(args.factions) if classic else {}
    corpus = with_voice_files(corpus, stored_stems(stored_files(args.store)), aliases)
    # None for the whole store rather than the 'all' stem set, so a store file the corpus
    # cannot address still ships in the complete pack the way it always has.
    include = None if args.pack == "all" else \
        pack_stems(corpus, sides, args.pack, aliases)
    # Barks are NPCs talking, as gossip is, and belong to no quest's side.
    if args.pack == "gossip":
        include |= {stem for stem in stored_stems(stored_files(args.store)) if stem.split("/", 1)[0].startswith("barks")}
    barks = None
    if args.barks:
        with open(args.barks, encoding="utf-8") as f:
            barks = json.load(f)
    report = build_module(corpus, args.store, args.dist,
                          args.module, args.version, progress=True,
                          ignored=load_pack_ignored(corpus, ignored, args.overrides if classic else ""),
                          include=include,
                          title=args.module_title or pack_title(args.pack),
                          language=args.language, locale_text=locale_text,
                          icon_language=args.icon_language,
                          toc_extra=[toc_extra(pair) for pair in args.toc_extra],
                          locale_names=locale_names, author=args.author, barks=barks,
                          # The addon's Compendium is Classic's: a Retail pack's quests are no gap in it.
                          listed=set(read_existing(args.compendium)[0]) if classic else None,
                          worded=worded_quests(args.quest_text) if classic else None)
    print(f"\nbuilt {report['moduleDir']}")
    print(f"  audio files {report['audioFiles']} ({report['audioFormat']}, pack: {args.pack})")
    for name, rows in sorted(report["tableRows"].items()):
        print(f"  {name:<32} {rows:>6} entries")

elif args.mode == "install":
    import os as _os
    report = install_module(_os.path.join(args.dist, args.module), args.addons, args.force)
    print(f"installed {report['target']}")
    if report["replaced"]:
        print(f"previous install moved to {report['replaced']}")

else:
    parser.print_help()

"""Retail's text goes into Retail's tables alone, and only it does (tts_cli/retail_corpus.py,
corpus_db.import_retail, docs/platform/GAMES.md)."""
import gzip
import json
import os
import subprocess
import sys

import pytest

from tts_cli import corpus_db
from tts_cli.corpus import SCHEMA_VERSION, load_corpus, write_corpus
from tts_cli.ignores import DEFAULT_IGNORED_PATH
from tts_cli.retail_corpus import (WrongGame, is_retail_build, load_retail, refuse_retail,
                                   retail_corpus)

FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "retail-corpus.json")
BUILD = "12.0.7/65432"
ACCEPT = "q:783:accept"


def document(**changes):
    with open(FIXTURE, encoding="utf-8") as f:
        return {**json.load(f), **changes}


def one_line(**changes):
    return document(lines=[{**document()["lines"][0], **changes}])


def written(tmp_path, doc):
    path = str(tmp_path / "retail.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(doc, f)
    return path


def test_retail_is_ten_and_up():
    assert is_retail_build(BUILD) and is_retail_build("10.0.0/1")
    for build in ("1.15.8/63829", "2.5.5/1", "12.0.7", "?", "", None, 12):
        assert not is_retail_build(build)


def test_a_line_is_completed_from_its_id():
    accept, complete, gossip = load_retail(FIXTURE, BUILD)["lines"]
    assert (accept["fileName"], accept["playerGender"]) == ("783-accept", None)
    assert (complete["fileName"], complete["playerGender"]) == ("f-783-complete", "f")
    assert gossip["fileName"] == "0123456789abcdef0123456789abcdef"
    # A player token is said, not read aloud as "$N", so the line can be voiced.
    assert accept["generatable"] and accept["text"] == accept["originalText"]
    assert [line["clientBuild"] for line in (accept, complete, gossip)] == [BUILD, "11.2.5/63906", BUILD]


def test_a_gzipped_file_reads_the_same(tmp_path):
    path = str(tmp_path / "retail.json.gz")
    with gzip.open(path, "wt", encoding="utf-8") as f:
        json.dump(document(), f)
    assert load_retail(path, BUILD)["lines"] == load_retail(FIXTURE, BUILD)["lines"]


@pytest.mark.parametrize("build", [None, "", "12.0.7", "1.15.8/63829"])
def test_an_import_without_a_retail_build_is_refused(build):
    with pytest.raises(WrongGame):
        retail_corpus(document(), build)


def test_a_file_that_does_not_say_retail_is_refused():
    for game in (None, "classic"):
        with pytest.raises(WrongGame):
            retail_corpus(document(game=game), BUILD)


def test_a_retail_file_holding_a_classic_line_is_refused():
    with pytest.raises(WrongGame, match="1.15.8/63829"):
        retail_corpus(one_line(build="1.15.8/63829"), BUILD)


@pytest.mark.parametrize("changes", [
    {"lineId": "q:783"}, {"lineId": "q:0783:accept"}, {"lineId": "x:1:accept"},
    {"questId": 784}, {"source": "complete"}, {"source": "gossip"},
    {"lineId": "f:12:human-male", "source": "gossip"},
    {"fileName": "783-accept-w1"}, {"voice": ""}, {"npcId": None}, {"originalText": ""},
])
def test_a_line_its_id_does_not_describe_is_refused(changes):
    with pytest.raises(ValueError):
        retail_corpus(one_line(**changes), BUILD)


def test_classics_import_refuses_retails_file(tmp_path):
    path = str(tmp_path / "corpus.json.gz")
    write_corpus(path, document())
    with pytest.raises(WrongGame, match="--game retail"):
        # Forced, as a rebuild of a filled database is: the file is still the wrong one.
        corpus_db.import_corpus(path, force=True)


def test_classics_import_refuses_retails_text_in_a_file_that_does_not_say():
    refuse_retail({"lines": [{"lineId": ACCEPT}, {"lineId": ACCEPT, "build": "1.15.8/63829"}]})
    with pytest.raises(WrongGame):
        refuse_retail({"lines": [{"lineId": ACCEPT, "build": BUILD}]})


def cli(*args):
    # No database: a refusal must come before anything is written.
    env = {k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "SPOKEN_RELEASE_TEAM")}
    return subprocess.run([sys.executable, "cli-main.py", *args], capture_output=True, text=True,
                          env=env, cwd=os.path.join(os.path.dirname(__file__), ".."))


def test_the_command_asks_for_retails_file_and_build():
    for args in ([], ["--corpus", FIXTURE], ["--build", BUILD]):
        run = cli("import-corpus", "--game", "retail", *args)
        assert run.returncode != 0 and "needs --corpus and --build" in run.stderr
    assert "for --game retail" in cli("import-corpus", "--build", BUILD).stderr


def test_a_retail_build_needs_its_own_ignore_list(tmp_path):
    path = str(tmp_path / "corpus.json.gz")
    write_corpus(path, {"game": "retail", "lines": [], "spawns": {}})
    run = cli("build", "--corpus", path, "--dist", str(tmp_path))
    assert run.returncode != 0 and DEFAULT_IGNORED_PATH in run.stderr


class Uncommitted:
    """A connection whose commits are not: the import runs whole, and the test rolls it back."""

    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        # "on commit drop" never comes, and a second import makes them again.
        with self.conn.cursor() as cur:
            cur.execute("drop table if exists pg_temp.npc_import, pg_temp.npc_body_import")
        return self

    def __exit__(self, *_error):
        return False

    def cursor(self):
        return self.conn.cursor()

    def close(self):
        pass


@pytest.fixture
def cur(monkeypatch):
    url = os.environ.get("DATABASE_URL")
    if not url:
        pytest.skip("needs DATABASE_URL and the web migrations")
    psycopg2 = pytest.importorskip("psycopg2")
    try:
        conn = psycopg2.connect(url)
    except psycopg2.OperationalError:
        pytest.skip("needs a reachable DATABASE_URL")
    try:
        with conn.cursor() as cur:
            cur.execute("""select 1 from information_schema.columns
                            where table_schema = 'retail' and column_name = 'clientBuild'""")
            if cur.fetchone() is None:
                pytest.skip("needs the web migrations")
            for table in ("quest_line_speaker", "quest_line", "npc"):
                cur.execute(f'delete from "retail"."{table}"')
            monkeypatch.setattr(corpus_db, "connect", lambda: Uncommitted(conn))
            yield cur
    finally:
        conn.rollback()
        conn.close()


def rows(cur, sql, *params):
    cur.execute(sql, params)
    return cur.fetchall()


def lines(cur, line_id=ACCEPT):
    return rows(cur, """select "version", "isCurrent", "origin", "originalText", "clientBuild"
                          from "retail"."quest_line" where "lineId" = %s order by "version" """, line_id)


def classic(cur):
    """Everything an import could have written to Classic by mistake."""
    return [rows(cur, f"""select count(*), coalesce(sum(hashtext(t::text)::bigint), 0) from "public"."{table}" t""")
            for table in ("quest_line", "quest_line_speaker", "quest_spawn", "npc", "npc_body",
                          "entity_name", "quest_corpus_meta")]


def retail_team(cur):
    cur.execute("""insert into "team" ("slug", "name", "game") values ('test-retail-import', 'Test', 'retail')
                   returning "id" """)
    return str(cur.fetchone()[0])


def test_retails_text_lands_in_retails_tables_with_its_build(cur):
    # The same id in both games, which is what makes a mix-up silent.
    cur.execute("""insert into "public"."quest_line"
                     ("lineId", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
                   select %s, 1, true, 'extracted', 'accept', 783, '783-accept', 'Classic.', 'Classic.'
                    where not exists (select 1 from "public"."quest_line" where "lineId" = %s)""",
                (ACCEPT, ACCEPT))
    before = classic(cur)
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    assert classic(cur) == before
    assert lines(cur) == [(1, True, "extracted", "These words were made up for a test, $N.", BUILD)]
    assert lines(cur, "q:783:complete:f")[0][4] == "11.2.5/63906"
    # The file names no NPCs, so the speakers answer for them.
    assert rows(cur, """select "npcId", "race", "provenance" from "retail"."npc" order by 1""") == [
        (197, "human", "client"), (823, "human", "client")]


def test_importing_the_same_file_again_changes_nothing_but_the_build(cur):
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    corpus_db.import_retail(FIXTURE, "12.1.0/66000", verbose=False)
    assert [(version, build) for version, *_, build in lines(cur)] == [(1, "12.1.0/66000")]
    assert rows(cur, """select count(*) from "retail"."quest_line_speaker" """) == [(3,)]


def test_new_words_become_a_new_version(cur, tmp_path):
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    doc = document()
    doc["lines"][0]["originalText"] = "Other words."
    corpus_db.import_retail(written(tmp_path, doc), "12.1.0/66000", verbose=False)
    assert [(v, live, build) for v, live, _, _, build in lines(cur)] == [
        (1, False, BUILD), (2, True, "12.1.0/66000")]


def test_an_edit_stands_and_the_games_words_are_kept_under_it_once(cur):
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    cur.execute("""update "retail"."quest_line" set "origin" = 'edited', "text" = 'Edited.',
                          "originalText" = 'Edited.' where "lineId" = %s""", (ACCEPT,))
    for _ in range(3):
        corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    assert [(v, live, origin) for v, live, origin, *_ in lines(cur)] == [
        (1, True, "edited"), (2, False, "extracted")]


def test_a_file_lacking_lines_an_earlier_one_brought_is_refused(cur, tmp_path):
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    part = written(tmp_path, one_line())
    with pytest.raises(corpus_db.LinesMissing, match="2 lines"):
        corpus_db.import_retail(part, BUILD, verbose=False)
    corpus_db.import_retail(part, BUILD, verbose=False, force=True)
    assert rows(cur, """select "lineId" from "retail"."quest_line_speaker" """) == [(ACCEPT,)]


def test_a_race_only_retail_has_is_voiced_by_retails_teams_alone(cur):
    team = retail_team(cur)
    npc = {"race": "testrace", "gender": "male", "flavor": None, "voice": "testrace-male",
           "npcType": "creature", "npcId": 1}
    corpus_db._import_types(cur, [npc], corpus_db.Tables("retail"))
    assert rows(cur, """select "teamId"::text from "voice_assignment" where "race" = 'testrace'""") == [(team,)]
    assert rows(cur, """select "key" from "retail"."race" where "key" = 'testrace'""") == [("testrace",)]
    assert rows(cur, """select "key" from "race" where "key" = 'testrace'""") == []


def voice_for(cur, team, race, gender):
    cur.execute("""select set_config('spoken.team', %s, true)""", (team,))
    [(voice,)] = rows(cur, """select voice_for(%s, %s, null)""", race, gender)
    cur.execute("""select set_config('spoken.team', '', true)""")
    return voice


def test_every_type_the_lines_name_is_voiced_by_retails_teams_alone(cur, tmp_path):
    team = retail_team(cur)
    cur.execute("""insert into "team" ("slug", "name") values ('test-classic-import', 'Test') returning "id" """)
    classics = str(cur.fetchone()[0])
    # As a Retail team starts: from a roster that reads a human by flavor only.
    cur.execute("""insert into "voice" ("teamId", "name", "race", "gender")
                   values (%s, 'human-male-guard', 'human', 'male')""", (team,))
    cur.execute("""insert into "retail"."flavor" values ('human', 'male', 'guard') on conflict do nothing""")
    cur.execute("""insert into "voice_assignment" ("teamId", "race", "gender", "flavor", "voice")
                   values (%s, 'human', 'male', 'guard', 'human-male-guard')""", (team,))
    cur.execute("""insert into "retail"."race" ("key") values ('testgenderless')""")
    doc = document()
    doc["lines"][1].update(race="testrace", gender="female", voice="testrace-female")
    doc["lines"][2].update(race="testgenderless", gender="male", voice="testgenderless-male", npcId=5)
    path = written(tmp_path, doc)
    types = """select "race", "gender", "flavor" from {0}"flavor" union all
               select "race", "gender", null from {0}"gender" union all
               select "key", null, null from {0}"race" order by 1, 2, 3"""
    classics_types = rows(cur, types.format(""))
    corpus_db.import_retail(path, BUILD, verbose=False)
    corpus_db.import_retail(path, BUILD, verbose=False)
    assert rows(cur, types.format("")) == classics_types
    asked = [("human", "male"), ("testrace", "female"), ("testgenderless", "male")]
    assert [voice_for(cur, team, *each) for each in asked] == [
        "human-male-standard", "testrace-female", "testgenderless-male"]
    assert [voice_for(cur, classics, *each) for each in asked] == [None, None, None]
    assert rows(cur, """select "race", "gender" from "retail"."gender" where "race" like 'test%%'""") == [
        ("testrace", "female")]


def test_a_team_that_became_retails_after_an_import_is_given_its_voices_by_the_next(cur):
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    team = retail_team(cur)
    assert voice_for(cur, team, "human", "male") is None
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    assert voice_for(cur, team, "human", "male") == "human-male-standard"


def names(cur, kind, entity):
    return rows(cur, """select "name", "version", "isCurrent", "origin" from "retail"."entity_name"
                         where "kind" = %s and "entityId" = %s and "lang" = 'enUS' order by "version" """,
                kind, entity)


def test_quests_and_npcs_are_named_without_a_lock_each(cur, tmp_path):
    # Every one is held until the commit, and Retail names more than Postgres can hold.
    cur.execute("""delete from "retail"."entity_name" """)
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    assert rows(cur, """select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()""") == [(0,)]
    assert names(cur, "quest", "783") == [("A Made-Up Errand", 1, True, "extracted")]
    assert names(cur, "creature", "823") == [("Deputy Placeholder", 1, True, "extracted")]

    doc = document()
    for line in doc["lines"]:
        line["npcName"] += " II"
        if "questTitle" in line:
            line["questTitle"] = "Another Errand"
    cur.execute("""update "retail"."entity_name" set "name" = 'Edited', "origin" = 'edited'
                    where "kind" = 'creature' and "entityId" = '197'""")
    corpus_db.import_retail(written(tmp_path, doc), BUILD, verbose=False)
    assert names(cur, "quest", "783") == [
        ("A Made-Up Errand", 1, False, "extracted"), ("Another Errand", 2, True, "extracted")]
    assert names(cur, "creature", "823")[1:] == [("Deputy Placeholder II", 2, True, "extracted")]
    assert names(cur, "creature", "197") == [("Edited", 1, True, "edited")]


def test_a_retail_teams_corpus_holds_retails_lines_alone_and_says_so(cur, tmp_path):
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    path = str(tmp_path / "corpus.json.gz")
    corpus_db.export_corpus(path, verbose=False, team=retail_team(cur))
    corpus = load_corpus(path)
    assert (corpus["game"], corpus["schemaVersion"]) == ("retail", SCHEMA_VERSION)
    assert [line["originalText"] for line in corpus["lines"]] == [
        line["originalText"] for line in document()["lines"]]


def test_another_games_corpus_is_never_written_over_classics(cur):
    corpus_db.import_retail(FIXTURE, BUILD, verbose=False)
    with pytest.raises(SystemExit, match="Classic's"):
        corpus_db.export_corpus("corpus/corpus.json.gz", verbose=False, team=retail_team(cur))


def test_a_retail_teams_pack_leaves_out_only_what_the_team_ignored(cur):
    team = retail_team(cur)
    cur.execute("""insert into "line_ignore" ("lineId", "lang", "teamId", "reason")
                   values ('q:987654321:accept', null, null, 'Classic''s'),
                          ('q:987654323:accept', 'enUS', null, 'Classic''s, in English'),
                          ('q:987654322:accept', 'enUS', %s, 'theirs')""", (team,))
    assert corpus_db.ignore_rows(cur, "enUS", team) == {"q:987654322:accept": "theirs"}

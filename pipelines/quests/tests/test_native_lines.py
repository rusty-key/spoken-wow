"""Lines a language has and English lacks: its packs voice them, and no English table or export
holds their words."""
import json
import os
import shutil
import subprocess
import sys

import pytest

from tts_cli.build import build_tables
from tts_cli.factions import pack_stems
from tts_cli.ignores import ignored_files, pack_ignored
from tts_cli.voice_files import with_voice_files

QUESTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TONE = os.path.join(QUESTS, "tests", "fixtures", "tone.ogg")

NATIVE = "koKR-c475f4db9b943fefc60eaba5ea8fbc8d"
KOREAN = "감히 나와 맞먹으려고 하지 말라."
VOICE = "undead-male-standard"
OTHER_VOICE = "undead-male-warrior"


def line(line_id, source, file_name, quest=None, npc=2425, text=KOREAN, name="바리마트라스",
         title="한국어 퀘스트"):
    return {"lineId": line_id, "source": source, "questId": quest, "questTitle": quest and title,
            "npcId": npc, "npcName": name, "npcType": "creature", "race": "undead", "gender": "male",
            "flavor": "standard", "voice": VOICE, "playerGender": None, "text": text,
            "originalText": text, "fileName": file_name}


ENGLISH = [
    line("g:abc", "gossip", "abc", text="Do not presume.", name="Varimathras"),
    line("q:5:accept", "accept", "5-accept", quest=5, npc=7, text="Go.", name="Giver", title="A Quest"),
]
NATIVES = [
    line(f"g:{NATIVE}", "gossip", NATIVE),
    line("q:5:accept:w1", "accept", "5-accept-w1", quest=5),
    line("q:6:accept", "accept", "6-accept", quest=6),
    line("q:7:complete", "complete", "7-complete", quest=7),
    line(f"f:9:{VOICE}", "followup", f"9-{VOICE}", quest=6),
]
CORPUS = {"lines": ENGLISH, "npcs": [], "nativeLines": NATIVES}
SIDES = {5: "alliance", 6: "horde"}


def test_a_line_english_lacks_ships_in_the_pack_its_quest_or_gossip_belongs_to():
    assert f"gossip/{NATIVE}" in pack_stems(CORPUS, SIDES, "gossip")
    assert "quests/5-accept-w1" in pack_stems(CORPUS, SIDES, "alliance")
    assert {"quests/6-accept", f"followup/9-{VOICE}"} <= pack_stems(CORPUS, SIDES, "horde")
    assert "quests/7-complete" in pack_stems(CORPUS, SIDES, "shared")


def test_its_words_and_names_stay_out_of_the_english_tables():
    english, both = build_tables({**CORPUS, "nativeLines": []}), build_tables(CORPUS)
    changed = {name for name in both if both[name] != english[name]}
    assert changed == {"followup_lookups", "questlog_npc_lookups"}
    written = json.dumps(both, ensure_ascii=False)
    assert not [words for words in (KOREAN, "한국어 퀘스트", "바리마트라스") if words in written]


def test_the_tables_that_name_a_file_by_id_have_it():
    tables = build_tables(CORPUS)
    assert tables["followup_lookups"][1] == {2425: {9: f"9-{VOICE}"}}
    # Another wording's giver does not replace the one English names.
    assert tables["questlog_npc_lookups"][1] == {5: 7, 6: 2425}


def test_a_split_speakers_follow_up_keeps_the_file_english_names():
    def said(voice, broadcast=9):
        return {**line(f"f:{broadcast}:{voice}", "followup", f"{broadcast}-{voice}", quest=5),
                "npcBody": "undead-male", "npcSex": 2, "sexBody": True}
    tables = build_tables({"lines": [said(VOICE)], "npcs": [],
                           "nativeLines": [said(OTHER_VOICE), said(OTHER_VOICE, broadcast=10)]})
    files = {9: f"9-{VOICE}", 10: f"10-{OTHER_VOICE}"}
    assert tables["followup_lookups"][1] == {2425: files}
    assert tables["npc_body_followup_lookups"][1] == {2425: {n: {"undead-male": f} for n, f in files.items()}}
    assert tables["npc_sex_followup_lookups"][1] == {2425: {n: {2: f} for n, f in files.items()}}


def test_its_speaker_is_heard_in_its_own_voice_once_the_store_has_it():
    corpus = {**CORPUS, "npcs": [{"npcType": "creature", "npcId": 2425, "race": "undead", "gender": "male",
                                  "flavor": "warrior", "provenance": "moderator", "voice": OTHER_VOICE}]}
    voiced = with_voice_files(corpus, {f"gossip/{NATIVE}-{OTHER_VOICE}", f"quests/6-accept-{OTHER_VOICE}"})
    assert f"gossip/{NATIVE}-{OTHER_VOICE}" in pack_stems(voiced, SIDES, "gossip")
    tables = build_tables(voiced)
    assert tables["npc_gossip_voice_lookups"][1] == {2425: {NATIVE: f"{NATIVE}-{OTHER_VOICE}"}}
    assert tables["npc_quest_file_lookups"][1] == {"6-accept": {2425: f"6-accept-{OTHER_VOICE}"}}


def test_an_ignored_one_is_left_out():
    assert f"gossip/{NATIVE}.mp3" in ignored_files(CORPUS, {f"g:{NATIVE}": "no"})
    assert "q:6:accept" in pack_ignored(CORPUS, {}, removed={6})


@pytest.fixture
def database():
    """A connection whose rows are rolled back, to a migrated database."""
    url = os.environ.get("DATABASE_URL")
    psycopg2 = pytest.importorskip("psycopg2")
    if not url:
        pytest.skip("needs DATABASE_URL and the web migrations")
    try:
        conn = psycopg2.connect(url)
    except psycopg2.OperationalError:
        pytest.skip("needs a reachable DATABASE_URL")
    with conn.cursor() as cur:
        cur.execute("""select to_regclass('"quest_line_speaker"')""")
        if cur.fetchone()[0] is None:
            pytest.skip("needs the web migrations")
        yield cur
    conn.rollback()
    conn.close()


QUEST = 987_654_321


def write(cur, line_id, lang, speakers=(), current=True):
    cur.execute(
        """insert into "quest_line"
             ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
              "questTitle", "fileName", "text", "originalText")
           values (%s, 0, %s, 1, %s, 'contributed', 'accept', %s, 'A Test Quest', %s, 'Words.', 'Words.')""",
        (line_id, lang, current, QUEST, line_id))
    for npc in speakers:
        cur.execute(
            """insert into "quest_line_speaker"
                 ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender",
                  "flavor", "voice")
               values (%s, 0, %s, (select coalesce(max("ord"), 0) + 1 from "quest_line_speaker" where "lang" = %s),
                       'creature', %s, 'Speaker', 'human', 'male', 'warrior', 'human-male-warrior')""",
            (line_id, lang, lang, npc))


def read(cur, lang):
    from tts_cli.corpus_db import _speaker_rows
    return [(row[9], row[1]) for row in _speaker_rows(cur, lang=lang) if row[9].startswith(f"q:{QUEST}:")]


def test_a_language_reads_its_own_lines_that_english_lacks(database):
    write(database, f"q:{QUEST}:accept", "enUS", [1])
    write(database, f"q:{QUEST}:accept", "koKR")
    write(database, f"q:{QUEST}:accept:w1", "koKR", [2])
    write(database, f"q:{QUEST}:complete", "deDE", [3])
    assert read(database, "koKR") == [(f"q:{QUEST}:accept:w1", 2)]
    assert read(database, "enUS") == [(f"q:{QUEST}:accept", 1)]


def test_a_moment_english_splits_by_player_gender_is_not_one_it_lacks(database):
    write(database, f"q:{QUEST}:accept:m", "enUS", [1])
    write(database, f"q:{QUEST}:accept:f", "enUS", [1])
    write(database, f"q:{QUEST}:accept", "koKR")
    assert read(database, "koKR") == []


def test_a_line_is_spoken_by_whoever_another_language_wrote_for_its_moment(database):
    # The site writes a speaker only for the first language to have the moment, whatever its shape.
    write(database, f"q:{QUEST}:accept:m", "deDE", [1])
    write(database, f"q:{QUEST}:accept:f", "deDE", [1])
    write(database, f"q:{QUEST}:accept", "koKR")
    assert read(database, "koKR") == [(f"q:{QUEST}:accept", 1)]


def test_a_line_whose_english_was_withdrawn_is_read(database):
    write(database, f"q:{QUEST}:accept", "enUS", [1], current=False)
    write(database, f"q:{QUEST}:accept", "koKR")
    assert read(database, "koKR") == [(f"q:{QUEST}:accept", 1)]


def test_the_build_asks_for_the_packs_language(monkeypatch, tmp_path):
    """cli-main.py build, over a read_corpus that answers with the language's lines."""
    store = tmp_path / "store" / "gossip"
    store.mkdir(parents=True)
    shutil.copy(TONE, store / f"{NATIVE}.ogg")
    (tmp_path / "ignored.json").write_text('{"ignored": []}')
    (tmp_path / "run.py").write_text(f"""
import runpy, sys
sys.path.insert(0, {QUESTS!r})
from tts_cli import corpus_db
from tests.test_native_lines import ENGLISH, NATIVES
corpus_db.read_corpus = lambda team=None, lang="enUS": {{
    "lines": ENGLISH, "npcs": [], "spawns": {{}}, **({{"nativeLines": NATIVES}} if lang == "koKR" else {{}})}}
sys.argv = ["cli-main.py", *sys.argv[1:]]
runpy.run_path("cli-main.py", run_name="__main__")
""")
    for language, carried in (("koKR", True), ("deDE", False)):
        built = subprocess.run(
            [sys.executable, str(tmp_path / "run.py"), "build", "--store", str(tmp_path / "store"), "--dist",
             str(tmp_path / language), "--module", "Mod", "--pack", "gossip", "--language", language,
             "--ignored", str(tmp_path / "ignored.json")], cwd=QUESTS, capture_output=True, text=True)
        assert built.returncode == 0, built.stderr
        assert (tmp_path / language / "Mod" / "generated" / "sounds" / "gossip" / f"{NATIVE}.ogg").exists() == carried

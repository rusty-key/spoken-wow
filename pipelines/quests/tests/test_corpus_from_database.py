"""The builds read the quests from Postgres, never from the committed corpus file."""
import filecmp
import json
import os
import shutil
import subprocess
import sys

import pytest

QUESTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TONE = os.path.join(QUESTS, "tests", "fixtures", "tone.ogg")
UNREACHABLE = "postgres://nobody@127.0.0.1:1/none"


def run(script, *args, database=None):
    """`script` run as the make targets run it, on `database` alone."""
    env = {k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "SPOKEN_RELEASE_TEAM")}
    if database:
        env["DATABASE_URL"] = database
    return subprocess.run([sys.executable, script, *args], cwd=QUESTS, env=env, capture_output=True, text=True)


@pytest.fixture
def database():
    """A database seeded with the corpus, as CI's web tests have."""
    url = os.environ.get("DATABASE_URL")
    psycopg2 = pytest.importorskip("psycopg2")
    if not url:
        pytest.skip("needs DATABASE_URL, migrated and seeded with import-corpus")
    try:
        conn = psycopg2.connect(url)
    except psycopg2.OperationalError:
        pytest.skip("needs a reachable DATABASE_URL")
    try:
        with conn.cursor() as cur:
            cur.execute("""select to_regclass('"quest_corpus_meta"')""")
            if cur.fetchone()[0] is None:
                pytest.skip("needs the web migrations")
            cur.execute("""select count(*) from "quest_corpus_meta" """)
            if not cur.fetchone()[0]:
                pytest.skip("needs a database seeded with import-corpus")
    finally:
        conn.close()
    return url


@pytest.mark.parametrize("command", [
    ("cli-main.py", "build", "--dist", "{tmp}", "--store", "{tmp}", "--module", "Mod"),
    ("tools/plan_transcode.py", "--store", "{tmp}"),
    ("tools/export_quest_text.py", "--without-efficient-games", "--out", "{tmp}/QuestText.lua"),
    ("tools/export_compendium.py", "--no-db", "--without-efficient-games", "--out", "{tmp}/Compendium.lua"),
])
def test_without_a_database_a_build_stops_and_says_so(command, tmp_path):
    pytest.importorskip("psycopg2")
    script, *args = (part.format(tmp=tmp_path) for part in command)
    unset = run(script, *args)
    assert unset.returncode != 0 and "DATABASE_URL is not set" in unset.stderr
    unreachable = run(script, *args, database=UNREACHABLE)
    assert unreachable.returncode != 0 and "cannot reach the database" in unreachable.stderr
    assert "Traceback" not in unset.stderr + unreachable.stderr
    assert not list(tmp_path.iterdir())


def test_the_database_reads_as_the_file_its_export_writes(database, tmp_path):
    from tts_cli.corpus import load_corpus
    from tts_cli.corpus_db import export_corpus, read_corpus
    path = str(tmp_path / "corpus.json.gz")
    export_corpus(path, verbose=False)
    assert json.dumps(read_corpus()) == json.dumps(load_corpus(path))


def differing(left, right):
    """Every path two folders do not have the same bytes at."""
    def files(root):
        return {os.path.relpath(os.path.join(folder, name), root)
                for folder, _, names in os.walk(root) for name in names}
    ours, theirs = files(left), files(right)
    assert ours
    return sorted(ours ^ theirs) + sorted(
        f for f in ours & theirs if not filecmp.cmp(os.path.join(left, f), os.path.join(right, f), shallow=False))


@pytest.mark.parametrize("pack", ["alliance", "gossip"])
def test_a_pack_is_the_same_from_the_database_as_from_its_export(database, tmp_path, pack):
    from tts_cli.corpus import load_corpus
    from tts_cli.corpus_db import export_corpus
    path = str(tmp_path / "corpus.json.gz")
    export_corpus(path, verbose=False)
    store = tmp_path / "store"
    for folder, source in (("quests", "accept"), ("gossip", "gossip")):
        (store / folder).mkdir(parents=True)
        lines = [line for line in load_corpus(path)["lines"] if line["source"] == source]
        for name in {line["fileName"] for line in lines[:400]}:
            shutil.copy(TONE, store / folder / f"{name}.ogg")
    build = ("cli-main.py", "build", "--store", str(store), "--module", "Mod", "--pack", pack)
    for dist, corpus in (("database", ()), ("file", ("--corpus", path))):
        built = run(*build, "--dist", str(tmp_path / dist), *corpus, database=database)
        assert built.returncode == 0, built.stderr
    assert differing(tmp_path / "database", tmp_path / "file") == []


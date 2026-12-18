"""Which line_ignore rows a language's pack leaves out (tts_cli/corpus_db.py ignore_rows)."""
import os

import pytest

from tts_cli.corpus_db import ignore_rows

PREFIX = "g:ignore-export-test-"


@pytest.fixture
def cur():
    url = os.environ.get("DATABASE_URL")
    if not url:
        pytest.skip("needs DATABASE_URL and the web migrations")
    psycopg2 = pytest.importorskip("psycopg2")
    try:
        conn = psycopg2.connect(url)
    except psycopg2.OperationalError:
        pytest.skip("needs a reachable DATABASE_URL")
    with conn.cursor() as cur:
        cur.execute("""select to_regclass('"line_ignore"')""")
        if cur.fetchone()[0] is None:
            pytest.skip("needs the web migrations")
        yield cur
    conn.rollback()
    conn.close()


def team(cur, slug, lang, privileged):
    cur.execute("""insert into "team" ("slug", "name") values (%s, %s) returning "id" """, (slug, slug))
    team_id = cur.fetchone()[0]
    cur.execute("""delete from "team_language" where "lang" = %s and "privileged" and %s""",
                (lang, privileged))
    cur.execute("""insert into "team_language" ("teamId", "lang", "privileged") values (%s, %s, %s)""",
                (team_id, lang, privileged))
    return team_id


def ignore(cur, name, lang=None, team_id=None, reason=None):
    cur.execute("""insert into "line_ignore" ("lineId", "reason", "lang", "teamId")
                   values (%s, %s, %s, %s)""", (PREFIX + name, reason or name, lang, team_id))


def ignored(cur, lang, release_team=None):
    return sorted(line_id[len(PREFIX):] for line_id in ignore_rows(cur, lang, release_team)
                  if line_id.startswith(PREFIX))


@pytest.fixture
def two_teams(cur):
    plain = team(cur, "ignore-test-plain", "koKR", True)
    other = team(cur, "ignore-test-other", "koKR", False)
    ignore(cur, "everywhere")
    ignore(cur, "korean", "koKR")
    ignore(cur, "plain-team", "koKR", plain)
    ignore(cur, "other-team", "koKR", other)
    ignore(cur, "german", "deDE")
    return plain, other


def test_a_language_pack_leaves_out_its_own_ignores_and_the_ones_everywhere(cur, two_teams):
    assert ignored(cur, "koKR") == ["everywhere", "korean", "plain-team"]


def test_a_team_release_leaves_out_its_teams_ignores_and_not_another_teams(cur, two_teams):
    _, other = two_teams
    assert ignored(cur, "koKR", other) == ["everywhere", "korean", "other-team"]


def test_another_languages_ignore_stays_in(cur, two_teams):
    assert ignored(cur, "enUS") == ["everywhere"]


def test_a_line_ignored_everywhere_and_in_the_language_carries_the_reason_given_everywhere(cur):
    ignore(cur, "twice", reason="nobody voices it")
    ignore(cur, "twice", "koKR", reason="not in Korean")
    assert ignore_rows(cur, "koKR")[PREFIX + "twice"] == "nobody voices it"

"""The games Spoken voices, each with text of its own (docs/platform/GAMES.md). The same as
pipelines/lib/games.mjs; pipelines/lib/games.test.mjs fails when they disagree."""

DEFAULT_GAME = "classic"
RETAIL = "retail"

SCHEMAS = {"classic": "public", "retail": "retail"}

#: The `## Interface:` line of each game's packs.
INTERFACES = {"classic": "11509, 20506, 16001", "retail": "120105, 120107"}


class Tables:
    """One game's tables, quoted for SQL: `Tables("retail").quest_line` is `"retail"."quest_line"`.

    Every query is handed the game it reads: one that left it to the connection's search_path
    would silently read Classic for a Retail team.
    """

    def __init__(self, game):
        if game not in SCHEMAS:
            raise ValueError(f"{game} is not a game (expected one of {', '.join(SCHEMAS)})")
        self.game = game
        self.schema = SCHEMAS[game]

    def __getattr__(self, table):
        if table.startswith("_"):
            raise AttributeError(table)
        return f'"{self.schema}"."{table}"'


CLASSIC = Tables(DEFAULT_GAME)


def team_tables(cur, team=None):
    """The tables of a release's team, Classic's when it names none."""
    if not team:
        return CLASSIC
    cur.execute("""select "game" from "team" where "id" = %s::uuid""", (team,))
    row = cur.fetchone()
    if row is None:
        raise SystemExit(f"no team {team} in this database")
    return Tables(row[0])

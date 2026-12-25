from tts_cli.barks import set_rows
from tts_cli.naming import parse_bark_type


def S(voice, greeting, farewell, pissed):
    return {"voice": voice, "greeting": greeting, "farewell": farewell, "pissed": pissed}


def by_id(rows):
    return {row["setId"]: row for row in rows}


def test_parse_bark_type():
    assert parse_bark_type("orc-female-standard") == ("orc", "female", "standard")
    assert parse_bark_type("bloodelf-female") == ("bloodelf", "female", None)


def test_untyped_set_inside_a_typed_one_takes_its_type():
    sets = {"95": S("dwarf-female-guard", [1, 2], [3], [4]), "154": S(None, [1, 2], [3], [4])}
    assert by_id(set_rows(sets))[154]["race"] == "dwarf"


def test_untyped_set_with_its_own_files_stays_untyped():
    sets = {"95": S("dwarf-female-guard", [1], [], []), "3742": S(None, [9], [9], [9])}
    assert by_id(set_rows(sets))[3742]["race"] is None

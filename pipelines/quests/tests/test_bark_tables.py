from tts_cli.bark_tables import bark_tables


def bark(game_file, kind, voice="orc-female-v1", race="orc", gender="female", flavor="standard"):
    return {"gameFile": game_file, "race": race, "gender": gender, "flavor": flavor, "kind": kind,
            "voice": voice, "text": "x"}


def set_(set_id, greeting, farewell=(), pissed=(), race="orc", gender="female", flavor="standard"):
    return {"setId": set_id, "race": race, "gender": gender, "flavor": flavor,
            "greeting": list(greeting), "farewell": list(farewell), "pissed": list(pissed)}


def export(barks, sets, creatures=None, defaults=None):
    return {"barks": barks, "sets": sets, "creatures": creatures or {},
            "defaults": defaults or {"orc-female": "standard"}}


def audio(*game_files, voice="orc-female-v1"):
    return {f"barks/n{f}-{voice}" for f in game_files}


ORC = export([bark(1, "greeting"), bark(2, "farewell"), bark(3, "pissed"), bark(5, "greeting")],
             [set_(57, [1], [2], [3]), set_(124, [1, 5], [2], [3])],
             creatures={"100": "orc-female-standard"})


def test_a_covered_race_gender_has_pools_mutes_and_creatures():
    tables = bark_tables(ORC, audio(1, 2, 3, 5))
    assert tables["BarkPoolsByType"]["orc-female-standard"] == {
        "greeting": ["n1-orc-female-v1"], "shop": ["n5-orc-female-v1"],
        "farewell": ["n2-orc-female-v1"], "pissed": ["n3-orc-female-v1"]}
    assert tables["BarkMuteFiles"] == [1, 2, 3, 5]
    assert tables["BarkTypeByNPCID"] == {100: "orc-female-standard"}
    assert tables["BarkDefaultFlavor"] == {"orc-female": "standard"}


def test_a_kind_with_no_audio_leaves_the_race_gender_unmuted():
    tables = bark_tables(ORC, audio(1, 2, 5))  # no pissed take
    assert tables["BarkMuteFiles"] == []
    assert tables["BarkPoolsByType"] == {} and tables["BarkTypeByNPCID"] == {}


def test_one_uncovered_flavor_keeps_the_whole_race_gender_unmuted():
    data = export(ORC["barks"], ORC["sets"] + [set_(58, [9], flavor="shaman")])
    assert bark_tables(data, audio(1, 2, 3, 5))["BarkMuteFiles"] == []


def test_a_kind_a_set_lacks_is_not_needed():
    data = export([bark(1, "greeting")], [set_(57, [1])])
    assert bark_tables(data, audio(1))["BarkMuteFiles"] == [1]


def test_an_untyped_set_is_never_muted():
    data = export(ORC["barks"], ORC["sets"] + [set_(3742, [7], race=None, gender=None, flavor=None)])
    assert 7 not in bark_tables(data, audio(1, 2, 3, 5))["BarkMuteFiles"]

from tts_cli.bark_tables import bark_tables


def bark(game_file, kind, voice="orc-female-v1", race="orc", gender="female", flavor="standard"):
    return {"gameFile": game_file, "race": race, "gender": gender, "flavor": flavor, "kind": kind,
            "voice": voice, "text": "x"}


def set_(set_id, greeting, farewell=(), pissed=(), race="orc", gender="female", flavor="standard"):
    return {"setId": set_id, "race": race, "gender": gender, "flavor": flavor,
            "greeting": list(greeting), "farewell": list(farewell), "pissed": list(pissed)}


def export(barks, sets, creatures=None, defaults=None, creature_sets=None):
    return {"barks": barks, "sets": sets, "creatures": creatures or {},
            "defaults": defaults or {"orc-female": "standard"}, "creatureSets": creature_sets or {}}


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


def test_each_muted_set_has_its_own_pools_and_creatures_name_their_set():
    data = export(ORC["barks"], ORC["sets"], creatures={"100": "orc-female-standard", "200": "orc-female-standard"},
                  creature_sets={"100": 124})
    tables = bark_tables(data, audio(1, 2, 3, 5))
    assert tables["BarkPoolsBySet"][124] == {"greeting": ["n1-orc-female-v1", "n5-orc-female-v1"],
                                             "farewell": ["n2-orc-female-v1"], "pissed": ["n3-orc-female-v1"]}
    assert tables["BarkSetByNPCID"] == {100: 124}
    # A creature whose set is known is never guessed by its type.
    assert tables["BarkTypeByNPCID"] == {200: "orc-female-standard"}


def test_a_creature_with_a_voice_of_its_own_keeps_its_set_and_so_the_game_s_voice():
    data = export(ORC["barks"], ORC["sets"] + [set_(3776, [9], race=None, gender=None, flavor=None)],
                  creatures={"300": "orc-female-standard"}, creature_sets={"300": 3776})
    tables = bark_tables(data, audio(1, 2, 3, 5))
    assert tables["BarkSetByNPCID"] == {300: 3776}
    assert 3776 not in tables["BarkPoolsBySet"]


def test_the_quieter_copies_a_pack_carries_are_named():
    stems = audio(1, 2, 3, 5) | {"barks-mid/n1-orc-female-v1", "barks-far/n1-orc-female-v1"}
    assert bark_tables(ORC, stems)["BarkLevels"] == ["mid", "far"]
    assert bark_tables(ORC, audio(1, 2, 3, 5))["BarkLevels"] == []

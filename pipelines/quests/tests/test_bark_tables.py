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


def thrall(*files, derived=True):
    row = set_(3776, files, race="orc", gender="male", flavor="standard")
    return {**row, "derived": True} if derived else row


def test_a_set_its_creatures_name_the_type_of_is_taken_alone():
    # Orc males are not whole (another set has no audio), yet Thrall's own set is voiced in full.
    data = export([bark(9, "greeting", voice="orc-male-v1", race="orc", gender="male")],
                  [thrall(9), set_(60, [10], race="orc", gender="male")],
                  creatures={"4949": "orc-male-standard"}, defaults={"orc-male": "standard"},
                  creature_sets={"4949": 3776})
    tables = bark_tables(data, audio(9, voice="orc-male-v1"))
    assert tables["BarkMuteFiles"] == [9]
    assert tables["BarkSetByNPCID"] == {4949: 3776}
    assert tables["BarkPoolsBySet"][3776] == {"greeting": ["n9-orc-male-v1"], "farewell": [], "pissed": []}
    # An NPC the pack does not know is never guessed into a race-gender that is not whole.
    assert tables["BarkDefaultFlavor"] == {}


def test_a_set_the_game_types_still_needs_its_race_gender_whole():
    data = export([bark(9, "greeting", voice="orc-male-v1", race="orc", gender="male")],
                  [thrall(9, derived=False), set_(60, [10], race="orc", gender="male")])
    assert bark_tables(data, audio(9, voice="orc-male-v1"))["BarkMuteFiles"] == []


def test_a_file_another_set_keeps_is_never_muted():
    # The untyped set plays file 1 too: muting it would leave that NPC our silence and the game's rest.
    data = export(ORC["barks"], ORC["sets"] + [set_(3742, [1, 7], race=None, gender=None, flavor=None)])
    tables = bark_tables(data, audio(1, 2, 3, 5))
    assert tables["BarkMuteFiles"] == [] and tables["BarkPoolsBySet"] == {}


VARIMATHRAS = {"100": "orc-female-standard", "200": "nathrezim-male"}


def test_an_npc_of_another_type_plays_its_own_barks_once_each_kind_has_one():
    own = [bark(1, "greeting", voice="nathrezim-v1", race="nathrezim", gender="male", flavor=None),
           bark(2, "farewell", voice="nathrezim-v1", race="nathrezim", gender="male", flavor=None),
           bark(3, "pissed", voice="nathrezim-v1", race="nathrezim", gender="male", flavor=None)]
    data = export(ORC["barks"] + own, ORC["sets"], creatures=VARIMATHRAS,
                  creature_sets={"100": 57, "200": 57})
    tables = bark_tables(data, audio(1, 2, 3, 5) | audio(1, 2, 3, voice="nathrezim-v1"))
    assert tables["BarkSetByNPCID"] == {100: 57, 200: "57:nathrezim-male"}
    assert tables["BarkPoolsBySet"]["57:nathrezim-male"] == {
        "greeting": ["n1-nathrezim-v1"], "farewell": ["n2-nathrezim-v1"], "pissed": ["n3-nathrezim-v1"]}


def test_until_then_it_plays_its_set_s():
    own = [bark(1, "greeting", voice="nathrezim-v1", race="nathrezim", gender="male", flavor=None)]
    data = export(ORC["barks"] + own, ORC["sets"], creatures=VARIMATHRAS, creature_sets={"200": 57})
    tables = bark_tables(data, audio(1, 2, 3, 5) | audio(1, voice="nathrezim-v1"))
    assert tables["BarkSetByNPCID"] == {200: 57}
    assert "57:nathrezim-male" not in tables["BarkPoolsBySet"]


def test_an_npc_whose_set_is_not_taken_keeps_the_game_s_voice_whatever_its_own_barks():
    own = [bark(9, "greeting", voice="nathrezim-v1", race="nathrezim", gender="male", flavor=None)]
    data = export(own, [set_(57, [9], race="undead", gender="male")], creatures={"200": "nathrezim-male"},
                  creature_sets={"200": 57})
    tables = bark_tables(data, audio(9, voice="nathrezim-v1"))
    assert tables["BarkSetByNPCID"] == {200: 57} and tables["BarkPoolsBySet"] == {}

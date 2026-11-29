from tts_cli.creature_sets import creature_sets


def test_a_creature_whose_displays_share_one_set_has_it():
    rows = [(100, 11), (100, 12), (200, 13)]
    sound = {11: 57, 12: 57, 13: 124}
    assert creature_sets(rows, sound) == {100: 57, 200: 124}


def test_displays_of_two_sets_or_none_name_no_set():
    rows = [(100, 11), (100, 12), (300, 14)]
    sound = {11: 57, 12: 49, 14: 0}
    assert creature_sets(rows, sound) == {}

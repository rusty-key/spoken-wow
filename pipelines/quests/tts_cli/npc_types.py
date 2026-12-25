"""A type for every creature in the world database that the npc table does not have yet.

Most vendors, guards and trainers say no quest or gossip line, so the corpus never named them,
yet each greets the player in its voice set. A pack that voices NPC barks needs their type to
play the right one. A creature drawn as two or more bodies has a type per body, in npc_body, and
is left out here.
"""
from __future__ import annotations

from collections import defaultdict

from tts_cli.consts import GENDER_DICT
from tts_cli.flavors import busiest, flavor_from_sound_name
from tts_cli.npc_bodies import UNIT_SEX, body_name, displays_by_creature


def npc_types(display_rows, known: set, defaults: dict) -> list[dict]:
    """[{npcId, race, gender, sex, flavor}] for each creature not in `known` with one humanoid
    body. `display_rows` are query_creature_displays()'s; `defaults` is fallback_flavors' answer per
    race-gender, for a creature whose displays name no voice set."""
    displays = displays_by_creature(display_rows)
    found = []
    for npc_id in sorted(displays):
        rows = [row for row in displays[npc_id] if row.race != "narrator"]
        if npc_id in known or len({(row.race, row.sex_id) for row in rows}) != 1:
            continue
        race, sex_id = rows[0].race, rows[0].sex_id
        gender = GENDER_DICT[sex_id]
        tally = defaultdict(int)
        for row in rows:
            flavor = flavor_from_sound_name(row.sound, body_name(race, gender))
            if flavor:
                # vmangos leaves every probability 0 for a creature drawn at even odds.
                tally[flavor] += row.weight or 1
        found.append({"npcId": npc_id, "race": race, "gender": gender, "sex": UNIT_SEX[sex_id],
                      "flavor": busiest(tally) or defaults.get(body_name(race, gender))})
    return found

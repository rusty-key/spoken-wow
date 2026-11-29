"""The Gossip pack's bark tables, from corpus/barks.json and the audio the pack carries.

The addon mutes the game's own greeting, farewell and pissed clips and plays these instead. A
mute is global: muting a file silences every NPC whose set holds it, known to us or not. So a
race-gender is muted only when each kind each of its typed sets plays has at least one bark with
audio; then an NPC the pack does not know still has its race-gender's barks, under the default
flavor, and is never silent. A race-gender with any gap keeps the game's voice whole.
"""
from __future__ import annotations

from tts_cli.naming import bark_file_name, bark_type

KINDS = ("greeting", "farewell", "pissed")


def _race_gender(row) -> str:
    return f"{row['race']}-{row['gender']}"


def bark_tables(barks: dict, audio_stems: set) -> dict:
    """{table name: data} for BarkPoolsBySet, BarkSetByNPCID, BarkPoolsByType, BarkMuteFiles,
    BarkTypeByNPCID and BarkDefaultFlavor.

    A creature whose own set is known plays from that set's pools, and only when the set is muted:
    most named NPCs greet in a set of their own that is never muted. The type pools are for a
    creature whose set is not known.

    `audio_stems` are the store-relative stems the pack carries ('barks/n557779-orc-female-v1').
    """
    file_of = {}
    for row in barks["barks"]:
        name = bark_file_name(row["gameFile"], row["voice"])
        if f"barks/{name}" in audio_stems:
            file_of[(row["gameFile"], bark_type(row["race"], row["gender"], row["flavor"]))] = name

    typed = [row for row in barks["sets"] if row["race"]]
    by_race_gender = {}
    for row in typed:
        by_race_gender.setdefault(_race_gender(row), []).append(row)

    def voiced(row, kind):
        type_ = bark_type(row["race"], row["gender"], row["flavor"])
        return any((game_file, type_) in file_of for game_file in row[kind])

    covered = {race_gender for race_gender, rows in by_race_gender.items()
               if all(voiced(row, kind) for row in rows for kind in KINDS if row[kind])}

    pools = {}
    for row in sorted((r for r in typed if _race_gender(r) in covered),
                      key=lambda r: (len(r["greeting"]), r["setId"])):
        type_ = bark_type(row["race"], row["gender"], row["flavor"])
        # The type's first set is its plain one, having the fewest greetings; a greeting only a
        # larger set plays is a shopkeeper's.
        pool = pools.setdefault(type_, {"plain": set(row["greeting"]), **{k: [] for k in (*KINDS, "shop")}})
        for kind in KINDS:
            for game_file in row[kind]:
                name = file_of.get((game_file, type_))
                into = "shop" if kind == "greeting" and game_file not in pool["plain"] else kind
                if name and name not in pool[into]:
                    pool[into].append(name)
    for pool in pools.values():
        del pool["plain"]

    set_pools = {}
    for row in typed:
        if _race_gender(row) not in covered:
            continue
        type_ = bark_type(row["race"], row["gender"], row["flavor"])
        set_pools[row["setId"]] = {kind: [file_of[(game_file, type_)] for game_file in row[kind]
                                          if (game_file, type_) in file_of] for kind in KINDS}

    mutes = sorted({game_file for row in typed if _race_gender(row) in covered
                    for kind in KINDS for game_file in row[kind]})
    creature_sets = {int(npc_id): int(set_id) for npc_id, set_id in barks.get("creatureSets", {}).items()}
    creatures = {int(npc_id): type_ for npc_id, type_ in barks["creatures"].items()
                 if type_ in pools and int(npc_id) not in creature_sets}
    defaults = {race_gender: flavor for race_gender, flavor in barks["defaults"].items()
                if race_gender in covered}
    return {"BarkPoolsBySet": set_pools, "BarkSetByNPCID": creature_sets, "BarkPoolsByType": pools,
            "BarkMuteFiles": mutes, "BarkTypeByNPCID": creatures, "BarkDefaultFlavor": defaults}

"""The Gossip pack's bark tables, from corpus/barks.json and the audio the pack carries.

The addon mutes the game's own greeting, farewell and pissed clips and plays these instead. A
mute is global: muting a file silences every NPC whose set holds it, known to us or not. So a
race-gender is muted only when each kind each of its typed sets plays has at least one bark with
audio; then an NPC the pack does not know still has its race-gender's barks, under the default
flavor, and is never silent. A race-gender with any gap keeps the game's voice whole.
"""
from __future__ import annotations

from tts_cli.barks import KINDS

#: The quieter copies package-audio.sh writes beside each bark, as barks-<level>/, nearest first.
BARK_LEVELS = ("mid", "far")
from tts_cli.naming import bark_file_name, bark_type
from tts_cli.npc_bodies import body_name


def bark_tables(barks: dict, audio_stems: set) -> dict:
    """{table name: data} for BarkPoolsBySet, BarkSetByNPCID, BarkPoolsByType, BarkMuteFiles,
    BarkTypeByNPCID, BarkDefaultFlavor and BarkLevels.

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

    typed = [(row, bark_type(row["race"], row["gender"], row["flavor"]), body_name(row["race"], row["gender"]))
             for row in barks["sets"] if row["race"]]

    def voiced(row, type_, kind):
        return any((game_file, type_) in file_of for game_file in row[kind])

    gaps = {race_gender for row, type_, race_gender in typed
            if any(row[kind] and not voiced(row, type_, kind) for kind in KINDS)}
    covered_rows = [(row, type_) for row, type_, race_gender in typed if race_gender not in gaps]
    covered = {race_gender for _, _, race_gender in typed} - gaps

    pools, plain = {}, {}
    # The type's first set is its plain one, having the fewest greetings; a greeting only a larger
    # set plays is a shopkeeper's.
    for row, type_ in sorted(covered_rows, key=lambda pair: (len(pair[0]["greeting"]), pair[0]["setId"])):
        pool = pools.setdefault(type_, {kind: [] for kind in (*KINDS, "shop")})
        plain.setdefault(type_, set(row["greeting"]))
        for kind in KINDS:
            for game_file in row[kind]:
                name = file_of.get((game_file, type_))
                into = "shop" if kind == "greeting" and game_file not in plain[type_] else kind
                if name and name not in pool[into]:
                    pool[into].append(name)

    set_pools = {row["setId"]: {kind: [file_of[(game_file, type_)] for game_file in row[kind]
                                       if (game_file, type_) in file_of] for kind in KINDS}
                 for row, type_ in covered_rows}
    mutes = sorted({game_file for row, _ in covered_rows for kind in KINDS for game_file in row[kind]})
    creature_sets = {int(npc_id): int(set_id) for npc_id, set_id in barks.get("creatureSets", {}).items()}
    creatures = {int(npc_id): type_ for npc_id, type_ in barks["creatures"].items()
                 if type_ in pools and int(npc_id) not in creature_sets}
    defaults = {race_gender: flavor for race_gender, flavor in barks["defaults"].items()
                if race_gender in covered}
    # The quieter copies the pack carries, by folder: an addon's sound has no position, so a far
    # NPC's bark plays from one of these where the game's own would fade.
    levels = [level for level in BARK_LEVELS
              if any(stem.startswith(f"barks-{level}/") for stem in audio_stems)]
    return {"BarkLevels": levels, "BarkPoolsBySet": set_pools, "BarkSetByNPCID": creature_sets, "BarkPoolsByType": pools,
            "BarkMuteFiles": mutes, "BarkTypeByNPCID": creatures, "BarkDefaultFlavor": defaults}

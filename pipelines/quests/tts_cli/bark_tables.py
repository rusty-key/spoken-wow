"""The Gossip pack's bark tables, from corpus/barks.json and the audio the pack carries.

The addon mutes the game's own greeting, farewell and pissed clips and plays these instead. A
mute is global: muting a file silences every NPC whose set holds it, known to us or not. So a set
is taken, its files muted and its NPCs given ours, only when:

- each kind it plays has at least one bark with audio in the type the set is read by, so every NPC
  of it has one of ours;
- every other set holding one of its files is taken too, or that set's NPCs would lose a clip and
  play the rest in the game's voice beside ours;
- its race-gender is whole, every one of its sets the game types being taken, because an NPC the
  pack does not know is matched by its body alone and plays its race-gender's default. A set read
  by the type of its creatures (a named NPC's own) is exempt: the game names no NPC of it to guess.

An NPC of a taken set whose own type differs from the set's (Varimathras, a Nathrezim in an undead
set) plays its own type's barks for the set's clips once each kind has one with audio, and the
set's until then.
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

    BarkSetByNPCID names the pools a creature of known set plays: its set's id, or
    '{setId}:{type}' for its own type's. A set that is not taken has no pools, so its NPCs keep the
    game's voice. The type pools are for a creature whose set is not known.

    `audio_stems` are the store-relative stems the pack carries ('barks/n557779-orc-female-v1').
    """
    file_of = {}
    for row in barks["barks"]:
        name = bark_file_name(row["gameFile"], row["voice"])
        if f"barks/{name}" in audio_stems:
            file_of[(row["gameFile"], bark_type(row["race"], row["gender"], row["flavor"]))] = name

    typed = {row["setId"]: (row, bark_type(row["race"], row["gender"], row["flavor"]),
                            body_name(row["race"], row["gender"]))
             for row in barks["sets"] if row["race"]}

    def voiced(row, type_):
        return all(any((game_file, type_) in file_of for game_file in row[kind])
                   for kind in KINDS if row[kind])

    def pools_of(row, type_):
        return {kind: [file_of[(game_file, type_)] for game_file in row[kind]
                       if (game_file, type_) in file_of] for kind in KINDS}

    whole = {race_gender for _, _, race_gender in typed.values()} - {
        race_gender for row, type_, race_gender in typed.values()
        if not row.get("derived") and not voiced(row, type_)}
    taken = {set_id for set_id, (row, type_, race_gender) in typed.items()
             if voiced(row, type_) and (row.get("derived") or race_gender in whole)}

    holders = {}
    for row in barks["sets"]:
        for kind in KINDS:
            for game_file in row[kind]:
                holders.setdefault(game_file, set()).add(row["setId"])
    # A set that is not taken keeps every file it holds, and so every other set holding one.
    changed = True
    while changed:
        changed = False
        for sets_ in holders.values():
            if sets_ & taken and not sets_ <= taken:
                taken -= sets_
                changed = True

    taken_rows = [(typed[set_id][0], typed[set_id][1]) for set_id in sorted(taken)]
    pools, plain = {}, {}
    # The type's first set is its plain one, having the fewest greetings; a greeting only a larger
    # set plays is a shopkeeper's.
    for row, type_ in sorted(taken_rows, key=lambda pair: (len(pair[0]["greeting"]), pair[0]["setId"])):
        pool = pools.setdefault(type_, {kind: [] for kind in (*KINDS, "shop")})
        plain.setdefault(type_, set(row["greeting"]))
        for kind in KINDS:
            for game_file in row[kind]:
                name = file_of.get((game_file, type_))
                into = "shop" if kind == "greeting" and game_file not in plain[type_] else kind
                if name and name not in pool[into]:
                    pool[into].append(name)

    set_pools = {row["setId"]: pools_of(row, type_) for row, type_ in taken_rows}
    creature_sets = {}
    for npc_id, set_id in barks.get("creatureSets", {}).items():
        set_id, own = int(set_id), barks["creatures"].get(npc_id)
        creature_sets[int(npc_id)] = set_id
        if set_id in taken and own and own != typed[set_id][1] and voiced(typed[set_id][0], own):
            key = f"{set_id}:{own}"
            set_pools.setdefault(key, pools_of(typed[set_id][0], own))
            creature_sets[int(npc_id)] = key
    mutes = sorted({game_file for row, _ in taken_rows for kind in KINDS for game_file in row[kind]})
    creatures = {int(npc_id): type_ for npc_id, type_ in barks["creatures"].items()
                 if type_ in pools and npc_id not in barks.get("creatureSets", {})}
    # Only a whole race-gender answers for an NPC the pack does not know.
    defaults = {race_gender: flavor for race_gender, flavor in barks["defaults"].items()
                if race_gender in whole and f"{race_gender}-{flavor}" in pools}
    # The quieter copies the pack carries, by folder: an addon's sound has no position, so a far
    # NPC's bark plays from one of these where the game's own would fade.
    levels = [level for level in BARK_LEVELS
              if any(stem.startswith(f"barks-{level}/") for stem in audio_stems)]
    return {"BarkLevels": levels, "BarkPoolsBySet": set_pools, "BarkSetByNPCID": creature_sets, "BarkPoolsByType": pools,
            "BarkMuteFiles": mutes, "BarkTypeByNPCID": creatures, "BarkDefaultFlavor": defaults}

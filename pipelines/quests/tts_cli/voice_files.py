"""Which file each NPC speaks a line in, for a pack.

A corpus row is a line and one NPC speaking it, written with the voice its file was made in.
The NPC's own voice is the one its answer in the corpus's `npcs` is read with: the site's npc
table and voice_for (apps/web migration 0071). Where the two
differ, the NPC speaks the line in a file of its own voice (naming.variant_file_name), which
the site generates; until that file has audio in the store being built, the NPC keeps the
line's own file, so nobody falls silent while a voice waits to be made.

The site reads lines the same way (apps/web/src/lib/quests/catalogue.ts): a speaker whose NPC
no voice reads keeps the file its row was written with.

An NPC split by body (the corpus's `npcBodies`, migration 0075) speaks each line once per body,
in that body's voice, as a row carrying `npcBody` and `npcSex`; `sexBody` marks the body its sex
falls back to (npc_bodies.sex_bodies), which the per-sex tables are built from.
"""
import os

from tts_cli.naming import (ALIASED_FOLDERS, moment_of, split_player_gender_prefix, subfolder_from_line_id,
                            variant_file_name, variant_line_id)
from tts_cli.npc_bodies import body_name, sex_bodies


def npc_voices(corpus: dict) -> dict:
    """(npcType, npcId) -> the voice the NPC's answer names, for every NPC with one."""
    voices = {}
    for npc in corpus.get("npcs", []):
        if npc.get("provenance") == "none" or not npc.get("voice"):
            continue
        voices[(npc["npcType"], npc["npcId"])] = npc["voice"]
    return voices


def body_voices(corpus: dict) -> dict:
    """(npcType, npcId) -> [(body, sex, voice, sex_body)] for every split NPC, in export order:
    each body, the voice its answer names, and whether it is the body its sex falls back to."""
    npc_race = {(npc["npcType"], npc["npcId"]): npc.get("race") for npc in corpus.get("npcs", [])}
    grouped = {}
    for row in corpus.get("npcBodies", []):
        grouped.setdefault((row["npcType"], row["npcId"]), []).append(row)
    voices = {}
    for key, bodies in grouped.items():
        chosen = sex_bodies(bodies, npc_race.get(key))
        voices[key] = [(body_name(row["race"], row["gender"]), row["sex"], row.get("voice"),
                        row is chosen.get(row["sex"])) for row in bodies]
    return voices


def stored_stems(store_files) -> set:
    """Store-relative stems ('quests/5-accept') of every audio file a store holds."""
    return {os.path.splitext(rel)[0] for rel in store_files}


def with_voice_files(corpus: dict, stems: set, gossip_aliases: dict = None) -> dict:
    """The corpus with each row moved to its NPC's own voice's file, where that
    file has audio among `stems`. The rest are as they were."""
    if corpus.get("nativeLines"):
        native = with_voice_files({**corpus, "lines": corpus["nativeLines"], "nativeLines": []}, stems, gossip_aliases)
        english = with_voice_files({**corpus, "nativeLines": []}, stems, gossip_aliases)
        return {**english, "nativeLines": native["lines"]}
    voices = npc_voices(corpus)
    bodies = body_voices(corpus)
    body_voice = {(*key, body): voice for key, rows in bodies.items() for body, _, voice, _ in rows}
    # A line's file was made in its first speaker's voice, as the site reads it (catalogue.ts
    # voiced): a later speaker written with another voice still speaks that file's.
    written = {}
    for line in corpus["lines"]:
        written.setdefault(line["lineId"], line["voice"])

    # A line's player-gender versions move together, once each has its file: their tables hold
    # one name for both, and the addon adds the player's m-/f- to it, so moving one alone would
    # send the other player to a file that does not exist.
    def together(line):
        return (line["npcType"], line["npcId"], line.get("npcBody"), moment_of(line["lineId"]))

    # A split NPC's row is a row per body.
    def split(line):
        return [{**line, "npcBody": body, "npcSex": sex, "sexBody": fallback}
                for body, sex, _, fallback in bodies.get((line["npcType"], line["npcId"]), ())] or [line]

    rows = [row for line in corpus["lines"] for row in split(line)]
    groups = {}
    for index, line in enumerate(rows):
        groups.setdefault(together(line), []).append(index)

    aliases = gossip_aliases or {}
    for (kind, npc, body, _), indexes in groups.items():
        voice = body_voice.get((kind, npc, body)) or voices.get((kind, npc))
        group = [rows[index] for index in indexes]
        if not voice or any(voice == written[line["lineId"]] for line in group):
            continue

        folder = subfolder_from_line_id(group[0]["lineId"])
        names = [split_player_gender_prefix(line["fileName"]) for line in group]
        base = names[0][1]
        alternates = aliases.get(base, ()) if folder in ALIASED_FOLDERS else ()
        prefixes = [prefix for prefix, _ in names]
        required = ("m-", "f-") if "" in prefixes else prefixes
        for stem in (base, *alternates):
            replacement = variant_file_name(stem, voice)
            if f"{folder}/{replacement}" not in stems and not all(
                f"{folder}/{prefix}{replacement}" in stems for prefix in required
            ):
                continue
            for index, line, prefix in zip(indexes, group, prefixes):
                rows[index] = {**line, "lineId": variant_line_id(line["lineId"], voice),
                               "fileName": f"{prefix}{replacement}", "voice": voice}
            break
    return {**corpus, "lines": rows}

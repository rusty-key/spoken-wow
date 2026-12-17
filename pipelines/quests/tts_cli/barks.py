"""NPC barks: the game's greeting, farewell and pissed clips per NPC type, and our text for them.

Inputs are voice/npc-sounds.json (make npc-sounds: every NPCSounds row's clips by kind, and the
type that reads the row) and a transcript of the clips by file id, made locally from the game's
audio, which never enters the repo or the database. corpus_db.import_barks writes both, and the
database writes the barks each type wants (npc_bark_fill, migration 0162).
"""
from __future__ import annotations

from tts_cli.naming import parse_bark_type

KINDS = ("greeting", "farewell", "pissed")


def _files(row: dict) -> set:
    return {file for kind in KINDS for file in row[kind]}


def set_rows(sets: dict) -> list[dict]:
    """npc_bark_set rows. A set with no type whose files all belong to one typed set takes that
    set's type: muting the typed set mutes those files too, and its NPCs would go silent."""
    typed = {set_id: row for set_id, row in sets.items() if row["voice"]}
    rows = []
    for set_id, row in sets.items():
        voice = row["voice"]
        if not voice:
            files = _files(row)
            owners = {typed[other]["voice"] for other in typed if files <= _files(typed[other])}
            voice = owners.pop() if len(owners) == 1 else None
        race, gender, flavor = parse_bark_type(voice) if voice else (None, None, None)
        rows.append({"setId": int(set_id), "race": race, "gender": gender, "flavor": flavor,
                     **{kind: sorted(row[kind]) for kind in KINDS}})
    return sorted(rows, key=lambda row: row["setId"])

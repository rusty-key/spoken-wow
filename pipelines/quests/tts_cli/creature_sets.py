"""Which of the game's NPC voice sets each creature greets in, from Forever's own display table.

Guessing the set from an NPC's race, gender and flavor plays both voices for one with a voice of
its own (most named NPCs), whose set is never muted. A creature drawn with displays of two sets has
no one answer, and is left to the guess. One the game gives no voice has set 0: guessed, it would
greet where the game is silent.
"""
from __future__ import annotations

from tts_cli.wago import table


def creature_sets(display_rows, sound_of_display: dict) -> dict:
    """{npcId: setId} for each creature whose displays all name one NPCSounds set, 0 for none.
    `display_rows` are (entry, display id); `sound_of_display` maps a display to its set. A display
    it lacks leaves its creature out."""
    sets = {}
    for entry, display in display_rows:
        sets.setdefault(int(entry), set()).add(sound_of_display.get(int(display)))
    return {entry: found.pop() for entry, found in sorted(sets.items()) if len(found) == 1 and None not in found}


def forever_display_sounds() -> dict:
    """{display id: NPCSoundID}."""
    return {int(row["ID"]): int(row["NPCSoundID"] or 0) for row in table("CreatureDisplayInfo")}

"""Which of the game's NPC voice sets each creature greets in, from Forever's own display table.

The addon plays a creature's bark only when that creature's own set is muted. Guessing the set
from the NPC's race, gender and flavor fails for an NPC with a voice of its own (most named
NPCs): its set is never muted, and both voices would play. A creature drawn with displays of
two sets has no one answer, and is left to the guess. One the game gives no voice has set 0, which
no pack voices: guessed, it would greet where the game is silent.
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
    """{display id: NPCSoundID} from Forever's CreatureDisplayInfo."""
    return {int(row["ID"]): int(row["NPCSoundID"] or 0) for row in table("CreatureDisplayInfo")}

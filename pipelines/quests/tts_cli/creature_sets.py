"""Which of the game's NPC voice sets each creature greets in, from Forever's own display table.

The addon plays a creature's bark only when that creature's own set is muted. Guessing the set
from the NPC's race, gender and flavor fails for an NPC with a voice of its own (most named
NPCs): its set is never muted, and both voices would play. A creature drawn with displays of
two sets has no one answer, and is left to the guess.
"""
from __future__ import annotations

import csv
import os
import urllib.request

FOREVER_BUILD = "1.60.1.70959"
WAGO_CACHE = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                          "lib", "cache", "wago")


def creature_sets(display_rows, sound_of_display: dict) -> dict:
    """{npcId: setId} for each creature whose displays all name one NPCSounds set.
    `display_rows` are (entry, display id); `sound_of_display` maps a display to its set, 0 for none."""
    sets = {}
    for entry, display in display_rows:
        sets.setdefault(int(entry), set()).add(int(sound_of_display.get(int(display), 0)))
    return {entry: found.pop() for entry, found in sorted(sets.items()) if len(found) == 1 and 0 not in found}


def forever_display_sounds(build: str = FOREVER_BUILD) -> dict:
    """{display id: NPCSoundID} from Forever's CreatureDisplayInfo, in the cache pipelines/lib/wago.mjs keeps."""
    path = os.path.join(WAGO_CACHE, f"CreatureDisplayInfo-enUS-{build}.csv")
    if not os.path.exists(path):
        os.makedirs(WAGO_CACHE, exist_ok=True)
        url = f"https://wago.tools/db2/CreatureDisplayInfo/csv?build={build}&locale=enUS"
        request = urllib.request.Request(url, headers={"User-Agent": "curl/8.0"})
        with urllib.request.urlopen(request) as response, open(path, "wb") as out:
            out.write(response.read())
    with open(path, encoding="utf-8") as f:
        return {int(row["ID"]): int(row["NPCSoundID"] or 0) for row in csv.DictReader(f)}

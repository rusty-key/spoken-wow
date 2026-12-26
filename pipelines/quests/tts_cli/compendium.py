"""How Azeroth's Compendium lists a quest (addons/Spoken_Quests/Data/Compendium.lua): one line of Lua
per quest, written the same way for the addon's own data (tools/export_compendium.py) and for the
quests a voice pack brings (tts_cli/pack_content.py), so the addon reads both alike.
"""
import re

from tts_cli.lua import lua_string

#: The client languages a QuestSort's or a chain's name is written in, besides English.
LOCALES = ["deDE", "esES", "esMX", "frFR", "ptBR", "ruRU", "koKR", "zhCN", "zhTW"]
#: The races by side, as AllowableRaces bits (ChrRaces.PlayableRaceBit): Human, Dwarf, Night Elf,
#: Gnome and High Order Skyborne; Orc, Undead, Tauren, Troll and Windshaper Skyborne. Classic's
#: eight are bits 0-7 (race id less one), Forever's Skyborne 32 and 33.
SIDE_RACES = {"alliance": 1 | 4 | 8 | 64 | 1 << 32, "horde": 2 | 16 | 32 | 128 | 1 << 33}
PLAYABLE_RACES = SIDE_RACES["alliance"] | SIDE_RACES["horde"]


def playable_races(mask):
    """The playable races a race mask (PlayableRaceBit, as Forever's client has it) lets take a
    quest, 0 for anyone. The bits kept are all below 2^53, so a Lua number holds the mask exactly."""
    races = mask & PLAYABLE_RACES
    return 0 if races == PLAYABLE_RACES else races


class LuaText(str):
    """Lua written as it is: a chain's name read back from a file this wrote (parse_quest_line)."""


def lua_name(name):
    if isinstance(name, LuaText):
        return str(name)
    if isinstance(name, int):
        return str(name)
    locs = [f"{l} = {lua_string(name[l])}" for l in LOCALES if name.get(l)]
    return "{ %s }" % ", ".join([lua_string(name["enUS"])] + locs)


def quest_line(qid, title, zones=(), group=None, races=0, classes=0, prev=None, name=None, dungeon=None,
               ender=None, notext=False):
    parts = [lua_string(title)]
    if zones:
        parts.append("zones = { %s }" % ", ".join(str(z) for z in zones))
    if dungeon and zones:
        parts.append(f"dungeon = {dungeon}")
    if isinstance(group, str):
        parts.append(f"sort = {lua_string(group)}")
    elif group:
        parts.append(f"sort = {group}")
    if prev:
        parts.append(f"prev = {prev}")
    if name is not None:
        parts.append(f"name = {lua_name(name)}")
    if ender:
        kind, npc = ender.split(":")
        parts.append(f"{'enderObject' if kind == 'gameobject' else 'ender'} = {npc}")
    # Every race or class, or none named, is anyone, and goes unsaid. Classes are Classic's nine
    # (bits by id less one); the DB's "all" is every bit set.
    races = playable_races(races)
    if races:
        parts.append(f"races = {races}")
    classes = classes & 0x5DF
    if classes and classes != 0x5DF:
        parts.append(f"classes = {classes}")
    if notext:
        parts.append("notext = true")
    return f"\t\t[{qid}] = {{ {', '.join(parts)} }},"


#: One quest's line, as quest_line writes it.
ENTRY = re.compile(r"^\t\t\[(-?\d+)\] = \{ .* \},$")


def read_existing(path):
    """The quest and sort lines of a file this wrote, as they are. An older file's dungeon names
    are left behind: Spoken's Data/Dungeons.lua has them."""
    quest_lines, sort_lines, into = {}, {}, None
    with open(path, encoding="utf-8") as f:
        for line in f.read().splitlines():
            if line == "\tquests = {":
                into = quest_lines
            elif line == "\tsorts = {":
                into = sort_lines
            elif line == "\t},":
                into = None
            elif into is not None and ENTRY.match(line):
                into[int(ENTRY.match(line).group(1))] = line
    return quest_lines, sort_lines

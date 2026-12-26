"""The quests a voice pack carries that the addon's Data/Compendium.lua and Data/QuestText.lua lack,
as its content (docs/contributors/CONTENT-PACKS.md), written by the code that writes those files so
the addon reads both alike.

The build reads no database, so a quest the addon does not list has its title alone: the zones,
races and chains export_compendium gives a quest come from the English corpus, the world database
and Forever's client data, none of which has it. The Compendium files it under Place Unknown.
"""
from tts_cli.compendium import quest_line
from tts_cli.lua import lua_string
from tts_cli.naming import parse_quest_file_name
from tts_cli.quest_text import MOMENTS, in_game, text_entries

SECTION = "quests"


def _rank(prefix, rest, name):
    # The moment's own file before a player gender's, a wording's or a voice's: the words most
    # players are shown.
    return (bool(rest), bool(prefix), name)


def pack_quests(stems, words, titles, listed, worded):
    """(quest lines, texts) for the quests of `stems` (the store stems of the pack's share: its audio
    and its lines with no take) that the addon lacks: a Compendium line for each quest
    not `listed` that has a title in `titles`, and SpokenQuestsText's {moment: text} for each quest not `worded`, from `words` ({stem: text}).
    A quest with no title is left out, as export_compendium leaves one: there is nothing to list it
    by, and so are its words."""
    found = {}
    for stem in stems:
        folder, _, name = stem.partition("/")
        parts = parse_quest_file_name(name) if folder == "quests" else None
        if parts:
            prefix, quest, moment, rest = parts
            found.setdefault(quest, {}).setdefault(moment, []).append((_rank(prefix, rest, name), stem))
    lines, texts = {}, {}
    for quest, moments in sorted(found.items()):
        title = titles.get(quest)
        if not in_game(quest, title):
            continue
        if quest not in listed and title:
            lines[quest] = quest_line(quest, title)
        if quest not in worded and (quest in listed or quest in lines):
            kept = {}
            for moment in MOMENTS:
                said = [words[stem] for _, stem in sorted(moments.get(moment, ())) if words.get(stem)]
                if said:
                    kept[moment] = said[0]
            if kept:
                texts[quest] = kept
    return lines, texts


def render(guard, addon, language, lines, texts):
    """The pack's content file: `guard` (the Lua that returns where it should not be built), then
    its entry in SpokenPackContent."""
    out = [guard,
           "SpokenPackContent = SpokenPackContent or {}\n",
           f"table.insert(SpokenPackContent, {{ addon = {lua_string(addon)}, language = {lua_string(language)}, "
           f"section = {lua_string(SECTION)}, data = {{\n",
           "\tquests = {\n", *(line + "\n" for _, line in sorted(lines.items())), "\t},\n",
           "\ttext = {\n", text_entries(texts, "\t\t"), "\t},\n",
           "} })\n"]
    return "".join(out)

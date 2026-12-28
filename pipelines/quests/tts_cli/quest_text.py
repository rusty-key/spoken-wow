"""Each quest's words, for its page in Azeroth's Compendium (addons/Spoken_Quests/UI/QuestsTab.lua).

tools/export_quest_text.py writes them to addons/Spoken_Quests/Data/QuestText.lua. The client
gives a quest's words only while its window is open, so a quest done before Spoken Quests was
installed would have none to show: the English ships with the addon instead.

The page shows the offer, the progress line said while the quest is under way, and the hand-in
(accept, progress, complete). The corpus has a line per giver and per player gender, so a moment
can have several. One text is kept for each:

- `originalText`, the world database's, with the game's placeholders left in ($N, $C, $R,
  $G male:female; and $B) for the addon to fill for the player as the client does. A quest's
  gendered pair (`:m`, `:f`) has one such text, so the pair is one entry.
- `$<n>oa`, the amount of the quest's nth objective (a Craftsman's Writ's "requesting $2oa
  Crafted Solid Shot"), is the same for every player, so it is written in here from Forever's
  client data (`objective_amounts`). A quest whose amount is not known keeps the token.
- Where givers' words differ (the Runecloth donations, quest ids the database reuses), the
  text most of the moment's lines have; on a tie, the one that comes first in the corpus.
- An ignored line (corpus/ignored.json) is left out, as it is from every pack.
- A quest the Compendium leaves out (`left_out`) has none: its page does not exist.
"""
import json
import os
import re
from collections import Counter

from tts_cli.lua import lua_string

#: The addon's file of them, which tools/export_quest_text.py writes.
DEFAULT_QUEST_TEXT_PATH = os.path.normpath(os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "addons", "Spoken_Quests", "Data", "QuestText.lua"))
#: The moments a quest's page shows, in the order a player meets them.
MOMENTS = ("accept", "progress", "complete")
#: `$2oa`: the amount of the quest's second objective.
AMOUNT = re.compile(r"\$(\d+)oa")


def objective_amounts(quest_sets: dict) -> dict:
    """{questID: [each objective's amount, in the client's order]} from Efficient Games'
    quests.enUS datasets ({build: data}, oldest first); a later build's record wins."""
    amounts = {}
    for data in quest_sets.values():
        for qid, quest in data.get("quests", {}).items():
            amounts[int(qid)] = [o.get("amount") for o in quest.get("objectives") or []]
    return amounts


def fill_amounts(text: str, amounts) -> str:
    """`text` with each `$<n>oa` it has an amount for written in; the rest are left."""
    def amount(match):
        n = int(match.group(1))
        known = amounts[n - 1] if amounts and 0 < n <= len(amounts) else None
        return str(known) if known is not None else match.group(0)
    return AMOUNT.sub(amount, text)


def in_game(quest_id: int, title: str) -> bool:
    """False for Blizzard's own debris: quest 1, the developers' test, and the ones marked
    not yet implemented. Neither the index nor the words list them."""
    return quest_id != 1 and "<NYI>" not in (title or "")


def removed_quests(overrides_path: str) -> set:
    """The quests the Compendium's hand corrections leave out, or none where there is no file."""
    if not os.path.isfile(overrides_path):
        return set()
    with open(overrides_path, encoding="utf-8") as f:
        entries = json.load(f).get("quests", [])
    return {qid for e in entries if e.get("remove") for qid in ([e["id"]] if "id" in e else e["ids"])}


def left_out(corpus: dict, ignored=(), removed=()) -> set:
    """The quests the Compendium does not list, by one rule its index and its words both read:
    Blizzard's debris (in_game), a quest every line of which is ignored (corpus/ignored.json,
    the site's line_ignore), and `removed`, the hand corrections' removals. Those are the list
    until line_ignore holds them; a quest ignored there needs no removal here."""
    out, ignored_only = set(removed), {}
    for line in corpus["lines"]:
        quest = line.get("questId")
        if not quest or line["source"] not in MOMENTS:
            continue
        if not in_game(quest, line.get("questTitle")):
            out.add(quest)
        ignored_only[quest] = ignored_only.get(quest, True) and line["lineId"] in ignored
    return out | {quest for quest, every in ignored_only.items() if every}


def quest_text(corpus: dict, ignored=(), removed=(), amounts=None) -> dict:
    """{questID: {moment: text}} for every quest the corpus has words for, save those
    left_out. `amounts` is objective_amounts'."""
    dropped = left_out(corpus, ignored, removed)
    texts = {}
    for line in corpus["lines"]:
        moment = line["source"]
        if moment not in MOMENTS or line["lineId"] in ignored or line["questId"] in dropped:
            continue
        text = (line.get("originalText") or "").replace("\r\n", "\n").replace("\r", "\n")
        text = fill_amounts(text, (amounts or {}).get(line["questId"]))
        if text:
            texts.setdefault(line["questId"], {}).setdefault(moment, []).append(text)
    out = {}
    for quest, moments in texts.items():
        out[quest] = {}
        for moment in MOMENTS:
            if moment in moments:
                counts = Counter(moments[moment])
                # max keeps the first of equals, and a Counter keeps the order texts were met in.
                out[quest][moment] = max(counts, key=counts.get)
    return out


HEADER = """-- AUTO-GENERATED by pipelines/quests/tools/export_quest_text.py. Do not edit by hand.
--
-- What each quest's NPC says when it is offered, while it is under way and when it is handed in,
-- in English, for the quest's page in Azeroth's Compendium (UI/QuestsTab.lua). From the committed
-- corpus (pipelines/quests/corpus/corpus.json.gz), so it needs no database. Regenerate with:
--   make quests-compendium-text
--
-- The game's placeholders are kept ($N, $C, $R, $G male:female; and $B): the addon fills them in
-- for the player. An objective's amount ($2oa) is written in from Forever's client data (Efficient
-- Games, CC BY 4.0). Where a quest's givers say different words, the words most of them say.
--
-- A global rather than a private namespace: a data file cannot reach into the addon's environment.

SpokenQuestsText = {
"""


#: How deep QuestText.lua's quest entries sit, which worded_quests reads them back by.
ENTRY_INDENT = "\t"


def text_entries(texts: dict, indent: str = ENTRY_INDENT) -> str:
    """{questID: {moment: text}} as SpokenQuestsText's entries, for the addon's file and a voice
    pack's content alike."""
    out = []
    for quest in sorted(texts):
        out.append(f"{indent}[{quest}] = {{\n")
        for moment in MOMENTS:
            text = texts[quest].get(moment)
            if text:
                out.append(f"{indent}\t{moment} = {lua_string(text)},\n")
        out.append(f"{indent}}},\n")
    return "".join(out)


def worded_quests(path: str = DEFAULT_QUEST_TEXT_PATH) -> set:
    """The quests a file render wrote has words for."""
    with open(path, encoding="utf-8") as f:
        return {int(quest) for quest in re.findall(rf"^{ENTRY_INDENT}\[(\d+)\] = \{{$", f.read(), re.M)}


def render(texts: dict) -> str:
    return HEADER + text_entries(texts) + "}\n"

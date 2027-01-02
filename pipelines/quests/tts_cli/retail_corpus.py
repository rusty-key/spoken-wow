"""Retail's quest text as import-corpus takes it (docs/platform/GAMES.md, *Importing Retail's
text*), checked and completed into the corpus shape Classic's file has."""
import gzip
import json
import re
from datetime import datetime, timezone

from tts_cli.corpus import SCHEMA_VERSION, english_skip_reason
from tts_cli.games import RETAIL
from tts_cli.naming import BROADCAST_SOURCES, filename_from_line_id

#: Retail is 10 and up, Classic's clients 1 and 2 (apps/web lib/contributions/client.ts).
RETAIL_MAJOR = 10
BUILD = re.compile(r"(\d+)\.(\d+)\.(\d+)/(\d+)")

QUEST_SOURCES = ("accept", "progress", "complete")
#: What a line cannot be stored without.
REQUIRED = ("lineId", "source", "originalText", "npcType", "npcId", "npcName", "race", "gender",
            "voice")

LINE_ID = re.compile(r"(q:[1-9]\d*:(accept|progress|complete)(:w[1-9]\d*)?"
                     r"|g:([0-9a-f]{32}|b\d+-[^:~]+|[a-z]{2}[A-Z]{2}-[0-9a-f]{32})"
                     r"|f:(\d+:[^:~]+|([a-z]{2}[A-Z]{2}-)?[0-9a-f]{32}))(:[mf])?")


class WrongGame(Exception):
    """A file of one game was given to the other game's import."""


def build_number(build):
    """'12.0.7/65432' as numbers that compare, or None where it is not a client build."""
    match = BUILD.fullmatch(build) if isinstance(build, str) else None
    return tuple(int(part) for part in match.groups()) if match else None


def is_retail_build(build) -> bool:
    number = build_number(build)
    return number is not None and number[0] >= RETAIL_MAJOR


def refuse_retail(corpus):
    """Throws where a file for Classic's tables is Retail's, or holds a line that is: the ids are
    the same, so a Retail text would replace Classic's with nothing to show for it."""
    if corpus.get("game", "classic") != "classic":
        raise WrongGame(f'the file is {corpus["game"]}\'s -- import it with --game {corpus["game"]}')
    for build in [corpus.get("build"), *(row.get("build") for row in corpus["lines"])]:
        if is_retail_build(build):
            raise WrongGame(f"the file holds text from {build}, a Retail build")


def _line(row, at, build):
    missing = [field for field in REQUIRED if row.get(field) in (None, "")]
    if missing:
        raise ValueError(f'line {at} has no {", ".join(missing)}')
    line_id, source = row["lineId"], row["source"]
    if not LINE_ID.fullmatch(line_id):
        raise ValueError(f"line {at}: {line_id!r} is not a line id")

    kind, *parts = line_id.split(":")
    if kind == "q" and (parts[1] != source or row.get("questId") != int(parts[0])):
        raise ValueError(f'line {at}: {line_id} is not {source!r} of quest {row.get("questId")}')
    if kind != "q" and source in QUEST_SOURCES or (kind == "f") != (source in BROADCAST_SOURCES):
        raise ValueError(f"line {at}: {line_id} is not a {source!r} line")

    file_name = filename_from_line_id(line_id)
    if row.get("fileName", file_name) != file_name:
        raise ValueError(f'line {at}: {line_id} is voiced in {file_name}, not {row["fileName"]}')
    line_build = row.get("build", build)
    if not is_retail_build(line_build):
        raise WrongGame(f"line {at}: {line_build!r} is not a Retail build")

    text = row.get("text") or row["originalText"]
    reason = english_skip_reason({"cleanedText": text, "voice_name": row["voice"]})
    return {
        "lineId": line_id,
        "source": source,
        "questId": row.get("questId"),
        "questTitle": row.get("questTitle"),
        "npcId": int(row["npcId"]),
        "npcName": row["npcName"],
        "npcType": row["npcType"],
        "race": row["race"],
        "gender": row["gender"],
        "flavor": row.get("flavor"),
        "voice": row["voice"],
        "playerGender": line_id[-1] if line_id[-2:] in (":m", ":f") else None,
        "text": text,
        "originalText": row["originalText"],
        "fileName": file_name,
        "generatable": reason is None,
        "skipReason": reason,
        "clientBuild": line_build,
    }


def retail_corpus(document, build) -> dict:
    """`document` as import_corpus_data takes it. `build` is the client build the text came from,
    for each line that names none of its own."""
    if not is_retail_build(build):
        raise WrongGame(f"--build {build} is not a Retail build, e.g. 12.0.7/65432")
    if document.get("game") != RETAIL:
        raise WrongGame('the file does not say "game": "retail", so it may be Classic\'s')
    lines = [_line(row, at, build) for at, row in enumerate(document["lines"], 1)]
    if not lines:
        raise ValueError("the file has no lines")
    corpus = {
        "game": RETAIL,
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": document.get("generatedAt")
        or datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "lines": lines,
        "spawns": document.get("spawns", {}),
    }
    # Absent is not empty: an empty list would take every answer of the last import away.
    for key in ("npcs", "npcBodies"):
        if key in document:
            corpus[key] = document[key]
    return corpus


def load_retail(path, build) -> dict:
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as f:
        return retail_corpus(json.load(f), build)

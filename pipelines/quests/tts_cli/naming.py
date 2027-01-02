"""Single source of truth for voiceline file naming and identity.

Filenames are load-bearing: the addon resolves a sound by looking its filename up in
SoundLengthLookupByFileName, so a name that differs by one character silently plays
nothing. Every filename in this project is derived here and nowhere else.

    quest lines     {questID}-{accept|complete}[-w{n}]   optional m-/f- prefix
    gossip lines    md5(original_text+race+gender)   optional m-/f- prefix
                    b{broadcastTextID}-{voice}
                    {lang}-md5(locale_text+race+gender)
    follow-up lines {broadcastTextID}-{voice}        optional m-/f- prefix
                    f[{lang}-]md5(text+race+gender)

lineId is a stable handle used by the corpus, the audio store and the web app. It is
deliberately not the filename, so references survive a naming change.

    q:{questID}:{source}[:w{n}][:{m|f}]
    g:{hash}[:{m|f}]
    g:b{broadcastTextID}-{voice}[:{m|f}]
    g:{lang}-{hash}[:{m|f}]
    f:{broadcastTextID}:{voice}[:{m|f}]
    f:[{lang}-]{hash}[:{m|f}]
    n:{gameFile}:{race}-{gender}[-{flavor}]    file n{gameFile}-{voice}, in barks/

A bark is an NPC type's own reading of one of the game's greeting, farewell or pissed clips,
named after the clip's file id. Its id names the type and its file the voice that reads the
type, as a follow-up's does, so a type moved to another voice gets new files. The `n` keeps it
apart from a follow-up's {broadcastTextID}-{voice}: the addon looks every sound's length up by
its bare file name, so two kinds of the same shape could name one key.

A gossip line's stem is whatever follows `g:`, in all three forms. The hash form is every
line that exists today. The other two are only minted for lines that have no English text to
hash: one whose BroadcastText id is known when it is created, named after the id and the
whole voice like a follow-up, and failing that one named after its own language's text. A
line keeps the form it was minted with; when it later turns out to be the same moment as
another, the two are linked (GossipAliases), never renamed. The dashes keep both new forms
from ever equalling a 32-hex hash.

A quest moment the game shows in more than one wording (another giver, or the same NPC to
another player) keeps its first as the plain id and file, and each other as `:w{n}` and
`-w{n}`, n from 1. Ordinals rather than text hashes, so every language shares the id: one
language's w1 translates another's. The addon picks a wording by the text on screen
(QuestWordingLookup), as it picks a gossip line.

Any of them in one more voice than the one its file was made in:

    {lineId}~{voice}                 file {fileName}-{voice}

An NPC speaks a line in its own voice. Where NPCs of different voices share a line, the file
already made keeps the voice it was made in, and each other voice is a file of its own: the
same words, named after the voice, as a follow-up line has always been. `~` sits outside every
other id's alphabet, so the plain id and the player-gender suffix read the same as ever.

A follow-up line - what an NPC says in chat after a quest is accepted or turned in, see
tts_cli/followup.py - is named after its words and the voice saying them, not after the quest
and not after md5(text + race + gender) the way gossip is. The words already have an id,
broadcast_text's, which the addon is handed by its own export; and the voice is the whole
voice, flavor included, because the rule for sharing a recording is that the same words share
a clip only among NPCs that sound alike. A quest file or a gossip hash is shared across
flavors and forces them to agree on one (tts_utils.resolve_flavors); this one never needs to.

A follow-up a player sent whose words have no broadcast_text id is named as a gossip line minted by
the site is, after its text: f:{md5(text + race + gender)}, or f:{lang}-{md5} in another language.
Its file has an `f` before that, f{md5} or f{lang}-{md5}: a greeting of the same words in the same
voice has the same md5, and the addon looks a file up by its bare name.

What an NPC says in chat with no quest behind it (source "chatter", the addon's Chatter.lua) is
named the same way, for the same reason: the words have a broadcast_text id and no quest. It shares
the follow-up's id, file and folder, so a chat line and a follow-up line of the same words in the
same voice are one recording.
"""
from __future__ import annotations

import re


FOLLOWUP = "followup"
BARKS = "barks"
CHATTER = "chatter"
#: The sources named after their broadcast_text id and voice: f:{broadcastTextId}:{voice}.
BROADCAST_SOURCES = frozenset({FOLLOWUP, CHATTER})
#: The sounds/ folders whose files GossipAliases ties together (gossip_text.gossip_aliases).
ALIASED_FOLDERS = frozenset({"gossip", FOLLOWUP})


def bark_type(race: str, gender: str, flavor: str | None) -> str:
    """An NPC type as one word, e.g. 'orc-female-standard', or 'bloodelf-female' with no flavor."""
    return "-".join(part for part in (race, gender, flavor) if part)


def parse_bark_type(name: str) -> tuple:
    """bark_type's inverse: 'orc-female-standard' -> ('orc', 'female', 'standard')."""
    race, gender, *flavor = name.split("-", 2)
    return race, gender, flavor[0] if flavor else None


def bark_line_id(game_file, race: str, gender: str, flavor: str | None) -> str:
    """E.g. 'n:557779:orc-female-standard'."""
    return f"n:{int(game_file)}:{bark_type(race, gender, flavor)}"


def bark_file_name(game_file, voice: str) -> str:
    """E.g. 'n557779-orc-female-standard'."""
    return f"n{int(game_file)}-{voice}"


def followup_stem(broadcast_text_id, voice: str) -> str:
    """The follow-up filename before any player-gender prefix, e.g. '4377-dwarf-male-standard'.

    int() because the id reaches here from a DataFrame column that holds NaN for every
    non-follow-up row, which makes pandas carry it as a float.
    """
    return f"{int(broadcast_text_id)}-{voice}"


def broadcast_gossip_stem(broadcast_text_id, voice: str) -> str:
    """A gossip line minted from its BroadcastText id, e.g. 'b6029-orc-female-standard'."""
    return f"b{int(broadcast_text_id)}-{voice}"


def localized_gossip_stem(lang: str, text_hash: str) -> str:
    """A gossip line minted in a language with neither English nor an id, e.g. 'deDE-<md5>'.

    `text_hash` is md5(locale text + race + gender), get_hash's shape for English.
    """
    return f"{lang}-{text_hash}"


def gossip_stem_rank(stem: str) -> int:
    """0 for a broadcast stem, 1 for an English hash, 2 for a localized one.

    The order in which one moment's stems are preferred: the id is the most stable name, and
    English is the corpus every pack has always been built from.
    """
    if stem.startswith("b") and "-" in stem:
        return 0
    if "-" in stem:
        return 2
    return 1


def filename_for_row(row) -> str:
    """Filename (without extension) the generator would produce for a dataframe row."""
    # Follow-up first: its row carries a quest, and would otherwise be named after it.
    if row["source"] in BROADCAST_SOURCES:
        base = followup_stem(row["broadcast_text_id"], row["voice_name"])
    elif row["quest"]:
        base = f'{row["quest"]}-{row["source"]}'
    else:
        base = row["templateText_race_gender_hash"]
    if row["player_gender"]:
        base = f'{row["player_gender"]}-{base}'
    return base


def line_id_for_row(row) -> str:
    """Stable identity for a dataframe row."""
    if row["source"] in BROADCAST_SOURCES:
        parts = ["f", str(int(row["broadcast_text_id"])), row["voice_name"]]
    elif row["quest"]:
        parts = ["q", str(row["quest"]), row["source"]]
    else:
        parts = ["g", row["templateText_race_gender_hash"]]
    if row["player_gender"]:
        parts.append(row["player_gender"])
    return ":".join(parts)


VOICE_SEPARATOR = "~"


def moment_of(line_id: str) -> str:
    """A line id without its :m/:f player-gender suffix: what its forms share in every language."""
    return line_id[:-2] if line_id[-2:] in (":m", ":f") else line_id


def moment_sql(column: str) -> str:
    """moment_of in SQL, for a lineId column."""
    return f"regexp_replace({column}, ':[mf]$', '')"


def every_line(corpus: dict) -> list:
    """The corpus's lines and, for a language's pack, the ones only that language has. For callers
    that write no words: `lines` are English, `nativeLines` are not."""
    return [*corpus["lines"], *corpus.get("nativeLines", ())]


WORDING_PREFIX = "w"


def _wording(part: str):
    """n for a `w{n}` id part, else None."""
    if part.startswith(WORDING_PREFIX) and part[1:].isdigit() and part[1:] != "0":
        return int(part[1:])
    return None


def quest_wording_line_id(quest, source: str, n: int) -> str:
    """Another wording of a quest moment, e.g. 'q:97287:accept:w1'."""
    return f"q:{quest}:{source}:{WORDING_PREFIX}{n}"


def quest_wording_file_name(quest, source: str, n: int) -> str:
    """Its file before any player-gender prefix, e.g. '97287-accept-w1'."""
    return f"{quest}-{source}-{WORDING_PREFIX}{n}"


def _quest_parts(line_id: str):
    """(the moment's stem, the line's stem, player gender or None) of an unvoiced quest id."""
    kind, quest, source, *rest = line_id.split(":")
    if kind != "q":
        raise ValueError(f"{line_id!r} is not a quest line")
    moment = f"{quest}-{source}"
    n = _wording(rest[0]) if rest else None
    if n is not None:
        rest = rest[1:]
    return moment, quest_wording_file_name(quest, source, n) if n else moment, rest[0] if rest else None


def quest_stem_from_line_id(line_id: str) -> str:
    """A quest line's file without player-gender prefix or voice: what the addon looks up."""
    return _quest_parts(split_voice(line_id)[0])[1]


def quest_moment_stem(line_id: str) -> str:
    """The stem of a quest line's moment, the same for every wording: QuestWordingLookup's key."""
    return _quest_parts(split_voice(line_id)[0])[0]


def several_wordings(moments: dict) -> dict:
    """{moment stem: {text: stem}} keeping only the moments with more than one wording: with one
    there is nothing to tell apart, and the addon names the file from the quest id alone."""
    return {moment: texts for moment, texts in moments.items() if len(set(texts.values())) > 1}


def variant_line_id(line_id: str, voice: str) -> str:
    """A line in one more voice than its file was made in."""
    return f"{line_id}{VOICE_SEPARATOR}{voice}"


def variant_file_name(file_name: str, voice: str) -> str:
    """Its file: the line's own name, player-gender prefix and all, then the voice."""
    return f"{file_name}-{voice}"


def split_player_gender_prefix(file_name: str) -> tuple[str, str]:
    if file_name.startswith(("m-", "f-")):
        return file_name[:2], file_name[2:]
    return "", file_name


_QUEST_FILE = re.compile(r"(\d+)-(accept|progress|complete)(.*)")


def parse_quest_file_name(file_name: str) -> tuple | None:
    """A quest line's file as (player-gender prefix, quest id, moment, what tells a wording or a
    voice apart), e.g. 'm-97287-accept-w1' -> ('m-', 97287, 'accept', '-w1'); None for another line's."""
    prefix, base = split_player_gender_prefix(file_name)
    match = _QUEST_FILE.fullmatch(base)
    return (prefix, int(match[1]), match[2], match[3]) if match else None


def split_voice(line_id: str) -> tuple:
    """(the line id it is a voice of, the voice), or (line_id, None) for a plain one."""
    base, separator, voice = line_id.partition(VOICE_SEPARATOR)
    return (base, voice) if separator else (line_id, None)


def filename_from_line_id(line_id: str) -> str:
    """Inverse of line_id_for_row, as far as the filename is concerned."""
    line_id, voice = split_voice(line_id)
    if voice:
        return variant_file_name(filename_from_line_id(line_id), voice)
    kind, *rest = line_id.split(":")
    if kind == "q":
        _moment, base, player_gender = _quest_parts(line_id)
        gender = [player_gender] if player_gender else []
    elif kind == "g":
        hash_, *gender = rest
        base = hash_
    elif kind == "f":
        base = followup_stem_from_line_id(line_id)
        gender = rest[1:] if _TEXT_STEM.fullmatch(rest[0]) else rest[2:]
    elif kind == "n":
        raise ValueError(f"a bark's file needs its voice, which {line_id!r} does not name: "
                         "use bark_file_name")
    else:
        raise ValueError(f"unknown lineId kind {kind!r} in {line_id!r}")
    if gender:
        base = f"{gender[0]}-{base}"
    return base


def gossip_hash_from_line_id(line_id: str) -> str:
    """The bare text hash for a gossip line, without any m-/f- prefix.

    Gossip lookup tables store the unprefixed hash: the addon adds the player's gender
    prefix at resolve time (DataModules:AddPlayerGenderToFilename) and falls back to the
    bare name, so storing a prefixed hash would make the line unreachable for the other
    gender.
    """
    line_id, voice = split_voice(line_id)
    kind, *rest = line_id.split(":")
    if kind != "g":
        raise ValueError(f"{line_id!r} is not a gossip line")
    return variant_file_name(rest[0], voice) if voice else rest[0]


#: The stem of a line named after its text: an English hash, or localized_gossip_stem's.
_TEXT_STEM = re.compile(r"(?:[a-z]{2}[A-Z]{2}-)?[0-9a-f]{32}")


def followup_key(line_id: str) -> int | str:
    """What FollowupLookup and FollowupText file a follow-up under: the broadcast_text id its id
    names, or the hash, with any language, of one named after its text."""
    name = split_voice(line_id)[0].split(":")[1]
    return name if _TEXT_STEM.fullmatch(name) else int(name)


def followup_stem_from_line_id(line_id: str) -> str:
    """A follow-up line's filename without any m-/f- prefix, for FollowupLookup.

    Unprefixed for gossip_hash_from_line_id's reason: the addon adds the player's gender
    prefix when it resolves the file, and falls back to the bare name.
    """
    line_id, voice = split_voice(line_id)
    kind, *rest = line_id.split(":")
    if kind != "f":
        raise ValueError(f"{line_id!r} is not a follow-up line")
    stem = f"f{rest[0]}" if _TEXT_STEM.fullmatch(rest[0]) else followup_stem(rest[0], rest[1])
    return variant_file_name(stem, voice) if voice else stem


def subfolder_from_line_id(line_id: str) -> str:
    """Which sounds/ subdirectory a line lives in."""
    kind = line_id.split(":", 1)[0]
    if kind == "q":
        return "quests"
    if kind == "g":
        return "gossip"
    if kind == "f":
        return FOLLOWUP
    if kind == "n":
        return BARKS
    raise ValueError(f"unknown lineId kind {kind!r} in {line_id!r}")

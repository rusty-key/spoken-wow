"""The folder a sound pack is built from: audio/{quests,gossip,followup}/*.mp3, gitignored.

Not a record of anything. Every take lives in the site's archive, and this folder is
assembled from the live ones right before a build (scripts/audio/sounds.mjs), under the
same filenames the addon resolves, so a file here is copied into a data module unchanged.
"""
import json
import os


DEFAULT_STORE_DIR = "audio"
#: One per lineId kind, as tts_cli/naming.py:subfolder_from_line_id names them. A kind missing
#: here is audio every walk below skips: the pack would ship its lookup entries and none of
#: its files.
SUBFOLDERS = ("quests", "gossip", "followup", "barks", "barks-mid", "barks-far")
#: What counts as audio when walking a directory. The folder itself is always mp3 - the
#: masters, as ElevenLabs made them - but scripts/quests/package-audio.sh stages a transcoded copy
#: and hands it to `build --store`, and that copy is ogg for the packs this project ships.
AUDIO_EXTENSIONS = (".mp3", ".ogg")
#: Each live take's word times, by store-relative stem, packed by sounds.mjs as the addon reads
#: them: the one thing a build needs that the corpus and the audio cannot give it.
WORD_TIMES_FILE = "word-times.json"
#: Each live take's words as its pack shows them, by stem, from sounds.mjs: a take's own words
#: are in no corpus.
TAKE_TEXT_FILE = "take-text.json"
LINE_TEXT_FILE = "line-text.json"
QUEST_TITLES_FILE = "quest-titles.json"
#: Each clip's length by stem, written by sounds.mjs when the store holds pointers, not audio.
DURATIONS_FILE = "durations.json"
#: Each line kept as sentence pieces, its pieces' lengths by stem ("3.44 2.6 5.1"), written by
#: sounds.mjs for a pointer build. Such a line is a folder, <stem>/01.ogg, 02.ogg ..., not a file.
PIECES_FILE = "pieces.json"
FIRST_PIECE = "01"
#: Each line's race and class variants by stem, as the addon reads them (scripts/lib/infill.mjs).
#: Their clips are in the line's folder, <stem>/03-r5.ogg, beside its pieces or its one file.
VARIANTS_FILE = "variants.json"


def _first_piece(folder: str, extensions) -> str:
    """The extension of a pieces folder's first piece, or None where `folder` is not one."""
    for ext in extensions:
        if os.path.isfile(os.path.join(folder, FIRST_PIECE + ext)):
            return ext
    return None


def _walk(directory: str, extensions=(".mp3",)) -> list:
    found = []
    for sub in SUBFOLDERS:
        path = os.path.join(directory, sub)
        if not os.path.isdir(path):
            continue
        for name in sorted(os.listdir(path)):
            full = os.path.join(path, name)
            if name.endswith(extensions) and os.path.isfile(full):
                found.append(f"{sub}/{name}")
            elif os.path.isdir(full):
                # A line kept as pieces is listed as the file it stands for.
                ext = _first_piece(full, extensions)
                if ext:
                    found.append(f"{sub}/{name}{ext}")
    return found


def stored_files(store_dir: str) -> list:
    """Every audio file in the store, as 'subfolder/name.ext'. A line kept as pieces is listed as
    'subfolder/name.ext' too, though it is the folder 'subfolder/name' (pieces_folder)."""
    return _walk(store_dir, AUDIO_EXTENSIONS)


def pieces_folder(store_dir: str, rel: str) -> str:
    """The folder of pieces `rel`, as stored_files lists it, stands for; None where it is a file."""
    if os.path.isfile(os.path.join(store_dir, rel)):
        return None
    folder = os.path.join(store_dir, os.path.splitext(rel)[0])
    return folder if os.path.isdir(folder) else None


def audio_extension(store_dir: str) -> str:
    """The one extension the store's audio uses, '.mp3' where there is none to find.

    A module resolves every sound through a single GetSoundPath, so it can ship one format
    and not two: a directory holding both is a half-finished transcode, and building from
    it would point half the lookup entries at files that are not there.
    """
    found = {os.path.splitext(rel)[1] for rel in stored_files(store_dir)}
    if len(found) > 1:
        raise ValueError(
            f"{store_dir} holds more than one audio format ({', '.join(sorted(found))}); "
            "a module can ship only one")
    return found.pop() if found else ".mp3"


def _stem_table(store_dir: str, name: str) -> dict:
    path = os.path.join(store_dir, name)
    if not os.path.isfile(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def word_times(store_dir: str) -> dict:
    """{stem: "0 .42 1.5"} for the takes that have times, empty for a store without the file."""
    return _stem_table(store_dir, WORD_TIMES_FILE)


def take_text(store_dir: str) -> dict:
    """{stem: words} for the takes that have words, empty for a store without the file."""
    return _stem_table(store_dir, TAKE_TEXT_FILE)


def line_text(store_dir: str) -> dict:
    """{line stem: words} for every current line of the store's language, recorded or not."""
    return _stem_table(store_dir, LINE_TEXT_FILE)


def quest_titles(store_dir: str) -> dict:
    """{quest id: title} in the store's language, empty for English or a store without the file."""
    return {int(quest_id): title for quest_id, title in _stem_table(store_dir, QUEST_TITLES_FILE).items()}


def pieces(store_dir: str) -> dict:
    """{stem: "3.44 2.6 5.1"} for the lines kept as pieces, empty for a store without the file."""
    return _stem_table(store_dir, PIECES_FILE)


def variants(store_dir: str) -> dict:
    """{stem: packed row} for the lines with race and class variants, empty for a store with none."""
    return _stem_table(store_dir, VARIANTS_FILE)


def durations(store_dir: str) -> dict:
    """{stem: seconds} for a store of pointers, None for a store of real clips."""
    path = os.path.join(store_dir, DURATIONS_FILE)
    if not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as f:
        return json.load(f)

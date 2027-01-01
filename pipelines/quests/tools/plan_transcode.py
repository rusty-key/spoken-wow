"""What scripts/quests/package-audio.sh should do with each file in the audio store.

One line per clip: `md5<TAB>kbps<TAB>action<TAB>relative path`, where the action is
`encode` or `copy`.

WHY THIS EXISTS RATHER THAN A LINE OF SHELL. A shipped pack holds one format, and the store
holds mp3 masters, so what happens to a file depends on two things: the format being shipped
and, when that format is the one the file is already in, its bitrate. LAME's -q:a 6 lands
around 65 kbps on this speech, so re-encoding a clip already at 64 kbps makes a file no
smaller and audibly worse - a second lossy pass over the first. Reading a bitrate is
mutagen's job and not ffmpeg's, and the md5 is free once the file is open anyway.

The threshold is a bitrate rather than a list of filenames because the store is not
homogeneous and will not stay so: a re-generated line replaces an inherited one at whatever
the current model produces, and that file should start being transcoded the day it lands.

Ignored lines are dropped here (tts_cli/ignores.py), so the expensive stage never sees a file
the module would leave out anyway.
"""
import argparse
import hashlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import mutagen.mp3  # noqa: E402
import mutagen.oggvorbis  # noqa: E402

from tts_cli.corpus import load_corpus  # noqa: E402
from tts_cli.ignores import BASE_LANG, ignored_files, ignored_path, load_ignored  # noqa: E402
from tts_cli.store import SUBFOLDERS  # noqa: E402

#: Above this, in kbps, a clip is worth transcoding into its own format again. Chosen just
#: over the 64 kbps of the pack this project inherited, which -q:a 6 cannot beat, and well
#: under the 128 kbps of everything the web app and the CLI generate today.
DEFAULT_THRESHOLD = 80


def plan_action(kbps: int, source_extension: str, target_extension: str,
                threshold: int = DEFAULT_THRESHOLD) -> str:
    """`encode` or `copy` for one clip.

    The bitrate gate only means anything when the formats match: comparing an mp3's bitrate
    against a Vorbis target would decide nothing, and copying the master into an ogg pack
    would leave the module with two formats and one GetSoundPath.
    """
    if source_extension != target_extension:
        return "encode"
    return "encode" if kbps > threshold else "copy"


def plan_clip(path: str, target_extension: str, threshold: int = DEFAULT_THRESHOLD) -> tuple:
    """`(kbps, action)` for one master in the store.

    A team's imported clip is kept as the Ogg it came as, under the store's .mp3 name. It is
    always encoded: a copy keeps the name, so it would ship as an Ogg called .mp3.
    """
    with open(path, "rb") as f:
        ogg = f.read(4) == b"OggS"
    if ogg:
        return round(mutagen.oggvorbis.OggVorbis(path).info.bitrate / 1000), "encode"
    kbps = round(mutagen.mp3.MP3(path).info.bitrate / 1000)
    return kbps, plan_action(kbps, os.path.splitext(path)[1], target_extension, threshold)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--store", default="audio")
    parser.add_argument("--corpus", default=None,
                        help="a corpus file to plan by, for tests; the database's (DATABASE_URL) without it")
    parser.add_argument("--language", default=BASE_LANG)
    parser.add_argument("--ignored", default=None, help="default: --language's export-ignores list")
    parser.add_argument("--format", default="mp3", choices=("mp3", "ogg"),
                        help="the format the pack will ship (default: mp3)")
    parser.add_argument("--threshold", type=int, default=DEFAULT_THRESHOLD,
                        help="kbps above which a clip is re-encoded into its own format "
                             "(default: 80)")
    args = parser.parse_args()

    target = "." + args.format
    if args.corpus:
        corpus = load_corpus(args.corpus)
    else:
        # The build's own reader: planned from another copy, a clip could be staged for a line the
        # build leaves out, or left out for one it ships.
        from tts_cli.corpus_db import read_corpus
        corpus = read_corpus(os.environ.get("SPOKEN_RELEASE_TEAM") or None, args.language)
    skip = set(ignored_files(corpus, load_ignored(args.ignored or ignored_path(args.language))))

    encode = copy = 0
    for sub in SUBFOLDERS:
        directory = os.path.join(args.store, sub)
        if not os.path.isdir(directory):
            continue
        for name in sorted(os.listdir(directory)):
            if not name.endswith(".mp3"):
                continue
            rel = f"{sub}/{name}"
            if rel in skip:
                continue

            path = os.path.join(directory, name)
            with open(path, "rb") as f:
                digest = hashlib.md5(f.read()).hexdigest()
            kbps, action = plan_clip(path, target, args.threshold)
            encode += action == "encode"
            copy += action == "copy"
            print(f"{digest}\t{kbps}\t{action}\t{rel}")

    print(f"{encode} to encode, {copy} copied as they are", file=sys.stderr)


if __name__ == "__main__":
    main()

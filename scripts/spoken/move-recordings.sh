#!/usr/bin/env bash
# Moves the voice packs' recordings out of Interface/AddOns, which the game goes over on every /reload,
# to Interface/SpokenAudio. Run it again after a pack updates. docs/spoken/RECORDINGS-FOLDER.md
#   move-recordings.sh <the game's folder, the one with Interface in it> [--back]
set -euo pipefail

game=${1:-}
back=${2:-}
if [ -z "$game" ] || { [ -n "$back" ] && [ "$back" != --back ]; }; then
    echo "usage: $0 <game folder, such as .../_forever_> [--back]" >&2
    exit 2
fi
addons="$game/Interface/AddOns"
moved="$game/Interface/SpokenAudio"
[ -d "$addons" ] || { echo "No Interface/AddOns in $game" >&2; exit 1; }
if pgrep -i '^wow(\.exe|classic|$)' >/dev/null 2>&1; then echo "Close the game first" >&2; exit 1; fi
if [ -n "$back" ]; then from=$moved to=$addons; else from=$addons to=$moved; fi

count=0
for pack in "$from"/Spoken*Audio*/; do
    [ -d "$pack" ] || continue
    name=$(basename "$pack")
    [ -d "$addons/$name" ] || continue
    for sounds in Sounds generated/sounds; do
        [ -d "$pack$sounds" ] || continue
        target="$to/$name/$sounds"
        # Going back, a pack updated since has its own, newer.
        if [ -n "$back" ] && [ -d "$target" ]; then echo "$name: AddOns has newer ones, left"; continue; fi
        rm -rf "$target"
        mkdir -p "$(dirname "$target")"
        mv "$pack$sounds" "$target"
        echo "$name: moved"
        count=$((count + 1))
    done
done
for pack in "$moved"/*/; do
    [ -d "$pack" ] || continue
    [ -d "$addons/$(basename "$pack")" ] || echo "$(basename "$pack"): its pack is gone, you can delete $pack"
done
if [ "$count" -eq 0 ]; then echo "Nothing to move"
elif [ -n "$back" ]; then echo "Now, in the game: /sp folder off"
else echo 'Now, in the game, the first time: /sp folder Interface\SpokenAudio'
fi

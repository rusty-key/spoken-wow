#!/usr/bin/env bash
# Moves the voice packs' sound files out of Interface/AddOns, which the game goes over on every
# /reload, to Sound/Spoken, where Spoken 3.17.0 and later also looks for them. Run it again after a
# pack updates. The guide is docs/spoken/RECORDINGS-FOLDER.md.
#   move-recordings.sh <the game's folder, the one with Interface in it> [--back]
# move-recordings.ps1 is the same for Windows: change both.
set -euo pipefail

die() { echo "$1" >&2; exit 1; }

game=${1:-}
back=${2:-}
if [ -z "$game" ] || [ $# -gt 2 ] || { [ -n "$back" ] && [ "$back" != --back ]; }; then
    echo "usage: $0 <game folder, such as .../_forever_> [--back]" >&2
    exit 2
fi
game=${game%/}
addons="$game/Interface/AddOns"
[ -d "$addons" ] || die "No Interface/AddOns in $game"

# The folder may be there in other letters, and Linux would make a second one.
entry() {
    local found
    found=$(find "$1" -mindepth 1 -maxdepth 1 -iname "$2" -print -quit 2>/dev/null || true)
    echo "${found:-$1/$2}"
}
sound=$(entry "$game" Sound)
moved=$(entry "$sound" Spoken)

# Behind a link may be another game's AddOns, and that game would look in its own Sound folder.
for dir in "$game/Interface" "$addons" "$sound" "$moved"; do
    if [ -L "$dir" ]; then die "$dir is a link to another folder, so nothing was moved."; fi
done
if [ -z "$back" ] && ! grep -qsF 'Sound\\Spoken' "$addons/Spoken/SoundUtils.lua"; then
    die "The Spoken in this game cannot play from Sound/Spoken. Update it to 3.17.0 or newer first."
fi
if ps -A -o comm=,args= | grep -Ei '/Contents/MacOS/(World of Warcraft|Wow)|^World of Warcraft( |$)|(^|[\\/ ])wow[^ \\/"]*\.exe( |$|")' >/dev/null; then
    die "Close the game first."
fi

has_audio() { [ -n "$(find "$1" -type f \( -iname '*.ogg' -o -iname '*.mp3' \) -print -quit)" ]; }

# Moves into $2 the files of $1 that $2 lacks, then deletes $1.
join() {
    local from=$1 to=$2 total done=0 file
    total=$(find "$from" -type f | wc -l | tr -d ' ')
    echo "  keeping files moved before that the pack in AddOns lacks: $total to check"
    while IFS= read -r -d '' file; do
        file=${file#"$from"/}
        if [ ! -e "$to/$file" ]; then
            mkdir -p "$(dirname "$to/$file")"
            mv "$from/$file" "$to/$file"
        fi
        done=$((done + 1))
        if [ $((done % 2000)) -eq 0 ]; then echo "  $done/$total"; fi
    done < <(find "$from" -type f -print0)
    rm -rf "${from:?}"
}

# Finishes a run that was stopped with the earlier files set aside.
settle() {
    [ -d "$1.old" ] || return 0
    if [ -d "$1" ]; then join "$1.old" "$1"; else mv "$1.old" "$1"; fi
}

count=0
for pack in "$addons"/Spoken*Audio*/; do
    pack=${pack%/}
    name=${pack##*/}
    [[ $name =~ ^Spoken[A-Za-z]*Audio ]] || continue
    store="$moved/$name"
    if [ -L "$pack" ] || [ -L "$store" ]; then echo "$name: a link, left"; continue; fi
    listed=$(sed -n 's/^## X-Spoken-Files: *\([0-9][0-9]*\).*/\1/p' "$pack/$name.toc" 2>/dev/null || true)
    present=$(find "$pack" -type f \( -iname '*.ogg' -o -iname '*.mp3' \) | wc -l)
    for sounds in Sounds generated/sounds; do
        inside="$pack/$sounds"
        outside="$store/$sounds"
        if [ -L "$inside" ] || [ -L "$outside" ]; then echo "$name: a link, left"; continue; fi
        settle "$outside"
        if [ -n "$back" ]; then
            [ -d "$outside" ] || continue
            if [ -d "$inside" ]; then
                if has_audio "$inside"; then
                    echo "$name: AddOns has its own files, which play first, so these were left: $outside"
                    continue
                fi
                rm -rf "${pack:?}/${sounds:?}"
            fi
            mkdir -p "$(dirname "$inside")"
            mv "$outside" "$inside"
        else
            if [ ! -d "$inside" ] || ! has_audio "$inside"; then continue; fi
            mkdir -p "$(dirname "$outside")"
            if [ -d "$outside" ]; then mv "$outside" "$outside.old"; fi
            if ! mv "$inside" "$outside"; then
                if [ ! -e "$outside" ] && [ -d "$outside.old" ]; then mv "$outside.old" "$outside"; fi
                die "$name could not be moved. It is still in AddOns."
            fi
            # Fewer files than the pack lists: the rest were moved before, perhaps by hand.
            if [ -n "$listed" ] && [ "$present" -ge "$listed" ]; then
                rm -rf "${store:?}/${sounds:?}.old"
            else
                settle "$outside"
            fi
        fi
        echo "$name: moved"
        count=$((count + 1))
    done
    rmdir "${store:?}/generated" "${store:?}" 2>/dev/null || true
done

for pack in "$moved"/Spoken*Audio*/; do
    [ -d "$pack" ] || continue
    pack=${pack%/}
    [ -d "$addons/${pack##*/}" ] || echo "${pack##*/}: its pack is gone, so you can delete $pack"
done
rmdir "${moved:?}" 2>/dev/null || true
if [ "$count" -eq 0 ]; then echo "Nothing to move."; else echo "Done. Start the game."; fi

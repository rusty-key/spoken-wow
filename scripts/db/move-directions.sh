#!/usr/bin/env bash
# Move the voice directions out of the originals, in production through a tunnel.
#
#   scripts/db/move-directions.sh                  # report only
#   scripts/db/move-directions.sh quests:deDE      # write that group, after asking
#   scripts/db/move-directions.sh "" <undo file>   # put back what a write changed, after asking
#
# Or `make web-move-directions`, which passes the droplet settings. Reports and undo files go to
# ~/.cache/spoken-move-directions: an undo file is the only record of what a write replaced, so it
# must outlive the checkout.
#
# Environment: see scripts/db/lib.sh. SOURCE_DB rehearses on that database instead.
set -euo pipefail

cd "$(dirname "$0")/../.."
# shellcheck source=scripts/db/lib.sh
. scripts/db/lib.sh

group=${1:-}
undo=${2:-}
[ -z "$group" ] || [ -z "$undo" ] || { echo "error: MOVE or UNDO, not both" >&2; exit 2; }
[ -z "$undo" ] || [ -f "$undo" ] || { echo "error: no file $undo" >&2; exit 2; }

if [ -n "${SOURCE_DB:-}" ]; then
  export DATABASE_URL=$SOURCE_DB
  target=${SOURCE_DB##*@}
else
  trap close_tunnel EXIT
  open_tunnel
  target=production
fi

kept=$HOME/.cache/spoken-move-directions
mkdir -p "$kept"
stamp=$(date +%Y%m%d-%H%M%S)
if [ -n "$undo" ]; then
  args=("--undo=$(cd "$(dirname "$undo")" && pwd)/$(basename "$undo")")
  asks="Put back what $undo lists, in $target?"
elif [ -n "$group" ]; then
  args=("--apply=$group" "--undo-to=$kept/undo-${group/:/-}-$stamp.json" "--out=$kept/plan-${group/:/-}-$stamp.json")
  asks="Move the directions of $group, in $target?"
else
  args=("--out=$kept/report-$stamp.json")
  asks=""
fi
if [ -n "$asks" ]; then
  read -r -p "$asks [y/N] " answer
  [ "$answer" = y ] || { echo stopped; exit 1; }
fi

cd apps/web
npx tsx --conditions=react-server scripts/move-directions.mts "${args[@]}"

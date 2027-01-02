#!/usr/bin/env bash
# Write every text file Spoken ships from production's database, before a release.
#
#   make addon-text
#
# Production is read through an ssh tunnel rather than from a synced local copy: the section syncs
# leave out entity_name, broadcast_text and npc, so quest titles, giver names and gossip would
# ship stale, and a full copy brings players' accounts onto this machine.
#
# What only the game's dump changes (FollowupLines.lua, QuestFaces.lua) is not here: it needs the
# MySQL world database, and no edit on the site reaches it.
#
# Environment, as make/droplet.mk's DB_ENV passes it: DROPLET, SSH, REMOTE_ROOT.
# SOURCE_DB reads that database instead, to rehearse on a local copy; never commit what it writes.
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/db/lib.sh
. scripts/db/lib.sh

# A file that loses more than this share of its size is a broken export until someone says not.
MAX_LOSS_PERCENT=10

# Every export a step writes lands under these.
WRITES=(addons pipelines/quests/corpus pipelines/readables/book-info.json)

# In this order: each step reads files the ones before it wrote.
STEPS=(
  "originals-check"
  "quests-export-ignores"
  "quests-compendium ARGS=--no-db"
  "quests-compendium-text"
  "quests-export-giver-names"
  "quests-export-gossip-text"
  "quests-export-chatter-lines"
  "quests-export-followup-text"
  "readables-export"
  "readables-book-info ARGS=--no-db"
  "compendium-languages"
  "places-lore-export"
  "places-languages"
  "places-forever-areas"
  "bosses-export"
  "stories-export"
)

# The report below compares with HEAD, so an earlier change would read as production's.
if [ -n "$(git status --porcelain -- "${WRITES[@]}")" ]; then
  echo "error: uncommitted changes under ${WRITES[*]}; commit or discard them first" >&2
  exit 1
fi

python=pipelines/quests/.venv/bin/python
[ -x "$python" ] || python=python3
"$python" -c 'import psycopg2' 2>/dev/null || {
  echo "error: the quests exports need psycopg2 in pipelines/quests/.venv:" >&2
  echo "  pipelines/quests/.venv/bin/pip install -r pipelines/quests/requirements.txt" >&2
  exit 1
}

trap close_tunnel EXIT
if [ -n "${SOURCE_DB:-}" ]; then
  export DATABASE_URL=$SOURCE_DB
else
  open_tunnel
fi
# The exports only read. This makes the server refuse anything else.
export PGOPTIONS="-c default_transaction_read_only=on"

total=${#STEPS[@]}
SECONDS=0
for i in "${!STEPS[@]}"; do
  eta=""
  [ "$i" -eq 0 ] || eta=", about $((SECONDS * (total - i) / i))s left"
  echo "==> [$((i + 1))/$total] ${STEPS[$i]} (${SECONDS}s$eta)"
  # DROPLET is emptied because check-synced compares LOCAL_DB with production and asks when they
  # differ; this run reads production itself.
  # shellcheck disable=SC2086 -- a step is a target and its arguments
  make --no-print-directory ${STEPS[$i]} DROPLET=
done
echo "==> [$total/$total] exported in ${SECONDS}s"

echo
echo "Changed (lines added, removed, file):"
git add --intent-to-add -- "${WRITES[@]}"
git diff HEAD --numstat -- "${WRITES[@]}"
if git diff HEAD --quiet -- "${WRITES[@]}"; then
  echo "nothing: the committed text matches production"
  exit 0
fi

suspect=0
while IFS= read -r path; do
  before=$(git cat-file -s "HEAD:$path" 2>/dev/null) || continue
  after=0
  [ ! -f "$path" ] || after=$(wc -c <"$path")
  if [ $((after * 100)) -lt $((before * (100 - MAX_LOSS_PERCENT))) ]; then
    echo "error: $path went from $before to $((after)) bytes" >&2
    suspect=1
  fi
done < <(git diff HEAD --name-only -- "${WRITES[@]}")
if [ "$suspect" = 1 ]; then
  echo "Find out why before committing: a broken export would ship with words missing." >&2
  exit 1
fi

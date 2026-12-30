#!/usr/bin/env bash
# Refuse to build a pack from data that production has moved past -- or ask first.
#
#   scripts/db/check-synced.sh <section>
#
# Compares deploy/web/sql/section_stamp.sql run here and on production. A pack is built
# from the local database, and production is upstream for every edit and every take, so a
# laptop that has not synced would ship what production has already corrected.
#
# Asks rather than deciding, because the droplet being unreachable is not the same thing as
# the data being wrong. With no droplet configured it says so and continues -- a clone with
# no access still has to be able to build. With no TTY, as in CI, the prompt fails closed;
# SYNC_CHECK=warn continues without asking, for a run that has only just synced.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

section=${1:?usage: check-synced.sh <section>}
corpus=$(corpus_table "$section")
stamp="$(dirname "$0")/../../deploy/web/sql/section_stamp.sql"
# A section whose tables have no serial id brings its own stamp.
own="$(dirname "$0")/../../deploy/web/sql/${section}_stamp.sql"
[ -f "$own" ] && stamp=$own
: "${LOCAL_DB:?LOCAL_DB is not set}"

if ! has_upstream; then
  echo "no droplet configured; skipping the $section freshness check"
  exit 0
fi

args="-tA -v corpus=$corpus -v source=$section -f -"
# shellcheck disable=SC2086 -- args is a flag list
there=$(upstream "psql \"\$DATABASE_URL\" $args" <"$stamp" 2>/dev/null || true)
# shellcheck disable=SC2086
here=$(psql "$LOCAL_DB" $args <"$stamp" 2>/dev/null || true)

if [ -z "$there" ]; then
  echo "could not read production's $section stamp; continuing without the check"
  exit 0
fi
if [ "$here" = "$there" ]; then
  echo "$section is in step with production"
  exit 0
fi

echo "the local $section data and production's disagree:"
echo "  local:      ${here:-(unreadable)}"
echo "  production: $there"
if [ "${here%% / npc *}" = "${there%% / npc *}" ]; then
  # $section-sync leaves npc alone, so running it would bring this same message back.
  echo "Only the creatures differ. Build from a fresh 'make web-db-pull' copy, or continue and ship what is here."
else
  echo "Run 'make $section-sync' first, or continue and ship what is here."
fi
[ "${SYNC_CHECK:-}" = warn ] && exit 0
printf 'Continue anyway? [y/N] '
read -r answer || answer=
[ "$answer" = y ] || { echo aborted; exit 1; }

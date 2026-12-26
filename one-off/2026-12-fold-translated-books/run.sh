#!/usr/bin/env bash
# ONE-OFF. Kept for the record; see README.md here and ../README.md. Not maintained.
#
#   one-off/2026-12-fold-translated-books/run.sh             dry run: reports and rolls back
#   one-off/2026-12-fold-translated-books/run.sh --apply     backs up to ~/spoken-backups, then commits
#
# From a laptop, against the droplet: needs SPOKEN_DROPLET and the deploy key (make/droplet.mk).
# To rehearse: SOURCE_DB=postgres://... NODE_PATH=<dir with pg> run.sh
set -euo pipefail
case "${1:-}" in "" | --apply) ;; *) echo "usage: run.sh [--apply]" >&2; exit 1 ;; esac
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../.."

export DROPLET=${DROPLET:-${SPOKEN_DROPLET:-}}
export SSH=${SSH:-ssh -i ${SPOKEN_DEPLOY_KEY:-$HOME/.ssh/id_spoken_deploy} -o IdentitiesOnly=yes}

if [ "${1:-}" = --apply ]; then
  mkdir -p ~/spoken-backups
  backup=~/spoken-backups/before-fold-$(date +%Y%m%d-%H%M%S).dump
  echo "==> backing up to $backup (about 200 MB)"
  scripts/db/remote.sh 'pg_dump "$DATABASE_URL" -Fc -t book_page -t book_line -t take -t regeneration_job -t report -t recording -t contribution -t text_override' > "$backup"
  ls -lh "$backup"
fi

echo "==> folding ${1:-(dry run)}"
# macOS tar otherwise adds ._ files.
COPYFILE_DISABLE=1 tar cz "one-off/$(basename "$here")" pipelines/lib pipelines/readables/tools/lib \
  | scripts/db/remote.sh "d=\$(mktemp -d); trap 'rm -rf \"\$d\"' EXIT; tar xz -C \"\$d\"; node \"\$d/one-off/$(basename "$here")/fold.mjs\" ${1:-}"

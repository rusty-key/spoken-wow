#!/usr/bin/env bash
# Run one bash command on the droplet with its app.env loaded, as the sync scripts do
# (lib.sh's upstream), whatever the droplet's login shell is. Stdin goes through.
#
#   scripts/db/remote.sh 'psql "$DATABASE_URL" -tA -f -'   (DROPLET, SSH and REMOTE_ROOT from make's DB_ENV)
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
upstream "${1:?usage: remote.sh '<bash command>'}"

# shellcheck shell=bash
# What the scripts that read production share: how to reach it, and which table holds each
# section's corpus. Sourced, not run.
#
# Environment, as the Makefiles pass it (make/droplet.mk's DB_ENV):
#   DROPLET, SSH, REMOTE_ROOT   how to reach production
#   LOCAL_DB                    this machine's database
#   SOURCE_DB                   instead of the droplet, read this database directly --
#                               for rehearsing against a local copy of production

REMOTE_ROOT=${REMOTE_ROOT:-/srv/spoken}

# Whether there is an upstream to read at all.
has_upstream() { [ -n "${SOURCE_DB:-}" ] || [ -n "${DROPLET:-}" ]; }

# Run a command against production's database, with $DATABASE_URL set to it -- or against
# SOURCE_DB when rehearsing. SQL goes on stdin rather than in the command, so its quotes
# never pass through ssh.
upstream() {
  if [ -n "${SOURCE_DB:-}" ]; then
    DATABASE_URL="$SOURCE_DB" bash -c "$1"
  else
    : "${DROPLET:?no droplet configured: export SPOKEN_DROPLET=deploy@<host>}"
    # The droplet's login shell need not be bash (it is fish), so bash runs the command. It goes
    # as base64, which no shell's quoting touches; stdin stays free for the SQL.
    local script
    script=$(printf '%s' "set -a; . $REMOTE_ROOT/shared/app.env; set +a; $1" | base64 | tr -d '\n')
    # shellcheck disable=SC2086 -- SSH carries its own flags
    $SSH "$DROPLET" "bash -c 'eval \"\$(printf %s $script | base64 -d)\"'"
  fi
}

# Reach production's Postgres through an ssh tunnel, and set DATABASE_URL to this end of it, for
# a tool only a workstation can run. The credentials are read from the droplet for the length of
# the script and never written down. The caller traps close_tunnel on EXIT.
tunnel=""
close_tunnel() { [ -z "$tunnel" ] || kill "$tunnel" 2>/dev/null || true; }
open_tunnel() {
  local port=${TUNNEL_PORT:-55432} remote
  : "${DROPLET:?no droplet configured: export SPOKEN_DROPLET=deploy@<host>}"
  # A port already taken would answer the wait below in the tunnel's place.
  ! nc -z 127.0.0.1 "$port" 2>/dev/null || {
    echo "error: port $port is in use; set TUNNEL_PORT to a free one" >&2; exit 1; }
  # -n: a backgrounded ssh with a terminal on stdin eats the keystrokes a later prompt waits for.
  # shellcheck disable=SC2086 -- SSH carries its own flags
  $SSH -n -N -o ExitOnForwardFailure=yes -L "$port:127.0.0.1:5432" "$DROPLET" &
  tunnel=$!
  for _ in $(seq 1 50); do
    nc -z 127.0.0.1 "$port" 2>/dev/null && break
    kill -0 "$tunnel" 2>/dev/null || break
    sleep 0.2
  done
  nc -z 127.0.0.1 "$port" 2>/dev/null || { echo "error: the tunnel did not come up" >&2; exit 1; }
  remote=$(upstream 'printf %s "$DATABASE_URL"' </dev/null)
  # The droplet's own address for its database, re-aimed at this end of the tunnel.
  DATABASE_URL=$(printf %s "$remote" | sed -E "s#@[^/]+/#@127.0.0.1:$port/#")
  export DATABASE_URL
}

# The table a section's text lives in.
corpus_table() {
  case "$1" in
    quests) echo quest_line ;;
    places) echo lore_line ;;
    readables) echo book_line ;;
    bosses) echo boss_line ;;
    *) echo "unknown section: $1" >&2; return 1 ;;
  esac
}

# pg_dump 16.10 and later wrap output in \restrict / \unrestrict, psql meta-commands an
# older psql fails on. Both clusters are ours, so strip them.
unrestrict() { sed -e '/^\\restrict/d' -e '/^\\unrestrict/d'; }

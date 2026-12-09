#!/bin/sh
# Disposable local cluster only. Never read a connection URL or touch an installed server.
set -eu
cd "$(dirname "$0")/.."
: "${PG_BINDIR:=$(pg_config --bindir)}"
d=$(mktemp -d /tmp/safevote-pg-XXXXXXXX)
cleanup() {
  if [ -f "$d/data/postmaster.pid" ]; then
    "$PG_BINDIR/pg_ctl" -D "$d/data" -m immediate -w stop >/dev/null || return
  fi
  rm -rf "$d"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
"$PG_BINDIR/initdb" -D "$d/data" -U sv_owner -E UTF8 --no-locale \
  --auth-local=trust --auth-host=reject >/dev/null
"$PG_BINDIR/pg_ctl" -D "$d/data" -l "$d/server.log" -o "-c listen_addresses='' -p 5432 -k $d" -w start >/dev/null
node "${1:-deploy/postgres/test.mjs}" "$d"

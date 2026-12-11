#!/bin/sh
# Disposable local cluster only. Never read a connection URL or touch an installed server.
set -eu
cd "$(dirname "$0")/.."
if [ -z "${PG_BINDIR:-}" ] && command -v pg_config >/dev/null 2>&1; then
  PG_BINDIR=$(pg_config --bindir)
fi
if [ -z "${PG_BINDIR:-}" ] || [ ! -x "$PG_BINDIR/initdb" ] || [ ! -x "$PG_BINDIR/pg_ctl" ]; then
  echo "Set PG_BINDIR to the PostgreSQL server bin directory containing initdb and pg_ctl. See docs/hosting.md." >&2
  exit 2
fi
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
script=${1:-deploy/postgres/test-format2.ts}
if [ "$#" -gt 0 ]; then shift; fi
node "$script" "$d" "$@"

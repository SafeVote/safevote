#!/bin/sh
# One disposable synthetic election per project. Never reuse an old database.
set -eu
cd "$(dirname "$0")/../.."
case "$#:${1-}" in
  0:|1:--test) ;;
  *) echo 'Use make stack or make stack-test.' >&2; exit 2 ;;
esac
if [ "$(uname -s)" != Linux ] || [ "$(id -u)" = 0 ]; then
  echo 'Run as a non-root user with a local Linux Docker Engine and Compose v2.' >&2
  exit 2
fi
docker compose version >/dev/null
umask 077
SV_STACK_DIR=$(mktemp -d /tmp/safevote-pg-XXXXXXXX)
SV_STACK_UID=$(id -u)
SV_STACK_GID=$(id -g)
COMPOSE_PROJECT_NAME=$(basename "$SV_STACK_DIR" | tr '[:upper:]' '[:lower:]')
export COMPOSE_PROJECT_NAME SV_STACK_DIR SV_STACK_UID SV_STACK_GID
compose() {
  docker compose -f deploy/container/compose.yaml "$@"
}
cleanup() {
  compose down --volumes --remove-orphans --rmi local || {
    echo "Compose cleanup failed. Retaining $SV_STACK_DIR for project $COMPOSE_PROJECT_NAME." >&2
    exit 1
  }
  rm -rf "$SV_STACK_DIR"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
# Bind individual files into different containers. Only the invoking user can
# traverse the parent directory on the host.
for role in bootstrap owner writer; do
  openssl rand -hex 32 > "$SV_STACK_DIR/$role"
  chmod 0444 "$SV_STACK_DIR/$role"
done
compose build poll provision
if [ "${1-}" = --test ]; then
  # Inspect the provision image without starting it or mounting credentials.
  provision_image=$(compose config --images provision)
  node tests/poll-container.ts --provision "$provision_image"
fi
compose up --wait --no-build postgres
if [ "${1-}" = --test ] && [ "${SV_CHECK_IMAGE_CONTENTS-}" = 1 ]; then
  python3 -IB deploy/container/image_contents.py postgres "$(compose ps -q postgres)"
fi
compose run --rm --no-deps -T provision
if [ "${1-}" = --test ]; then
  # Check the effective mounts and user, not just the Compose declarations.
  compose run --rm --no-deps -T -w /app poll sh -ec '
    test "$(id -u)" != 0
    test ! -w /app
    test ! -w /var/run/postgresql
    test -n "$PGPASSWORD"
    test -z "${SV_POLL_OWNER-}"
    test ! -e /run/secrets/owner
    test ! -e /run/secrets/bootstrap
    test ! -e /app/deploy/postgres/002_format2.sql
    test ! -e /app/deploy/postgres/provision-poll.ts
    test ! -e /app/build/web
    set -- /app/.lake/build/bin/*
    test "$#" = 1
    test "$1" = /app/.lake/build/bin/safevote
    test -x "$1"
  '
  SV_POLL_SOCKET=$SV_STACK_DIR node tests/test_poll.ts --postgres --compose
else
  work="$SV_STACK_DIR/files"
  mkdir "$work"
  echo "Save signing requests in $work. Copy any records you want to keep elsewhere before quitting."
  compose run --rm --no-deps -v "$work:$work" -w "$work" poll
fi

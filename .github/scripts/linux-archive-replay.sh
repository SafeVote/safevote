#!/bin/sh
# Put the real archive replay in a private mount and network namespace.
set -eu
if [ "$#" -ne 2 ]; then
  echo 'Usage: linux-archive-replay.sh KIT INVENTORY_SHA256' >&2
  exit 2
fi
kit=$(realpath -- "$1")
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -m 700 "$scratch/home" "$scratch/tmp"

sudo unshare --mount --propagation private --net /bin/sh -eu -c '
  uid=$1 gid=$2 scratch=$3
  shift 3
  for name in tar gtar gnutar bsdtar gzip gunzip zcat; do
    if [ -e "/usr/bin/$name" ]; then
      mount --bind /usr/bin/false "$(readlink -f "/usr/bin/$name")"
    fi
  done
  # A missing isolation capability must stop the test before configure.
  test "$(wc -l < /proc/net/dev)" -eq 3
  grep -Eq "^[[:space:]]*lo:" /proc/net/dev
  if /usr/bin/tar --version || /usr/bin/gzip --version; then
    echo "host archive executables remain available" >&2
    exit 1
  fi
  exec setpriv --reuid="$uid" --regid="$gid" --clear-groups --bounding-set=-all \
    --inh-caps=-all --ambient-caps=-all --no-new-privs -- env -i \
    PATH=/usr/bin:/bin LC_ALL=C HOME="$scratch/home" TMPDIR="$scratch/tmp" \
    /usr/bin/python3 -IB tests/replay_kit_archive_tools.py "$@"
' sh "$(id -u)" "$(id -g)" "$scratch" "$kit" --digest "$2"

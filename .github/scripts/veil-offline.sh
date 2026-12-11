#!/bin/sh
# Isolate restored checker probes and both measured model-group runs on Linux.
set -eu
sudo /usr/bin/unshare --net /bin/sh -ec '
  /usr/sbin/ip link set lo up
  uid=$1
  gid=$2
  shift 2
  exec /usr/bin/setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs "$@"
' sh "$(id -u)" "$(id -g)" /usr/bin/env -i \
  "PATH=$(dirname "$(command -v node)"):/usr/bin:/bin" "GITHUB_SHA=$GITHUB_SHA" \
  "ImageVersion=$ImageVersion" /usr/bin/python3 -IB .github/scripts/veil-trial.py "$@"

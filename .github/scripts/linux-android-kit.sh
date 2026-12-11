#!/bin/bash
# Restore the same approved kit twice, keeping only the compared outputs.
set -euo pipefail
kit=$(realpath -- "${1:?kit directory}")
digest=${2:?inventory SHA-256}
result=${3:?new result directory}
mkdir -m 700 "$result"
result=$(realpath -- "$result")
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
apk_path=source/ui/kotlin/build/outputs/apk/release/SafeVoteDesk-release-unsigned.apk
for name in first second; do
  work="$scratch/$name"
  if [[ "$name" == second ]]; then work="$work/deeper"; fi
  # Only the namespace setup needs privilege. The worker has no network
  # interfaces beyond its private loopback, which Gradle uses for local IPC.
  sudo unshare --net -- /bin/sh -ec '
    uid=$1 gid=$2
    shift 2
    ip link set dev lo up
    exec setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs \
      --bounding-set=-all --inh-caps=-all --ambient-caps=-all -- \
      env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin "$@"
  ' sh "$(id -u)" "$(id -g)" python3 -IB scripts/release-kit.py build "$kit" --digest "$digest" --output "$work"
  cp -- "$work/$apk_path" "$result/$name.apk"
  cp -- "$work/source/build/manifest.json" "$result/$name.json"
  rm -rf -- "$scratch/$name"
done
cmp "$result/first.json" "$result/second.json"
python3 -IB tests/check_android.py --compare-unsigned "$result/first.apk" "$result/second.apk"
(cd "$result" && sha256sum first.apk second.apk first.json second.json > SHA256SUMS)
cat "$result/SHA256SUMS"

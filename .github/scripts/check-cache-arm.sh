#!/usr/bin/env bash
# The regular job validates the archive marker and runs make doctor. This
# extra check establishes which payload was actually present before either.
set -eu
path=${1:?missing payload path}
prefix="core-trial-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}-"
case "$path" in
  "$ELAN_HOME/toolchains") family=pinned-lean-v1- ;;
  .lake/build) family=lake-build-v1- ;;
  *) exit 1 ;;
esac
fail() { echo "::error::Expected a $ARM restore of $family for this attempt"; exit 1; }
[[ "$PRIMARY" == "$prefix$family"* ]] || fail
case "$ARM" in
  cold)
    [[ -z "$MATCHED" && ( -z "$EXACT" || "$EXACT" == false ) && ! -e "$path" && ! -L "$path" ]] || fail ;;
  warm)
    [[ "$EXACT" == true && "$MATCHED" == "$PRIMARY" && -d "$path" && ! -L "$path" ]] || fail
    if [[ "$path" == .lake/build ]]; then
      for binary in safevote safevote-diagnostics safevote-sig; do test -x "$path/bin/$binary" || fail; done
    else
      # Use elan's exact on-disk spelling, as scripts/install-lean.sh does.
      pinned="$path/$(sed 's|/|--|g; s|:|---|g' < lean-toolchain)"
      test -s "$pinned/.pinned-archive-sha256" && test -x "$pinned/bin/lean" || fail
    fi ;;
  *) fail ;;
esac
echo "Verified $ARM restore state for $PRIMARY"

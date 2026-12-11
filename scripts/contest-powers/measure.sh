#!/bin/sh
# Run make test-archives first, then sh scripts/contest-powers/measure.sh.
# This native call count is neither a timing measurement nor a Wasm trace.
set -eu
cd "$(dirname "$0")/../.."
export PATH="$HOME/.elan/bin:$PATH"
src=scripts/contest-powers
lake --quiet --no-build build SafeVote:static Hash:static >&2 || {
    echo 'Run make test-archives to refresh the compiled modules.' >&2
    exit 1
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
lake env lean -c "$work/main.c" "$src/Measure.lean"
# Place the instrumented object before the archive, so the original
# ScalarPower object stays in the archive. No production files change.
lake env leanc -O3 -c .lake/build/ir/SafeVote/Profile/ScalarPower.c \
    -Dlp_safevote_SafeVote_Profile_power=sv_count_power -o "$work/scalar.o"
lake env leanc -O3 -o "$work/measure" "$work/main.c" "$src/counter.c" "$work/scalar.o" \
    .lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a
"$work/measure"

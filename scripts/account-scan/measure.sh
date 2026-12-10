#!/bin/sh
# From the repository root: sh scripts/account-scan/measure.sh [repetitions]
set -eu
cd "$(dirname "$0")/../.."
export PATH="$HOME/.elan/bin:$PATH"
runs=${1:-3}
case "$runs" in ''|*[!0-9]*|0*) echo 'Expected a positive repetition count' >&2; exit 1;; esac
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
src=scripts/account-scan
lake build SafeVote:static Hash:static SafeVote.Format2.AccountScan:c >&2
lake env lean -c "$work/main.c" "$src/Measure.lean"
# Recompile only these generated call sites, redirecting calls to wrappers.
# No changes to the checked modules, on-disk Lake objects, or runtime.
for mod in LockedLog AccountIndex AccountScan; do
    lake env leanc -O3 -c ".lake/build/ir/SafeVote/Format2/$mod.c" -o "$work/$mod.o" \
        -Dlp_safevote_SafeVote_Format2_LogEntry_decode=count_decode \
        -Dlp_safevote_SafeVote_Format2_BallotHeader_bind=count_bind \
        -Dlp_safevote_SafeVote_Format2_SignedBallot_verifyBound___redArg=count_verified
done
"${CC:-cc}" -O3 -I"$(lean --print-prefix)/include" -c "$src/counters.c" -o "$work/counters.o"
lake env leanc -O3 -o "$work/measure" "$work/main.c" "$work"/*.o \
    .lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a
echo 'method,accounts,rows,decodes,bindings,full_checks,stage_ns,setup_peak_bytes,process_peak_bytes'
i=1
while [ "$i" -le "$runs" ]; do
    methods='reference scan'
    if [ $((i % 2)) = 0 ]; then methods='scan reference'; fi
    for n in 1 16 64; do
        for method in $methods; do "$work/measure" "$method" "$n"; done
    done
    i=$((i + 1))
done

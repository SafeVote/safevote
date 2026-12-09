#!/bin/sh
# Close of the hosted rehearsal. SYNTHETIC DATA ONLY.
# Run by the hosted job of .github/workflows/container.yml. See README.md here.
#
# Does for the hosted profile what `node remote/cli.ts finish` does for the
# default services. After the deadline it freezes the hosted intake and rebuilds
# the board from the archive, signs the close as witnesses 1, 2 and 3, decrypts
# as guardians 1 and 3, tallies, and releases the verified record to the
# directory the ingress serves. One process reads every role's key from the
# rehearsal volume, which no real election may do.
#
# A step whose output exists is skipped, so a run that stopped can be started
# again. The witnesses sign one close for an election. Close this election here
# or with the default `finish` service, not both.
set -eu
umask 077
R=/data/rehearsal
W=/data/hosted
if [ -e /public/result.ndjson ]; then
  echo "The hosted rehearsal is already closed."
  exit 0
fi
PIN="$(cat /public/fingerprint.txt)"
SV_ELECTION_PIN="$PIN"
export SV_ELECTION_PIN
mkdir -p "$W"

if [ ! -e "$W/freeze.json" ]; then
  # A board without its summary is left from a run that stopped. Export it again.
  rm -f "$W/board.ndjson" "$W/freeze.part"
  node deploy/container/hosted.ts freeze /public /archive "$W/board.ndjson" > "$W/freeze.part"
  mv "$W/freeze.part" "$W/freeze.json"
fi
CLOSE="$(sed -n 's/.*"close":"\([0-9a-f]\{64\}\)".*/\1/p' "$W/freeze.json")"
if [ -z "$CLOSE" ]; then
  echo "The freeze summary names no close." >&2
  exit 1
fi

for i in 1 2 3; do
  if [ ! -e "$W/witness-$i.json" ]; then
    node remote/cli.ts witness "$R/witnesses/$i.json" "$W/board.ndjson" "$W/witness-$i.json"
  fi
done
if [ ! -e "$W/sealed.ndjson" ]; then
  node remote/cli.ts seal "$PIN" "$W/board.ndjson" "$W/sealed.ndjson" \
    "$W/witness-1.json" "$W/witness-2.json" "$W/witness-3.json" > /dev/null
fi
for i in 1 3; do
  if [ ! -e "$W/share-$i.json" ]; then
    node remote/cli.ts share "$R/guardians/$i.json" "$W/sealed.ndjson" "$W/share-$i.json"
  fi
done
if [ ! -e "$W/result.ndjson" ]; then
  node remote/cli.ts tally "$PIN" "$W/sealed.ndjson" "$W/result.ndjson" \
    "$W/share-1.json" "$W/share-3.json"
fi
node deploy/release.ts "$PIN" "$CLOSE" "$W/result.ndjson" /public
echo "Closed. The ingress now serves the record at /record."

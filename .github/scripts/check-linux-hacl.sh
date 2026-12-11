#!/bin/sh
# Compare the candidate with the untouched default pair, then load the
# relocated candidate for a real signed client session. Run from the root.
set -eu
sha256sum build/libsafevote.so build/libleanshared.so > "$RUNNER_TEMP/native-default.sha256"
./scripts/build-native.sh --private-hacl --fetch
sha256sum --check "$RUNNER_TEMP/native-default.sha256"
python3 -IB scripts/check-linux-draft-routing.py build/native-hacl/libsafevote.so
python3 -IB tests/test_native_selection.py
sha256sum build/native-hacl/libsafevote.so build/native-hacl/libleanshared.so > "$RUNNER_TEMP/native-candidate.sha256"

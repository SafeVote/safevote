#!/bin/sh
# Check prerequisites without downloading a toolchain or contacting a hosted service.
set -eu
cd "$(dirname "$0")/.."
failed=0
missing() { printf 'Missing  %s\n' "$1"; failed=1; }
if command -v "${LAKE:-lake}" >/dev/null 2>&1; then
  printf 'Found    Lake. First build uses %s\n' "$(cat lean-toolchain)"
else
  missing "Elan / Lake. Install from https://lean-lang.org/install/"
fi
# .node-version names the one Node that CI and the container image build with.
# A newer Node works for development. `make doctor PINNED=1` accepts that one only.
pinned=$(cat .node-version)
if command -v node >/dev/null 2>&1 && node -e 'const [a,b] = process.versions.node.split(".").map(Number);process.exit(a>24 || (a===24 && b>=12) ? 0 : 1)'; then
  found=$(node --version)
  if [ "$found" = "v$pinned" ]; then
    printf 'Found    Node %s, the version in .node-version\n' "$found"
  elif [ "${PINNED:-}" = 1 ]; then
    printf 'Wrong    Node %s. This build needs %s, the version in .node-version\n' "$found" "$pinned"
    failed=1
  else
    printf 'Found    Node %s. CI builds with %s, the version in .node-version\n' "$found" "$pinned"
  fi
else
  missing "Node 24.12 or newer. CI builds with $pinned. Install from https://nodejs.org/"
fi
if command -v npm >/dev/null 2>&1; then printf 'Found    npm %s\n' "$(npm --version)"
else missing "npm (included with Node)"
fi
if command -v cc >/dev/null 2>&1; then printf 'Found    C compiler\n'
else missing "C compiler for Lean executables"
fi
# The default web build compiles Lean to Wasm. Its fetch step checks out the
# two source trees with Git and fetches the pinned SDK. Only the legacy build also fetches HACL*.
if command -v python3 >/dev/null 2>&1 && python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))'; then
  printf 'Found    %s\n' "$(python3 --version)"
else
  missing "Python 3.9 or newer for the browser build"
fi
for tool in git curl tar; do
  if command -v "$tool" >/dev/null 2>&1; then printf 'Found    %s\n' "$tool"
  else missing "$tool for browser build dependencies"
  fi
done
if [ "$failed" -ne 0 ]; then exit 1; fi
printf 'Ready for make dev. No AWS account, database server or login is required.\n'

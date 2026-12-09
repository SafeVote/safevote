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
if command -v node >/dev/null 2>&1 && node -e 'const [a,b] = process.versions.node.split(".").map(Number);process.exit(a>24 || (a===24 && b>=12) ? 0 : 1)'; then
  printf 'Found    Node %s\n' "$(node --version)"
else
  missing "Node 24.12 or newer. Install from https://nodejs.org/"
fi
if command -v npm >/dev/null 2>&1; then printf 'Found    npm %s\n' "$(npm --version)"
else missing "npm (included with Node)"
fi
if command -v cc >/dev/null 2>&1; then printf 'Found    C compiler\n'
else missing "C compiler for Lean executables"
fi
if [ "$failed" -ne 0 ]; then exit 1; fi
printf 'Ready for make dev. No AWS account, database server or login is required.\n'

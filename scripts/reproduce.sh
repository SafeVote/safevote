#!/bin/sh
# Build one commit twice from nothing and compare everything that ships.
#
#   scripts/reproduce.sh                  exports HEAD into two temporary folders
#   scripts/reproduce.sh <tree> <tree>    builds two copies of the source that
#                                         are already unpacked, and keeps them
#
# The two builds differ in what should not matter: the folder and its depth,
# the time zone, the locale and the file mode mask. Each build runs
# `make manifest`, which writes the SHA-256 of every shipped file. The two
# manifests must be the same bytes. If they are not, this names every file that
# differs, keeps both trees and fails. docs/reproducible-builds.md says what a
# pass proves.
#
# Set KEEP=1 to keep the two trees after a pass. Set TMPDIR to choose where they
# go: the two builds take about 1.5 GB.
set -eu
cd "$(dirname "$0")/.."
top=$PWD
out=$top/build/reproduce
rm -rf "$out"
mkdir -p "$out"

# A locale other than C for the second build. An installed one avoids warnings.
locale=C.UTF-8
for candidate in de_DE.UTF-8 fr_FR.UTF-8 en_US.UTF-8; do
  if locale -a 2>/dev/null | tr -d - | grep -qix "$(printf %s "$candidate" | tr -d -)"; then
    locale=$candidate
    break
  fi
done

case $# in
  0)
    commit=$(git rev-parse HEAD)
    if [ -n "$(git status --porcelain)" ]; then
      echo "Note: this checks commit $commit. Changes that are not committed are not part of it."
    fi
    work=$(mktemp -d "${TMPDIR:-/tmp}/safevote-reproduce.XXXXXX")
    first=$work/a
    second=$work/b/a-deeper-and-longer-path/safevote
    mkdir -p "$first"
    git archive --format=tar -o "$work/source.tar" "$commit"
    tar -xf "$work/source.tar" -C "$first"
    # The second tree is unpacked under the other file mode mask as well.
    (umask 077 && mkdir -p "$second" && tar -xf "$work/source.tar" -C "$second")
    rm "$work/source.tar"
    keep=${KEEP:-}
    ;;
  2)
    commit=${COMMIT:-unknown}
    work=
    first=$(cd "$1" && pwd)
    second=$(cd "$2" && pwd)
    if [ "$first" = "$second" ]; then
      echo "Name two different folders." >&2
      exit 2
    fi
    keep=1
    ;;
  *)
    echo "Usage: scripts/reproduce.sh [<tree> <tree>]" >&2
    exit 2
    ;;
esac

# build <name> <tree> <time zone> <locale> <file mode mask>
build() {
  printf 'Building the %s copy in %s\n  time zone %s, locale %s, file mode mask %s\n' "$1" "$2" "$3" "$4" "$5"
  start=$(date +%s)
  if ! (cd "$2" && umask "$5" && TZ=$3 LANG=$4 LC_ALL=$4 make manifest COMMIT="$commit") >"$out/$1.log" 2>&1; then
    tail -n 30 "$out/$1.log" >&2
    echo "The $1 build failed. Its output is in $out/$1.log and its tree is $2" >&2
    exit 1
  fi
  cp "$2/build/manifest.json" "$out/$1.json"
  echo "  built in $(($(date +%s) - start)) seconds"
}

echo "Reproducing commit $commit"
build first "$first" UTC C 022
build second "$second" Asia/Kolkata "$locale" 077

if node scripts/manifest.ts compare "$out/first.json" "$out/second.json"; then
  mv "$out/first.json" "$out/manifest.json"
  rm "$out/second.json"
  if [ -n "$work" ] && [ -z "$keep" ]; then rm -rf "$work"; fi
  echo "Reproducible: both builds shipped the same bytes. The manifest is build/reproduce/manifest.json"
else
  echo "NOT reproducible. The two trees are kept for inspection:" >&2
  echo "  $first" >&2
  echo "  $second" >&2
  exit 1
fi

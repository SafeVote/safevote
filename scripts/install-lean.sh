#!/bin/sh
# Install elan and the Lean toolchain that lean-toolchain names, from release
# files whose SHA-256 is pinned in lean-toolchain.sha256. Each file is checked
# before anything in it is unpacked or run. Nothing is piped into a shell.
#
# It is meant to stand in for the elan install script in CI and in the
# container image. Neither uses it yet: it has run on macOS only, and
# docs/reproducible-builds.md lists what is left before the change.
# It installs into ELAN_HOME, by default ~/.elan, and needs curl, tar and zstd.
# It never replaces a toolchain that is already there: one that this script did
# not install stops it, because its bytes were never checked.
set -eu
cd "$(dirname "$0")/.."
pins=lean-toolchain.sha256
home=${ELAN_HOME:-$HOME/.elan}

case "$(uname -s) $(uname -m)" in
  "Linux x86_64") elan=x86_64-unknown-linux-gnu lean=linux ;;
  "Linux aarch64" | "Linux arm64") elan=aarch64-unknown-linux-gnu lean=linux_aarch64 ;;
  "Darwin arm64") elan=aarch64-apple-darwin lean=darwin_aarch64 ;;
  "Darwin x86_64") elan=x86_64-apple-darwin lean=darwin ;;
  *) echo "No Lean release is pinned for $(uname -s) $(uname -m)." >&2; exit 1 ;;
esac
toolchain=$(cat lean-toolchain)
case $toolchain in
  leanprover/lean4:v*) version=${toolchain#leanprover/lean4:v} ;;
  *) echo "lean-toolchain must name a release such as leanprover/lean4:v4.36.0." >&2; exit 1 ;;
esac
for tool in curl tar zstd; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Missing $tool, which this script needs." >&2; exit 1; }
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}
# pinned <file name>: the one line of the pin file whose address ends in that name.
pinned() {
  awk -v name="/$1" '
    !/^#/ && NF == 2 && substr($2, length($2) - length(name) + 1) == name { print; found++ }
    END { if (found != 1) exit 1 }' "$pins" ||
    { echo "$pins must have exactly one line for $1." >&2; exit 1; }
}
# fetch <file name>: download the pinned address to $work and stop unless the hash matches.
fetch() {
  line=$(pinned "$1")
  expected=${line%% *}
  address=${line##* }
  echo "Downloading $address"
  curl --proto '=https' --proto-redir '=https' --tlsv1.2 -sSfL --retry 3 -o "$work/$1" "$address"
  actual=$(sha256 "$work/$1")
  if [ "$actual" != "$expected" ]; then
    echo "The download does not match its pinned hash. Nothing was installed from it." >&2
    echo "  expected $expected" >&2
    echo "  received $actual" >&2
    exit 1
  fi
  echo "SHA-256 matches $pins: $expected"
}

if [ -x "$home/bin/elan" ]; then
  echo "Kept the elan already at $home/bin. This script did not check it."
else
  fetch "elan-$elan.tar.gz"
  tar -xzf "$work/elan-$elan.tar.gz" -C "$work"
  ELAN_HOME="$home" "$work/elan-init" -y --default-toolchain none --no-modify-path
fi

archive=lean-$version-$lean.tar.zst
expected=$(pinned "$archive")
expected=${expected%% *}
# elan keeps a toolchain in a folder named after it, with -- for / and --- for :.
directory=$home/toolchains/$(printf '%s' "$toolchain" | sed 's|/|--|g; s|:|---|g')
mark=$directory/.pinned-archive-sha256
if [ -f "$mark" ] && [ "$(cat "$mark")" = "$expected" ]; then
  echo "Lean $version is already installed from the pinned archive."
elif [ -e "$directory" ]; then
  echo "$directory exists and did not come from the pinned archive." >&2
  echo "Remove it and run this script again to install the checked toolchain." >&2
  exit 1
else
  fetch "$archive"
  rm -rf "$directory.partial"
  mkdir -p "$directory.partial"
  zstd -dc "$work/$archive" | tar -xf - -C "$directory.partial" --strip-components 1 --no-same-owner
  printf '%s\n' "$expected" >"$directory.partial/.pinned-archive-sha256"
  mv "$directory.partial" "$directory"
fi

# elan must find the toolchain here, or it would download another copy unchecked.
ELAN_HOME="$home" "$home/bin/elan" toolchain list | awk -v name="$toolchain" '$1 == name { found = 1 } END { exit !found }' ||
  { echo "elan does not list $toolchain after the install." >&2; exit 1; }
"$directory/bin/lean" --version

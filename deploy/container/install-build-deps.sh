#!/bin/sh
# Intermediate image stages only. Use fresh lists so a failed snapshot fetch
# cannot fall back to a live mirror or to metadata cached in the base image.
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chmod 755 "$work" # allow APT's unprivileged downloader to traverse it
mkdir "$work/lists"

# The base image does not yet have ca-certificates. APT verifies Debian's
# signatures, then we pin those signed bytes before APT installs any package.
archive=http://snapshot.debian.org/archive/debian/20261211T023316Z/
security=http://snapshot.debian.org/archive/debian-security/20261211T041510Z/
options='signed-by=/usr/share/keyrings/debian-archive-keyring.gpg check-valid-until=no'
cat > "$work/build.list" <<SOURCES
deb [$options] $archive bookworm main
deb [$options] $archive bookworm-updates main
deb [$options] $security bookworm-security main
SOURCES

build_apt() {
    apt-get -o Dir::Etc::sourcelist="$work/build.list" -o Dir::Etc::sourceparts=- \
        -o Dir::State::lists="$work/lists" -o Acquire::Retries=3 "$@"
}

check_release() {
    expected=$2
    set -- "$work/lists/"*_dists_"$1"_InRelease
    test "$#" = 1
    printf '%s  %s\n' "$expected" "$1" | sha256sum -c -
}

build_apt -o APT::Update::Error-Mode=any update
check_release bookworm 77737fa4b34f2693e982cc9ee35736816c35a7778fc2d326cc1bbf5b301fe1aa
check_release bookworm-updates 0a30b39e30be69e3d87bdda44c64c369d77b591faa0dcbe0a44fb1ae2f34baea
check_release bookworm-security e2975cc49bb499d37c2fb6c145f36b7c0c10fece37762e466bd2b6130f4c0639
build_apt install -y --no-install-recommends "$@"

#!/usr/bin/env bash
# Hosted Ubuntu runners only. Keep Playwright in charge of the package list.
set -euo pipefail

install_webkit() (
  local apt=$1 engines=$2 source status limit
  # Keep the file's suites and Signed-By keys. Only change the Ubuntu Azure
  # mirror, and restore the original inode even if the fallback fails.
  local prefix='^((URIs:|deb(-src)?([[:space:]]+\[[^]]+\])?)[[:space:]]+)'
  local mirror='https?://azure[.]archive[.]ubuntu[.]com/ubuntu/?([[:space:]]|$)'
  local backup=''
  trap 'if [[ -n "$backup" && -e "$backup" ]]; then sudo mv "$backup" "$source"; fi' EXIT
  # A working install of both engines can take nine minutes. Leave space
  # for a second mirror and cleanup within the workflow's twenty minutes.
  for limit in 600 480; do
    if timeout --kill-after=15 "$limit" make browser-engines ENGINE_FLAGS=--with-deps "ENGINES=$engines"; then
      exit 0
    else
      status=$?
    fi
    echo "::warning::Browser install ($limit second limit) exited with status $status."
    if [[ $status == 124 || $status == 137 ]]; then
      # Playwright's root package installer can outlive a timeout on make.
      sudo pkill -x apt-get || true
      sleep 5
      sudo dpkg --configure -a || true
    fi
    if [[ $limit == 600 ]]; then
      for source in "$apt/sources.list.d/ubuntu.sources" "$apt/sources.list"; do
        if [[ -f "$source" && ! -L "$source" ]] && grep -Eq "$prefix$mirror" "$source"; then
          [[ ! -e "$source.safevote.save" && ! -L "$source.safevote.save" ]] || exit 1
          backup="$source.safevote.save"
          echo 'Retrying with the Ubuntu primary archive.'
          sudo sed -E -i.safevote.save "s@$prefix$mirror@\\1https://archive.ubuntu.com/ubuntu/\\5@" "$source"
          break
        fi
      done
    fi
  done
  exit 1
)

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  # This helper may change the system mirror and clear a stalled apt job.
  # Only the disposable GitHub-hosted Linux jobs opt into that behavior.
  [[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == Linux ]] || exit 2
  [[ $1 == webkit || $1 == "chromium webkit" ]] || exit 2
  install_webkit /etc/apt "$1"
fi

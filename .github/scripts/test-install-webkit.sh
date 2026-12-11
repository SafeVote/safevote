#!/usr/bin/env bash
# No network or elevation. Simulate timeouts in a disposable apt tree.
set -euo pipefail
source .github/scripts/install-webkit.sh
status=0
RUNNER_ENVIRONMENT=self-hosted RUNNER_OS=Linux bash .github/scripts/install-webkit.sh webkit || status=$?
[[ $status == 2 ]]
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkdir "$dir/sources.list.d"
ubuntu=$dir/sources.list.d/ubuntu.sources
cat > "$dir/original" <<'EOF'
Types: deb
URIs: http://azure.archive.ubuntu.com/ubuntu/
Suites: resolute resolute-updates resolute-security
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: https://other.example/ubuntu/
Signed-By: /etc/apt/keyrings/other.gpg
EOF
cp "$dir/original" "$ubuntu"
echo 'deb https://example.org/ubuntu/ stable main' > "$dir/sources.list"
sed 's@http://azure.archive.ubuntu.com/ubuntu/@https://archive.ubuntu.com/ubuntu/@' "$dir/original" > "$dir/fallback"

sudo() {
  case "$1" in
    sed|mv) command "$@" ;;
    pkill|dpkg) : ;;
    *) exit 9 ;;
  esac
}
sleep() { :; }
timeout() {
  local limit=600
  if [[ -f "$dir/seen-1" ]]; then limit=480; fi
  [[ "$*" == "--kill-after=15 $limit make browser-engines ENGINE_FLAGS=--with-deps ENGINES=$expected" ]] || exit 8
  attempt=$((attempt + 1))
  cp "$ubuntu" "$dir/seen-$attempt"
  if [[ $attempt -lt $success ]]; then return 124; fi
}

check() {
  local success=$1 expected=$2 result=$3 actual=0 attempt=0
  rm -f "$dir"/seen-*
  install_webkit "$dir" "$expected" > "$dir/run.log" || actual=$?
  [[ $actual == "$result" ]]
  cmp "$dir/original" "$dir/seen-1"
  if [[ $success == 1 ]]; then
    [[ ! -f "$dir/seen-2" ]]
  else
    cmp "$dir/fallback" "$dir/seen-2"
  fi
  [[ ! -f "$dir/seen-3" ]]
  cmp "$dir/original" "$ubuntu"
  [[ ! -e "$ubuntu.safevote.save" ]]
  grep -Fxq 'deb https://example.org/ubuntu/ stable main' "$dir/sources.list"
}

check 1 webkit 0
check 2 'chromium webkit' 0
check 3 webkit 1
# Older apt format, with a keyring option. Other sources stay unchanged.
rm "$ubuntu"
ubuntu=$dir/sources.list
echo 'deb [signed-by=/etc/apt/ubuntu.gpg] https://azure.archive.ubuntu.com/ubuntu resolute main' > "$dir/original"
echo 'deb [signed-by=/etc/apt/ubuntu.gpg] https://archive.ubuntu.com/ubuntu/ resolute main' > "$dir/fallback"
echo 'deb https://example.org/ubuntu/ stable main' >> "$dir/original"
echo 'deb https://example.org/ubuntu/ stable main' >> "$dir/fallback"
cp "$dir/original" "$ubuntu"
check 2 webkit 0
echo 'WebKit first attempt, failover and source restoration checked.'

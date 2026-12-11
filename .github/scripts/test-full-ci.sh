#!/usr/bin/env bash
# Run the actual decision with local API replies. Never contact GitHub.
set -euo pipefail

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
GITHUB_REPOSITORY=example/poll
GITHUB_REF_NAME=main
GITHUB_SHA=tip
GITHUB_OUTPUT="$dir/output"
GITHUB_STEP_SUMMARY="$dir/summary"

gh() {
  case "$*" in
    "api --method GET repos/example/poll/actions/workflows/full.yml/runs -f branch=main -f status=completed -F per_page=30")
      echo history >> "$dir/calls"
      [[ "$runs" != offline ]] || return 1
      echo "{\"workflow_runs\":[$runs]}" ;;
    "api repos/example/poll/actions/runs/12/attempts/2/jobs?per_page=100")
      echo jobs >> "$dir/calls"
      [[ "$jobs" != offline ]] || return 1
      echo "{\"jobs\":[$jobs]}" ;;
    *) echo unexpected >> "$dir/calls"; return 1 ;;
  esac
}

expect() {
  local name=$1 result=$2 calls=$3 runs=$4 jobs=${5-} GITHUB_EVENT_NAME=${6-schedule}
  : > "$dir/calls"
  : > "$GITHUB_OUTPUT"
  : > "$GITHUB_STEP_SUMMARY"
  (source .github/scripts/full-ci.sh) > "$dir/log"
  if [[ "$(cat "$GITHUB_OUTPUT")" != "run=$result" || "$(paste -sd, "$dir/calls")" != "$calls" ]]; then
    echo "Unexpected decision or API calls for $name" >&2
    exit 1
  fi
  if [[ "$result" == false ]]; then
    grep -q "All suites skipped" "$GITHUB_STEP_SUMMARY"
  else
    [[ ! -s "$GITHUB_STEP_SUMMARY" ]]
  fi
}

same='{"run_number":1,"head_sha":"tip","conclusion":"success"}'
changed='{"run_number":2,"head_sha":"other","conclusion":"success"}'
failure='{"run_number":3,"id":12,"run_attempt":2,"head_sha":"tip","conclusion":"failure"}'
gate='{"name":"Check for new commits","conclusion":"success"}'

expect manual true "" "$same" "" workflow_dispatch
expect first true history ""
expect unchanged false history "$same"
expect prior-skip false history "$same,"'{"run_number":2,"head_sha":"tip","conclusion":"success","event":"schedule"}'
expect changed true history "$changed,$same"
expect canceled true history '{"run_number":4,"head_sha":"tip","conclusion":"cancelled"}'
expect unavailable true history offline
expect failed-suite false history,jobs "$failure,$changed" "$gate,{\"name\":\"ci / Lean\",\"conclusion\":\"failure\"}"
expect failed-check true history,jobs "$failure,$changed" '{"name":"Check for new commits","conclusion":"failure"},{"name":"ci","conclusion":"skipped"}'
expect incomplete true history,jobs "$failure" "$gate"
expect unavailable-jobs true history,jobs "$failure" offline
echo "Full CI history, suite attempts, skips and retries checked."

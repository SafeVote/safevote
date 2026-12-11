#!/usr/bin/env bash
# Full CI only skips a scheduled run when the same branch tip has been tried.
set -euo pipefail

already_tried() {
  local api="repos/$GITHUB_REPOSITORY/actions" previous failed
  previous=$(gh api --method GET "$api/workflows/full.yml/runs" -f branch="$GITHUB_REF_NAME" \
    -f status=completed -F per_page=30 | jq -r --arg sha "$GITHUB_SHA" '
      [.workflow_runs[] | select(.conclusion == "success" or .conclusion == "failure")]
      | max_by(.run_number) | select(.head_sha == $sha)
      | if .conclusion == "success" then "success" else "\(.id)/attempts/\(.run_attempt)" end') || {
    echo "::warning::Could not read full run history. Running all suites."
    return 1
  }

  # A successful no-op night carries forward the unchanged tip. For a failure
  # check the same attempt: the history job alone may have failed.
  [[ "$previous" == success ]] && return 0
  [[ "$previous" =~ ^[0-9]+/attempts/[0-9]+$ ]] || return 1
  failed=$(gh api "$api/runs/$previous/jobs?per_page=100" | jq -r '
    .jobs | any(.name == "Check for new commits" and .conclusion == "success")
        and any(.conclusion == "failure")') || {
    echo "::warning::Could not check the previous attempt. Running all suites."
    return 1
  }
  [[ "$failed" == true ]]
}

if [[ "$GITHUB_EVENT_NAME" == schedule ]] && already_tried; then
  echo "No new commits since the previous full run at \`$GITHUB_SHA\`. All suites skipped." >> "$GITHUB_STEP_SUMMARY"
  echo "run=false" >> "$GITHUB_OUTPUT"
else
  echo "run=true" >> "$GITHUB_OUTPUT"
fi

# Linux arrivals with one recorder process per ballot

In the [11 December 2026 run](https://github.com/SafeVote/safevote/actions/runs/48817584163/job/150097365783)
at [`1fc79b26`](https://github.com/SafeVote/safevote/commit/1fc79b2658e39d355218233fe078c486f71bc7b7df7f689723a462e803cae66a),
**all 24 ballots and matching head reads finished within 96 seconds**
on each store. The [previous run](../poll-48811450606/README.md) at
`aafd2208` finished 20 by the deadline, one during drain and three on
serial retry per store. Both runs verified every receipt and replayed the
final tracker order after the schedule.

The [driver](../poll-load.md#independent-arrivals-on-a-growing-history)
offered one distinct ballot every four seconds. The slowest cast took
2.89 seconds on SQLite and 3.01 seconds on PostgreSQL. Neither store
had two requests in flight at once. There were no skips, conflicts or
busy responses during the schedule. This tests a specific arrival rate
and leaves the limit under concurrent demand open.

## What changed

Times in seconds, from `aafd2208` to `1fc79b26`. Totals cover all 24
accepted ballots, including retries. The reservation interval includes
the signer’s proposal check and the recorder’s confirmation.

| Measurement | [SQLite](sqlite.json) | [PostgreSQL 18.7](postgres.json) |
| --- | ---: | ---: |
| Median cast | 3.130 → 1.978 | 3.226 → 1.904 |
| Independent signer proposal check | 22.062 → 18.496 | 22.056 → 18.404 |
| Recorder confirmation | 24.551 → 0.585 | 24.732 → 0.577 |
| Reservation through acknowledgment | 55.367 → 28.162 | 56.386 → 27.495 |
| Poll CPU during admission | 78.443 → 45.507 | 80.029 → 46.375 |
| Receipt verification in the driver | 106.973 → 90.453 | 107.330 → 90.217 |
| End to end | 220.872 → 188.695 | 221.525 → 188.397 |

The old `check-recording` timer included process startup and replay of
the prior history. The new `recording-stream-confirm` timer starts when
the host finishes writing the signed note and ends when the child closes.
The recorder has already checked the history before reserving the slot.
Both confirmation timings exclude the initial proposal. The signer still
checks its own proposal. The builds also differ in lock and timeline
verification. The jobs ran on separate hosts.

For a comparison on matched inputs, see the
[paired recorder measurements](../poll-load.md#one-recorder-process-per-ballot).

The [poll limits](../poll-load.md#run-with-linux-poll-limits) applied to
the host supervisor and its children. Neither poll recorded throttling
or a memory or task limit event during admission. PostgreSQL and the
driver ran outside the poll group. The driver checked receipts serially.
The verification row excludes Wasm setup, which end-to-end time includes.

## Verify the archive

The two reports are exact copies from
[artifact 16541962699](https://github.com/SafeVote/safevote/actions/runs/48817584163/artifacts/16541962699).
The ZIP matched the SHA-256 digest in the upload log and GitHub metadata
(`8909ae5a8e82bd976ff3e0c465bb9f0a9b58c8815c53a8161501ca2bac5cc4ef`).
Both stores reported the same CLI SHA-256
(`ba072a1313bca519f52b2fa4a2bf194c30d390a3db76c808d84f27c109d67d97`).

Repeat the original accounting checks from the repository root with Node 24.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git archive 1fc79b26 tests/check-poll-load.ts tests/helpers.ts | tar -x -C "$tmp"
  for store in sqlite postgres; do
    node "$tmp/tests/check-poll-load.ts" "$store" 24-arrivals \
      < "docs/measurements/poll-48817584163/$store.json"
  done
)
```

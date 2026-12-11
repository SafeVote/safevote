# Linux arrivals every two seconds

The [11 December 2026 run](https://github.com/SafeVote/safevote/actions/runs/48824228036/job/150120989137)
at [`4ab75ad7`](https://github.com/SafeVote/safevote/commit/4ab75ad74354b565aad1eaed19bc43cfa95e0f9010a1242ff7a7106247f9f3c3)
offered 24 distinct ballots per store in 48 seconds. **Both stores
completed 16 casts and matching head reads within the window.**
That is 0.33 per second against 0.50 offered. At the
[previous four-second interval](../poll-48817584163/README.md), both
finished all 24 in 96 seconds, or 0.25 per second.

| Outcome at two seconds | [SQLite](sqlite.json) | [PostgreSQL 18.7](postgres.json) |
| --- | ---: | ---: |
| Completed within 48 seconds | 16 | 16 |
| Finished after the deadline without resending | 1 | 0 |
| Retried after a pending reservation | 7 | 7 |
| Retried after a stale head | 0 | 1 |
| Total receipts verified | 24 | 24 |

At most two requests overlapped, up from one. Neither store skipped
a scheduled ballot or returned a busy response. The driver waited for
the original requests to settle and verified their receipts before
retrying the remaining ballots one at a time. It then verified the new
receipts and replayed the final tracker order. No admission interval
recorded CPU throttling or a memory or task limit event.

## Where the requests overlapped

The longest reservation among the original winners was 1.717 seconds
on SQLite and 1.547 seconds on PostgreSQL. Both were shorter than the
arrival interval. A cast can still meet a pending reservation because the
service checks a proposal before reserving its slot. A new request can
arrive while the previous one is still waiting for a signature or
confirmation. The reservation timer starts after the journal accepts the
reservation and stops at acknowledgment. It excludes that initial check,
delivery of the response and the matching head read.

Seconds for the [four-second schedule](../poll-48817584163/README.md)
compared with the [two-second schedule](../poll-load.md#independent-arrivals-on-a-growing-history).
Reservation totals include all 24 winners, including those on retry.
The signer’s independent proposal check falls inside that interval.

| Measurement | SQLite | PostgreSQL |
| --- | ---: | ---: |
| Median successful cast | 1.978 → 2.293 | 1.904 → 2.253 |
| Reservation through acknowledgment | 28.162 → 33.174 | 27.495 → 32.937 |
| Independent signer proposal checks | 18.496 → 22.684 | 18.404 → 22.249 |
| Serial casts and head reads | 0 → 22.476 | 0 → 25.370 |
| Receipt verification in the driver, excluding Wasm setup | 90.453 → 107.402 | 90.217 → 107.030 |
| End to end | 188.695 → 181.546 | 188.397 → 183.029 |

The arrival window shrank by 48 seconds. End-to-end time fell by only
five to seven seconds. The driver checked receipts sequentially outside
the [poll limits](../poll-load.md#run-with-linux-poll-limits). These were
separate CI runs with fresh ballots. They show how this short schedule
behaved and do not establish sustained capacity.

## Check the reports

The reports are exact copies from
[artifact 16547233310](https://github.com/SafeVote/safevote/actions/runs/48824228036/artifacts/16547233310).
The ZIP matched GitHub’s upload log and artifact SHA-256
(`f35406df339a10947dbb2a8cf496eb023118911fc052141d4ca69352cf429487`).
Both stores in both runs reported the same native CLI SHA-256
(`ba072a1313bca519f52b2fa4a2bf194c30d390a3db76c808d84f27c109d67d97`).

Repeat the original accounting checks from the repository root with Node 24.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git archive 4ab75ad7 tests/check-poll-load.ts tests/helpers.ts | tar -x -C "$tmp"
  for store in sqlite postgres; do
    node "$tmp/tests/check-poll-load.ts" "$store" 24-arrivals-2s \
      < "docs/measurements/poll-48824228036/$store.json"
  done
)
```

# Linux arrivals after reusing the verified election setup

In the [11 December run](https://github.com/SafeVote/safevote/actions/runs/48811450606/job/150075598510)
at [`aafd2208`](https://github.com/SafeVote/safevote/commit/aafd22089b7cf8222c44a27d702c5a360ded3e64004c7cad4712a0618b3b08c5),
both stores completed 20 of 24 casts and matching head reads within
96 seconds. Each needed three retries, one fewer than in the previous run.
This build reused the verified election definition and ceremony within
each append check. The later changes to reuse the election lock and
advance the timeline by one row were absent.

The [schedule](../poll-load.md#independent-arrivals-on-a-growing-history)
offered 24 distinct ballots four seconds apart, with at most three requests
in flight. The driver checked each winning cast against a fresh head read.
Each cell gives three counts in order. They cover ballots completed by
the deadline, those completed after it without resending, and those
that needed a serial retry.
All retries followed a pending reservation. On each run the driver verified
all 24 receipts and the final tracker order for both stores.

| Run | SQLite | PostgreSQL 18.7 |
| --- | ---: | ---: |
| [`7f82ca07`](../poll-load.md#24-arrivals-under-linux-poll-limits) | 18 / 0 / 6 | 17 / 1 / 6 |
| [`d2a1240f`](../poll-load.md#separating-wasm-startup-from-receipt-verification) | 19 / 1 / 4 | 19 / 1 / 4 |
| [`3853c0fb`](../poll-load.md#linux-arrivals-after-reusing-the-verified-account-scan) | 19 / 1 / 4 | 19 / 1 / 4 |
| `aafd2208` | 20 / 1 / 3 | 20 / 1 / 3 |

## Where time went

Seconds for all 24 accepted ballots, including retries, from `3853c0fb`
to `aafd2208`. The reservation interval includes both checks above it.
Receipt verification excludes Wasm setup. End to end includes setup of
each receipt check and the final replay.

| Stage | [SQLite](sqlite.json) | [PostgreSQL](postgres.json) |
| --- | ---: | ---: |
| Independent proposal check during reservation | 23.222 → 22.062 | 23.235 → 22.056 |
| Recording confirmation | 28.888 → 24.551 | 29.019 → 24.732 |
| Reservation through acknowledgment | 61.101 → 55.367 | 61.872 → 56.386 |
| Receipt verification in the driver | 101.116 → 106.973 | 100.984 → 107.330 |
| End to end | 221.395 → 220.872 | 221.774 → 221.525 |

Recording confirmation took about 15% less time on each store. The
driver spent about six seconds longer verifying receipts. End-to-end
time changed by less than a second. Neither poll recorded CPU throttling
or a memory or task limit event during admission.

The [poll limits](../poll-load.md#run-with-linux-poll-limits) applied to
the host supervisor and its children. The driver and PostgreSQL ran
outside that group. These separate CI runs used different builds and
fresh ballots. They cannot isolate a code change or establish capacity.

## Check the reports

The two JSON files are byte-for-byte copies of artifact
[`poll-load-24-arrivals-1`](https://github.com/SafeVote/safevote/actions/runs/48811450606/artifacts/16540512026).
The ZIP matched GitHub’s SHA-256 digest
`92b96fc31b438889e9f73d9527489ae902751b25e81e0205a078e77ad22169b2`.
The reported CLI SHA-256 was identical for both stores
(`ec5c5ac325c1ca83c8ae2b4aea640de76728c24b567d9d48ba7a2bcde43cb4d6`).

Use Node 24 and the validator from the measured commit. The current
validator expects a separate timing for the streaming confirmation.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git archive aafd2208 tests/check-poll-load.ts tests/helpers.ts | tar -x -C "$tmp"
  for store in sqlite postgres; do
    node "$tmp/tests/check-poll-load.ts" "$store" 24-arrivals \
      < "docs/measurements/poll-48811450606/$store.json"
  done
)
```

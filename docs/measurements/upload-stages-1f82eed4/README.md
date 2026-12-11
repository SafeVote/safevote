# Two 16 MiB ballot uploads on one Mac

At the same 32 MiB total, the current reader used less peak memory in all four pairs. With both requests in flight, the observed service-tree increase fell from 413 to 308 MiB on SQLite and from 316 to 267 MiB on PostgreSQL. The concurrent cost still matters. With the current reader, overlapping the requests added 112 MiB on SQLite and 48 MiB on PostgreSQL over the corresponding sequential increases. Keep the current reader and upload limits. The 32 MiB limit controls wire bytes. A service memory budget also has to accommodate decoding, verification and concurrent work.

## Workload and controls

On 11 December 2026, one arm64 Mac running Darwin 27.2.0, Node 24.24.0 and its SQLite 3.54.1 ran all eight cases. PostgreSQL 17.12 ran in a fresh local cluster with the same [disposable settings](../../../deploy/test-postgres.sh) on each PostgreSQL run. The poll, fixtures and Lean verifier came from `1f82eed4`. The executable SHA-256 was `0b6fb6e62c03331d3851064c17a67dbcaca012cda7bb74f16da833859d3523f6` throughout. The driver selects only the request reader from history. The `chunks` reader at `5061f113` concatenates buffered chunks and round-trips JSON. The `declared` reader at `1f82eed4` fills one declared-length buffer and parses the envelope around a canonical submission.

Each fresh poll first accepted eight signed ballots and checked their receipts. Two synthetic invalid submissions of exactly 16,777,216 wire bytes each followed. The suffix `1` means the second connection opens after the first refusal. With `2`, both requests reserve space before either sends its last byte. In each run both refusals were HTTP 422. The driver subsequently exercised the eight-connection limit, disconnected the clients, recovered the exact original receipt and head, and checked the signing counts and stored results. The separate over-budget request in the [regular load probe](../poll-load.md#concurrent-uploads) is omitted from both measured schedules so they send equal traffic.

## Reading the tables

All figures are MiB. Each increase above the previous peak is charged once to the interval in which it was observed. **Buffer** covers body receipt, **decode** covers UTF-8, JSON and base64 handling, and **verify** covers the voter service call through refusal, including copies, database work and native verification. **Overlap** captures intervals with two active uploads. The last table splits that column by the simultaneous phases. **Unassigned** includes observations crossing a phase boundary or between requests. Zeros mean no new peak could be assigned. Rounding is per cell.

The supervisor table uses the increase in Node's lifetime RSS high-water mark between entry to the first upload and the second refusal. Earlier setup can mask growth. The service tree uses the largest simultaneous sum of the supervisor and descendant RSS observed by an external `ps` sampler, less the pre-upload snapshot. The driver, sampler and separately launched PostgreSQL server are outside that tree. The two tables overlap. A tree sample counts toward a phase only if its entire sampling interval falls within that phase. Short peaks can escape sampling, shared pages can appear in multiple processes and allocator retention can carry memory across phases. These are single observations of resident memory. They establish neither individual allocation sizes nor a deployment ceiling.

### Supervisor

| Run | Increase | Buffer | Decode | Verify | Overlap | Unassigned |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [sqlite-chunks-1](raw/sqlite-chunks-1.json) | 201.31 | 3.84 | 174.73 | 22.70 | 0.00 | 0.03 |
| [sqlite-chunks-2](raw/sqlite-chunks-2.json) | 224.39 | 0.00 | 0.00 | 0.05 | 224.34 | 0.00 |
| [sqlite-declared-1](raw/sqlite-declared-1.json) | 108.11 | 12.05 | 35.70 | 60.34 | 0.00 | 0.02 |
| [sqlite-declared-2](raw/sqlite-declared-2.json) | 182.53 | 0.00 | 0.00 | 0.02 | 182.52 | 0.00 |
| [postgres-chunks-1](raw/postgres-chunks-1.json) | 174.80 | 4.33 | 147.64 | 22.83 | 0.00 | 0.00 |
| [postgres-chunks-2](raw/postgres-chunks-2.json) | 216.56 | 0.00 | 0.00 | 12.69 | 203.88 | 0.00 |
| [postgres-declared-1](raw/postgres-declared-1.json) | 98.16 | 20.77 | 39.72 | 37.62 | 0.00 | 0.05 |
| [postgres-declared-2](raw/postgres-declared-2.json) | 157.77 | 0.00 | 0.00 | 0.45 | 157.31 | 0.00 |

### Service tree

| Run | Increase | Buffer | Decode | Verify | Overlap | Unassigned |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [sqlite-chunks-1](raw/sqlite-chunks-1.json) | 277.91 | 0.00 | 42.22 | 164.22 | 0.00 | 71.47 |
| [sqlite-chunks-2](raw/sqlite-chunks-2.json) | 412.92 | 0.00 | 0.00 | 0.00 | 363.92 | 49.00 |
| [sqlite-declared-1](raw/sqlite-declared-1.json) | 195.94 | 0.00 | 0.00 | 71.00 | 0.00 | 124.94 |
| [sqlite-declared-2](raw/sqlite-declared-2.json) | 307.97 | 0.00 | 0.00 | 0.00 | 59.50 | 248.47 |
| [postgres-chunks-1](raw/postgres-chunks-1.json) | 252.62 | 0.00 | 0.00 | 102.97 | 0.00 | 149.66 |
| [postgres-chunks-2](raw/postgres-chunks-2.json) | 316.44 | 0.00 | 0.00 | 0.00 | 135.56 | 180.88 |
| [postgres-declared-1](raw/postgres-declared-1.json) | 218.55 | 0.00 | 0.00 | 87.45 | 0.00 | 131.09 |
| [postgres-declared-2](raw/postgres-declared-2.json) | 266.67 | 0.00 | 0.00 | 0.00 | 124.56 | 142.11 |

### Simultaneous supervisor phases

| Run | buffer + buffer | buffer + decode | buffer + verify | decode + decode | decode + verify | verify + verify |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| sqlite-chunks-2 | 6.19 | 97.45 | 22.83 | 0.00 | 64.17 | 33.70 |
| sqlite-declared-2 | 29.91 | 39.91 | 48.31 | 0.00 | 28.12 | 36.27 |
| postgres-chunks-2 | 17.59 | 98.88 | 21.42 | 0.00 | 32.03 | 33.95 |
| postgres-declared-2 | 30.38 | 38.14 | 12.02 | 0.00 | 28.05 | 48.73 |

## Reproduce

From the repository root, the first command below checks all eight retained traces and recomputes the tables. For another run, use a checkout of `1f82eed4` with the [development prerequisites](../../development.md), the pinned Node runtime and PostgreSQL 17.12. Run `make hosted-install poll-cli wasm` there and set `PG_BINDIR` as in the [hosting guide](../../hosting.md). Save the two scripts from this directory outside that checkout and set `study` to their directory before the last two commands. The output directory must be new.

```sh
python3 -IB docs/measurements/upload-stages-1f82eed4/summarize.py docs/measurements/upload-stages-1f82eed4/raw
python3 -IB "$study/run.py" build/upload-traces
python3 -IB "$study/summarize.py" build/upload-traces
```

The [driver](run.py) instruments a temporary source archive. It records phase names, request ordinals, monotonic microseconds, RSS in bytes and process counts. The [summary](summarize.py) verifies the phase order, simultaneous or sequential schedule, byte count, host and verifier identity, and reconciles each peak increase to its components.

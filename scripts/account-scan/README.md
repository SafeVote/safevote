# Measure format 2 admission replay

Run `sh scripts/account-scan/measure.sh 3 > /tmp/account-scan.csv` from the
repository root on macOS or Linux, with the pinned Lean toolchain and a
native C compiler. The optional argument is a positive repetition count.
Every CSV row is a new process. The order alternates between repetitions.

Each process first verifies the signed ten-row history in
`tests/fixtures/revision.txt`. It then times **only the admission stage**,
including registration checks and building the initial index. The reference
calls `Audit.indexedAccounts`, which projects all headers and replays the log
per registration. The scan calls `Audit.scanAccounts` on exactly the same
inputs. Each run must succeed with the requested account count.

The one-account case uses the original signed roll. The 16- and 64-account
rows add synthetic nonvoters with distinct handles and the fixture's initial
credential. They exercise admission in isolation. No signed roll or checkpoint
for these enlarged rosters is asserted. All sizes retain the same two signed
ballots and one witnessed replacement. This measures the cost of adding
registrations while holding voting activity fixed.

## Read the CSV

- `decodes`, `bindings` and `full_checks` are actual native calls to
  `LogEntry.decode`, `BallotHeader.bind` and `SignedBallot.verifyBound` from
  the admission modules. The script recompiles three generated C files with
  redirected calls into a temporary executable. Each wrapper increments a
  counter and forwards the original arguments. The script resets the
  counters after setup and checks the observed totals against the expected
  passes. If the compiler or call sites change, inspect the generated symbols
  before interpreting the numbers.
- `stage_ns` is monotonic elapsed time for admission, with the counters
  active. Compare medians for each method and account count on the same host.
  This excludes initial authentication and process startup.
- `setup_peak_bytes` and `process_peak_bytes` are the process peak resident
  set from `getrusage` before and after admission, normalized to bytes.
  Both include Lean startup and fixture verification. Subtracting them does
  not measure allocation volume or the isolated working set of the scan.

The helper is developer-only. It changes no production object files and
applies no performance threshold to the test suite.

## Local sample

Three repetitions on an Apple M5 Max with Lean 4.36.0, alternating order.
Each cell gives the per-registration reference followed by the indexed scan.
The two paths each performed exactly two full ballot checks on every run.

| Registrations | Row decodes | Header bindings | Median admission ms | Median process peak MiB |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 20 → 10 | 2 → 2 | 64.39 → 64.65 | 8.14 → 8.41 |
| 16 | 170 → 10 | 32 → 2 | 72.65 → 65.88 | 8.33 → 8.22 |
| 64 | 650 → 10 | 128 → 2 | 98.72 → 71.75 | 8.42 → 8.59 |

The scan removes repeated work as the roll grows. The smallest case took
about the same time. This sample gives no evidence of a memory saving.

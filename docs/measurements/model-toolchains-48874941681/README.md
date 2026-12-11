# Building and restoring the Veil checker

The three pairs returned the same outcomes for all 409 labelled checks, including matching explored-state counts on 159 checks. The fresh installations used 98.27 runner minutes in total. The restored jobs used 111.48 minutes, or 121.58 including the reusable checker build. [Comparison run 48874941681, attempt 1](https://github.com/SafeVote/safevote/actions/runs/48874941681)

Commit `d5a2f39594aee35e7a7c9b5935f390a99e3130d4821bae7adcc0593c38685ceb`, Ubuntu image `20261129.15.1`, checker archive `70a287e3c0b595d644b146357b5f1b0d352ae5cd9c3cd8b2796a829afa583cf8`.

| Group | Checked outcomes | Fresh check seconds | Restored check seconds | Fresh runner minutes | Restored runner minutes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 161 | 1554.4 | 2291.1 | 34.30 | 40.58 |
| 2 | 130 | 1587.4 | 2313.7 | 34.70 | 39.30 |
| 3 | 118 | 1257.9 | 1811.4 | 29.27 | 31.60 |

Building and uploading the reusable checker took 10.10 runner minutes.
Runner time covers job startup through completion, including installation or artifact transfer. Queue and reporting time are excluded.

The observed fresh-group window lasted 34.72 minutes from the first fresh runner’s start to the last fresh completion. The restore path lasted 52.13 minutes from the producer’s start through the last restored completion, including any handoff delay. Each window uses this run’s actual timestamps.

One fresh job and one restored job ran each group. Each restored job verified the archive’s SHA-256 before extraction and ran a two-state check that must pass and a false invariant that must yield a counterexample. All six jobs ran their assigned groups in private network namespaces. The comparison uses one sample per method and group.

The [measurement record](results.json) preserves the six artifact identities and digests, each pair’s matching labels and state counts, each group’s elapsed time, and GitHub’s job and step timestamps. A null state count means the command reported its expected result without reporting a state count.

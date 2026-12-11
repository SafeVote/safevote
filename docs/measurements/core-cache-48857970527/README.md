# Cold and warm Lean core jobs

[Comparison run 48857970527, attempt 1](https://github.com/SafeVote/safevote/actions/runs/48857970527)

Core cache comparison at `6d267444c26a4a6955bc1a2583b307e81fd7a0a4d5fc87cda56db782d67b84d6`, runner image `20261129.15.1`.
Verified CLI SHA-256 `787dcf706aed362dc053a59974d344dd2a38fa0c4aad2b43900fc9a6fc091eea`.
Cold missed and warm exactly restored `core-trial-48857970527-1-pinned-lean-v1-Linux-X64-d086751a40a7b90f358a1389b88eefba27750620bc8ef60f82077f3849c799e7` and `core-trial-48857970527-1-lake-build-v1-Linux-X64-d086751a40a7b90f358a1389b88eefba27750620bc8ef60f82077f3849c799e7-9e69a0f923704ff8971191e0745a7bb2538ec137cf2a9ed54ebb3c5c198e0282`.

| Runner minutes | Cold | Warm |
| --- | ---: | ---: |
| Whole core job | 30.38 | 45.72 |
| Restore the pinned Lean toolchain | 0.00 | 0.15 |
| Install checked elan and validate or install Lean | 0.23 | 0.02 |
| Restore the matching Lake build | 0.02 | 0.03 |
| Build the shared executables | 0.03 | 0.02 |
| Kernel replay and core tests | 21.78 | 34.02 |
| Build and verify the standard CLI without npm or legacy code | 1.25 | — |
| Save the checked toolchain | 0.13 | — |
| Save the shared Lake build | 0.07 | — |

Job time includes setup, tests and cleanup. Cold also seeds the two caches. Queue time and this reporting job are excluded. Selected steps are parts of the total.

The cold runner used 1,823 seconds, including 12 seconds in the two cache-save steps. The warm runner used 2,743 seconds, 920 seconds more than cold. Kernel replay and core tests took 1,307 seconds cold and 2,041 seconds warm, accounting for 734 seconds of the whole-job difference. The cold path also built and checked the standard CLI in isolation. Both fresh hosted runners built the shared executables, replayed the signed election with a standalone client and passed the core tests. The two jobs ran sequentially on the same runner image. Their total times include variation in downloads and test execution.

Exact cache keys, executable digest, selected step timestamps and cache records are in [jobs.json](jobs.json). GitHub records the full [cold job](https://github.com/SafeVote/safevote/actions/runs/48857970527/job/150240813527) and [warm job](https://github.com/SafeVote/safevote/actions/runs/48857970527/job/150259911890).

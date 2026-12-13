# Single-column integer shuffle trial

This part of [SHUFFLE-04](../../open-work.md#shuffle-04) uses the diagnostic
at `c3205e28`. The question is whether an eight-worker verifier returns
the same results as a one-worker verifier on the same 50,000 encrypted
rows and how much time each phase takes. The diagnostic uses a standalone
proof. The [county election](../../spec/county-record.md) has a different
number of rows, five columns and a signed history.

## Trial design

The 12 December 2026 run uses one Apple M5 Max host with 18 CPU cores
and 128 GiB RAM, macOS 27.2.1, Node 24.24.0 and Lean 4.36.0. Other tests
ran on the host at the same time. Record each elapsed time and peak
resident set size. One run per configuration supports a feasibility
check. It cannot establish a typical speedup.

1. Run the [independent test prover](../../../tests/large-shuffle-vector.ts)
   once with eight workers for ballot and generator setup. Require 50,000
   distinct first coordinates, 50,001 ordered bases, a successful
   independent check and a 54,900,184-byte proof in 53 chunks.
2. Match every SHA-256 digest in the generated manifest. Independently
   recompute the proof root over consecutive 1 MiB chunks, including the
   short final chunk, and compare it to the supplied root. Pin that
   root for both replays.
3. Run the [native verifier](../../../tests/ShuffleScale.lean) once with
   one worker and then once with eight workers. Each invocation derives
   its own bases from the context and uses them for both equation checks.
   Keep bucket multiplication, hashing, input bytes and pin identical.
   Compare the individual phase times and the sum of derivation, file
   checking and equations for the original proof. Also record the wall
   time of the complete process including all controls.

Each of the three processes has a 4,500-second elapsed limit and a 3 GiB
resident memory limit. Sample RSS every half second, stop on a limit
and retain the final peak from the operating system. A stopped trial
leaves any unseen verdicts outstanding.

| Case | Required result in both native runs |
| --- | --- |
| Derived bases compared with the independent list | Match in order |
| Last base replaced with the first | `proof.shuffle` |
| Last byte missing | `invalid-wire` |
| Wrong root | `row.body-digest` |
| Original proof | Accepted |
| Last scalar changed, root recomputed | Valid canonical proof fields, then `proof.shuffle` |

## Generation result

The eight-worker generator finished in 2,640.692 seconds. Peak resident
memory was 1,050,345,472 bytes. The independent test verifier accepted
the 54,900,184-byte proof. The ten [file digests](manifest.json) matched
the saved files. A separate Python check rebuilt the tree from 53 chunks
using SHA-256 with the RFC 9162 leaf and branch prefixes. The result
matched the proof root supplied to Lean.

| Phase | Seconds |
| --- | ---: |
| Prepare 50,000 ballots | 60.077 |
| Derive 50,001 bases | 528.735 |
| Mix | 26.014 |
| Prove | 1,696.201 |
| Check with the independent test verifier | 323.219 |
| Write files | 5.860 |

## Native verification

Both runs passed all six checks on 12 December 2026. Eight workers took
**647.801 seconds** to verify the original proof, including generator
derivation, file checks and equations. One worker took 1,241.394 seconds.
Both stayed within the declared limits.

| Phase | One worker, seconds | Eight workers, seconds | Result in both runs |
| --- | ---: | ---: | --- |
| Derive bases | 642.134 | 150.978 | 50,001 bases |
| Compare bases and reject a substitution | 0.007 | 0.010 | Match in order, then `proof.shuffle` |
| Check truncation and wrong root | 5.013 | 8.417 | `invalid-wire`, then `row.body-digest` |
| Read and check the original file | 126.118 | 44.503 | Accepted |
| Check the original equations | 473.142 | 452.320 | Accepted |
| Read and check the changed file | 164.964 | 31.228 | Canonical fields and recomputed root accepted |
| Check the changed equations | 664.984 | 334.735 | `proof.shuffle` |
| Whole process including all controls | 2,079.754 | 1,025.524 | Exit 0 |

Peak resident bytes were 362,201,088 with one worker and 364,937,216
with eight. Use eight workers for the large native diagnostic on this
host. Deriving the bases accounted for 491.156 of the 593.593 seconds
saved on the original proof. Keep independent derivation and the pinned
root. The test deliberately supplies the wrong last base and both
runs catch it. The one-worker path remains the reference for the next
generator comparison. This pair does not establish an optimal worker
count for other machines.

## Reproduction

The output directory contains public synthetic election data. Supply the
independently checked root as 64 lowercase hexadecimal digits. Apply the
time and memory limits separately to each process.

```sh
make shuffle-scale-driver
root=2039f357f39566ba1c320f7f712ec5b6202dff645619a6782fcf84db6a18ee76
dir=$(mktemp -d)
node --max-old-space-size=2048 tests/large-shuffle-vector.ts --rows 50000 --workers 8 "$dir"
cmp "$dir/manifest.json" docs/measurements/integer-shuffle-c3205e28/manifest.json
build/shuffle/ShuffleScale "$dir" 50000 1 "$root"
build/shuffle/ShuffleScale "$dir" 50000 8 "$root"
```

The [comparison result](#generator-comparison-result) records the subsequent
trial of the alternate generator check and links the separate P-384 case. The default public verifier retains its existing
workload limits.

## Generator comparison plan

[SHUFFLE-04](../../open-work.md#shuffle-04) has one candidate. In a clean
copy of `c3205e283069331a14fab7f29de0b0b088dddd673189cac27603ebdcbcc7e678`,
use [`PublicProof.chainMember`](../../../SafeVote/Profile/PublicProof.lean)
in place of `member` in [`ReadyBase.hashToGroup`](../../../SafeVote/Format2/ReadyBase.lean).
The theorem `chainMember_eq` proves equality on every natural number.
Keep the cofactor power, range checks, identity retry, ordered comparison
and duplicate detection. This change applies only to the diagnostic build.

Use the same Mac, pinned tools, ten [file digests](manifest.json) and
proof root `2039f357f39566ba1c320f7f712ec5b6202dff645619a6782fcf84db6a18ee76`.
The generation, mixing and proving measurements above apply to this
identical proof. Run the candidate once with eight workers on the 50,000
single-ciphertext ballots. Apply the six checks, elapsed limit of 4,500
seconds and peak RSS limit of 3 GiB from the [trial design](#trial-design).
Report every phase and the process peak. Select the candidate only if all
checks pass and both generator derivation and the original verification
total beat the recorded eight-worker times of 150.978 and 647.801 seconds.
A tie or a cap retains the current implementation. A missing correctness
verdict stays open. One trial can settle this implementation choice
without estimating a typical speedup.

### P-384 correctness case

The separate P-384 case exercises the curve verifier. The integer subgroup
chain has no role in it. Freeze a two-row, single-column swap of distinct
encrypted messages with nonzero rerandomization, three ordered generators
and a canonical nine-field proof. Its four compressed points and nine scalar
responses occupy 660 bytes including CBOR headers, in a single chunk.
Use the [proposed domain tag](../../spec/README.md#curve-suite) for the
diagnostic and record the exact context, inputs, outputs, generators and
proof root before timing. Registration of the tag remains
[CURVE-05](../../open-work.md#curve-05).

Run one generation and one verification trial, each capped at 4,500 seconds
and 3 GiB RSS. Record the same phases as the integer trial. Require an
honest acceptance, `proof.shuffle` for a different valid generator,
`invalid-wire` for a missing last byte and `proof.shuffle` at the equation
check after changing the last response modulo the scalar order and
recomputing the root. A cap ends timing and leaves any unseen verdicts
open. This case measures correctness at two rows. The 50,000-row timing
comparison applies to integers alone.

## Generator comparison result

**Keep the fixed subgroup chain for integer shuffle generators.** The one
candidate passed the six required checks under both resource limits on
12 December 2026. Both selection criteria from the
[plan](#generator-comparison-plan) passed. The separate
[P-384 run](../curve-shuffle/README.md#recorded-results) passed all its
required checks too.

| Phase or resource | Original eight workers | Fixed chain, eight workers |
| --- | ---: | ---: |
| Load fixture, seconds | 0.093 | 0.055 |
| Derive bases, seconds | 150.978 | 112.891 |
| Compare list and check substitution, seconds | 0.010 | 0.006 |
| Truncation and wrong pin, seconds | 8.417 | 4.697 |
| Read original proof, seconds | 44.503 | 19.821 |
| Original equations, seconds | 452.320 | 309.357 |
| **Original verification total, seconds** | **647.801** | **442.069** |
| Read changed proof, seconds | 31.228 | 33.826 |
| Changed equations, seconds | 334.735 | 362.265 |
| Process including refusal checks, seconds | 1,025.524 | 845.673 |
| Peak resident bytes | 364,937,216 | 365,838,336 |

The original verification total sums derivation, reading the original
proof and checking its equations. Unchanged phases also varied between
runs. In particular the changed equations took longer with the second
build. The observed difference in the total cannot be attributed to the
subgroup check alone. The [generation measurements](#generation-result)
apply to both runs. The input bytes, 54,900,184-byte proof, 53 chunks,
pin and all ten file hashes were identical.

The diagnostic build started with a fresh archive of `c3205e28`. In
`SafeVote/Format2/ReadyBase.lean` it added `import SafeVote.Profile.PublicProof`
and replaced `member base` with `PublicProof.chainMember base` at the
subgroup guard. The modified source had SHA-256
`1d23db6eae8ee382c8001f586ddbb8a2680d55f241f1fe3ecaff5f8d122acf9e`.
Running `make shuffle-scale-driver` produced a native binary with SHA-256
`380b3e3a24406c77991213d97fc372af8911fdac6447c23af82bde9d19949d73`.
That build derived all 50,001 bases in the same order and accepted the
original proof. The substituted base and in-range changed response both
returned `proof.shuffle`. The truncated proof returned `invalid-wire`
and the wrong root returned `row.body-digest`.

The integrated [generator](../../../SafeVote/Format2/ShuffleTranscript.lean)
selects the fixed chain only for the shuffle. The
[readiness base](../../../SafeVote/Format2/ReadyBase.lean) retains the
original predicate. `generatorAt_eq` proves that for every context and
index the selected computation has the same result, including refusals.
The [compiled regression](../../../tests/ShuffleParallel.lean) compares it
with the original predicate and the independently generated points.

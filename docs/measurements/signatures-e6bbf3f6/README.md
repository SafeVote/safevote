# SIG-05 native signature verification

The native verifier at `917e807a` took less time for both signature types. All 1,536 responses matched the independent Node verdicts. [SIG-05](../../open-work.md#sig-05) uses the workload and decision rule committed in `41ccc02a`. The harness at `37fafcae` records relative paths for the binaries.

| Median per verification | Baseline | Candidate | Time saved |
| --- | ---: | ---: | ---: |
| Two parts | 3.277 ms | 3.078 ms | 6.1% |
| Three parts | 13.528 ms | 9.608 ms | 29.0% |

These are wall times for a mix of accepted and refused requests on one host. Each process uses one sequential verification loop. macOS can move it between cores. A run of valid signatures alone or a browser recount has a different workload.

## Evidence from 12 December 2026

- The [six baseline campaigns](campaign.txt) gave the same answers as Node on 600,000 cases with zero skips or differences. Each 100,000-case campaign includes unchanged controls alongside edits to signatures, keys, messages and contexts. The log breaks down each category. Check it with `python3 -IB scripts/check-signature-campaign.py docs/measurements/signatures-e6bbf3f6/campaign.txt`.
- The candidate passed `make sig-test` with the published vectors, known answers and 200 generated cases per target. [Seven Lean proofs](../../spec/signature-proof-coverage.md#compiler-substitutions-in-signature-verification) cover the substitutions behind the speedup. Both `make proofs` and `make independent-kernel` passed.
- The [32 timed batches](paired-trials.jsonl) record the executable hashes, corpus hash and separate medians. Both programs answered the same [96 public requests](paired-corpus.json.gz) eight times each. The candidate executable had SHA-256 `97f7bdc3186e3b280f94b3ff9a0ca12228b10a63ef57414db7d2450d846e04d3`. The run exited successfully with empty stderr.

To repeat the comparison, build `lake build safevote-sig` at each revision and keep the two executables in separate paths. Decompress the public cases with `gzip -dc docs/measurements/signatures-e6bbf3f6/paired-corpus.json.gz >build/sig05/replay.json`. Use the command under [paired trials](#paired-trials) with `--load-corpus build/sig05/replay.json` in place of the save option. Set both executable paths to the binaries you built and redirect output to a fresh file.

## Original measurement plan

The paired trials start after the six baseline campaigns finish and the other builds and tests stop.

## Baseline and host

Use the stock native Lean `safevote-sig` from commit `e6bbf3f6da66ab7f6e7c4f1ee233bf9cb3c1915f44e969d721165eb12b899543`. Its archived executable is `build/sig05/e6bbf3f6/.lake/build/bin/safevote-sig`, SHA-256 `754fed7f46b38d695faf97ad0e247041946552e2bc82fd83466628f01ebcc376`. The local run header is `build/sig05/start.txt`. Use the same Apple M5 Max, macOS 27.2.1 (26B131), arm64, Lean 4.36.0, Node v24.24.0 and OpenSSL 3.5.10 for both drivers. Record the candidate revision and preserve both binaries with their hashes.

## Six correctness campaigns

Run the baseline harness from its archived tree. The command requests 100,000 edited-signature comparisons **per selector**, with mutation-category counts. The harness also checks its published vectors and known answers. Seed 1 fixes the fuzzer's choices. Generated keys and signatures can differ between runs. [Campaign harness](../../../tests/test_sig.ts)

```sh
cd build/sig05/e6bbf3f6
node tests/test_sig.ts --cases 100000 --list --seed 1 \
  --only slh-dsa-sha2-128s,slh-dsa-sha2-256s,mldsa44-ecdsa-p256-sha256,mldsa65-ecdsa-p256-sha512,mldsa87-ecdsa-p384-sha512,mldsa87-ecdsa-p521-sha512
```

Retain the campaign log and exit status. Require all six selectors to complete their full comparisons, with no skips or unexplained differences against the Node oracle.

## Paired trials

Run the two native driver commands below in order. For each command, generate one fresh corpus of 48 requests. A test signer signs 24 distinct 32-byte messages under the context `safevote/sig-05`. Each valid request is followed by a copy with bit zero of the first byte of one signature component flipped. Cycle through components in wire order. This gives each component the same number of refusals within its scheme. [Benchmark harness](../../../tests/benchmark_signatures.ts) · [Signers and oracle](../../../tests/sig/composite.ts)

| Driver command | Signature components | Single-component edits |
| --- | --- | --- |
| `verify composite:mldsa65-ecdsa-p384-sha512` | ML-DSA-65, ECDSA P-384/SHA-512 | 12 per component, at offsets 0 and 3309 |
| `verify composite-slh:mldsa65-ecdsa-p384-sha512:slh-dsa-sha2-192s` | Same two plus SLH-DSA-SHA2-192s | 8 per component, at offsets 0, 3309 and 3405 |

From the candidate checkout, run once with a fresh output filename. The harness serializes both corpora in one JSON file, checks all 96 expected verdicts against Node, and feeds the same request bytes in the same order to both binaries. To replay those exact keys, signatures and edits, replace `--save-corpus` with `--load-corpus` and use a separate output log.

```sh
node tests/benchmark_signatures.ts \
  --baseline build/sig05/e6bbf3f6/.lake/build/bin/safevote-sig \
  --candidate .lake/build/bin/safevote-sig \
  --pairs 8 --cases 48 --save-corpus build/sig05/paired-corpus.json \
  >build/sig05/paired-trials.jsonl
```

Each scheme gets eight pairs. Odd pairs run baseline then candidate, even pairs run candidate then baseline. Finish the two-part scheme before starting the three-part scheme. Each timed batch uses one fresh driver process, `LEAN_NUM_THREADS=1`, 48 sequential requests and no sharding. The OS schedules the thread without CPU affinity.

Time wall-clock milliseconds from immediately before `spawnSync` to immediately after it returns. This includes startup, stdin transfer, hex parsing, verification, verdict output and process exit. Corpus preparation, oracle checks and comparison of returned verdicts are outside the timer. Keep all 32 trial records, the serialized corpus, the plan row with its SHA-256 and executable identities, the median rows and any error output. The harness rechecks both executable hashes before successful exit.

## Decision

Divide each trial's elapsed time by 48. For each scheme and each driver, sort the eight values and average the fourth and fifth. Both candidate medians must be strictly lower than their respective baseline medians, with every verdict from both binaries matching the oracle. Report each scheme's two medians and keep all trials even if a median misses or a verdict differs. A miss leaves SIG-05 open. This comparison measures the native driver on the stated workload and host.

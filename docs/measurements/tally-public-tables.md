# Reusing public multiplication tables in the signed recount

The baseline is the installed HACL* public verifier at `1530983efc5a2f98f571ecd262c44f852cc418e990020c93df5c4d231094ef2c`. The [disposable candidate](../../tests/experiments/tally-public-tables.patch) changes its preparation of the left operand in the joint public power product. A worker holds two slots for the operand and its first three powers in Montgomery form. A hit requires equality of all 128 words. It saves one field conversion, one square and one multiplication. The worker still computes powers of the right operand and the products combining both operands for each call. The existing range and subgroup checks run on the same inputs.

## Recount times

The [browser benchmark](../../wasm/benchmark-tally.ts) generated a signed two-choice election at each size. Native Lean first matched the expected split of ballots between the choices. Each browser then checked one packet in four fresh workers, in baseline, candidate, candidate, baseline order. A timing begins after worker startup and ends when the recount returns. Initialization, worker-trial start times, the 1-, 5- and 15-minute host load readings and the module, packet and report hashes are in the [raw samples](tally-public-tables.json). The two engines generated separate elections. Each four-way comparison held the packet and both pins fixed. After an interrupted run, the four WebKit 64-ballot samples were collected in a single separate invocation with the same module hashes.

| Browser | Ballots | Baseline first / candidate second (ms) | Candidate first / baseline second (ms) |
| --- | ---: | ---: | ---: |
| Chromium 158.0.8127.108 | 4 | 3,565 / 3,732 | 3,790 / 3,707 |
| Chromium 158.0.8127.108 | 16 | 6,761 / 6,214 | 6,285 / 5,455 |
| Chromium 158.0.8127.108 | 64 | 22,237 / 19,942 | 21,052 / 19,951 |
| WebKit 27.2 | 4 | 2,953 / 2,664 | 2,303 / 2,013 |
| WebKit 27.2 | 16 | 4,417 / 4,110 | 3,773 / 3,573 |
| WebKit 27.2 | 64 | 11,192 / 11,181 | 10,927 / 11,334 |

The candidate took less time in 6 of 12 adjacent pairs. The one-minute host load at worker start ranged from 6.1 to 268.9 on 18 logical CPUs. Keep the default HACL* implementation. The two-slot cache gave no consistent time saving in these trials. All 24 worker replies matched native Lean byte for byte.

## Changing keys and checking membership

After the timed four-ballot recount, each worker verified three further signed records in sequence. The first was the two-contest district record with one replacement ballot. The second used an independently signed ceremony with joint key `g⁸`, and the third repeated the original district record with joint key `g⁷`. Each report matched native Lean. The district report also matched the independent contest totals. The driver read the joint keys from the verified ceremony-final bodies, checked the digests of the 512-byte encodings differed and retained the packet and report digests for the sequence.

When a tally has no admission witness, [ordinary aggregation](../../SafeVote/Format2/SumAggregate.lean) reads both coordinates and checks membership. The [standalone regression](../../tests/SumAggregate.lean) checks three independent inputs in each coordinate, including the in-range nonmember `p − 1` after a valid contribution. All six returned `suite.element`. For a part with an admission witness, the [proof-indexed reread](../../SafeVote/Format2/AdmittedPart.lean) requires proof for the exact bytes and proves the product equals full aggregation. The [contest test](../../tests/ContestProof.lean) also compared the two aggregates on a checked part.

## Repeat the comparison

Use two disposable worktrees. The first builds the measured core revision. The second provides the benchmark and its complete signed fixture generators. The recorded build used Node 24.24.0, Lean 4.36.0 and the pinned Wasm inputs. Set `CHROMIUM` to the local Chromium-family executable if using a separately installed browser. These samples used Brave Chromium and Playwright WebKit on an 18-logical-CPU Apple M5 Max, macOS 27.2.1.

```sh
evidence=$(git log -1 --diff-filter=A --format=%H -- docs/measurements/tally-public-tables.md)
work=$(mktemp -d)
git worktree add --detach "$work/source" 1530983efc5a2f98f571ecd262c44f852cc418e990020c93df5c4d231094ef2c
git worktree add --detach "$work/trial" "$evidence"
cd "$work/source"
make build
python3 -IB wasm/build.py --fetch --format2
cp build/wasm/format2.wasm "$work/uncached.wasm"
git apply "$work/trial/tests/experiments/tally-public-tables.patch"
python3 -IB wasm/build.py --fetch --format2
git apply -R "$work/trial/tests/experiments/tally-public-tables.patch"
cd "$work/trial"
make build node_modules/.safevote-stamp browser-engines ENGINES='chromium webkit'
mkdir -p build/wasm
cp "$work/source/build/wasm/format2.wasm" build/wasm/format2.wasm
cp "$work/uncached.wasm" build/uncached.wasm
cp "$work/source/.lake/build/bin/safevote" .lake/build/bin/safevote
export SV_TALLY_KEY_CHECK=1
SV_ENGINE=chromium node wasm/benchmark-tally.ts --compare build/uncached.wasm 4 16 64
SV_ENGINE=webkit node wasm/benchmark-tally.ts --compare build/uncached.wasm 4 16 64
lake env lean --run tests/SumAggregate.lean
lake env lean --run tests/ContestProof.lean
```

The benchmark uses the candidate binary in the disposable checkout after restoring the source. Each run creates fresh synthetic signing keys, so the packet hashes change across runs.

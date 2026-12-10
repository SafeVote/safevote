# Replay an edited election record

The [Format 2 test](../fuzz_format2.ts) gives native Lean and WebAssembly the same signed tally record and election codes. A failure prints the command to replay that exact case. Run these commands from the repository root with the [development tools](../../docs/development.md) installed.

```sh
make build wasm
node tests/fuzz_format2.ts --cases 300
node tests/fuzz_format2.ts --seeds 1,2,3 --cases 300
node tests/fuzz_format2.ts --seed 3 --case 117
```

The default seed is 1. The second campaign runs 300 cases **per seed**. Case numbers start at zero. Keep the source revision, seed and case number together so another reviewer can reproduce the input.

The [corpus](../fuzz-format2/corpus.ts) starts each seed with known outcomes, including the library vote, an election with no counted ballots, district results and signed records that must fail. Later cases change pins, substitute entries, flip bits or damage the framing. The test checks the native exit status and compares the complete ballot report or refusal byte for byte after removing the CLI’s final newline. For accepted records it also checks each expected ballot and the number counted.

Both targets run the same Lean rules, so a shared mistake can escape comparison. Keep independent expected answers. The Wasm test here runs in Node. [`make wasm-test`](../../wasm/README.md#try-it) runs 300 cases and separately exercises the browser workers in Chromium and WebKit.

## Other campaigns

Run `make fuzz` for longer campaigns. The [encoding](../fuzz_cbor.ts) and [witnessed log](../fuzz_log.ts) tests compare native Lean with separate TypeScript implementations. Each supports `--seed 3 --case 117` for a single replay.

The [historical Format 1 test](../fuzz_recount.ts) checks the native reference reader against expected edits, totals and receipt outcomes. To replay a case separately, run `make reference-cli`, then `node tests/fuzz_recount.ts --seed 3 --case 117`. For a minimized failure, pass `--plan` with the saved `plan.json` path instead.

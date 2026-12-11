# Explicit blank option and three-branch selection proof

The denominator for this run is frozen at revision `fff9cc09`. The [previous 144-case matrix](../rule-combinations-1530983e/README.md) has two columns and a selection limit of one. The [two-mark suite](../../../tests/test_rule_mark_limit.ts) has two columns and a limit of two. Every case below has three columns and a signed selection limit of two.

| Case identifiers | Signed election and expected result |
| --- | --- |
| `blank-0` through `blank-143` | Use each of the 144 [registered profiles](../../../tests/registry-combinations.ts) once. Append an explicitly labeled blank option after the two ordinary options. Voter one marks the blank option. Voter two initially leaves every column unmarked, then marks both ordinary options if a replacement is allowed. Reviewed elections accept voter two's final ballot. Auto elections also count voter one. Each accepted part includes an aggregate proof with three branches. Verify the selected revisions and all three decrypted totals. |
| `short-measure`, `short-candidate` | Use each contest kind with auto acceptance, no replacement, plurality and the ordinary hybrid credential. Sign an otherwise complete election whose first ballot carries a two-branch aggregate proof. Expect `ballot.shape`. |
| `challenge-measure`, `challenge-candidate` | Use those same two profiles. Keep all three branches and change one scalar in the aggregate proof before the ballot is signed. Expect `proof.limit`. |

The 148 cases above are new signed elections. Reconciliation requires every identifier exactly once and checks its expected outcome. This run concerns binary marks, a single contest and the registered candidate and measure variations.

To reproduce the run, build the native verifier with `make poll-cli`. The first command lists the frozen identifiers and profiles. The next commands run the signed elections and compare the observed outcomes with that list.

```sh
node tests/test_rule_matrix.ts --blank-column --list
node tests/test_rule_matrix.ts --blank-column > blank-column-results.jsonl
node tests/test_rule_matrix.ts --blank-column --reconcile blank-column-results.jsonl
```

Ranges such as `--blank-column 0 72` use an exclusive end. Pass all resulting files to the same reconciliation command. `make verify-tally` runs the final profile and the four refusal controls as routine regressions. The full run generates fresh keys and signatures for each election. The result summaries retain only the rule choices, selected revisions, decrypted totals or refusal.

## Recorded results

On 11 December 2026 the native Lean verifier on macOS arm64 accepted all 144 positive cases and returned the specified refusal in each of the four controls. Reconciliation found all 148 [recorded identifiers and outcomes](results.jsonl) exactly once. The accepted histories contained 216 counted ballots. Each ordinary option received 96 marks and the explicit blank received 72. The [earlier matrix](../rule-combinations-1530983e/README.md) retains its own 144 results and integer case identifiers.

# Explicit blank option and three-branch selection proof

The denominator for this run is frozen at revision `fff9cc09`. The [previous 144-case matrix](../rule-combinations-1530983e/README.md) has two columns and a selection limit of one. The [two-mark suite](../../../tests/test_rule_mark_limit.ts) has two columns and a limit of two. Every case below has three columns and a signed selection limit of two.

| Case identifiers | Signed election and expected result |
| --- | --- |
| `blank-0` through `blank-143` | Use each of the 144 [registered profiles](../../../tests/registry-combinations.ts) once. Append an explicitly labeled blank option after the two ordinary options. Voter one marks the blank option. Voter two initially leaves every column unmarked, then marks both ordinary options if a replacement is allowed. Reviewed elections accept voter two's final ballot. Auto elections also count voter one. Each accepted part includes an aggregate proof with three branches. Verify the selected revisions and all three decrypted totals. |
| `short-measure`, `short-candidate` | Use each contest kind with auto acceptance, no replacement, plurality and the ordinary hybrid credential. Sign an otherwise complete election whose first ballot carries a two-branch aggregate proof. Expect `ballot.shape`. |
| `challenge-measure`, `challenge-candidate` | Use those same two profiles. Keep all three branches and change one scalar in the aggregate proof before the ballot is signed. Expect `proof.limit`. |

The 148 cases above are new signed elections. Reconciliation requires every identifier exactly once and checks its expected outcome. This run concerns binary marks, a single contest and the registered candidate and measure variations.

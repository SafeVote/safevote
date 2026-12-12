# P-384 ballot proof coverage

Run `make curve-parts-test` to reproduce the six accepted ballot parts and their refusal cases. The [fixture generator](../../tests/generate-curve-parts.ts) uses Node and OpenSSL to create the [reference bytes](../../tests/fixtures/curve-parts.txt). The [Lean tests](../../tests/CurveParts.lean) run the [public part verifier](../../SafeVote/Format2/CurveParts.lean) against those bytes and against one change at a time.

## Chapter 6 matrix

The caller supplies the contest shape, resource limits, ballot digest, joint public key and expected part digest. The shape determines the [selection proofs](06-ballot.md#64-selection-proof-0-to-b-on-every-column) and the [limit proof](06-ballot.md#65-selection-limit-0-to-l). Each of the `c` columns needs a selection proof with `B + 1` branches. An unranked contest also needs a proof over the sum of all columns with `L + 1` branches when the vote limit `L` is below `c × B`.

| Accepted fixture | Columns | Bound B | Limit L | Aggregate proof | Refused change to the field |
| --- | --- | --- | --- | --- | --- |
| `binary-limited` | 3 | 1 | 1 | Required | Omit it |
| `binary-threshold` | 2 | 1 | 2 | Absent | Add it |
| `binary-above` | 2 | 1 | 3 | Absent | Add it |
| `weighted-limited` | 3 | 2 | 3 | Required | Omit it |
| `weighted-threshold` | 2 | 3 | 6 | Absent | Add it |
| `ranked` | 3 | 2 | 1 | Absent for every ranked shape | Add it |

The tests recompute the digest after changing a part so the verifier reaches the check under test. Changing a response in each of the 15 columns gives `proof.selection`. Changing a response in either aggregate gives `proof.limit`. All six presence changes give `ballot.shape`. Substituting the expected digest itself gives `ballot.part`.

## Which contests use these cases?

- **Binary marks** cover plurality, n-of-m including limited voting, and approval. The declared limit determines which binary case applies.
- **Weighted marks** cover cumulative and range voting with `optionRange` above one. Both fixtures include a nonbinary mark.
- **Ranked marks** cover RCV and Borda with `ranksAllowed` as the bound. The [rank rule](06-ballot.md#66-ranked-contests) leaves repeated and skipped ranks for interpretation after opening.
- **Other unranked variations** such as majority, super-majority, proportional and other use the corresponding unranked shape. The label adds no ballot proof. Counting rules are [separate decisions](../open-work.md#rule-01).

The same equations apply to unranked marks on the sum and open paths. Candidate and measure contests use the same checks. A [registered write-in](06-ballot.md#67-write-ins-three-modes) occupies an ordinary option column. Moving a proof between columns fails the binary fixture. For counter and open write-ins, every extra slot would add a mark column. Text ciphertexts carry no separate selection proof. The [curve suite](01-notation-suites.md#sv2-p384-sha512) still needs a reversible text encoding and a domain tag for hash-to-group under [CURVE-05](../open-work.md#curve-05).

## What remains

The ordinary [signed definition reader](../../tests/test_rule_registry.ts) still returns `class.unsupported` for P-384. [RULE-02](../open-work.md#rule-02) covers signed admission and a complete count. The [paired recount](../measurements/curve-recount.md) starts with admitted ciphertexts.

[WIRE-02](../open-work.md#wire-02) still needs an integer example that derives write-in slots and ciphertexts from authenticated counted parts. The verifier must accept the expected marks and text in their assigned contest, unit and positions and refuse an omitted or displaced contribution. Current tests cover [part layout](../../tests/Parts.lean), [final-row opening](../../tests/WriteInOpening.lean) and [opened plaintext](../../tests/OpenPlaintext.lean) separately.

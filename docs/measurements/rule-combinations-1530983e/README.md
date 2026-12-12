# Two-voter elections across the integer rule registry

The [complete case inventory](coverage.md) reconciles 511 results across the signed campaigns and explains which rule choices can share evidence.

At `1530983e`, the [registry driver](../../../tests/registry-combinations.ts) lists 144 cases for a two-option, one-selection contest. Each case creates a fresh signed election, including the lock, roll, ballots, witnesses, closes, two guardians’ decryption evidence and final count. The [test](../../../tests/test_rule_matrix.ts) verifies the signed definition and the completed SVT1 under the same original pins. It compares every ballot's log position, revision and counted status, the group size, and both decrypted totals with independent expectations.

| Axis | Values |
| --- | --- |
| Contest kind | Measure with zero seats and two choices, candidate contest with one seat and two declared candidates |
| Replacement | None, last-counts, reissue |
| Acceptance | Auto, reviewed |
| Contest variation | Plurality, n-of-m, approval |
| Credential types | Hybrid only, hybrid-PRF only, or both in either signed order |

Both voters use an allowed credential. When two types are listed each voter uses a different type. A hybrid-PRF tag in this rehearsal exercises verification of its signed public credential. Hardware derivation requires a separate device test. The [credential reader](../../../SafeVote/Format2/Credential.lean) uses membership. Both preference orders remain in the matrix because the signed rule list distinguishes them.

The first voter marks column one and receives no individual canvass decision. The second marks column two, then changes to column one when the policy permits. Last-counts reuses the original key. Reissue first records a change signed by the issuer and reviewer. Reviewed acceptance includes a signed acceptance for the second voter’s latest ballot. The encrypted choices and public count depend on synthetic test keys only.

| Replacement | Auto totals | Reviewed totals | Second voter’s selected position and revision |
| --- | --- | --- | --- |
| None | 1, 1 | 0, 1 | 8, revision 1 |
| Last-counts | 2, 0 | 1, 0 | 9, revision 2 |
| Reissue | 2, 0 | 1, 0 | 10, revision 2 |

## Recorded run

On 11 December 2026, Node 24.24.0 and the pinned Lean toolchain on macOS arm64 completed [all 144 populated elections](results.jsonl). Reconciliation found every index exactly once. The 72 automatic elections counted 144 ballots in total. The 72 reviewed elections counted 72. The separate registry suite passed 60 pinned definition cases, including malformed or unsupported inputs. The retained summaries contain public rule choices, selected positions and revisions, and totals. Each rerun generates new signatures.

## Run or resume

Use the repository's Node and Lean toolchains. Build `lake build safevote`. The generators use ephemeral keys, so the pins and signatures change. Case IDs, selected rows and totals are stable.

```sh
node tests/test_rule_matrix.ts --list
node tests/test_rule_registry.ts
node tests/test_rule_matrix.ts 0 72 > measures.jsonl
node tests/test_rule_matrix.ts 72 144 > candidates.jsonl
node tests/test_rule_matrix.ts --reconcile measures.jsonl candidates.jsonl
```

Ranges include the first index and exclude the last. The runner emits one public summary after each successful case. To resume a stopped run, keep its complete lines and start a new output file at the first missing index. Reconciliation compares each reported row with that index's expected outcome, rejects duplicate or altered rows, and reports missing IDs with a failing exit status. The planning list contains rule choices only and fails reconciliation as a result log. Keep the outputs of actual test runs as evidence.

## What the denominator covers

The [capacity and contest-width inventory](bounds.md) lists the signed limits, how each compares with actual use, and when a different proof is required. The [quorum inventory](quorums.md) separates witness, canvass and guardian thresholds, including which combinations fit within the record limits. Both trace the verifier at `1530983e`. The [blank-option matrix](../rule-blank-column/README.md) records the later run with three columns and a two-mark limit.

For this fixture, the four rule-list axes give 3 × 2 × 3 × 4 combinations, each run for two contest kinds. [DefinitionRules.contest](../../../SafeVote/Format2/DefinitionRules.lean) checks candidate references and the relation between kind and seat count. It accepts the three variation identifiers and constructs the same sum shape when column count and mark limit match. Candidate and measure records therefore check different definition constraints while using the same recount operation.

The [separate registry vectors](../../../tests/test_rule_registry.ts) exercise refusals. Open tally, shuffle and second-device checking are registered elsewhere in the draft and give `class.unsupported` here. Duplicate credential types and a candidate contest with zero seats give `definition.invalid`. An unknown suite gives `suite.unknown`. Those cases have no passing election in this profile.

Several parameters outside this matrix also change acceptance. [DefinitionRules](../../../SafeVote/Format2/DefinitionRules.lean) checks option references, seat and selection bounds and resource caps. This run fixes two columns and permits one selection. [SumGroups.verify](../../../SafeVote/Format2/SumGroups.lean) checks the minimum for multiple published groups and makes an exception for a sole group. This run has one unit, one group and a minimum of one. [Close.quorum](../../../SafeVote/Format2/Close.lean) and [SumShares](../../../SafeVote/Format2/SumShares.lean) check the declared signature and decryption thresholds. The fixture fixes intake plus one witness, one canvass signer and two of two guardians. Different admissible threshold and group-size regimes, explicit blank columns, multiple contests and other selection or capacity regimes have no cross-product result here.

The [ordered rule list](../../spec/04-definition-policy.md#413-the-rules-of-an-election) also includes voting and retention times, a mismatch-report threshold and declared voter checks. The fixture uses the original schedule. The [reservation](../../../SafeVote/Format2/AdmissionWindow.lean) and [retention](../../../SafeVote/Format2/Retention.lean) commands enforce their respective time boundaries separately. A final-record recount cannot demonstrate actual service availability, draft-challenge delivery or an office's response to reports.

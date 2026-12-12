# Witness and canvass quorum boundaries

This campaign varies two rules independently on fresh signed elections. Witnesses drawn from a roster of three certify the voting close. A separate three-member canvass board supplies signatures for the canvass close and the count. Each checkpoint carries the intake signature and exactly the configured witness quorum. Two guardians provide two decryption shares in every election.

The rule profile is case 0 of the [signed election matrix](../rule-combinations-1530983e/README.md). It has one plurality measure, automatic acceptance, and one ballot per voter. Successful recounts select revision 1 at log positions 7 and 8 and return one Yes and one No in the city contest.

## Frozen cases and expected results

In the table, W is the required number of witnesses and C is the required number of canvass members. The row signers for each requested size are roster indices `[2]`, `[0,2]`, and `[0,1,2]`, respectively. The cases cover one member, an interior threshold, and the entire roster. The smaller signer sets exercise nonzero indices and a gap between indices.

| Case identifiers | W | C | Signed evidence | Expected verdict |
| --- | --- | --- | --- | --- |
| `w1-c1`, `w1-c2`, `w1-c3` | 1 | 1, 2, 3 | W voting-close signers, C signers on both canvass rows | Count 2, totals `[1,1]` |
| `w2-c1`, `w2-c2`, `w2-c3` | 2 | 1, 2, 3 | W voting-close signers, C signers on both canvass rows | Count 2, totals `[1,1]` |
| `w3-c1`, `w3-c2`, `w3-c3` | 3 | 1, 2, 3 | W voting-close signers, C signers on both canvass rows | Count 2, totals `[1,1]` |
| `w2-c1-short-voting`, `w3-c1-short-voting` | 2, 3 | 1 | Voting close has W−1 genuine witness signatures | `close.quorum` |
| `w1-c2-short-canvass`, `w1-c3-short-canvass` | 1 | 2, 3 | Canvass close has C−1 genuine canvass signatures | `close.quorum` |
| `w1-c2-short-count`, `w1-c3-short-count` | 1 | 2, 3 | Count row has C−1 genuine canvass signatures | `row.signature` |

Each refusal control keeps the checkpoint and the two other rows at quorum. A threshold of one exercises the wire format’s minimum of one signature. Zero signatures cannot form a signed close or count body. This campaign covers rosters of three, with the guardian configuration fixed. The full registry inventory and coverage of other numerical parameters are tracked in [RULE-06](../../open-work.md#rule-06).

## Recorded run

On 12 December 2026, the [runner](../../../tests/test_rule_quorums.ts) used the native verifier at `ab5d9b8f` on macOS arm64 with Node 24.24.0. All [15 results](results.jsonl) matched the list above exactly once. Nine valid elections returned one vote per option. Four closes missing one signature returned `close.quorum`. Two counts missing one signature returned `row.signature`.

This finishes the three-member panel cases for rule profile 0. The [quorum inventory](../rule-combinations-1530983e/quorums.md) explains which guardian thresholds and panel sizes the fixtures cover. [RULE-06](../../open-work.md#rule-06) also requires a comparison across the other rule combinations or an argument for why one case represents several.

## Reproduce

From the repository root with the native verifier built, run the following commands. The first prints the frozen expected outcomes. The second checks each signed definition, each tally and every refusal before printing the observed outcomes. Reconciliation requires one matching outcome per identifier.

```sh
node tests/test_rule_quorums.ts --list
node tests/test_rule_quorums.ts > quorum-results.jsonl
node tests/test_rule_quorums.ts --reconcile quorum-results.jsonl
```

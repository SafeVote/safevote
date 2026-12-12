# Two voting styles and threshold signers across 144 rule profiles

This campaign uses one fresh, fully signed integer sum election for each of the [144 profiles](../rule-combinations-1530983e/README.md). It checks interactions between replacement, canvass, credential lists and contest rules when two styles share a contest and only one includes a second contest. The case list and expected results below were fixed before running the campaign.

Both voters belong to Ward. West marks Yes on city and Yes on the one-column library measure. East sees only city, first marks No, and changes to Yes whenever replacement is allowed. City uses the selected profile’s candidate or measure contest, voting variation and two canonical columns, Yes then No. Each contest permits one selection. Under reviewed acceptance, East’s latest ballot receives a signed acceptance. West receives no individual decision.

| Replacement | Ballot positions and revisions | Automatic city totals | Reviewed city totals |
| --- | --- | --- | --- |
| None | West 13/1, East 14/1 | [1, 1] | [0, 1] |
| Last counts | West 13/1, East 14/1 superseded by 15/2 | [2, 0] | [1, 0] |
| Reissue | West 13/1, East 14/1 superseded by 16/2 after the key change | [2, 0] | [1, 0] |

With automatic acceptance, both voters count for city. Only West counts for library, which must report one voter and one Yes. With reviewed acceptance, East alone counts for city. The signed library count row must still appear and contain zero groups. The runner checks every submitted ballot’s position, revision and counted flag.

The signed definition requires two of three guardians, two of three witnesses and two of three canvass members. Every populated count group must carry shares from one-based guardian indices 1 and 3. The voting close, canvass close and both count rows must carry signatures at zero-based indices 0 and 2 from their respective panels. The final checkpoint must carry intake and both expected witness signatures.

## Running the campaign

Use the repository’s Node and Lean toolchains with the native verifier built. Run the [joined election checks](../../../tests/test_rule_joined.ts) in nonoverlapping ranges. Each range includes its start and excludes its end.

```sh
node tests/test_rule_joined.ts --list
node tests/test_rule_joined.ts 0 72 > measures.jsonl
node tests/test_rule_joined.ts 72 144 > candidates.jsonl
node tests/test_rule_joined.ts --reconcile measures.jsonl candidates.jsonl
```

Each passing election produces one JSON line with its profile, verified ballot dispositions and contest results. Reconciliation checks the exact outcome for each of the 144 case IDs. A missing case, repeated case, unexpected ID or result mismatch fails reconciliation.

## Signed count for an excluded participant

Run `node tests/test_rule_joined.ts --review` on profile 143. Require two witnesses and all three canvass members. After the signed reissue and reviewed acceptance only East’s revision 2 at position 16 counts. The first signed result must have city totals [1, 0] and an empty library count. A second library count uses the actual West ciphertext and genuine guardian proofs for its Yes vote. The canvass members sign that row and the witnesses sign its checkpoint. Expect `tally.group` because West’s ballot was excluded and East had no library contest. Both packets must have identical entries through the city count.

## Recorded results

On 12 December 2026 the native Lean verifier accepted [all 144 expected tallies](results.jsonl). Every automatic election counted two participants in city and one in library. Each reviewed election counted one participant in city and none in library. Every profile matched the planned ballot positions, revisions and totals. Reconciliation found no missing or duplicated IDs.

The [separate reviewed case](review.jsonl) accepted the tally under the unequal thresholds and refused the signed addition of West's vote with `tally.group`. The accepted and refused packets had identical log entries through the city count. Run `make rule-evidence` to compare the saved summaries with the expected cases.

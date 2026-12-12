# Guardian subsets for signed counts

Which guardians can open a count depends on the threshold in the signed definition. This campaign runs an election for every strictly increasing subset of K guardians on rosters of two, three and four, for every supported K from two through the roster size. Each election starts with a fresh signed ceremony and ends with a signed count row containing the selected guardians’ decryption factors and proofs for both columns. One witness and one canvass member serve throughout.

## Frozen cases

Each digit in the table denotes a one-based guardian index. G is the roster size. K is the required number of decryption shares. Each listed combination is a separate signed election.

| G | K | Accepted combinations | One short | One extra | Duplicate | Reversed |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | 2 | 12 | 1 | — | 11 | 21 |
| 3 | 2 | 12, 13, 23 | 1 | 123 | 11 | 21 |
| 3 | 3 | 123 | 12 | — | 122 | 321 |
| 4 | 2 | 12, 13, 14, 23, 24, 34 | 1 | 123 | 11 | 21 |
| 4 | 3 | 123, 124, 134, 234 | 12 | 1234 | 122 | 321 |
| 4 | 4 | 1234 | 123 | — | 1233 | 4321 |

The 16 accepted cases use exact quorums. The 21 controls must each return `refuse tally.quorum`. Extra-share cases use distinct real guardians and therefore require G greater than K. Duplicate and reversed cases keep the cardinality at K. For every case the runner checks the signed count’s actual share indices, the G commitment rows of K coefficients, each ordered sender–recipient pair and each guardian’s final public share key. It recomputes the public keys from the commitments independently of the fixture generator.

The default is [rule profile 0](../rule-combinations-1530983e/README.md). Its two voters each cast one ballot and each option receives one vote. With G guardians, G×(G+1) ceremony entries precede the lock. The two counted ballots are at positions G×(G+1)+1 and G×(G+1)+2, both at revision 1. Every accepted case must return those dispositions, two ballots and totals `[1,1]`. For another profile, the expected positions include the signed replacement when present, automatic acceptance includes the first voter, and the expected totals reflect those selections.

## Reproduce

With the native verifier built, use the following commands. The list and reconciliation commands generate no keys. Each run emits results only after checking the evidence using the public Lean verifier. The runner accepts `--profile INDEX` before its other arguments to repeat the frozen cases under another signed rule profile, and `START END_EXCLUSIVE` to run a slice.

```sh
node tests/test_rule_guardians.ts --list
node tests/test_rule_guardians.ts > guardians.jsonl
node tests/test_rule_guardians.ts --reconcile guardians.jsonl
```

## Fifteen-guardian signed count

The separate `--ceiling` case uses profile 0 with G=K=15. Its signed ceremony must include 15 commitment rows with 15 coefficients each, all 210 ordered deliveries between distinct guardians, and 15 final rows. The expected count row lists guardian indices 1 through 15 exactly once in ascending order. The verifier must accept revision 1 at log positions 241 and 242, return a counted total of two, and decrypt city totals `[1,1]`. The runner checks the same commitments, reconstructed public keys, share proofs and result fields as in the smaller cases.

```sh
node tests/test_rule_guardians.ts --ceiling
```

## Recorded results

On 12 December 2026 the native verifier on macOS arm64 accepted all 16 complete quorums and returned `tally.quorum` for all 21 controls. The [37 observed results](results.jsonl) matched the frozen list byte for byte. The verifier executable had SHA-256 `114b6ebdcd83e8afcfb958d4460c0fe0e5b67b565272bc20e5c064bbc71c8258`; the results file had SHA-256 `da13d8baffb8507cbdc0fc9fabd74685e75125f99534b37c7ed6e7487ff51e37`. A separate 2-of-2 check under profile 143 counted only the reissued ballot at position 10, revision 2, for totals `[1,0]`.

The [separate 15-of-15 case](ceiling.jsonl) also passed. The verifier accepted the 240-row ceremony, counted both ballots at positions 241 and 242 and returned one vote per option. Its one-line result had SHA-256 `f2072962a30100b064962202481d21cb5c1b820ed2cdc6ade063d13a72682c5a`. The [SVT1 reader](../../../SafeVote/Format2/TallyWire.lean) admits 256 ceremony rows. A 16-member roster would require 272 rows for its complete ceremony.

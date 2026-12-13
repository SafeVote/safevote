# P-384 contest definitions

The draft reader accepts P-384 test definitions for binary, unranked sum contests. It returns the contest and style information a verifier would use to interpret the columns. The ordinary election reader returns `class.unsupported` for each of the ten accepted examples below. The separate signed-row inventory tracks the evidence needed for a whole P-384 election. [Draft reader](../../SafeVote/Format2/Definition.lean) · [Signed rows by suite](signed-row-coverage.md#signed-v1-fixtures-by-suite)

## Accepted declarations

All nine cells use `sv2-p384-sha512`, `dl`, the sum path, a mark bound of one and `["plurality", []]` as the counting rule. A variation describes how voters mark the ballot. The counting rule specifies how the tally interprets those marks. The two-column fixtures set the vote limit to one for plurality and two for n-of-m and approval. Each cell shows the first eight hex digits of its definition pin. The test checks the full SHA-256 of the canonical definition against the independently computed pin, the parsed contest, the option bindings and the reversed display order. [Definition test](../../tests/CurveDefinition.lean) · [Contest fields and validity](04-definition-policy.md#46-validity) · [Selection limits](06-ballot.md#65-selection-limit-0-to-l)

| Contest and option kinds | Plurality | N-of-m | Approval |
| --- | --- | --- | --- |
| Measure with two choices | `fd161fc1` | `5466f1d2` | `5da9cb10` |
| Candidate contest with two named candidates | `56c90cbb` | `35cf4fb4` | `f86a2f45` |
| Candidate contest with one ordinary candidate and one filed write-in | `e5a851c0` | `c9dabbd9` | `361224d9` |

A tenth definition, `529764d2`, gives a measure an explicit abstention option. Its label reads “Abstain” and its `blank` column has the same binary bound as the other option. A filed write-in has one candidate reference, a signed `registered` permission and a zero-slot, zero-byte descriptor. Neither option needs encrypted text. [Write-in modes](06-ballot.md#67-write-ins-three-modes) · [Option reader](../../SafeVote/Format2/DefinitionRules.lean)

## Refused declarations

The test starts each case from the same retained election and supplies the pin for the changed definition unless the case specifically exercises a stale pin. The returned codes describe the current draft reader. The reason column distinguishes a reserved identifier, a missing suite parameter, and a limitation of the binary sum profile. [Canonical source election](../../tests/fixtures/definition-amend.txt) · [Suite registry](01-notation-suites.md#14-the-suite-registry) · [Contest schema](schema.cddl)

| Input | Draft reader result | Reason |
| --- | --- | --- |
| Old integer pin on curve bytes, or a trailing byte under its own pin | `row.body-digest`, `encoding.trailing` respectively | The digest and the complete canonical encoding are checked before contest interpretation. |
| Integer suite, reserved P-521 suite | `class.unsupported`, `suite.unknown` respectively | This reader expects P-384. P-521 has no registered suite. |
| Cipher `commit`, `dl-lattice` or an unknown cipher | `definition.registry` | Both named alternatives are reserved. The registered ciphertext type is `dl`. |
| Open tally with `tw-rows`; RCV or Borda with two ranks on that path | `class.unsupported` | The registered shuffle needs a P-384 hash-to-group domain tag. The draft leaves the tag open. Ranked counting needs the open path. |
| Shuffle `hash-only` or an unknown shuffle | `definition.registry` | The first identifier is reserved. |
| Contest requests voter-entered `counter` or `open` text | `definition.registry` | The signed policy permits the mode in these fixtures. The suite still lacks a reversible text embedding. |
| Rank field or RCV on the sum path; mark bound above one; cumulative and range definitions with bound two | `class.unsupported` | These are outside this reader's binary sum profile. The independent curve part tests exercise weighted and ranked proof shapes. |
| `majority`, `super-majority`, `proportional`, `other`; a different counting rule or a parameter on plurality | `class.unsupported` | The draft reader admits the three variations above with the parameter-free plurality rule. |
| Contest kind `retention` or `party` | `definition.invalid` | Both identifiers exist in the schema. The reader accepts only measure and candidate kinds with their corresponding seat requirements. |
| Option kind `party`, `list` or `list-candidate`; a declared cross-contest control | `class.unsupported` | These declarations fall outside the implemented option and counting rules. §4.7 reserves features for list elections. |
| Filed candidate missing from roster, missing registered permission, registered descriptor on a measure, positive registered slot count or positive registered byte bound | `definition.invalid` | A filed name must resolve to a declared candidate and use an ordinary mark column. |

Run `lake env lean -DwarningAsError=true --run tests/CurveDefinition.lean` after `make build`. The test covers ten typed definitions, ten ordinary election admission refusals and 36 draft-reader refusals. The draft also describes weighted marks, list elections and ranked contests. Their counting rules, suite parameters and full-election fixtures retain their separate requirements. [Curve ballot-part tests](ballot-proof-coverage.md) · [Reserved list features](04-definition-policy.md#47-reserved-for-list-systems) · [Choice evidence](draft-choice-evidence.md#rule-02-finish-checklist)

# What capacity and contest width mean for the signed election matrix

This inventory covers the binary, integer, sum-tally profile at [`1530983e`][tree]. The [144 elections](README.md) each have two columns and a one-mark limit. A signed capacity determines whether a particular definition or roll fits. The number of actual columns and the mark limit determine what a voter may mark and what the guardians must count.

## Signed capacities

The policy encodes five unsigned integers in the order below. The policy reader accepts equality with each profile maximum. A declaration above any maximum yields `limits.exceeded` even if the election would use less. A zero declaration can pass the policy reader and fail when the verifier sees the actual contests, style or roll. [Profile caps][rules] · [Signed limits][policy] · [Definition checks][definition]

| Declared field | Maximum declaration | Check on the actual election |
| --- | ---: | --- |
| Contests | 256 | The definition must contain at least one contest. Its total number of contests must fit this cap, including contests omitted from a particular style. |
| Options | 1,024 | Each contest must have at least one option. Each ordinary candidate, measure choice or explicit blank occupies one binary column. The count in **each contest** must fit this cap. |
| Columns | 2,048 | Each contest must fit this cap. For each style, sum the widths of all contests in that style and compare with the same cap. Distinct styles can reuse the same contest. The verifier counts that contest once in each style that includes it. |
| Roll size | 4,294,967,295 | The signed roll head must have positive size. Verification at the lock and the admission audit require its size to be at most the declared cap. This counts registered roll leaves. A later ballot from a registered voter does not increase that number. An otherwise valid head above the cap gives `limits.exceeded`. |
| Write-in bytes | 0 | This profile accepts only zero. It has no text ciphertexts or write-in slots. The explicit blank is a regular mark column. |

Taking the declarations together, an actual contest width `C` must be between 1 and `min(declared options, declared columns)`, inclusive. An empty option list gives `definition.invalid`. With nonempty options, exceeding either cap gives `limits.exceeded`. Each style must name every option of each included contest exactly once, even if it changes the display order. A missing, repeated or foreign option gives `definition.invalid`. A valid permutation leaves the signed contest's encryption order intact. [Contest and style readers][shape] · [Parsed width theorem][width] · [Roll head][roll] · [Lock][lock] · [Admission audit][audit]

## What changes a ballot or a count

Let `V` be the contest's unsigned 64-bit mark limit. Zero is invalid. Every accepted column contains its own proof of a binary mark. The two cases below apply to each of the three accepted voting variations. The number of seats has its own definition check. It does not replace `V` in either calculation. [Contest reader][shape] · [Part inspection][part] · [Proof verification][proof] · [Sum and share checks][shares]

| Relation | Signed ballot and final group of `N` counted ballots |
| --- | --- |
| `1 ≤ V < C` | Require one aggregate proof with exactly `V + 1` branches. Verify it over all `C` ciphertexts. Each of the `C` totals must be at most `N`, and the sum of all totals must be at most `N × V`. |
| `C ≤ V ≤ 2⁶⁴ − 1` | Require an empty aggregate-proof field. The individual binary checks already limit every ballot to at most `C` marks. Each of the `C` totals must be at most `N`. At `C = 1`, every permitted positive limit takes this path. |

Increasing a capacity while keeping the same admissible contests, style and roll changes the signed definition and its pin. After the capacity checks, the count still uses the actual columns, marks and counted ballots. Crossing `V = C` changes the proof layout. Changing `V` *below* the width changes the aggregate statement and its branch count. Changing `C` changes the number of protected inputs, guardian factors and totals. Even if two limits both exceed the width, signatures and proofs remain bound to their own election. [Recount bound for the original signed part][recount]

## Local resource limits

The binary randomness budget is 16,640 derivations per style. For each contest the exact cost is `6C`, plus `3 + 2V` when `V < C`. Its upper bound is `8C + 1`. Summing over at most 2,048 columns and 256 contests gives the stated budget. The [pinned reader test][fullstyle] accepts 256 eight-column contests with a seven-mark limit and refuses the same input at 16,639 derivations. This is a parsed definition at the exact ceiling. It has no signed tally. The contest reader also checks the estimated payload floor against 16 MiB, and the ballot reader checks the actual encoded part. [Cost and floor][cost] · [Part binding][binding]

The definition reader limits the style-count × contest-count scan to 65,536, and separately checks at most 1,024 contests before scanning. The signed profile's 256-contest ceiling is already stricter. The whole definition has a 16 MiB and 262,144-node reader limit. Independent transport checks also limit what fits in a rehearsal. SVA1 admits at most 64 initial roll leaves and 256 witnessed prefix entries. SVT1 admits at most 64 initial roll leaves, 256 prefix entries and a separately bounded list of up to 256 count rows, all within 16 MiB. The complete roll audit requires exactly one leaf body per position in the signed roll head. A maximum policy declaration therefore supplies no evidence that a four-billion-voter packet can be read. [Definition reader][definition] · [SVA1 reader][sva] · [SVT1 reader][svt] · [Roll audit][leaves]

## Accounting for signed evidence

| Question | Evidence to credit |
| --- | --- |
| Does switching the aggregate proof on or off preserve the right totals? | The [two-column matrix](README.md) covers `C=2,V=1`. The [selection-limit cases](../../spec/rule-registry-coverage.md) cover `C=2,V=2`. The [blank-column matrix](../rule-blank-column/README.md) adds `C=3,V=2` and signed refusals for a short or incorrect proof. Each run has its own denominator. |
| Does the signed roll limit bind the actual roll? | Match a witnessed lock or admission audit at equality with an independently signed case whose head is one leaf too large for the declaration. A zero-turnout election still needs a positive-size roll. A full log produced by replacing a ballot many times exercises the log capacity only. [History capacity trials](../poll-load.md#measured-linux-results) |
| Do other widths work all the way through counting? | A claim for the one-column endpoint or a maximum-width signed count needs an election at that width, from the signed definition through ballot proofs, guardian factors and all reported totals. Alternatively, state exactly which dimension-independent property a theorem covers and which signed example represents it. The parser ceiling test alone does not cover that path. At the upper endpoint, distinguish one 1,024-option contest from a style whose widths sum to 2,048. |
| Does a capacity refusal require a completed election? | For a declaration outside the profile, an oversized contest, or an oversized combination of individually valid contests in one style, retain the reader's refusal against its otherwise valid control. Such a definition cannot produce an accepted election. For in-range slack, compare the explicit predicates above before grouping capacities into one case. |

The width formulas classify the checks. The linked runs establish only the signed combinations they actually exercised. Keep [RULE-06](../../open-work.md#rule-06) open until the agreed combinations and signed outcomes reconcile.

[tree]: https://github.com/SafeVote/safevote/tree/1530983efc5a2f98f571ecd262c44f852cc418e990020c93df5c4d231094ef2c
[rules]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/DefinitionRules.lean#L12-L23
[policy]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/DefinitionRules.lean#L79-L112
[shape]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/DefinitionRules.lean#L159-L233
[definition]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Definition.lean#L75-L125
[width]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/ChoiceDefinition.lean#L180-L183
[roll]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Roll.lean#L153-L171
[lock]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/DefinitionTimeline.lean#L589-L596
[audit]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Audit.lean#L36-L45
[part]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/BallotPart.lean#L55-L78
[proof]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/ContestProof.lean#L151-L184
[shares]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/SumShares.lean#L120-L145
[recount]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/RecountCap.lean#L15-L46
[fullstyle]: https://github.com/SafeVote/safevote/blob/1530983e/tests/Authorities.lean#L178-L193
[cost]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/ContestRandomness.lean#L23-L60
[binding]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/BallotPart.lean#L224-L234
[sva]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/AdmissionWire.lean#L19-L36
[svt]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/TallyWire.lean#L20-L53
[leaves]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/RollEvidence.lean#L78-L91

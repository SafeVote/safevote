# Which signed rule cases can share evidence?

[RULE-06](../../open-work.md#rule-06) covers the binary integer sum registry at [1530983e][revision]. That revision fixes the choices under review. Later additions, such as registered write-ins and platform credentials, have their own [registry checklist](../../spec/draft-choice-evidence.md#rule-02-finish-checklist).

## Signed case inventory

The [enumerator](../../../tests/registry-combinations.ts) yields 144 profiles. Each profile chooses a contest kind (measure or candidate), variation (plurality, n-of-m or approval), replacement (none, last-counts or reissue), acceptance (automatic or reviewed) and credential list (hybrid only, hybrid-PRF only or both in either order). Each combination ran in three layouts. The lookup key is the same zero-based profile index in all three reports.

| Workload | Retained summaries | Observed outcome |
| --- | ---: | --- |
| [Two columns, one mark](results.jsonl) | 144 | Every profile selected the expected revisions and counted the correct columns. |
| [Explicit blank, three columns, two marks](../rule-blank-column/results.jsonl) | 148 | All 144 profiles passed. Four controls returned the specified proof or shape error. |
| [Two styles with unequal contest widths](../rule-joined/results.jsonl) | 144 | The city count included both styles. The library count included West only under automatic acceptance. All 72 reviewed elections had an empty library count. |
| [Reviewed reissue with unequal panel thresholds](../rule-joined/review.jsonl) | 1 | Profile 143 counted only East’s second revision. The signed addition of West’s library vote returned `tally.group`. |
| [Witness and canvass panels](../rule-quorums/results.jsonl) | 15 | All nine combinations of thresholds 1 through 3 passed. Six short lists failed at the designated voting close, canvass close or count. |
| [Guardian subsets](../rule-guardians/results.jsonl) and [largest roster](../rule-guardians/ceiling.jsonl) | 38 | Every one of the 16 valid subsets on rosters of 2 through 4 recovered the same totals. All 21 altered lists returned `tally.quorum`. The 15-of-15 tally passed. |
| [Multi-contest styles](../rule-styles/results.jsonl) | 8 | Six signed totals passed, including disjoint styles, a marked eight-contest ballot and 256 contests with zero turnout. Duplicate counts and incorrect group order were refused. |
| [Capacities and selection limits](../rule-capacity/results.jsonl) | 13 | Ten signed tallies passed, including a populated 1,024-column contest and a separate 64-registration election. Three undersized declarations returned `limits.exceeded` at both definition and tally verification. |

Run `make rule-evidence` to compare all **511 summaries** with the expected cases. The count includes refusals and different checks of shared election data. A missing, duplicate or mismatched case fails the command. The summaries contain public observations. The linked campaign instructions generate fresh signatures and run the native verifier again. [Selection-limit tests](../../../tests/test_rule_mark_limit.ts) and [minimum-group tests][minimum] check additional cases directly during `make verify-tally`.

The first two campaigns pinned their cases at [1530983e](README.md) and [fff9cc09](../rule-blank-column/README.md). The [panel run](../rule-quorums/README.md) used `ab5d9b8f`. The subsequent [joined](../rule-joined/README.md), [guardian](../rule-guardians/README.md), [style](../rule-styles/README.md) and [capacity](../rule-capacity/README.md) tests are recorded at `1b7c1da7`. They used the same macOS arm64 native verifier as `126e4bc3`, SHA-256 `114b6ebdcd83e8afcfb958d4460c0fe0e5b67b565272bc20e5c064bbc71c8258`. The [additional proofs](../../spec/rule-registry-coverage.md#which-thresholds-give-the-same-result) at `14e0da2b` run separately.

## What one case represents

Changing a signed definition changes its digest and the election code. A valid comparison starts with new signatures, commitments, proofs and checkpoints for the new election. The following arguments identify which later *decisions* depend on each choice. They do not transfer any signed bytes across elections.

| Choice | Why a representative works, and where the argument stops |
| --- | --- |
| Contest kind, variation and seats | After validating candidate references, kind, seats and variation, the reader constructs the same proof shape for equal contest ID, width and mark limit. Every admissible candidate seat count uses the same positive-seat check. Measures require zero seats. Plurality, approval and n-of-m share this sum calculation. Keep their distinct signed rule rows and display labels in the identifier matrix. [Contest reader][contest] |
| Credential list and preference order | Both supported credential tags use the same ballot signature procedure after the credential reader checks the actual tag, pinned bytes, key shape and separation from **all** authority keys. Reordering an allowed list preserves membership. Switching the actual credential still requires its own signed header. Adding a guardian or signer changes the set of authority keys against which separation is checked. [Credential checks][credentials] · [Signed ballot][ballot] |
| Replacement and acceptance | These axes must stay paired. Admission enforces the next revision and whether a handle can cast again. Canvass selection uses the latest eligible ballot for that handle, including the reissue cutoff and the ballot and handle decisions. Only after selection can subsequent calculations use the resulting counted list without inspecting the replacement or acceptance labels. A blank counted ballot contributes one participant. A rejected or superseded ballot contributes none. [Admission steps][admission] · [Eligibility][canvass] · [Counted-set characterization][selected] |
| Witnesses, canvass signers and guardians | With the same valid role assignments and fixed counted inputs, changing the number of valid close or count signatures only changes the role-quorum check. The decryption quorum has a different effect. Each chosen guardian supplies a proof for **every** column in each populated group. Its index enters the proof and interpolation weights. The guardian theorem recovers the same total across admissible subsets given honest factors for the sharing polynomial. Execution still exercises the actual indices, width and evidence size. [Quorum boundaries and hypotheses](quorums.md) · [Count-row verification][tally] |
| Width, style and group minimum | Width and vote limit determine the number of individual proofs and whether an aggregate proof is needed. Each style determines which contests its counted ballots contribute to. Per-contest participation fixes the occupied cells and their multiplicities. Only for a fixed partition do larger or smaller minima reduce to comparing each group size with the minimum, with a sole-group exemption. Declaration slack can represent another in-range capacity when all actual workloads still fit. [Width boundaries](bounds.md) · [Group partition][partition] · [Signed split and merged cases][minimum] |

## Extending the observations to other values

**Policy fields.** At this revision the [policy reader][policy] requires draft checking, zero check parameters, empty precedence, cure, write-in and preset fields, and a retention schedule with closing time ≤ publication deadline ≤ archive deadline. The mismatch threshold is carried into the rule list. For the final sum, schedules and mismatch values that pass validation do not select voters or change any column calculation. The [time-dependent checks](README.md#what-the-denominator-covers) need their own clocks and event histories.

**Panel size.** The [row proofs](../../spec/rule-registry-coverage.md#which-thresholds-give-the-same-result) reduce a fixed list of signers to its ordering, signature validity and comparison with the threshold. The three-member cases exercise one, an interior quorum and all members. This reasoning applies to larger panels only with valid, distinct signers and keys, and evidence that fits the reader. The [separate checkpoint checks](quorums.md) include the intake signer.

**Guardian size.** For each roster size `G` and `2 ≤ K ≤ G`, the [ceremony][ceremony] requires one commitment of width K and one final per guardian, plus one delivery per ordered pair of distinct guardians. The [tally][shares] uses exactly K increasing one-based indices per populated group. For each submitted index it checks the factor proof on each actual column. The checks for rosters 5 through 14 repeat these same loops with the declared dimensions. The [interpolation theorem](../../../SafeVote/Profile/Interpolation.lean) explains why honest subsets recover the same secret for a sharing polynomial of degree below K, given distinct evaluation points and invertible differences. [Five-guardian component cases][subsets] exercise intermediate indices. The full signed runs cover all small subsets and the largest roster. The interpolation argument assumes correct factors and does not establish that a guardian kept a secret.

**Styles and widths.** A style contributes a contest once if it contains its ID. A counted ballot contributes only to those contests, in the column order fixed by the definition. Additional contests repeat this check independently using their own IDs, part digests, products and share statements. The [style cases](../rule-styles/README.md) exercise identical, overlapping and disjoint sets, including the two accepted count orders. The [joined run](../rule-joined/README.md) exercises the interaction with selection. The [capacity cases](../rule-capacity/README.md) cover width one and both sides of the aggregate-proof boundary. Below the width, the proof has exactly one branch for each allowed sum from zero through the limit. The loop checks every branch. At or above the width, [Lean proves](../../../SafeVote/Format2/SelectionBoundary.lean) identical outcomes for the same binary part and binding. The [limits inventory](bounds.md) identifies resource checks separately.

**Joint resource limits.** A valid parameter choice can still be too large to transport. For example, two populated groups with 15 required guardians and 1,024 columns need 30,720 factor proofs. The 512-byte factor and two 32-byte scalars per proof already require 17,694,720 bytes before framing. That exceeds the [16 MiB packet bound][wire]. Fifteen guardians need 240 ceremony rows and sixteen would need 272, exceeding the 256-row budget. The 2,048-column style ceiling has [reader evidence](bounds.md#local-resource-limits). The signed width example used 1,024 columns. The matrix describes verifier behavior within these limits and supplies no throughput or deployment guarantee.

[policy]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/DefinitionRules.lean#L80
[ceremony]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Ceremony.lean
[revision]: https://github.com/SafeVote/safevote/tree/1530983e
[contest]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/DefinitionRules.lean#L159
[credentials]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Credential.lean#L59
[ballot]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/SignedBallot.lean#L36
[admission]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Admission.lean#L29
[canvass]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Canvass.lean#L49
[selected]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Lifecycle.lean#L211
[tally]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/Tally.lean#L92
[partition]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/GroupPartition.lean#L24
[minimum]: ../../../tests/test_rule_minimum.ts
[subsets]: https://github.com/SafeVote/safevote/blob/1530983e/tests/GuardianSubsets.lean
[shares]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/SumShares.lean#L121
[wire]: https://github.com/SafeVote/safevote/blob/1530983e/SafeVote/Format2/TallyWire.lean#L13

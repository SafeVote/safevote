# Signed elections with more than one contest

These cases extend the [RULE-06 matrix](../rule-combinations-1530983e/README.md) for the integer sum profile. The cases and count expectations were fixed before the run, using the style and capacity rules at [1530983e](../rule-combinations-1530983e/bounds.md) and the fixture generators at `126e4bc3` plus the two new witnessed fixtures. Each row uses the native Lean verifier on the complete signed SVT1. A test reads the authenticated definition to check the style membership, contest and option order and declared limits against the expected layout.

| Case | Signed layout and expected result |
| --- | --- |
| `overlap` | Both styles include city. Only West includes library, which West displays first. East and West show opposite city option orders. West's replacement counts alongside East's ballot. City totals in canonical Yes/No order are Ward [0,1], Annex [1,0]. Library has only Ward [1,0]. |
| `overlap-reordered` | Same ballots, same totals. A separately signed count reports library before city. |
| `overlap-duplicate` | A witnessed count supplies city twice and omits library. Expect `tally.rows`. |
| `overlap-group-order` | A witnessed count reverses the city groups. Expect `tally.group`. |
| `disjoint` | West votes No on library only, East votes Yes on city only. Each style uses two of the four allowed columns. Both first ballots count at positions 7 and 8. Expect only Annex [1,0] for city and Ward [0,1] for library. |
| `two-empty` | West displays library before city. East displays city alone. Nobody votes. Expect two signed sum rows, in definition order, with empty groups for both. |
| `identical-populated` | Both styles display the same eight two-option measures in the same order. One voter marks Yes and No in alternation. Each measure has one counted ballot, in Ward, with the expected pair of totals. The style uses its full 16-column declaration. |
| `contest-cap` | Register exactly 256 two-option measures, the profile maximum. Both styles have all 256. Use the full declaration of 512 columns per style. At zero turnout require a signed sum row with no groups for every contest. |

Two initial layout assertions stopped before the count check. The disjoint fixture declares four available columns and uses two per style. The two-contest fixture assigns East only city. The rerun checks those signed declarations against the layout above. Both original count expectations were retained.

The two overlap refusals and the two valid orders reuse an existing election. Four independently signed elections cover the disjoint styles, zero-turnout overlap, eight-contest ballot and 256-contest definition. Count cases and independent elections separately. The 256-contest case concerns the number of contests, while the 2,048-column profile limit and the 1,024-option per-contest limit are separate boundaries.

The [test driver](../../../tests/test_rule_styles.ts) uses the [signed generators](../../../tests/generate-views.ts) and the [archived district election](../../../tests/districts-fixture.ts). Run `node tests/test_rule_styles.ts --list` for the case IDs. Run the complete suite with the native `safevote` built and the repository's Node toolchain on the path. Keep the JSON line for each checked case.

```sh
node tests/test_rule_styles.ts > styles.jsonl
node tests/test_rule_styles.ts --reconcile styles.jsonl
```

## Recorded run

On 12 December 2026, Node 24.24.0 and the native verifier on macOS arm64 returned all eight expected results. Six complete signed tallies passed and the two altered count records gave the specified refusals. The disjoint styles counted one ballot for each contest. The eight-contest ballot contributed once to each of its eight contests. The 256-contest case returned every expected contest ID in order and an empty group list for each.

The [retained report](results.jsonl) has eight distinct case IDs and SHA-256 `2646fc7032ebc4642a12bed88529c9639381ff229818ca72395a5359ccca7c36`. The native verifier SHA-256 was `114b6ebdcd83e8afcfb958d4460c0fe0e5b67b565272bc20e5c064bbc71c8258`. Freshly generated elections use new signatures and yield new roots on rerun.

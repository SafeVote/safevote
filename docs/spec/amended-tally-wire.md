# SVX1 local evidence for an amended integer tally

Run `make verify-amended-tally` to replay the [signed test election](../../tests/test_amended_tally.ts).
For a supplied election, authenticate the mode, original definition digest
and election code independently as in [SVT1](tally-wire.md#run-the-verifier).
Keep the original pins across every amendment.

```sh
.lake/build/bin/safevote verify-amended-tally test PIN CODE < election.svx
```

## Layout

Read four ASCII bytes `SVX1`, followed by the number of count rows (at
most 256). Use unsigned 32-bit big-endian words for the count and each
frame's byte length. Append the following frames in order.

1. One complete [SVC1 packet](amended-canvass-wire.md) through canvass.
2. The final signed checkpoint note, at most 1 MiB.
3. For each count row, the exact log entry (at most 65,535 bytes) and
   the signed body, each in its own frame.

The entire packet fits in 16 MiB. No padding or trailing bytes are allowed.
This local transport adds no new signatures or publication rules.

## What a successful recount means

The verifier checks both closes and the final checkpoint over the same
log extended with the count entries. It requires exactly one signed row
for each contest in the final definition, including empty contests. It
uses the original signed part position on each selected ballot, filters
out parts voided by later changes, then checks the groups, products,
guardian shares and totals under the final contest shape.

Read the [same report as SVT1](tally-wire.md#result). The final checkpoint
covers the count rows. The canvass root refers to the prefix immediately
before the canvass close. Preserve all fingerprint warnings.

In the test election, two ballots are selected. An option reorder voids
East's earlier part. Only West's new revision contributes to the contest,
so the group has one ballot. Rejecting that revision leaves one selected
ballot and an empty contest with no groups. Neither result tells the
caller whether a different source saw a different signed record.

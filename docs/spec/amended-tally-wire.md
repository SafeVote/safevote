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

## Compare two completed records

Obtain two complete SVX1 packets from independent sources. Supply a
big-endian unsigned 32-bit length for the first packet, then its bytes,
then the second packet through end of input. Each packet has its own
16 MiB limit. Run `make verify-amended-agreement` for synthetic examples.

```sh
.lake/build/bin/safevote verify-amended-agreement test PIN CODE < pair.bin
```

Both records must pass a full recount under the same trusted mode and
pins. A failed replay returns its own refusal. For two valid records the
verifier compares the locked definition, voting prefix and signed close
with the signed amendments and successor definitions, canvass prefix and
signed close, then the entire sequence of entries. It reports the first
difference using the [SVT1 conflict codes](tally-wire.md#compare-two-completed-records).

A match returns `agreed <rootHex> <size>` for the common final checkpoint.
Different sets of valid witness signatures can attest the same record.
Equal totals alone are insufficient. Two individually valid records that
list the contests in opposite count order have different signed histories.
Agreement cannot establish freshness or independence of the two sources.

Use the [detailed report](checkpoint-times.md) to inspect each copy’s signed
intake and witness times after a successful comparison.

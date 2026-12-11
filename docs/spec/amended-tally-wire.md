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

[Lean proves](../../SafeVote/Format2/TallyExact.lean) that appending any nonempty suffix to an accepted SVX1 packet forces the binary reply to refuse under the original mode and pins. The reason is `invalid-wire` through 16 MiB and `limits.exceeded` above it. The [native test](../../tests/test_report_suffix.ts) checks both sides of the boundary.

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

## Check a saved voter receipt

The [offline voter checker](../../ui/receipt/README.md) accepts the same original pins and saved receipt as for an ordinary election. Its `verify-amended-receipt test PIN CODE` operation reads the 32 raw tracker bytes, the revision as an unsigned big-endian 32-bit integer from 1 through 256, then one complete SVX1 packet of at most 16 MiB. Keep the selector private. A failed recount returns only a refusal.

After a successful recount the report contains the final checkpoint `root` and `size`, `unchecked` fingerprint identifiers, a `status` and a list of contest identifiers in `parts`. A matching accepted revision can be `excluded` by the canvass, `selected` with the exact surviving contests, or `selected-empty` with none. A missing tracker gives `missing`; a nonunique tracker or a different revision gives `mismatch`. This checks one supplied final copy. Comparing sources is a separate operation.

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

## Compare a witnessed admission with an amended tally

The [terminal helper](../disputes.md#run-the-comparison-locally) accepts `--amended` and builds the input below from your receipt and files.

Run `safevote verify-amended-admission-dispute test PIN CODE [--private]`
offline. Supply the original definition pin and election code independently,
each as 64 lowercase hex digits. Keep the selector and both records private.
Use the [one-source selector](tally-wire.md#compare-a-witnessed-admission-with-a-final-count)
with an SVX1 final. Write these fields to standard input in order.

1. The zero-based ballot position (u32), tracker (32 raw bytes) and revision (u32).
2. The length (u32) of the complete pre-close SVA1, followed by its bytes.
3. The complete SVX1 through end of input, without a length field.

All integers are unsigned and big-endian. Each packet must be nonempty
and at most 16 MiB. The [command](../../SafeVote/Format2/DisputeCommand.lean)
checks both lengths before copying either packet. The entire input is at
most 33,554,476 bytes, including the 44-byte header.

The [comparison](../../SafeVote/Format2/AmendedDispute.lean) verifies both
records under the same pins. It refuses different locked definitions
(`log.definition-conflict`) and requires identical signed amendment bodies
and successor definitions for the shared log prefix
(`log.amendment-conflict`). The final can include later amendments.
The selector must match one verified admission receipt (`row.missing`).
On success the command exits 0 and prints one JSON object with `definitionPin`,
`electionCode` and two separate findings.

- `history` compares the original log entries up to but excluding the voting
  close. The first unequal entry in the overlap gives `divergent`. If the
  overlap agrees, extra admission entries give `extends-past-close`.
  Otherwise the result is `consistent`.
- `ballot` gives `outside-close` for a position at or beyond the voting close
  or `slot-conflict` for different entry bytes at that position. For a
  matching slot, `selected` means the canvass chose this revision and
  `excluded` means it did not. **A selected ballot may contribute no
  contests.** An amendment can void every part without reviving an older
  revision.

With `--private`, the object also includes `firstDifference` (the first
unequal or excess zero-based index, or `null` for a consistent history)
and `admissionSha256` and `finalSha256` (lowercase hex SHA-256 of each
packet alone). These values can link a case to a voter. A refusal prints
only `refuse REASON` and exits 1, with no findings or file hashes.

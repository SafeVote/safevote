# SVA1 local evidence for admission across rule changes

Run `make verify-admissions` for six independently witnessed checkpoints
of one synthetic election. To verify a public packet locally, run

```sh
.lake/build/bin/safevote verify-admissions test PIN CODE < admissions.sva
```

Choose the expected mode (`test` or `live`) and supply the SHA-256 digest
of the original locked definition and election code H_K as two independently
obtained 64-digit hex strings. Neither changes when the rules change.
The packet is an offline development format. It contains no private keys,
ballot openings, publication instructions or network addresses.

For guardian readiness and signed ballot-free prefixes, wrap this snapshot with the corresponding statement bodies in [SVO1](opening-wire.md).

## Layout

Every integer is a big-endian unsigned 32-bit word. A frame consists of
a byte length word followed by that many bytes. Reject trailing data.
The whole input, including framing, is at most 16 MiB.

[Lean proves](../../SafeVote/Format2/AdmissionExact.lean) that adding any bytes
to the end of an accepted packet forces a refusal under the same mode and
pins. The binary reply is `refuse invalid-wire` within the packet limit
and `refuse limits.exceeded` above it.

1. Four ASCII bytes `SVA1`.
2. Three words giving the numbers of registrations (at most 64),
   credential replacements (at most 256) and ballots (at most 256).
3. A single frame containing the [SVD1 history](definition-wire.md),
   capped here at 256 log entries. In this envelope only, the history
   can contain roll amendments with the attachments in step 5.
4. For every registration in roll order, a leaf frame and initial
   credential frame. Include voters who never cast a ballot.
5. For every replacement in increasing log order, the zero-based
   position word, signed roll amendment body frame and new credential
   frame. Each position must be a roll amendment and every roll amendment
   must have exactly one attachment.
6. For every ballot in log order, the header frame, active credential
   frame, part count word and a frame per encrypted part in signed order.
   Allow at most 256 parts per ballot and 4,096 overall.

See the [fixture writer](../../tests/amended-fixture.ts) and the
[bounded Lean reader](../../SafeVote/Format2/AdmissionWire.lean).

[`Recording.read_encode`](../../SafeVote/Format2/AdmissionReadback.lean)
proves that a bounded SVA1 input reads back exactly when the raw rows
match the nested SVD1 log. It checks both per-ballot and aggregate part
limits. Indexed replacement bodies return to the original row positions.
[The converse](../../SafeVote/Format2/AdmissionCanonical.lean) proves that
every successful read establishes those bounds and row alignment. Writing
the result back reproduces every original byte, including the indexed
attachments. Signature and policy checks follow parsing.

## Comparing the original roll to an independent approval

Run `safevote check-approved-roster test PIN CODE` with a framed SVA1 on
standard input, followed by a four-byte registration count and one framed
leaf and framed initial credential per approved registration, in roll order.
Lengths and the count are unsigned big-endian words. Each section is limited
to 16 MiB (excluding the SVA1 length word), the count to 64 and each approved
field to 1 MiB. No bytes may follow the last pair.

Obtain the expected pairs independently of the SVA1 being checked. Supply
every registration, including those who did not vote. The command verifies
the SVA1 under both pins and compares the complete ordered original roll
byte for byte. It returns `{"check":"matched"}` on agreement and
`refuse roll.mismatch` for a valid history with a different original roll.
A match does not establish who approved the expected data, how recently
it was obtained, or which credentials are current after replacements.

## Interpretation

The verifier checks the checkpoint, ceremony, lock, complete roll, original
credentials and every amendment. It traverses the entries in order. Only
a definition amendment advances the state. A credential replacement
changes one account and preserves its revision counter. Each ballot must
use the style, eligible unit, credential, revision and proof context at
its own position. Invalid evidence remains an error even for a part voided
later.

Success returns one JSON object with checkpoint `root` and `size`, final
amendment `state`, `registrations`, `replacements` and ordered `ballots`.
Each ballot gives its zero-based `position`, hex `tracker`, `state`,
`revision` and `parts`. The last field lists only contest IDs that survive
the definition changes in the supplied prefix, preserving signed order.
An empty list is valid. A refusal is one line of the form `refuse <code>`.

**A listed part can still be excluded from the count.** For example, a
later credential reissue may void an entire ballot whose contest rules
are unchanged. This report covers admission before close. It makes no
claim of eligibility at canvass, final turnout, freshness or tally accuracy.
The [stage policy](04-definition-policy.md#410-what-may-change-and-when)
is still under review.

## Compare two admission histories

Run `.lake/build/bin/safevote verify-admission-prefix test PIN CODE`. Supply a four-byte unsigned big-endian length, the first SVA1 packet of that length and the second SVA1 packet through EOF. Each packet is limited to 16 MiB. The same command accepts `live` for the live verification mode.

[Lean](../../SafeVote/Format2/AdmissionPrefix.lean) verifies both complete histories under the same mode, definition pin and election code. It returns the checkpoint sizes and roots (`priorSize`, `priorRoot`, `size`, `root`) and the two replacement counts (`priorReplacements`, `replacements`). Equal histories are allowed. Two valid histories whose entries diverge or go backwards produce `log.consistency`.

`AdmissionPrefix.report_prefix` proves that a successful comparison of checked histories preserves every earlier raw log entry in order. A prefix can still be stale. The poll supervisor also checks the opening packet byte for byte and retains the last drained checkpoint across a restart.

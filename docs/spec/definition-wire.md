# SVD1 local evidence for witnessed rule changes

A voter can check which definition was in force when a ballot entered
the log. The election code stays fixed even as the definition changes.
This development transport covers an integer election before close,
with the original roll. It is separate from the [SVT1 recount](tally-wire.md).
It specifies no storage, publication or network protocol.

## Run locally

Run `make verify-definition` for [signed synthetic examples](../../tests/test_definition.ts).
To check another packet, choose the expected mode and obtain both pins
independently of the packet. Use the SHA-256 digest of the locked
definition for `PIN` and the original election code H_K for `CODE`,
each as 64 hex characters. Never substitute the latest definition digest.

```sh
.lake/build/bin/safevote verify-definition test PIN CODE < rules.svd
.lake/build/bin/safevote verify-amended-ballot test PIN CODE < recording.bin
```

The CLI accepts `test` or `live` as a mode and prints one line. Failure
prints `refuse <code>` and exits 1. The mode distinguishes records. It
does not establish deployment readiness.

## Rules packet

All framing words are unsigned 32-bit big-endian integers. Each *field*
is a word giving the byte length followed by exactly that many bytes.
Use the original canonical bytes throughout. Reject trailing bytes.
The entire packet is at most 16 MiB.

[Lean proves](../../SafeVote/Format2/DefinitionWireExact.lean) that adding any bytes
to the end of an accepted packet forces a refusal under the same mode and
pins. The binary reply is `refuse invalid-wire` within the packet limit
and `refuse limits.exceeded` above it.

1. Four ASCII bytes `SVD1`.
2. Four words giving the number of prior drafts (0–64), log entries
   (at most 4,096), ceremony bodies (at most 256) and amendments (0–64).
3. Four fields holding the locked definition, roll head, lock body and
   witnessed checkpoint note, in that order.
4. One field per supplied prior draft, starting with the immediate
   predecessor. The chain may stop early. A lock at version 2 or higher
   does not require serving earlier drafts.
5. One field per log entry from position zero to the checkpoint, in order.
6. One field per ceremony body in log order.
7. Two fields per definition amendment in log order, first the signed
   amendment body, then the complete successor definition.

The [reader](../../SafeVote/Format2/DefinitionTimeline.lean) verifies the
checkpoint, ordered entries, signed ceremony and lock. After the lock it
binds each amendment to both original record keys, the previous definition,
the next version and the next amendment number. It checks fixed fields and
the ordered effects under [chapter 4](04-definition-policy.md). The locked
roll must fit every intervening definition, even if a later version restores
a higher limit. Each header's
public state must equal the number of preceding amendments.

The JSON report gives the checkpoint `root` and `size`, `oldest` supplied
version (the lock if no drafts), `lockedVersion`, current `version`,
`definition` digest, `state`, `stateDigest` and ordered `amendments`.
Versions above 2^53 − 1 use decimal strings to avoid rounding in JavaScript.
Digests use lowercase hex. State zero uses H_K. Later states derive H_A
from the ordered amendment entry IDs. Each change gives its zero-based
log `position`, resulting version, definition digest, state and state digest,
`stage` (`pre-close`), ordered `effects` pairs of contest ID and `count`
or `void`, and `changed` paths. Each path indexes the canonical definition
arrays from the root, starting at zero. An insertion or deletion can move
many slots. An extra subtree contributes one path. The reader caps reports
at 8,192 paths across the packet and 16 MiB of UTF-8.

Each entry of `values` gives the old and new values at the corresponding
`changed` path. Arrays and text retain their types. Unsigned integers use
`{"uint":"<decimal>"}` and byte strings use `{"hex":"<lowercase hex>"}`.
A missing slot is `null`. For each edited option slot, `options` lists its
zero-based contest and option positions, then its old and new identifiers.
The identifiers can match even when the option's meaning and the signed
effect on prior marks have changed.

The report returns the full current [§4.13 list](04-definition-policy.md#413-the-rules-of-an-election)
in definition order, with unsigned parameters as decimal strings. Each
`ruleChanges` entry gives a zero-based position, its locked rule and its
current rule. An appended or removed rule has one missing side. Edits that
restore a rule to its locked value still appear in the amendment history.
A `count` effect preserves eligibility subject to style and the other tally
checks. A `void` effect excludes the affected earlier contest part even
if a later definition restores the old layout.

The [recorder’s SVD1 round trip](../../SafeVote/Format2/DefinitionReadback.lean)
requires the total byte bound and at most 64 prior drafts, 4,096 log
entries, 256 ceremony items and 64 changes. Under those bounds the reader
returns the exact input, including every framed byte string.

## Recording packet

Start with one length-prefixed field containing the entire SVD1 packet.
Its final log entry must be the queried ballot header. Append three words
giving the roll leaf index, sibling count (at most 64) and contest part
count (at most 256). Append fields for the roll leaf, credential and header
body, then each sibling in proof order and each part in style order.
The outer packet including all framing must fit in 16 MiB.

The [recording check](../../SafeVote/Format2/DefinitionReport.lean)
requires the handle's first revision, derives its style from the authenticated
roll leaf under the current rules and verifies the credential, header and
ordered parts. Success gives `recorded <tracker> <root> <index>`. Compare
the tracker to the one the voter saved independently.

For a history that includes both closes, use the
[closed rule review](amended-canvass-wire.md#review-the-rules-after-both-closes)
with the same pins and the complete SVC1 packet.

## Limits of the result

The rules report checks public header projections. It does not authenticate
each ballot body. The recording check authenticates only the selected ballot.
Neither establishes freshness, compliance with a wall-clock deadline, the
truth of cited evidence, or which ballots counted. The stage reports only
that the prefix has no close. It cannot distinguish before opening from
voting in progress. Neither check handles roll
changes, decisions, closes or later tally rows. The field-by-stage policy
in §4.10 remains open. See [assurance notes](../assurance.md#pinned-definition-and-rules).

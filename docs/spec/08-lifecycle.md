# 8. Lifecycle, closes and the counted set

## 8.1 The two closes

`sv2` has two signed `close-row` rows,
`[kind, size, root, fingerprints, signatures]`:

- **close of voting** (`kind: "voting"`): the deadline. It fixes the set of
  submitted ballots. Signed by the witness quorum.
- **close of canvass** (`kind: "canvass"`): after the cure period. It fixes the
  set of decisions and amendments. Signed by the canvass quorum. The guardians'
  share proofs bind to the canvass-close root (`canvassRoot`,
  [§3.3](03-context-hashing.md#33-per-proof-hash-inputs)), so decryption is
  tied to the fully decided record.

`root` is the Merkle root of the first `size` entries of the log, and the close
is itself the entry at index `size`. A log has exactly one close of each kind,
the close of voting first. A ballot entry after the close of voting never
counts; after the close of canvass the log takes only tally rows, exports
and reports.

Two quorums of t out of m members share at least 2t − m of them, so two
differing closes of one kind need that many members to have signed both.
The [checkpoint theorems](../../SafeVote/Log/Quorum.lean)
cover general thresholds for signed checkpoints. The [close reader](../../SafeVote/Format2/Close.lean)
checks the declared quorum for each kind of close. A threshold at or below
half the members gives no positive intersection bound
([§13.7](13-trust.md)).

**Fingerprints.** `fingerprints` is a list of `[hash, value]` pairs, in
bytewise order of the hash token, no token twice; it may be empty. Each is a
second hash of the record's bytes under a function of another design than
SHA-256, so that a closed record still fixes its content if one of the two
designs fails. The **stream** of the first n entries of a log is the
concatenation, for each entry in order, of

1. the bytes of the entry;
2. the bytes of its body;
3. the bytes of the bodies that body names by digest
   ([§2.5](02-encoding.md), "named by"), in the order it names them: for the
   `lock` row the definition, the preset it names if any, the roll head, and
   the leaves of the roll in order, each followed by its credential; for a
   ballot header its parts; for a `roll-amend` the new credential; for a
   `definition-amend` the new version and the preset it names if any; for a
   mix row or an open row its chunks.

A fingerprint is `value = F("sv2/fingerprint" ‖ 0x00 ‖ stream)` for the
function F its token names. Every item of the stream is one deterministic-CBOR
data item and so marks its own end; nothing is added between items. An
exported file is not part of the stream. The fingerprints of a close are over
the first `size` entries, the ones it closes; those of a count row
([chapter 10](10-tally.md)) are over the entries before that row. One pass
over the record yields all of them, by finalising a copy of the running state
at each such row.

The first registered token is `shake256-48`: SHAKE256 (FIPS 202) with 48 bytes
of output. A producer SHOULD write it in both closes and in every count row.
The [test close producer](../../SafeVote/Format2/CloseProducer.lean) uses empty
fingerprint lists. A verifier that implements the function
MUST recompute the value and refuses a difference (`log.fingerprint`). A
verifier that does not implement the function says in its result that the
fingerprint was not checked. No other check of this specification depends on
a fingerprint.

## 8.2 Decisions

A canvass key records a signed `decision` row with a coarse public `status`
and `reason`:

```
decision = [handle, tracker?, status, reason, signature]
```

A decision **with** a tracker is about that one ballot; its status is
`accepted`, `rejected` or `cured`. A decision **without** a tracker is about
the handle's remote return as a whole; its status is `not-counted` or
`accepted`.

| status | target | meaning |
| --- | --- | --- |
| `accepted` | ballot | under `acceptance: reviewed`, this ballot may count |
| `rejected` | ballot | this ballot is set aside as if it had not been admitted |
| `cured` | ballot | lifts an earlier `rejected` of the same ballot |
| `not-counted` | handle | nothing returned remotely for this handle counts (another channel took precedence, the voter withdrew or is no longer eligible) |
| `accepted` | handle | lifts an earlier `not-counted` of the same handle |

For each target, the **decision in force** is the last one in log order before
the close of canvass. A single canvass key signs a decision; the canvass quorum
authorises the whole set when it signs the close of canvass, which fixes it.

Only coarse reason codes are public ([chapter 12](12-verification.md) registry);
the detail stays in the private eligibility file. The separate
[private reconciliation model](../../SafeVote/Reconcile.lean) ranks returns
across channels. The public verifier checks how the signed decisions affect
the counted set. The running rehearsal uses automatic eligibility and no
intervening decision rows.

In the [private-to-public rehearsal](../../tests/private-canvass.ts), the office
opens the signed roll's salted registration commitments against its synthetic
voter file. The private checker uses the witnessed trackers and credential IDs
with a separately pinned plan, inventory and reviews. Under the example plan,
two agreeing reviewers can admit a higher-priority provisional return.
A canvass member then signs `not-counted / reason.other-channel` for that
handle, and the witnessed canvass selects only the other voter’s receipt.
If both reviewers reject the provisional return, the remote replacement
remains effective and the canvass selects its receipt as well.

The public decision omits private registration IDs, salts, reviewers and
provisional evidence. Its handle still links the original and replacement
ballots, revisions and credential change. The public verifier also accepts
a correctly signed ruling naming a different enrolled handle. Detecting that
mistake requires the office’s private comparison. Identity, grant times,
source completeness and the reviewers’ actual judgments remain office inputs.
The same rehearsal checks the signed final count against both outcomes.
East’s city selection was voided by an amendment. If the provisional
return wins, East remains in turnout and the city contest has no votes.
If the reviewers decline it, turnout is two and West’s replacement supplies
the only city vote, for Yes. The verifier rejects a signed count that
includes West when barred or drops West when eligible with `tally.group`.

The [office checker](../reconciliation.md#verify-the-office-records) also
requires the effective reason for each displacement. A new signature with
`reason.ineligible` in place of `reason.other-channel` produces the same
turnout, trackers and totals. The public tally still verifies. The office
refuses it with `channel.ruling`. The [Quint model](../../specs/channel-precedence.qnt)
covers both intended outcomes, the wrong handle and the wrong reason for
this inventory and priority order. Veil checked four invariants across
73 states and reached all four outcomes.

VVSG 10.2.1-C to -F require that a ballot with any indirect link to the voter is
not counted until eligibility is settled, that the link is removed first, and
that the system can decrypt only after that removal. `sv2` honours this order:
decisions and amendments, then (on the open path) shuffle, then decrypt. On the
sum path no single ballot is ever decrypted.

## 8.3 The counted set

**Revisions.** The n-th `ballot-header` entry of a handle, in log order, MUST
carry `revision` = n, counting from 1 and counting every ballot entry of the
handle whether or not it is later voided or rejected. The client sets the
revision; the intake admits a ballot only with the next revision of its handle;
a verifier refuses a record in which a handle's revisions are not 1, 2, 3, …
in log order. Revision order and log order therefore always agree, and a
tracker, which covers the revision, names one position in a handle's sequence.

**Derivation.** The counted set is derived, not stored. For each handle:

1. Take the handle's ballot entries that precede the close of voting, in log
   order.
2. Remove every ballot that precedes a `roll-amend` of the handle with effect
   `void-earlier` ([§5.4](05-roll-credentials.md)).
3. Remove every ballot that is not **countable**. Under `acceptance: auto` a
   ballot is countable unless its decision in force is `rejected`: with no
   decision rows at all, every admitted ballot is countable. Under
   `acceptance: reviewed` a ballot is countable only if its decision in force
   is `accepted` or `cured`: with no decision rows, nothing counts.
4. If the decision in force for the handle is `not-counted`, the handle has no
   counted ballot. Otherwise its counted ballot is the last one that remains.

Step 4 takes the last ballot that remains, so setting a ballot aside lets the
ballot before it count again: a canvass that rejects a ballot cast with a
stolen key restores the voter's own earlier ballot.

Where the definition was amended after the lock, the policy read here is that
of its last version, and whether the part of a counted ballot counts for a
contest is decided by [§4.9](04-definition-policy.md).

The [Format 2 selection theorems](../../SafeVote/Format2/Canvass.lean)
`counted_iff_last` and `counted_selected` characterize the last eligible
ballot for each handle. The tally ([chapter 10](10-tally.md)) MUST use
exactly this set. The [integer total theorem](../../SafeVote/Format2/SumShares.lean)
has separate hypotheses about the aggregate opening and guardian factors.

## 8.4 Replacement and channel precedence

`policy.replacement` says how many ballots the intake admits for one handle:

| `replacement` | the intake admits | a further ballot |
| --- | --- | --- |
| `last-counts` | any number, each with the next revision, until the close of voting | is logged; the last countable one counts (self-service revoting) |
| `reissue` | a ballot only while the handle has no ballot that is not voided: the first, and one more after each `roll-amend` with effect `void-earlier` | is refused with `ballot.replacement` and nothing is logged, unless such an amendment came first (office-mediated, as with a mail ballot) |
| `none` | one ballot per handle | is refused with `ballot.replacement` and nothing is logged; a `roll-amend` with effect `void-earlier` is itself refused (`amend.effect`) |

A refusal is a signed `refusal` given to the submitter
([§11.5](11-cast-as-intended.md)). A verifier refuses a record whose log holds
a ballot the policy did not allow the intake to admit.

There is no `first-counts` value. Once the intake refuses a second ballot at
the door, "the first one counts" is `none`; a variant that logged later ballots
and did not count them would leave ciphertexts that are tied to a handle and
serve no purpose in the public record.

`precedence` lists channels in priority order. The first channel with
an eligible return wins. If it displaces a remote ballot, the office
records a signed `not-counted` decision for the handle with
`reason.other-channel`.

The ordinary rehearsal declares an empty list. The [offline channel
profile](../reconciliation.md#check-a-signed-election) requires one occurrence
each of `remote`, `mail`, `in-person`, `backup` and `provisional`.
Every signed version of the definition must match the order supplied by
the public reviewer or taken from the office’s independently pinned plan.
Changing the order gives `definition.invalid`.

## 8.5 The reserved voter tag

A ballot carries its handle as a typed `voter-tag`
([§6.1](06-ballot.md), schema). Today the tag is `["public", handle]`: the
handle in clear, so replacement is publicly checkable. The type `["enc", …]` —
an encryption of the handle with a proof — is **reserved** for hidden
replacement on the mix: after the close, shuffle `(tag, ballot)` rows, reveal a
blinded tag per row, keep the last row per blinded tag, then continue with sum
or open, padding with dummy rows to hide how often anyone voted (the VoteAgain
construction). This keeps earlier choices secret (CoE standard 25) while the
participation list stays public ([§5.6](05-roll-credentials.md)).

An encrypted tag hides nothing while the header beside it names a credential
and carries that credential's signature, because the roll maps a credential to
its handle. The reserved form therefore replaces all three — tag, credential
id and signature — by a proof that the signer holds some current credential of
the roll; it is not a change to the tag alone. Reserving the tag type now makes
that work additive; it is built after the open path ([chapter 10](10-tally.md))
and needs the independent review the
[private-replacement note](../private-replacement.md) already calls for. The
same tag-and-filter machinery leaves room for decoy-credential schemes; nothing
more is built now.

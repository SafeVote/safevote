# 8. Lifecycle, closes and the counted set

## 8.1 The two closes

`sv2` has two signed `close-row` rows:

- **close of voting** (`kind: "voting"`): the deadline. It fixes the set of
  submitted ballots. Signed by the witness quorum over the Merkle root at that
  size.
- **close of canvass** (`kind: "canvass"`): after the cure period. It fixes the
  set of decisions and amendments. Signed by the canvass quorum. The guardians'
  share proofs bind to the canvass-close root (`canvassRoot`, §3.3), so
  decryption is tied to the fully decided record.

`conflicting_closes` and `quorum_intersect` already prove that two quorums
cannot sign different closes at the same size.

## 8.2 Decisions

A canvass authority records, per handle and tracker, a signed `decision` row
with a coarse public `status` and `reason`:

```
decision = [handle, tracker, status, reason, signatures]
status ∈ { accepted, rejected, cured, not-counted }
```

Only coarse reason codes are public ([chapter 12](12-verification.md) registry);
the detail stays in the private eligibility file. This is the public form of the
reconciliation the running `Reconcile.lean` performs: the verifier checks that
the tally used exactly the ballots the decisions allow.

VVSG 10.2.1-C to -F require that a ballot with any indirect link to the voter is
not counted until eligibility is settled, that the link is removed first, and
that the system can decrypt only after that removal. `sv2` honours this order:
decisions and amendments, then (on the open path) shuffle, then decrypt. On the
sum path no single ballot is ever decrypted.

## 8.3 The counted set

The **counted set** is derived, not stored: it is the last admitted revision per
handle, among revisions whose credential is current under the amendment order,
whose final decision is `accepted` or `cured`, and which lies within the close
of voting. `counted_iff_last` and `counted_selected` are restated over handle,
amendment order and decision; `recount_sound` then reads "each total is the
number of counted ballots that encrypt one" over this set. The tally
([chapter 10](10-tally.md)) MUST use exactly this set.

## 8.4 Replacement and channel precedence

`policy.replacement` and `policy.precedence` settle, per jurisdiction, what one
admitted ballot per credential means and how channels rank:

| `replacement` | meaning |
| --- | --- |
| `last-counts` | the last admitted revision per handle counts (self-service revoting) |
| `first-counts` | the first admitted revision counts |
| `reissue` | replacement only through a signed `roll-amend` that voids the earlier ballot (office-mediated, as with a mail ballot) |
| `none` | one ballot per credential, no replacement |

`precedence` is an ordered list of channel tokens; where a voter returns in more
than one channel, the earliest-listed channel's ballot counts (for example a
state paper ballot ahead of the federal write-in ballot). The Lean
reconciliation model already takes a policy order over channels; `sv2` exposes
it and states the theorems for any declared order. No engine default is imposed;
`precedence` is a required declared field.

## 8.5 The reserved voter tag

A ballot carries its handle as a typed `voter-tag` (§6, schema). Today the tag
is `["public"]`: the handle in clear, so replacement is publicly checkable. The
type `["enc", …]` — an encryption of the handle with a proof — is **reserved**
for hidden replacement on the mix: after the close, shuffle `(tag, ballot)`
rows, reveal a blinded tag per row, keep the last row per blinded tag, then
continue with sum or open, padding with dummy rows to hide how often anyone
voted (the VoteAgain construction). This keeps earlier choices secret
(CoE standard 25) while the participation list stays public (§5.6). Reserving
the tag type and a per-row order counter now makes it additive; it is built
after the open path ([chapter 10](10-tally.md)) and needs the independent review
the [private-replacement note](../private-replacement.md) already calls for. The same tag-and-filter
machinery leaves room for decoy-credential schemes; nothing more is built now.

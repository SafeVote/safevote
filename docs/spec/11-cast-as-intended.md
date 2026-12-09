# 11. Cast-as-intended and disputes

`policy.castAsIntended` lists the methods an election offers. The default is the
committed draft check; others are specified or reserved.

## 11.1 Draft check (default, D1)

Before casting, the device builds a sealed draft and the voter may challenge it:
the device reveals the draft's seed and marks, and the voter's own device (or a
second device) recomputes the encryption from `(seed, marks, H_B)` (§3.5) and
shows the selections it finds. A challenged draft is discarded; casting uses a
fresh encryption. The [glossary](../glossary.md) calls this the draft check. It
reveals no selections of the cast ballot and so cannot be used to prove a vote
(VVSG 9.1.6-E item 2; CoE standard 23).

The Lean verifier gains an operation that recomputes a ballot from seed and
marks, with a theorem that a match means the logged ciphertexts encrypt exactly
the displayed marks (`encryption_valid` and `lifted_number` are the base).

## 11.2 Second-device inclusion check (D1)

A second device with an independent verifier fetches a ballot by tracker, checks
its inclusion against a witness-cosigned checkpoint ([chapter 7](07-log.md)), and
— for a challenged draft — recomputes the encryption from the revealed seed. For
the cast ballot it checks inclusion only, never selections. `policy.check` sets
the window and the maximum number of fetches.

## 11.3 Methods reserved

- `second-device-deniable`: a variant in which the second device learns the
  choice but obtains nothing showable to others; reserved as a method id.
- `mailed-codes`: a per-voter code sheet mailed with the absentee packet; after
  casting, the server returns codes the device could not have computed and the
  voter compares (the Swiss approach; ElectionGuard pre-encrypted ballots with
  short codes). Reserved as a method id; the method itself is later work.

A **post-cast** check of the cast ballot using its seed is **not** offered: it
would let a voter prove their selections. It becomes available only once hidden
replacement ([§8.5](08-lifecycle.md#85-the-reserved-voter-tag-f2)) exists, and is
a reserved method id until then.

## 11.4 Mismatch reports and test mode (D2)

A verifier emits a typed, signed "check failed" report (tracker, checkpoint, no
selections), logged and counted, with a `policy` threshold that starts the
documented procedure; the voter's remedy is to cast again on another device or
channel. A definition with `mode: "test"` (inside `H_D`, §4.1) lets officials and
observers cast and check known ballots through the whole pipeline before opening,
with a test deck generated from the definition. CoE standard 4 (a real election
must be clearly distinguished) is met by the `mode` field.

## 11.5 Dispute evidence (H6)

Every refusal by the intake is a signed `refusal` row with a `code` from the
registry ([chapter 12](12-verification.md)). A pending submission gets a signed
`received` row. Witnesses accept a complaint carrying the voter's signed
submission and log it, so a voter holds the evidence needed by the end of the
election. See also [disputes.md](../disputes.md).

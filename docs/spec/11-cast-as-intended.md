# 11. Cast-as-intended and disputes

`policy.castAsIntended` lists the methods an election offers. The list is
declared and the format sets no default
([§4.12](04-definition-policy.md)). Two methods are registered, `draft-check`
and `second-device`; others are reserved (§11.3).

**Running test profile.** The [test definition](../../SafeVote/Format2/TestDefinition.lean)
lists `draft-check`. The [hosted voter](../../ui/format2-voter/README.md#check-a-draft)
offers this check after sealing and before releasing a signing request.
The terminal voter and practice page still provide answer review only.

## 11.1 Draft check

Before casting, the device builds a sealed draft and the voter may challenge it:
the device reveals the draft's seed and marks, and the voter's own device (or a
second device) recomputes the encryption from `(seed, marks, H_B)`
([§3.5](03-context-hashing.md#35-nonce-derivation)) and shows the selections it
finds. A challenged draft is discarded; casting uses a fresh encryption. The
[glossary](../glossary.md) calls this the draft check. It reveals no selections
of the cast ballot and so cannot be used to prove a vote (VVSG 9.1.6-E item 2;
CoE standard 23).

The hosted browser displays the committed tracker before asking the voter
to choose. Checking consumes the first review. A fresh worker receives the
same authenticated presentation, history, seed and selections, and repeats
Lean preparation. [Lean consumes the second review](../../SafeVote/Format2/DraftSession.lean)
and compares its entire signing statement and tracker with the first pair.
A match displays the checked choice. A mismatch stops the session and
shows the original tracker. Neither path signs the draft or saves a retry.
The [proofs and model](../assurance.md#checking-a-sealed-draft) distinguish
the encryption claim from the lifecycle and trust assumptions.

The voter has two minutes to choose. The host clears its private seed copy
before asking for a signature or immediately after posting the replay.
The signing route requires the request digest and completed ballot tracker
to agree with the displayed tracker. Starting again draws new randomness.
There is no interface for opening a cast ballot with its seed.

A host can opt into the [independent draft check](independent-challenge.md).
The voter retains the displayed tracker before choosing to challenge. After
the original signing review has acknowledged cancellation and the local
replay has consumed its review, the host can pass the discarded draft to a
separate process. The checker uses its own election pins and Lean Wasm
build. It displays the disclosed answer only when both the statement and
the retained tracker match. The default voter page keeps this handoff off.

## 11.2 Second-device inclusion check

A second device with an independent verifier fetches a ballot by tracker, checks
its inclusion against a witness-cosigned checkpoint ([chapter 7](07-log.md)), and
— for a challenged draft — recomputes the encryption from the revealed seed. For
the cast ballot it checks inclusion only, never selections. `policy.check` is
`[window, fetches]`: the number of seconds after the ballot was received during
which the intake serves the check, and the largest number of fetches it serves
for one tracker.

The [local inclusion rehearsal](device-inclusion.md) exercises the cast-ballot
part of this method. A second process submits the tracker and revision from
the receipt. Lean checks the evidence under the original election pins.
The allowance starts at the intake-signed receipt time and ends just before
`received + window`. Each successful release spends one attempt, even when
delivery fails. Run `make device-inclusion-test` to check the exact boundary,
a restart and two processes requesting the last copy.

Both demonstrations use separate processes on one host. The inclusion
service receives only a tracker and revision. The discarded draft travels
privately to the checker in §11.1. Physical cross-device delivery and the
fault reporting procedure in §11.4 remain outside these demonstrations.

## 11.3 Methods reserved

- `second-device-deniable`: a variant in which the second device learns the
  choice but obtains nothing showable to others; reserved as a method id.
- `mailed-codes`: a per-voter code sheet mailed with the absentee packet; after
  casting, the server returns codes the device could not have computed and the
  voter compares. The Swiss ordinance knows such a sheet as the verification
  reference, "data sent with the voting papers to enable voters to check
  whether their vote has been cast correctly", for example "a list showing a
  code for each voting option" (OEV, Annex, 1.3); ElectionGuard 2.1 specifies
  pre-encrypted ballots with short codes (§4). Reserved as a method id; the
  method itself is later work.

A **post-cast** check of the cast ballot using its seed is **not** offered: it
would let a voter prove their selections. It becomes available only once hidden
replacement ([§8.5](08-lifecycle.md#85-the-reserved-voter-tag)) exists, and is
a reserved method id until then.

## 11.4 Check reports and test mode

A checker that finds a fault reports it to the intake, which logs the report as
a row it signs:

```
check-report = [subject, checkpoint, outcome, time, signature]
```

`subject` is the tracker that was checked, of a draft or of a cast ballot.
`checkpoint` is the SHA-256 of the note text of the checkpoint the checker
used, and is absent for a draft check. `outcome` is `draft-mismatch` (the
recomputed encryption differs from the sealed draft), `not-included` (no
inclusion proof to a cosigned checkpoint by the promised time) or `not-mine`
(a ballot is logged for the handle that its voter did not cast). `time` is when
the intake took the report.

A report carries no selections, and it is the statement of a checker nobody
has authenticated: it proves nothing by itself. Reports are therefore counted,
not acted on one by one. When the number of `check-report` rows reaches
`policy.mismatchThreshold`, the jurisdiction's documented procedure starts; the
voter's own remedy is to cast again on another device or in another channel.
The verification report states the number of reports per outcome.

A definition with `mode: "test"` (inside `H_D`,
[§4.1](04-definition-policy.md)) lets officials and observers cast and check
known ballots through the whole pipeline before opening, with a test deck
generated from the definition. CoE standard 4 (a real election must be clearly
distinguished) is met by the `mode` field.

## 11.5 Dispute evidence

**A refusal.** When the intake does not admit a submission it answers with

```
refusal = [subject, code, where, detail, time, signature]
```

signed by the intake and not logged. `subject` is the id of the refused row,
`code` a code of the registry ([chapter 12](12-verification.md)), `where` the
field at fault and `detail` optional text. A voter can show the refusal
together with the refused body: a verifier that checks the same body either
returns the same code or shows that the refusal was wrong.

**A promise.** When the intake admits a submission it answers with a
`received` ([§7.5](07-log.md)), which a receipt later replaces. A `received`
whose subject is missing from the closed log is evidence against the intake.

**Silence.** A voter whose submission is neither admitted nor refused takes
the signed submission to a witness, and the witness submits it. A witness MUST
NOT sign the close of voting while it holds a valid submission, received before
the deadline, that the log does not contain. The voter therefore holds, by the
end of the election, a receipt, a refusal with its reason, or a witness's
knowledge of the submission.

See also [disputes.md](../disputes.md).

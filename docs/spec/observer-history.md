# Authenticating an observer’s voting history with SVJ1

A voter investigating an interrupted submission can check which key signed
a copy of the voting history before comparing it with the service’s copy. The
observer needs no voter identifier, tracker, saved ballot or retry key.
This profile supports test elections only.

## Independent trust inputs

Obtain the **definition pin** and **election code** from a trusted election
notice. Obtain the **observer code** separately from the bundle. An attacker
who supplies both the file and its expected code can substitute their own
signing key. Protect the observer’s journal and key independently of the
service if the two copies are meant to be independent.

The [handoff tool](../../scripts/observer_history.py) checks an OpenSSH
allowed-signers policy when signing, verifying or bundling a copy. Its
`code IDENTITY SOURCE PUBLIC_KEY` operation uses one independently trusted
plain Ed25519 public key. It prints 64 lowercase hex digits for this digest,
where `00` denotes one zero byte and `||` denotes concatenation.

```text
N = ASCII("safevote-observer-history-v1")
observerCode = SHA256(N || 00 || ASCII(identity) || 00 || ASCII(source) || 00 || rawKey32)
```

The [Lean verifier](../../SafeVote/Format2/ObserverHistory.lean) checks that
digest against the key that verified the signature. The OpenSSH public-key
file, its comment and the local allowed-signers policy are outside this
calculation. Distribute a fresh trusted code when any of the three inputs
changes. See [operator instructions](../hosting.md#authenticate-an-observers-copy).

During rotation, an operator may authorize two keys for the same identity
and source. A voter with the old code can still authenticate the old
signature. The new signature needs the new code, even if both keys sign
the same history at the same time. The [rotation test](../../tests/observer-fixture.ts)
checks both directions with the five client bindings and with direct and
worker Wasm. The election authority still needs a trusted way to announce
which code is current and when an old one expires.

## Election-office notice

The [notice command](../hosting.md#authenticate-an-observers-copy) takes the
two trusted election pins, identity, source and public key. It computes the
same observer code without reading a history. This inner notice contains at
most 1,024 bytes of compact ASCII JSON in this exact key order followed by
one LF. Each placeholder stands for its string value under this profile.

```json
{"definition":"PIN","election":"CODE","format":"safevote-observer-notice-v1","identity":"IDENTITY","mode":"test","observerCode":"OBSERVER_CODE","source":"SOURCE"}
```

The office embeds this notice, including its LF, in a [signed approval](../observer-notices.md#approve-a-revision-for-distribution).
The handout is the complete canonical approval JSON, including its final LF,
at most 8,192 bytes. The office verifies the SSH signature and both
registers before distribution. The browser requires the independent current
SHA-256 fingerprint of the entire handout as 64 lowercase hexadecimal
digits. It passes that fingerprint and one snapshot to the Lean verifier. A bare
notice, changed encoding or different revision cannot satisfy this check.

The [Lean verifier](../../SafeVote/Format2/ObserverApproval.lean) checks
the digest, canonical encoding, election pins and SSH signature on that
snapshot. The fingerprint authenticates the included office key. An
attacker who supplies both the file and fingerprint could choose the key.
The voter reviews the revision, observer, source and code for one file.
Lean checks the signed observer record against the code. The browser
matches the signed identity and source and keeps the saved ballot on failure.

After a successful check, a voter can [save a reference](../../ui/format2-voter/README.md#use-an-election-office-notice).
For that election, observer and source, the browser then requires the same
approval or its immediate signed successor under the same office key.
Clearing or restoring site data can erase that protection. An independent
channel must still supply the current fingerprint and news of a pause.
The time check below concerns the observer record. The direct observer
code path remains available independently of saved approvals.

## Bundle and verifier input

All lengths count bytes. `u32` is an unsigned four-byte big-endian integer.

```text
bundle (.svj) = ASCII("SVJ1") || u32(length(envelope)) || envelope || history
request       = observerCode32 || bundle
```

The envelope occupies 1–8,192 bytes. The remaining 1–16,777,216 bytes must
be exactly one [SVA1 history](admission-wire.md) through EOF. The request
limit is 16,785,448 bytes. The separate observer code is **32 raw bytes**
in the request and is absent from the file.

Run `safevote verify-observer-history test PIN CODE` with the request on
stdin. The two arguments are the hexadecimal definition pin and election
code. Success prints `{"check":"authenticated"}` and exits 0. Failure prints
`refuse REASON` and exits 1. Both lines end with LF. The
[Wasm API](../../wasm/format2.ts) takes the two pins and request as separate
byte arrays in `verifyObserverHistory("test", pin, code, request)`.

## Freshness policy for a connected rehearsal

This policy specifies the connected host behavior tracked in [SHARED-09](../open-work.md#shared-09). The current command evaluates the window supplied by its caller.

Before authorizing a signature, the rehearsal host needs a current office approval and an independently witnessed view of the ballot history. When checking a saved receipt, it can show what an authenticated older history proves and separately say when currency is unknown. Keep the original signed copies for either operation.

**Time.** Use whole UTC seconds from the verifier host’s platform clock. The rehearsal operator synchronizes that clock to its configured time service before the session. The reference window permits collection and quorum signatures up to 300 seconds old or 30 seconds ahead. The host retains its highest trusted time for this session. On a fresh start it obtains independent time and the current approval again. If the clock moves backwards, loses its trusted status or makes a correction that the operator cannot validate, suspend freshness decisions. Re-establish time through the independent office channel and obtain a fresh checkpoint before resuming. The host obtains this time independently of the bundle. These tolerances are a project choice for the connected rehearsal. An election authority chooses and publishes its own clock sources, tolerances and availability requirements.

**Observer authority.** The election office that approves the observer and its independent reviewer control the current approval fingerprint. A report of key compromise, a withdrawn approval or a disagreement between their retained copies stops use of that approval for new decisions. To resume with a replacement key, issue a new observer code and approval, verify the signed revision and predecessor under the office’s current policy, then deliver the current fingerprint independently of the voting service. Preserve earlier packets and the notice of withdrawal for audit. An old packet can still prove which key signed it. A historical validity determination after compromise also needs trusted evidence of when the compromise or withdrawal took effect. The [office procedure](../observer-notices.md#keep-delivery-separate) describes the separate confirmation channel.

**History.** Authenticate the independently delivered checkpoint and compare its signed history to the voter’s saved position and the recorder’s view. A verified extension establishes which candidate history comes later. Refresh the ballot review if a relevant rule, credential or head changed. A fork, an unavailable source, a withheld current office confirmation or an unresolved clock correction stops new signing. In a receipt check, report the checkpoint outcome independently of ballot inclusion and counting. Two matching recent copies establish agreement at the observed positions. An unseen later head remains possible.

| Worked case | Result under the rehearsal policy |
| --- | --- |
| At UTC second 1,000 the observer and required witnesses all signed at 700 or 1,030. | Both endpoints are included. Proceed with current approval and the history comparison. |
| The observer signed at 699, or only a minority of the required quorum signed at or after 700. | The copy falls outside the window. Request a fresh collection and quorum. |
| Enough witnesses signed at 1,030, but the observer signed at 1,031. | The copy falls outside the window. Check the clock before requesting another copy. |
| The clock reads 995 after it previously read 1,000. An old packet would pass the resulting window. | Suspend the freshness decision until time and the checkpoint are re-established. |
| The packet is recent and its signature verifies under an observer code the office has withdrawn. | Preserve the packet and report the withdrawn authority. Obtain the current approval before using a replacement observer. |
| The recorder shows size 12. An independently delivered copy proves a consistent extension to size 14. | The shorter view omits two entries. Check the voter’s tracker against the longer chain and renew the review before signing. |
| Both sources show size 12, one source is unavailable, or two authenticated copies disagree at the same position. | Report agreement at size 12, unknown currency, or conflict respectively. Preserve conflicting copies for review. |

The [recency tests](../../tests/test_observer_recency.ts) exercise the inclusive window. The [authority tests](../../tests/test_observer_authorization.ts) cover the signed notice.

## Check recency

Use `safevote assess-observer-history test PIN CODE` to authenticate the
same file and check its signed times. Choose a clock and tolerances
independently of the bundle. Prepend 24 bytes to the verification request
on stdin. The file and its signatures stay unchanged.

```text
assessment = u64(now) || u64(maxAge) || u64(futureSkew) || request
```

Each `u64` is an unsigned eight-byte big-endian integer in the range
0 through 2⁵³ − 1. Supply `now` in whole POSIX seconds and the two
tolerances in seconds. The assessment limit is 16,785,472 bytes.
The verifier refuses an overlong assessment with `limits.exceeded`, a
truncated policy with `invalid-wire` and an integer above 2⁵³ − 1 with
`invalid-arguments` before checking the remaining request.
The [window](../../SafeVote/Log/Recency.lean) includes both endpoints
`[max(0, now − maxAge), min(2⁵³ − 1, now + futureSkew)]`.

After authentication, the command exits 0 and prints one JSON line.

| Result | Meaning |
| --- | --- |
| `{"check":"recent"}` | The observer’s signed `collectedAt` and the signed times of at least the required number of distinct witnesses on the SVA1 checkpoint fall in that same window. |
| `{"check":"outside-window"}` | The collection time lies outside the window or too few witnesses signed within it. A valid collection date before 1970 always gives this result. |

An extra older signature cannot veto a recent quorum. The intake signature
must verify, but its time need not fall in the window. A new collection
time cannot make an old witness quorum recent.
Authentication failures remain refusals and yield no assessment.

[Node](../../clients/typescript/safevote.ts) accepts the same packed input
in `await assessObserverHistory(executable, "test", pin, code, assessment)`.
The [Wasm worker and direct client](../../wasm/README.md#authenticate-an-observers-copy)
omit the executable argument. Both APIs return UTF-8 bytes without the CLI
newline.

## Canonical statement and envelope

The signed statement is one compact ASCII JSON object followed by exactly
one LF. Use the following keys in order, with double-quoted strings, decimal
integers without leading zeros and no whitespace between tokens.

| Key | Value |
| --- | --- |
| `bytes` | Byte length of the exact SVA1 file |
| `collectedAt` | UTC `YYYY-MM-DDTHH:MM:SSZ`, valid Gregorian date, years 0001–9999, hours 00–23, minutes and seconds 00–59 |
| `definition`, `election` | Definition pin and election code |
| `format` | `safevote-observer-history-v1` |
| `identity` | Full match of `[A-Za-z0-9][A-Za-z0-9@._+-]{0,254}` |
| `mode` | `test` |
| `root` | Witnessed log root from the authenticated history |
| `sha256` | SHA-256 of the exact SVA1 bytes, including the checkpoint note |
| `size` | Number of log entries at that checkpoint |
| `source` | Full match of `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` |

All four digests use 64 lowercase hex digits. The envelope inserts one
`signature` string between `sha256` and `size`. Escape each LF in the armor
as the two JSON characters `\n`. Retain the envelope’s own final LF. Lean
reconstructs the entire envelope and compares bytes, excluding duplicate
keys, extra fields, other key orders and alternative escapes.

## SSH signature profile

The [signature adapter](../../SafeVote/Format2/ObserverSignature.lean)
implements a fixed subset of [OpenSSH’s SSHSIG format](https://raw.githubusercontent.com/openssh/openssh-portable/master/PROTOCOL.sshsig).
Let `S(x) = u32(length(x)) || x`, and let quoted literals below denote ASCII.

```text
context    = S(N) || S(empty) || S("sha512")
signedData = "SSHSIG" || context || S(SHA512(statement))
publicKey  = S("ssh-ed25519") || S(rawKey32)
signature  = S("ssh-ed25519") || S(Ed25519_signature64)
blob       = "SSHSIG" || u32(1) || S(publicKey) || context || S(signature)
```

Verify the Ed25519 signature over `signedData`. Decode both the public key
`A` and the signature point `R` using RFC 8032 §5.1.3. Reject either point
if multiplication by 8 gives the neutral element, including the neutral
element itself. Require `S < L` and check the uncofactored verification
equation in the [shared verifier](../../SafeVote/Sig/Ed25519.lean). The
same point rules apply to the office approval signature. The [shared host
vectors](../../tests/signature-encoding-fixture.ts) place each of Wycheproof’s
eight canonical small-order points in each position.

The 198-byte blob uses
canonical standard base64. Match `ssh-keygen -Y sign` output exactly,
with a `-----BEGIN SSH SIGNATURE-----` line, four base64 lines of lengths
70, 70, 70 and 54, then a `-----END SSH SIGNATURE-----` line. Each line
ends with LF. The resulting armor occupies 326 bytes before JSON escaping.

## Verification and refusal order

1. Reject unsupported modes and malformed pin arguments (`invalid-arguments`).
   Check the request cap, then the 40-byte minimum and magic, then both
   field caps and finally the presence of both complete fields. Overruns
   of a cap give `limits.exceeded`. Bad framing gives `invalid-wire`.
2. Extract the metadata and validate names and time
   (`observer.attestation`). Parse and verify the complete SVA1 under the
   two supplied pins, propagating the admission reader’s refusal.
3. Rebuild the envelope from those pins, the verified checkpoint, the
   exact history and the metadata. Refuse a mismatch with
   `observer.attestation`.
4. Check the canonical armor and signature (`observer.signature`), then
   compare the derived observer code with the independent input
   (`observer.identity`).

The [native cases](../../tests/test_observer_native.ts) exercise these
checks with OpenSSH signatures over witnessed test histories.

The [voter session](../../ui/format2-voter/session.ts) uses the device clock
at check time, a maximum age of 86,400 seconds and a future allowance of
300 seconds. It [compares both histories locally](submission-wire.md#compare-two-histories-after-an-interrupted-submission)
for either authenticated result. The observer signs a claim about the source
and collection time. Even a recent quorum cannot establish clock accuracy,
independent custody or the absence of a newer history. Keep the saved packet
private. Neither the time check nor the comparison clears it, issues a
receipt, authorizes another ballot or resolves a fork.

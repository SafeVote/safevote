# 6. The ballot

## 6.1 Header and parts

A ballot is a small signed **header** plus one content-addressed **part** per
contest. The header (`ballot-header`, [schema](schema.cddl)) is

```
[voterTag, credentialId, state, revision, styleId, parts, signature]
```

- `voterTag` is `["public", handle]`: the voter's handle in clear. It is the
  only place the header carries the handle, and it is inside `H_B` and inside
  the tracker, so both bind the handle. (A second form is reserved,
  [§8.5](08-lifecycle.md).)
- `credentialId` names the credential that signs; `state` is the number of
  definition amendments in the log when the ballot is made, 0 in a record
  without any ([§4.9](04-definition-policy.md)); `revision` is the ballot's
  number for this handle ([§8.3](08-lifecycle.md)); `styleId` is the voter's
  style.
- `parts` is the list of `[contestId, partDigest]` pairs, in the definition's
  contest order.
- `signature` is the signature of the voter's credential
  ([§5.3](05-roll-credentials.md)): for a hybrid type over the header's
  signing input, for a platform type an assertion whose challenge is the
  [tracker](03-context-hashing.md#34-the-tracker). The tracker is the id of
  the header: the hash of everything above under the election code. It fixes
  every part.

Parts let a long ballot be streamed and verified in pieces, published per
contest, and given different tally paths.

**What the intake and the verifier check of a header.** The handle is on the
roll; `credentialId` is the current credential of that handle at the ballot's
position in the log ([§5.4](05-roll-credentials.md)), its type is in
`policy.credentialTypes`, and the signature verifies under it; `state` is the
number of definition amendments before the ballot; `styleId` is the style of
the handle's roll leaf; `revision` is the next revision of the handle
([§8.3](08-lifecycle.md)); the set of `contestId`s is exactly the contests of
the style in the version of the definition at that state; and each
`partDigest` is the body digest of the corresponding part.

A ballot part (`ballot-part`) is `[contestId, columns, selection, limit,
writeIn]`: the `columns` (one ciphertext per column, in canonical order), one
`selection` proof per column (§6.4), the `limit` proof where §6.5 requires
one, and the `writeIn` field where §6.7 requires one. A part is unsigned; its
header names it by its body digest.

The [structural reader](../assurance.md#binding-the-contest-parts) checks this layout given the effective style. The [integer proof checker](../assurance.md#integer-contest-proofs) also checks the encrypted columns and proofs for parts without text. Neither check authenticates the credential.

## 6.2 Randomness

All randomness in a ballot derives from one 32-byte **seed** by the labelled
derivation in [§3.5](03-context-hashing.md#35-nonce-derivation). The encryption
of column j in a contest uses `nonce(contestId, j, "enc")`; each proof's
blinding nonces use their own `use` labels. This makes the ballot reproducible
from `(seed, marks, H_B)` for the draft check
([chapter 11](11-cast-as-intended.md)) and makes test vectors deterministic.

The [Lean reference preparer](../../SafeVote/Format2/Nonce.lean) abandons the
whole draft if an encryption nonce or a true-branch blinder is zero. A zero
encryption nonce exposes the message and a zero blinder can reveal the
witness. Start again with a fresh independent seed. Never change a derived
scalar or retry just one position. Also discard the draft if the encryption
nonces of all columns in any contest sum to zero modulo the group order.
Anyone can multiply the ciphertexts and recover the encoded sum in that
case, including the sum of ranks when no limit proof is required. Simulated challenges and responses may
be zero. This local preparation policy leaves the public verifier unchanged.

## 6.3 Ciphertexts

A ciphertext is a list of byte strings, `[+ bstr]`: its **parts**. How many
parts there are, how long each is and what each must satisfy is fixed by the
contest's **ciphertext type**, named once in the contest
([§4.2](04-definition-policy.md)); a ballot, a part and a column do not name
it. A verifier checks every ciphertext of a contest against the rule of the
contest's type and refuses any other shape (`ballot.shape`).

| `ciphertextType` | status | parts | body limit ([§2.6](02-encoding.md)) |
| --- | --- | --- | --- |
| `dl` | registered | two group elements of the suite, `[α, β]` | 16 MiB |
| `commit` | reserved | — | — |
| `dl-lattice` | reserved | — | — |

**`dl`** is exponential ElGamal over the suite group: for a mark m, a nonce r
and the joint key K, the parts are `[α, β] = [g^r, K^r · g^m]`, each of
`eltBytes` bytes. Both MUST be group elements (the suite's membership test),
and α MUST NOT be the identity. The rest of this chapter, and chapters 9 and
10, are written for this type. A `dl` ciphertext fixes its mark for anyone who
can compute discrete logarithms in the suite group. In plain words: a sealed
ballot stays on the public record beside its voter's roll entry, and a later
break of the group opens it to anyone who kept a copy. What follows from that
for the count and for the secrecy of the vote is stated in
[§13.4](13-trust.md#134-what-a-published-ballot-discloses).

**Reserved.** Two identifiers are reserved and have no rule: `commit`, for a
type whose public part is a commitment that hides the mark whatever is later
computed, and `dl-lattice`, for a type whose ciphertext is split between a
discrete-log part and a lattice part. A definition that names a reserved
identifier is refused like one that names an unknown type
(`definition.registry`).

PENDING(forward-secret-ballot): a ballot type that anyone can verify from the
public record and that keeps the vote secret after a break of the group. The
two reserved identifiers are its candidates; what it must meet is in
[§13.4](13-trust.md#134-what-a-published-ballot-discloses) and what is known
in the [README](README.md#forward-secret-ballot).

## 6.4 Selection proof (0 to B) on every column

Each contest has a **column bound** B: the largest value a column may hold. B
is `optionRange` for a contest that is not ranked — 1 for an ordinary mark,
more for cumulative or score voting — and `ranksAllowed` for a ranked contest
(§6.6).

Each column carries one **range proof** that it encrypts a value in
`{0, …, B}`: a disjunctive Chaum–Pedersen proof with B + 1 branches, where
branch t asserts that `(α, β / g^t)` encrypts zero. The proof is the list of
its branches, each a pair `[c_t, v_t]` of a challenge and a response; it MUST
have exactly B + 1 branches. For a ciphertext `(α, β)` the verifier recomputes,
for t in 0..B,

```
R_t = g^{v_t} · α^{c_t}          T_t = K^{v_t} · (β / g^t)^{c_t}
```

and requires

```
c_0 + … + c_B  ≡  h2s("selection", H_B, contestId, j, B,
                       [α, β], [[R_0, T_0], …, [R_B, T_B]])     (mod order)
```

The prover simulates the false branches and runs the true branch honestly.
For B = 1 there are two branches. For the integer suite, the
[contest proof theorems](../assurance.md#integer-contest-proofs) specify
what the challenge binds and the conditions under which the verifier
accepts a proof produced by the sealer.

The [P-384 coverage matrix](ballot-proof-coverage.md) maps the selection and limit rules to accepted and altered ballot parts.

## 6.5 Selection limit (0 to L)

A contest states `votesAllowed` = L. With c columns, a ballot can hold at most
c × B votes in the contest. When `L < c × B` and the contest is not ranked, the
part MUST carry one **limit proof** over the contest aggregate
`(Aα, Aβ) = (∏ α, ∏ β)`, proving the encrypted sum lies in `{0, …, L}`; in
every other case it MUST NOT carry one. The limit proof has the shape of §6.4
with L + 1 branches, and the verifier requires

```
c_0 + … + c_L  ≡  h2s("limit", H_B, contestId, L,
                       [Aα, Aβ], [[R_0, T_0], …, [R_L, T_L]])     (mod order)
```

with `R_t = g^{v_t} · Aα^{c_t}` and `T_t = K^{v_t} · (Aβ / g^t)^{c_t}`.

This is the ElectionGuard 2.1 range-proof shape (§3.3.5, eq. 62), which the
2.1 change adopted for "lower computational cost and … smaller election
records". `checkContest` verifies it; `contest_one` generalises to "the columns
sum to at most L", proven as `bitOK` is. Consequences:

- **Vote for one, vote for N, limited voting**: B = 1, and the limit proof
  bounds the number of marks by L, whatever the number of seats.
- **Approval** and other nonranked contests with `L ≥ columns × B` omit
  the limit proof. With a per-column bound above one, having as many votes
  as columns can still require a limit proof.
- **Cumulative / score**: B = `optionRange` > 1; each column's proof bounds the
  votes given to one option and the limit proof bounds the total.
- **Undervotes** are reported as votes not used: per group, the total is
  `L × (counted ballots of styles with the contest) − votes cast`
  ([chapter 10](10-tally.md)).
- **Blank / abstain**: an option of kind `blank` is a column like any other.
  The two-option Format 2 rehearsal represents an abstention with two zeros.

## 6.6 Ranked contests

For a ranked contest, the part has one column per candidate holding its rank
(0 unranked, 1..`ranksAllowed`), each with the range proof of §6.4 for B =
`ranksAllowed`, and no limit proof. The encrypted ballot proves ranges only;
the jurisdiction's rule (transfers, ties, skipped or repeated rankings) runs in
the clear on the [open path](10-tally.md), emitting a round-by-round
certificate a small checker verifies. A long ranking can act as a signature
(the "Italian attack"), so the measures are a cap on `ranksAllowed`,
per-contest independent shuffles where no whole-ballot paper is needed, and a
reserved tally-path id for round-by-round encrypted counting. Ranked contests
are specified here and form a conformance class of their own
([§12.3](12-verification.md)).

## 6.7 Write-ins (three modes)

`writeIns = [slots, mode, maxBytes]`. The mode is declared per contest and must
be in `policy.writeInModes`:

- **`registered`.** The voter selects a filed candidate by name from the
  locked ballot. The ballot part's `writeIn` field is empty because this
  choice carries no voter-entered text. In the first signed count profile,
  the option occupies an ordinary encrypted mark column in canonical option
  order. Its mark has the same binary proof as the other options and counts
  toward the contest's selection limit. The signed sum row reports the
  filed candidate's total at that column in each reporting group. [Definition requirements](04-definition-policy.md#46-validity)
- **`counter`** (sum path): one extra column per slot, after the option
  columns, counts write-in votes like any other column. The text travels
  encrypted in the part's `writeIn` field and is opened, after a shuffle of
  its own ([§10.2](10-tally.md)), only if the write-in total could change the
  outcome. ElectionGuard 2.1 describes the same pair, an encrypted write-in
  indicator (§3.3.9) and encrypted contest data holding the text (§3.3.10).
- **`open`** (open path): one column per slot as well, and the text in the
  `writeIn` field. Both are in the ballot's row of the shuffle, so the remade
  paper carries the name and the county adjudicates it.

**The text field.** Write-in text is UTF-8 in NFC, at most `maxBytes` bytes,
without control characters. The `writeIn` field is present exactly when the
mode is `counter` or `open`, and holds, for each slot in order, the same fixed
number of ciphertexts whether or not the slot is used, so that a write-in does
not show. How bytes become ciphertexts is a suite property
([§1.3](01-notation-suites.md)). On `sv2-int4096-sha256` the text is padded with zero
bytes to `maxBytes`, rounded up to an even number, and cut into chunks of two
bytes; chunk t of a slot, read as a big-endian integer x, is encrypted as a
column is, `[g^r, K^r · g^x]`, with r = `nonce(contestId, j, "text:<t>")` for
the slot's column j ([§3.5](03-context-hashing.md#35-nonce-derivation)). The
[P-384 word experiment](../measurements/curve-write-in/README.md) maps those same two-byte words to multiples of the curve generator. Its adoption remains part of PENDING(curve-suite).

A text ciphertext carries no proof. After opening, a slot's chunks are decoded
with the table of `g^x` for x from 0 to 65535 and joined; the text is the bytes
before the first zero byte. If a chunk has no entry in the table, a non-zero
byte follows a zero byte, or the bytes are not well-formed text, the slot is
**undecodable**: its column still counts as a write-in vote, without a name.

For the integer suite, let `width = (maxBytes + 1) / 2` using integer division.
The flat vector has exactly `slots * width` ciphertexts. Position `i` belongs
to slot `i / width`, mark column `numberOfOptions + i / width`, and chunk
`i % width`, all zero-based. The effective contest supplies the dimensions.
Equal ciphertext bytes at different positions still have distinct owners.
Decoding starts anew at each slot. For an odd byte limit the final low byte
must be zero. All-zero words give the empty name.

[WriteInChunks](../../SafeVote/Format2/WriteInChunks.lean) checks this layout
on a canonical, digest-bound part. Its local reconstruction check requires one
supplied result per ciphertext, in that exact order. A missing assignment
rejects the reconstruction. A supplied result with no 16-bit discrete log
makes only its own slot undecodable. The caller must authenticate the opened
words separately. The wire carries no claimed owner inside the ciphertext.

The [independent vectors](../../tests/Parts.lean) exercise this structural
boundary. The [open integer reader](10-tally.md#combined-integer-preview) derives each
slot from a signed, counted part. It checks both elements of every text
ciphertext and requires a nonidentity first element. The style budget includes
one draw per text chunk. Only the marks enter the encrypted column sums.
The shuffled opening authenticates the absolute position of each chunk.
Publishing an input part digest beside an opened name would link the input
to that row. The ordinary voter and sum profile still require zero text
ciphertexts.

[WriteInOpening](../../SafeVote/Format2/WriteInOpening.lean) reconstructs one
integer-suite slot from a supplied final shuffled row. Its caller supplies the
verified unit, row index, first text position, contest layout, ceremony keys
and signed guardian rows for that final stage. For each chunk it checks the
§10.2 `open` challenge at its absolute ciphertext index and combines the
distinct quorum’s factors. It searches the full 16-bit domain when necessary.
Lean proves that a miss has no matching word and that a match satisfies the
decryption equation. With honest shares for the ceremony polynomial, the word
equals the encrypted value. [Opening vectors](../../tests/WriteInOpening.lean)
include adjacent slots, a true table miss and a displaced ciphertext moved
with its original factors. The stage signatures, shuffle proof and audit ID are
separate checks. The curve-suite text embedding remains unspecified.

## 6.8 Marks and interpretation

The encrypted ballot records the voter's **marks** (which option is marked, how
many votes an option is given, a rank, write-in text). The **count** is an
interpretation function per contest type. Rules that span contests (straight
party, recall pairs, party-preference contests, fusion lines) are `controls`
entries with a rule id; on the open path they are Lean functions applied in the
clear, on the sum path the client applies the rule before encrypting and the
controlling contest is tallied on its own. Identical marks give identical
remade paper, so the county's certified scanner rule and the engine's
interpretation can be compared one for one ([chapter 10](10-tally.md)).

## 6.9 Bounds on the voter's device

The bar on the voter's side is that nothing require more than a current phone
and browser can do and that nothing cost the voter comfort
([§5.3](05-roll-credentials.md)). In numbers:

| bound | value | basis |
| --- | --- | --- |
| first visible response to any action; no cryptographic work runs on the interface thread | 0.1 s | the system "initially responds to a voter action in no more than: a. 0.1 seconds for a visual change" (VVSG 2.0, 7.2-N) |
| a step that lasts longer shows that work is in progress | 1 s | "completes the visual response or display in no more than 1 second or displays an indicator that a response is still being prepared" (VVSG 2.0, 7.2-N) |
| from the voter's last mark to a sealed ballot that the device has checked itself, for the typical reference ballot | 4 s | chosen here |
| the same for the longest reference ballot, with the share done shown and the wait interruptible | 10 s | "Even for "large" operations such as initializing the ballot or painting a new screen, touch screen system ideally should not take more than 10 seconds" (VVSG 2.0, 7.2-N, discussion) |
| each further cryptographic step: a signature, an encapsulation, a table | 0.1 s | as the first |
| a sealed ballot, at the longest | 100 kB | chosen here *(estimate)* |

The **typical reference ballot** has 28 contests and 75 columns; the **longest
reference ballot** has 100 contests and 310 columns. The **reference low
profile** is Chromium with the processor slowed sixfold through the browser's
developer protocol, on the laptop named below. It is a stand-in for a low-end
phone and not a phone. A suite or a ciphertext type is registered for use on
voters' devices only with its times on this profile stated.

| suite, with `dl` | typical reference ballot | longest reference ballot | bytes per column |
| --- | --- | --- | --- |
| `sv2-p384-sha512` | 2.5 to 3.9 s | 10 to 15 s | 290 |
| `sv2-int4096-sha256` | 14 to 40 s | 57 to 162 s | 1,152 |

*(measured: 9 December 2026; Chromium 158 at a sixfold slowdown on an Apple M5
Max laptop, one thread, arithmetic on the script engine's big integers;
synthetic ballots in an earlier layout with one extra column per contest.
The integer range compares two earlier JavaScript implementations.
Use the [device tests](../../wasm/README.md#time-a-private-test-ballot-on-a-phone)
to measure the current Lean/Wasm build. Each column has two elements and four scalars.)*

Two limits follow and are stated, not hidden:

1. **The longest ballot is over the bound.** With `sv2-p384-sha512` the
   longest reference ballot takes up to half again as long as the 10-second
   bound on the reference low profile; at a fourfold slowdown it takes 6.8 to
   8.0 seconds. Devices slower than the low profile are outside the bound
   altogether. `sv2-int4096-sha256` is outside both bounds on that profile and
   suits a phone only for a short ballot.
2. **Timing can reveal secrets.** The measured script implementations used
   big integers whose running time depends on the values. The current
   [voter site](../../ui/format2-voter/README.md) prepares ballots in Lean
   compiled to WebAssembly and sends signing requests to a separate test
   device. The measurements above do not establish constant-time arithmetic
   or quantify leakage from ballot nonces or signing keys in that workflow.

PENDING(comfort-thresholds): the bounds above are fixed; the profile is a
stand-in. The clause closes when both reference ballots have been sealed and
checked on named phones, which either confirms the sixfold profile or replaces
it, and when the same has been measured in the encoding of `sv2`.

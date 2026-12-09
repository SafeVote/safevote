# SafeVote format 2 (`sv2`) — normative specification

**Status: draft. Not yet implemented.** The code in this repository implements
`sv-box-1` (see [box-wire.md](../box-wire.md)). This document specifies a
different, not-yet-built format, `sv2`. It is the contract the implementers
build against. Where this draft and the running code disagree, the code is
`sv-box-1` and this draft is `sv2`; nothing in `sv2` is required to stay
compatible with `sv-box-1`.

`sv2` gathers every breaking change into one format. The encoding is
deterministic CBOR ([chapter 2](02-encoding.md)). The record is a tiled Merkle
log of content-addressed rows ([chapter 7](07-log.md)). Cryptographic
parameters are named by a *suite* ([chapter 1](01-notation-suites.md)); no part
of the format assumes a particular group, order size or scalar width.

## How to read this

- Chapters are normative. The key words MUST, MUST NOT, SHOULD, SHOULD NOT and
  MAY are used as in RFC 2119 and RFC 8174.
- [`schema.cddl`](schema.cddl) is the machine-readable grammar (CDDL, RFC 8610).
  Where prose and schema differ, the prose governs until the schema is
  corrected; report the difference.
- Every hash and proof input is given byte-exactly in
  [chapter 3](03-context-hashing.md). An implementer should never have to guess
  a label or a field order.
- Claims in this draft carry a source mark where the evidence is not internal:
  no mark means checked against the primary text; *(unverified)* not yet checked
  against the primary text; *(estimate)* a calculation of ours; *(rumour)*
  unconfirmed reporting, flagged as such.

## Pending clauses

Some values wait on other work. Each is marked with a line that
begins `PENDING(<id>)` and says in one sentence what it waits for. List them
all with:

```
git grep -n 'PENDING(' docs/spec
```

| id | what it fixes | waits for |
| --- | --- | --- |
| `curve-suite` | parameters and field/scalar sizes of the elliptic-curve suite(s) | the benchmark comparing P-256, ristretto255, P-384, P-521 and a 448-bit group |
| `shuffle-algorithm` | the open path's proof-of-shuffle algorithm and its statement | the prototype comparing Terelius–Wikström and Bayer–Groth |
| `signature-registry` | the concrete hybrid algorithms behind each signature role | the post-quantum and hybrid study |
| `ciphertext-registry` | the concrete ciphertext types, including hybrid and everlasting-privacy types | the post-quantum and hybrid study |
| `voter-credential` | the concrete hybrid algorithms of the default voter voting key, and the COSE set for the platform-signature type | the post-quantum and hybrid study |
| `share-transport` | the concrete hybrid KEM for guardian share transport | the post-quantum and hybrid study |
| `comfort-thresholds` | the numeric bound for "a wait the voter would notice" that caps client-side work and sizes | the benchmark |

## Open review points

A first review of this draft found the points below. Each stays open until the
text is corrected.

1. **Digest width.** `digest` is 32 bytes in the schema, in blob addresses and in
   the log, while chapter 3 hashes with the suite's hash. Fix one rule: either
   every structural digest is SHA-256 and only the derivation of a challenge
   belongs to the suite, or the digest width follows the suite. The C2SP log
   formats fix SHA-256.
2. **Handle and voter tag.** The ballot header carries `handle` and a `voterTag`
   whose public form is `["public"]`, while chapter 3 says the tag is the handle.
   The public tag should carry the handle and the separate field should go, so
   that `H_B` binds the handle.
3. **Share proof input.** It names no contest, column or row. Say what `stage`
   is on the sum path and add the position.
4. **Guardian proof.** `ceremony-commit.proof` is one challenge and one response.
   A proof over k coefficients needs k responses.
5. **Guardian entries.** `authorities.guardians` is `[n, k]`. Chapter 9 needs
   each guardian's identity key and affiliation there.
6. **Range per column.** `ballot-part.selection` is two-branch only. A contest
   with `optionRange` above 1 needs a range proof per column.
7. **Validity rule 3** forbids real cases. Limited voting has `votesAllowed`
   below `numberElected`, and cumulative voting has `votesAllowed` above the
   option count.
8. **Rows and entries.** Say which body types have a log entry of their own (a
   ballot part does not), and whether `received` is a log row or a signed promise
   given before one.
9. **Derivations.** `credentialId`, `regCommit` and the affidavit commitment have
   no stated derivation.
10. **The roll tree.** Handles are the sort key, yet per-unit subtrees are
    promised. State the exact tree.
11. **Counted set.** Say what `acceptance: auto` means without decision rows, how
    `revision` is assigned and ordered, and what the intake does with a second
    ballot under `first-counts` and `none`.
12. **Open path rows.** `ballots-row` has one `auditId` for many ballots, and
    `open-row` does not say how its factors are ordered.
13. **Codes and classes.** Steps 8, 9, 12 (the combination equation) and 15 have
    no refusal code. The core conformance class lists steps 1 to 12 and 15, yet
    it includes the open path, which is steps 13 and 14.
14. **Ciphertext type.** Every column names its type. Consider naming it once in
    the definition.
15. **Unverified claims.** Each claim marked *(unverified)* is to be checked
    against the primary text or removed.

## Chapters

1. [Notation, conventions and suites](01-notation-suites.md)
2. [Canonical encoding and rows](02-encoding.md)
3. [Context chain and hash inputs](03-context-hashing.md)
4. [Election definition and policy](04-definition-policy.md)
5. [Roll, credentials and eligibility](05-roll-credentials.md)
6. [The ballot](06-ballot.md)
7. [The log](07-log.md)
8. [Lifecycle, closes and the counted set](08-lifecycle.md)
9. [Guardians](09-guardians.md)
10. [Tally paths](10-tally.md)
11. [Cast-as-intended and disputes](11-cast-as-intended.md)
12. [Refusal codes and verification steps](12-verification.md)
13. [Trust assumptions](13-trust.md)
14. [Test-vector plan](14-test-vectors.md)
15. [Decision record](15-decisions.md)

A reader new to the system should read the plain-language
[How it works](../how-it-works.md) first, then chapters 1, 2, 4 and 6.

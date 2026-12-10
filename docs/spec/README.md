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
of the format assumes a particular group, order size or scalar width. Every
digest that names, addresses or chains something is SHA-256; the hash behind a
proof's challenge belongs to the suite
([§3.1](03-context-hashing.md#31-the-hash-function)).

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
  no mark means checked against the primary text, which is named; *(estimate)*
  a calculation of ours; *(rumour)* unconfirmed reporting, flagged as such. A
  claim that could not be checked against its primary text is not in this
  draft.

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
| `export-profile` | the byte-exact rendering of each exported file | the export work |
| `amendable-fields` | which field of a definition may change at which stage after the lock | election officials and counsel, by jurisdiction |

## Open review points

None. The fifteen points of the first review are settled in the text, and the
[decision record](15-decisions.md) gives the reasoning where a point needed a
choice.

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

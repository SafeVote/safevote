# 1. Notation, conventions and suites

## 1.1 Keywords and marks

MUST, SHOULD, MAY and their negatives are as in RFC 2119 and RFC 8174. Source
marks are as in the [README](README.md): no mark, *(estimate)*, *(measured)*,
*(rumour)*.

## 1.2 Bytes and integers

- All hashing, signing and proof inputs are over bytes, never over text
  renderings. The one encoding is in [chapter 2](02-encoding.md).
- A **digest** is 32 bytes, the output of SHA-256, everywhere in the format
  ([§3.1](03-context-hashing.md#31-the-hash-function)).
- A group element and a scalar occupy a fixed number of bytes **set by the
  suite** (§1.4), not by the format. A scalar in a proof MUST be less than the
  group order; the verifier rejects one that is not.
- Encode each index or count field as a CBOR unsigned integer, including
  inside a hash input. In [§3.5](03-context-hashing.md#35-nonce-derivation)
  the suffix of a use token is part of its text. The separate column field
  remains an unsigned integer.

## 1.3 What a suite is

A **suite** fixes the group in which votes are encrypted and proofs are made,
and every width that depends on that group. The election
[definition](04-definition-policy.md) names one suite id; a record uses exactly
one suite. The suite is the first thing bound into the
[context chain](03-context-hashing.md) (`H_S`), so every later hash and proof
depends on it.

A suite fixes:

1. the **group**: either the integer group (p, q, g) or a named elliptic curve;
2. the **order size** `orderBits` and the byte widths `eltBytes`, `scalarBytes`
   of an element and a scalar;
3. the **suite hash** (`hash`): the function that derives challenges, nonces,
   other scalars and the seeds of generators, and nothing else (§1.5);
4. **hash-to-scalar** (`h2s`): how an output of the suite hash becomes a scalar
   mod the group order (§1.5);
5. **hash-to-group** (`h2g`): how a 32-byte digest becomes a group element of
   unknown discrete logarithm (§1.6);
6. **text embedding**: how write-in bytes map into group elements
   ([chapter 6](06-ballot.md)).

How a guardian share is wrapped for its recipient is not a property of the
suite: one transport serves every suite ([§9.3](09-guardians.md)).

A suite does **not** fix the structural hash. Every digest that names,
addresses or chains something is SHA-256 for every suite
([§3.1](03-context-hashing.md#31-the-hash-function)).

No group-dependent width is a constant of the format: the element width, the
scalar width and the order size come from the suite, and an implementation that
hard-codes 32-byte scalars or a 256-bit order is not conformant. The digest
width is a constant of the format: 32 bytes.

## 1.4 The suite registry

| suite id | group | suite hash | security basis |
| --- | --- | --- | --- |
| `sv2-int4096-sha256` | integer group, 4096-bit p, 256-bit q | SHA-256 | discrete log in a 4096-bit prime field. Answers (a), because it is neither a 256-bit curve nor RSA-2048; does **not** answer (b) |
| `sv2-p384-sha512` | NIST P-384: prime order, cofactor 1 | SHA-512 | discrete log in P-384, at a security strength of 192 bits (SP 800-186). Answers (a), because it is not a 256-bit curve; does **not** answer (b) |
| `sv2-p521-sha512` | NIST P-521 | — | reserved, not offered: it does not meet the bound on the voter's wait ([§6.9](06-ballot.md)) |

There is no suite on a 256-bit curve. A definition names one suite
(`suiteId`), and a record never mixes suites.

"Answers (a)" means secure against the classical erosion the trust model names
(see [chapter 13](13-trust.md)): weakening of RSA-2048 and of 256-bit elliptic
curves. "Answers (b)" means secure against discrete logarithm and factoring
becoming easy at every size (a quantum computer, or a classical algorithm of
the same reach). The vote-encryption groups of this specification — integer or
elliptic — rest on discrete logarithm and so do **not** answer (b). What that
means for a published ballot is stated in
[§13.4](13-trust.md#134-what-a-published-ballot-discloses); it is a matter of
the ciphertext type and not of the group.

The suite object that enters `H_S`
([§3.2](03-context-hashing.md#32-the-context-chain)) is
`[id, group, orderBits, eltBytes, scalarBytes, hash, h2s, h2g]`.

### `sv2-int4096-sha256`

The reference suite. It reuses the ElectionGuard standard parameters already in
the repository ([`examples/eg-context.json`](../../examples/eg-context.json)):
p is 4096-bit, q = 2^256 − 189, g the standard generator. Arithmetic on
elements is mod p, on exponents mod q. `orderBits` = 256, `eltBytes` = 512,
`scalarBytes` = 32. An element is encoded as its 512-byte big-endian value, a
scalar as its 32-byte big-endian value. `hash` is `sha256`. `h2s` is the method
`reduce` (§1.5): the 256-bit output read as a big-endian integer, mod q; the
suite uses the exception of §1.5 for an order just below a power of two, since
(2^256 − q) / 2^256 = 189 / 2^256 is below 2^-248. `h2g` is the method
`int-cofactor` (§1.6). A value a is a group element when 0 < a < p and
a^q mod p = 1; the identity is 1. The running Format 2 ballot and tally
checks use this suite. Lean proves the group laws for its fixed parameters
(see [assurance notes](../assurance.md)). Its order is 256-bit: that is a property of
this suite, never an assumption the format may make. It is the cheaper suite
for the Lean verifier and the dearer one for a voter's device
([§6.9](06-ballot.md)).

### `sv2-p384-sha512`

The curve suite. The group is NIST P-384, "a Weierstrass curve Wa,b defined
over the prime field GF(p) that has order h⋅n, where h = 1, and n is a prime
number" (SP 800-186, §3.2.1.4): the points of y² = x³ − 3x + b over the field
of p elements, with the point at infinity as the identity.

```
p  = 2^384 − 2^128 − 2^96 + 2^32 − 1
   = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe
       ffffffff0000000000000000ffffffff
b  = 0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875a
       c656398d8a2ed19d2a85c8edd3ec2aef
n  = 0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf
       581a0db248b0a77aecec196accc52973
Gx = 0xaa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a38
       5502f25dbf55296c3a545e3872760ab7
Gy = 0x3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c0
       0a60b1ce1d7e819d7a431d7c90ea0e5f
```

`orderBits` = 384, `eltBytes` = 49, `scalarBytes` = 48. The generator g is the
point (Gx, Gy).

- **Element.** A point other than the identity is one byte, `0x02` if y is
  even and `0x03` if y is odd, followed by x as 48 bytes, big-endian (the
  compressed form of SEC 1; the compression is that of SP 800-186,
  Appendix D.2.1). A decoder MUST refuse any other length, any other first
  byte, an x that is not below p, and an x for which w = x³ − 3x + b is not a
  square mod p. Because p ≡ 3 (mod 4), a root is w^((p + 1)/4), and y is the
  root with the parity the first byte gives. **The identity** is 49 zero
  bytes. Every element has exactly one encoding. Whether a value may be the
  identity is said where the value is used.
- **Scalar.** 48 bytes, big-endian, below n.
- **Membership.** A byte string that decodes is a group element. For a point
  other than the identity this rests on the curve having exactly n points,
  which the standard states and which is not proven in Lean. A verifier that
  is to rest on machine-checked facts alone also requires [n]P to be the
  identity for every decoded point P, which needs only that n is prime
  ([§13.10](13-trust.md)).
- **Hash.** `hash` is `sha512`. `h2s` is the method `reduce`: the 64-byte
  output read as a big-endian integer, mod n. 512 = 384 + 128, so the Width
  rule of §1.5 holds without its exception.
- **Hash-to-group.** `h2g` is the method `p384-sswu`: `h2g(d)` is
  `hash_to_curve` of the suite `P384_XMD:SHA-384_SSWU_RO_` (RFC 9380, §8.3)
  on the 32-byte digest d as the message. That suite fixes its own inner
  hash, SHA-384, and the suite hash is not used inside it. A result equal to
  the identity is refused.

PENDING(curve-suite): two parts of this suite are not fixed. The domain
separation tag of `h2g`, which RFC 9380 requires ("Tags MUST have nonzero
length", §3.1), so that until it is fixed the suite has no readiness base and
no open path; and the embedding of write-in text into points
([§6.7](06-ballot.md)), so that until it is fixed a definition on this suite
has no contest with the write-in mode `counter` or `open`
([§4.6](04-definition-policy.md), rule 9).

### `sv2-p521-sha512`

Reserved and not offered. On the reference low profile a P-521 ballot takes
4.5 to 5.5 seconds for the typical reference ballot and 16 to 19 seconds for
the longest, against bounds of 4 and 10 *(measured, as stated in
[§6.9](06-ballot.md))*. The identifier
is kept for the case that a published result puts P-384 below the strength
this specification needs. Its `h2s` would need more than one SHA-512 output,
since 521 + 128 exceeds 512.

## 1.5 The suite hash and hash-to-scalar

The suite hash `SH` derives four kinds of value and nothing else: the
challenges of proofs, nonces, other derived scalars, and the seeds of
generators. It never names, addresses or chains anything; those are structural
digests ([§3.1](03-context-hashing.md#31-the-hash-function)). The registered
hash tokens are `sha256` and `sha512` (FIPS 180-4).

```
h2s(label, x1, …, xn) = int( SH( "sv2/" ‖ label ‖ 0x00 ‖ enc([x1, …, xn]) ) )  mod q
```

with the label and the field encoding of
[§3.1](03-context-hashing.md#31-the-hash-function), `int` the big-endian
integer of the whole output and q the group order. Three rules hold for every
suite:

- **Width.** The output of `SH` is at least `orderBits + 128` bits long, so the
  reduced value is within 2^-128 of uniform on the scalars. A suite over a
  384-bit curve therefore names `sha512`. One exception exists: where the order
  q lies so close below 2^n that (2^n − q) / 2^n is less than 2^-128, an n-bit
  output MAY be reduced directly, and the suite states the bound.
- **Direct statement.** The fields of a challenge contain the statement under
  proof itself: the ciphertexts, the keys and the commitments, never only a
  digest of them. The context values of
  [§3.2](03-context-hashing.md#32-the-context-chain) and a Merkle root enter
  beside the statement as 32-byte fields. The soundness of a proof therefore
  rests on `SH` and on no 32-byte structural digest.
- **No other input.** `h2s` is a function of the suite, the label and the
  fields alone.

A challenge is a scalar and takes at most q values, so the soundness error of
one proof is 1/q. A larger order changes the hardness of the group problem and,
through the wider output it requires, the cost of searching for an input with a
chosen challenge.

## 1.6 Hash-to-group

`h2g(d)` maps a 32-byte digest to a group element whose discrete logarithm to
the generator, and to any other output of `h2g`, nobody knows. It gives the
base of the readiness check ([§9.5](09-guardians.md)) and the commitment
generators of the open path ([chapter 10](10-tally.md)).

On the integer suite the method is `int-cofactor`. For n = 0, 1, 2, … in turn:

```
s(i) = SH( "sv2/h2g" ‖ 0x00 ‖ enc([d, n, i]) )
t    = int( s(0) ‖ s(1) ‖ … ‖ s(m − 1) )  mod p
e    = t^((p − 1) / q)  mod p
```

with `int` the big-endian integer of the concatenation and m the least number
of outputs that together are 256 bits longer than p. The result is the first
`e` that is not 1. On `sv2-int4096-sha256`, m = 17: seventeen SHA-256 outputs are 4352
bits, 256 more than p, so `t` is within 2^-256 of uniform; raising to the
cofactor lands in the subgroup of order q. On `sv2-p384-sha512` the method is
`p384-sswu` (§1.4).

## 1.7 Why sizes are suite parameters, not constants

Two public documents of the first week of December 2026 are the reason no
group size is built into the format. A paper of 3 December 2026 gives an
algorithm for the elliptic-curve discrete logarithm that is subexponential in
the size of the group, and its authors place the crossover with existing
methods "far beyond the group sizes of deployed curves such as NIST P-256, NIST
P-521, and Ed25519" (ePrint 2026/3187, abstract). A joint statement of three
United States agencies of 2 December 2026 says that companies "have disclosed
discoveries that impact the security of some cryptography currently in use" and
that recent advances "do not present an immediate and widespread threat to that
cryptography"; it names no algorithm. Claims that a deployed curve has been
broken, and cost figures for doing so, circulate without a public method or a
recovered key *(rumour)*.

The design response is structural and does not depend on any of this being
true: the format fixes no group size, so a larger group or a different family
is a suite entry, not a new format. The full evidence is in the
[decision record](15-decisions.md#d1-no-fixed-sizes).

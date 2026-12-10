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
- An index or a count is a CBOR unsigned integer wherever it appears, also
  inside a hash input. There is no fixed-width integer, hex string or decimal
  string convention. `sv-box-1` used lowercase hex and canonical decimal
  strings; `sv2` does not.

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
6. **share transport** (`transport`): how a guardian share is wrapped for a
   recipient ([chapter 9](09-guardians.md));
7. **text embedding**: how write-in bytes map into group elements
   ([chapter 6](06-ballot.md)).

A suite does **not** fix the structural hash. Every digest that names,
addresses or chains something is SHA-256 for every suite
([§3.1](03-context-hashing.md#31-the-hash-function)).

No group-dependent width is a constant of the format: the element width, the
scalar width and the order size come from the suite, and an implementation that
hard-codes 32-byte scalars or a 256-bit order is not conformant. The digest
width is a constant of the format: 32 bytes.

## 1.4 The suite registry

| suite id | group | security basis |
| --- | --- | --- |
| `sv2-int4096` | integer group, 4096-bit p, 256-bit q | discrete log in a 4096-bit prime field; answers (a) for classical erosion at 256-bit *curve* and 2048-bit RSA sizes because it is neither, but it does **not** answer (b) |
| *curve suite(s)* | a named curve | PENDING |

"Answers (a)" means secure against the classical erosion the trust model names
(see [chapter 13](13-trust.md)): weakening of RSA-2048 and of 256-bit elliptic
curves. "Answers (b)" means secure against discrete logarithm and factoring
becoming easy at every size (a quantum computer, or a classical algorithm of
the same reach). The vote-encryption groups of this specification — integer or
elliptic — rest on discrete logarithm and so do **not** answer (b); long-term
secrecy against (b) is addressed by the ciphertext type
([chapter 6](06-ballot.md), [chapter 13](13-trust.md)) and by shuffling before
long-term publication, not by the group choice.

### `sv2-int4096`

The reference suite. It reuses the ElectionGuard standard parameters already in
the repository ([`examples/eg-context.json`](../../examples/eg-context.json)):
p is 4096-bit, q = 2^256 − 189, g the standard generator. Arithmetic on
elements is mod p, on exponents mod q. `orderBits` = 256, `eltBytes` = 512,
`scalarBytes` = 32. An element is encoded as its 512-byte big-endian value, a
scalar as its 32-byte big-endian value. `hash` is `sha256`. `h2s` is the method
`reduce` (§1.5): the 256-bit output read as a big-endian integer, mod q; the
suite uses the exception of §1.5 for an order just below a power of two, since
(2^256 − q) / 2^256 = 189 / 2^256 is below 2^-248. `h2g` is the method
`int-cofactor` (§1.6). `transport` is
as [chapter 9](09-guardians.md) states. This suite carries every Lean theorem
proved today; no theorem assumes anything about p, q or g (see
[assurance.md](../assurance.md)). Its order is 256-bit: that is a property of
this suite, never an assumption the format may make.

### Curve suite(s)

PENDING(curve-suite): the curve group's name and parameters, the
`orderBits`/`eltBytes`/`scalarBytes` of the curve suite and its `hash`, `h2s`
and `h2g` are fixed by the benchmark comparing P-256, ristretto255, P-384, P-521
and a 448-bit group on size and cost. `sv2` assumes no 256-bit curve; the
benchmark chooses the size as well as the curve, so the second suite may be
P-384, P-521 or a 448-bit group rather than a 256-bit curve. The registry entry
and the membership test are written here so the result plugs in without a
format change. The reference suite above is unaffected by the choice.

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
`e` that is not 1. On `sv2-int4096`, m = 17: seventeen SHA-256 outputs are 4352
bits, 256 more than p, so `t` is within 2^-256 of uniform; raising to the
cofactor lands in the subgroup of order q. The method of a curve suite is part
of PENDING(curve-suite).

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

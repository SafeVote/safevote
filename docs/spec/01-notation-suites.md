# 1. Notation, conventions and suites

## 1.1 Keywords and marks

MUST, SHOULD, MAY and their negatives are as in RFC 2119 and RFC 8174. Source
marks are as in the [README](README.md): no mark, *(helper)*, *(memory)*,
*(estimate)*, *(rumour)*.

## 1.2 Bytes and integers

- All hashing, signing and proof inputs are over bytes, never over text
  renderings. The one encoding is in [chapter 2](02-encoding.md).
- An unsigned integer in a hash input, where [chapter 3](03-context-hashing.md)
  calls for a fixed-width integer, is big-endian over the stated number of
  bytes. The default width for an index or count in a hash input is 4 bytes;
  chapter 3 states the width at each use.
- A group element and a scalar occupy a fixed number of bytes **set by the
  suite** (§1.4), not by the format. A scalar in a proof MUST be less than the
  group order; the verifier rejects one that is not.
- There is no separate "hex" or "decimal string" convention. `sv-box-1` used
  lowercase hex and canonical decimal strings; `sv2` does not.

## 1.3 What a suite is

A **suite** is the single place that fixes every cryptographic parameter and
encoding width. The election [definition](04-definition-policy.md) names one
suite id; a record uses exactly one suite. The suite is the first thing bound
into the [context chain](03-context-hashing.md) (`H_S`), so every later hash
and proof depends on it.

A suite fixes:

1. the **group**: either the integer group (p, q, g) or a named elliptic curve;
2. the **order size** `orderBits` and the byte widths `eltBytes`, `scalarBytes`
   of an element and a scalar;
3. the **hash** function;
4. **hash-to-scalar** (`h2s`): how a hash output becomes a scalar mod the order.
   On a group whose order is close to a power of two, reduction is tailored to
   that order; in general, hash-to-scalar is by wide reduction (hash to at least
   `orderBits + 128` bits, then reduce). The format MUST NOT assume a 256-bit
   order or a 32-byte scalar anywhere;
5. **hash-to-group** (`h2g`): how a label becomes an independent generator, used
   for the open path's commitment generators (RFC 9380 for curves);
6. **share transport** (`transport`): how a guardian share is wrapped for a
   recipient (§9);
7. **text embedding**: how write-in bytes map into group elements (§6).

No numeric width is a constant of the format. An implementation that hard-codes
32-byte scalars or 256-bit orders is not conformant.

## 1.4 The suite registry

| suite id | group | security basis |
| --- | --- | --- |
| `sv2-int4096-sha256` | integer group, 4096-bit p, 256-bit q | discrete log in a 4096-bit prime field; answers (a) for classical erosion at 256-bit *curve* and 2048-bit RSA sizes because it is neither, but it does **not** answer (b) |
| *curve suite(s)* | a named curve | PENDING |

"Answers (a)" means secure against the classical erosion the trust model names
(see [chapter 13](13-trust.md)): weakening of RSA-2048 and of 256-bit elliptic
curves. "Answers (b)" means secure against discrete logarithm and factoring
becoming easy at every size (a quantum computer, or a classical algorithm of
the same reach). The vote-encryption groups of this specification — integer or
elliptic — rest on discrete logarithm and so do **not** answer (b); long-term
secrecy against (b) is addressed by the ciphertext-type registry (§10, §13) and
by shuffling before long-term publication, not by the group choice.

### `sv2-int4096-sha256`

The reference suite. It reuses the ElectionGuard standard parameters already in
the repository ([`examples/eg-context.json`](../../examples/eg-context.json)):
p is 4096-bit, q = 2^256 − 189, g the standard generator. Arithmetic on
elements is mod p, on exponents mod q. `orderBits` = 256, `eltBytes` = 512,
`scalarBytes` = 32, `hash` = `sha256`. `h2s` reduces a SHA-256 output mod q
(tailored to q = 2^256 − 189). `h2g` and `transport` are as §9/§10 state for the
integer group. This suite carries every Lean theorem proved today; no theorem
assumes anything about p, q or g (see [assurance.md](../assurance.md)). Note
that its order is 256-bit: that is a property of this suite, never an assumption
the format may make.

### Curve suite(s)

PENDING(curve-suite): the curve group's name and parameters, and the
`orderBits`/`eltBytes`/`scalarBytes` of the curve suite, are fixed by the
benchmark comparing P-256, ristretto255, P-384, P-521 and a 448-bit group on
size and cost. The owner's direction is that `sv2` assume no 256-bit curve; the
benchmark chooses the size as well as the curve, so the second suite may be
P-384, P-521 or a 448-bit group rather than a 256-bit curve. The registry entry,
`h2g` (RFC 9380) and membership test are written here so the result plugs in
without a format change. The reference suite above is unaffected by the choice.

## 1.5 Why sizes are suite parameters, not constants

Reporting in the first week of December 2026 describes a possible classical
weakening of 256-bit elliptic curves. What is established, with rumour marked as
such, is set out in the [decision record](15-decisions.md#d1-no-fixed-sizes);
in short: an asymptotic subexponential ECDLP algorithm whose own authors place
the crossover with existing methods "far beyond" deployed curve sizes
(ePrint 2026/3187); an overstated machine-learning preprint; and a US advisory
of 2 December 2026 telling national security systems to inventory elliptic
curves other than P-384 and P-521. No public method, and no recovered key, is
confirmed *(rumour)*. The design response is structural and does not depend on
the rumour being true: the format fixes no size, so a larger group or a
different family is a suite entry, not a new format.

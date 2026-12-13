import Hash.Sha256.Api
import SafeVote.Sig.Sha512

/-!
# ECDSA signature verification

FIPS 186-5 (February 2023) §6.4.2 over the curves P-256, P-384 and P-521 of SP 800-186
(February 2023) §3.2.1, with the public key validation of SP 800-186 Appendix D.1.1.1. A
public key is an uncompressed point (SEC 1 version 2.0 §2.3.4). A signature is either the
fixed-width `r ‖ s` of the Web Cryptography API and RFC 7518 §3.4 or the DER `Ecdsa-Sig-Value`
of RFC 3279 §2.2.3; each has its own decoder and a caller names the one it means. The named verdicts in
proofs/p384/CurveProof/Named.lean cover both encodings and the SHA-2 digests.
-/

namespace SafeVote.Sig.Ecdsa

abbrev Bytes := ByteArray

/-- The integer that a byte string is in base 256, most significant byte first (FIPS 186-5
    Appendix B.2.1, SEC 1 §2.3.8). -/
def toInt (M : Bytes) : Nat := M.data.foldl (fun x byte => 256 * x + byte.toNat) 0

/-- SP 800-186 §3.2.1: the domain parameters of a Weierstrass curve `W_{a,b}` over `GF(p)`
    with base point `G = (Gx, Gy)` of prime order `n` and cofactor `h = 1`. -/
structure Curve where
  p : Nat
  n : Nat
  a : Nat
  b : Nat
  Gx : Nat
  Gy : Nat

/-- SP 800-186 §3.2.1.3, copied by script from the text of the standard. -/
def P256 : Curve where
  p := 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff
  n := 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
  a := 0xffffffff00000001000000000000000000000000fffffffffffffffffffffffc
  b := 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b
  Gx := 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296
  Gy := 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5

/-- SP 800-186 §3.2.1.4, copied by script from the text of the standard. -/
def P384 : Curve where
  p := 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff
  n := 0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973
  a := 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000fffffffc
  b := 0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef
  Gx := 0xaa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7
  Gy := 0x3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f

/-- SP 800-186 §3.2.1.5, copied by script from the text of the standard. -/
def P521 : Curve where
  p := 0x1ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff
  n := 0x1fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409
  a := 0x1fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffc
  b := 0x51953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef451fd46b503f00
  Gx := 0xc6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd66
  Gy := 0x11839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650

-- The primes as the standard writes them, and `a = −3`.
#guard P256.p == 2 ^ 256 - 2 ^ 224 + 2 ^ 192 + 2 ^ 96 - 1 && P256.a == P256.p - 3
#guard P384.p == 2 ^ 384 - 2 ^ 128 - 2 ^ 96 + 2 ^ 32 - 1 && P384.a == P384.p - 3
#guard P521.p == 2 ^ 521 - 1 && P521.a == P521.p - 3

/-- FIPS 186-5 Appendix B.1: `z⁻¹ mod a`, with the standard's step numbers; `none` is its
    ERROR. Steps 3 to 7 are a loop that the standard writes with a jump. Two rounds of it at
    least halve `i`, so twice the number of bits of `a` is more rounds than it can take. -/
def inverse (z a : Nat) : Option Nat := Id.run do
  unless 0 < z && z < a do return none                                    -- 1
  let mut i : Int := a                                                    -- 2
  let mut j : Int := z
  let mut y2 : Int := 0
  let mut y1 : Int := 1
  for _ in [0:2 * (Nat.log2 a + 1)] do
    if j > 0 then                                                         -- 7
      let quotient := i / j                                               -- 3
      let remainder := i - j * quotient                                   -- 4
      let y := y2 - y1 * quotient                                         -- 5
      i := j                                                              -- 6
      j := remainder
      y2 := y1
      y1 := y
  if j > 0 || i != 1 then return none                                     -- 8
  return some (y2 % a).toNat                                              -- 9

/-- A point of a curve: the point at infinity `∅` or an affine point `(x, y)`. -/
inductive Point where
  | infinity
  | affine (x y : Nat)
  deriving BEq, Inhabited

/-- SP 800-186 Appendix D.1.1.1, partial public key validation, with the standard's step
    numbers. These curves have `h = 1` and `n` prime, so a point that passes has order `n`,
    which is all that the full validation of Appendix D.1.1.2 adds. -/
def Curve.validPublicKey (c : Curve) : Point → Bool
  | .infinity => false                                                    -- 1
  | .affine x y =>
    x < c.p && y < c.p &&                                                 -- 2
    y ^ 2 % c.p == (x ^ 3 + c.a * x + c.b) % c.p                          -- 3

/-- SP 800-186 Appendix A.1.1, the group law, on affine points of the curve. This is the
    definition. Verification computes with `Curve.add` and `Curve.double` below, which are
    checked against it when this file is built. -/
def Curve.addAffine (c : Curve) (P1 P2 : Point) : Point :=
  match P1, P2 with
  | .infinity, _ => P2                                                    -- ∅ + P = P
  | _, .infinity => P1                                                    -- P + ∅ = P
  | .affine x1 y1, .affine x2 y2 =>
    if x1 == x2 && (y1 + y2) % c.p == 0 then .infinity                    -- P + (−P) = ∅
    else
      let p : Int := c.p
      let (numerator, denominator) : Int × Int :=
        if x1 == x2 then (3 * x1 ^ 2 + c.a, 2 * y1)                       -- Q = 2P
        else ((y2 : Int) - y1, (x2 : Int) - x1)                           -- Q = P1 + P2
      match inverse (denominator % p).toNat c.p with
      | none => .infinity
      | some inverted =>
        let lambda := numerator * inverted % p
        let x := (lambda ^ 2 - x1 - x2) % p
        let y := (lambda * (x1 - x) - y1) % p
        .affine x.toNat y.toNat

/-- A point in projective coordinates: `(X : Y : Z)` with `Z ≠ 0` is the affine point
    `(X/Z, Y/Z)`, and `Z = 0` is the point at infinity. Coordinates are in `[0, p)`. -/
structure Projective where
  X : Int
  Y : Int
  Z : Int

def Projective.infinity : Projective := ⟨0, 1, 0⟩

def Point.toProjective : Point → Projective
  | .infinity => .infinity
  | .affine x y => ⟨x, y, 1⟩

/-- The affine point that projective coordinates stand for. -/
def Curve.toAffine (c : Curve) (P : Projective) : Point :=
  match inverse P.Z.toNat c.p with
  | none => .infinity
  | some inverted => .affine (P.X * inverted % c.p).toNat (P.Y * inverted % c.p).toNat

@[inline] def doubledCoordinates (p : Int) (P : Projective) (w s square cube : Int) :
    Projective :=
  let B := P.X * P.Y % p * s % p
  let h := (w ^ 2 - 8 * B) % p
  ⟨2 * h * s % p, (w * (4 * B - h) - 8 * (P.Y ^ 2 % p) * (square % p)) % p, 8 * cube % p⟩

/-- `2P` (Appendix A.1.1) without a division. With `x1 = X/Z` and `y1 = Y/Z` the slope is
    `λ = (3 x1² + a)/(2 y1) = w/(2s)` for `w = 3X² + aZ²` and `s = YZ`. With `B = XYs`, so
    that `x1 = 4B/(4s²)`, and `h = w² − 8B`:
    `x = λ² − 2 x1 = h/(4s²)` and `y = λ(x1 − x) − y1 = (w(4B − h) − 8Y²s²)/(8s³)`. -/
def Curve.double (c : Curve) (P : Projective) : Projective :=
  let p : Int := c.p
  let w := (3 * P.X ^ 2 + c.a * P.Z ^ 2) % p
  let s := P.Y * P.Z % p
  doubledCoordinates p P w s (s ^ 2) (s ^ 3)

/-- Doubling for signature verification on curves with coefficient −3. -/
private def Curve.doubleMinusThree (c : Curve) (P : Projective) : Projective :=
  let p : Int := c.p
  let w := 3 * (P.X - P.Z) * (P.X + P.Z) % p
  let s := P.Y * P.Z % p
  let square := s * s
  doubledCoordinates p P w s square (square * s)

/-- The faster doubling returns exactly the same three integer coordinates for every input. -/
theorem Curve.doubleMinusThree_eq (c : Curve) (coefficient : c.a + 3 = c.p) :
    c.doubleMinusThree = c.double := by
  funext P
  have coeff : (c.a : Int) + 3 = c.p := by omega
  have slope : 3 * P.X ^ 2 + (c.a : Int) * P.Z ^ 2 =
      3 * (P.X - P.Z) * (P.X + P.Z) + P.Z ^ 2 * c.p := by rw [← coeff]; grind
  unfold Curve.doubleMinusThree Curve.double
  rw [slope]
  simp [Int.pow_succ]

/-- `P1 + P2` (Appendix A.1.1) without a division. With `xi = Xi/Zi` and `yi = Yi/Zi` the
    slope is `λ = (y2 − y1)/(x2 − x1) = u/v` for `u = Y2 Z1 − Y1 Z2` and `v = X2 Z1 − X1 Z2`.
    With `w = Z1 Z2` and `A = u²w − v²(X1 Z2 + X2 Z1)`:
    `x = λ² − x1 − x2 = A/(v²w)` and `y = λ(x1 − x) − y1 = (u(v² X1 Z2 − A) − v³ Y1 Z2)/(v³w)`.
    The cases that the standard sets apart come first: a summand at infinity, then `v = 0`,
    which is `P1 = P2` when `u = 0` and `P1 = −P2` otherwise. -/
def Curve.add (c : Curve) (P1 P2 : Projective) : Projective :=
  let p : Int := c.p
  if P1.Z == 0 then P2
  else if P2.Z == 0 then P1
  else
    let u := (P2.Y * P1.Z - P1.Y * P2.Z) % p
    let v := (P2.X * P1.Z - P1.X * P2.Z) % p
    if v == 0 then
      if u == 0 then c.double P1 else .infinity
    else
      let w := P1.Z * P2.Z % p
      let x1 := P1.X * P2.Z % p
      let v2 := v ^ 2 % p
      let v3 := v2 * v % p
      let A := (u ^ 2 * w - v2 * (x1 + P2.X * P1.Z)) % p
      ⟨v * A % p, (u * (v2 * x1 - A) - v3 * (P1.Y * P2.Z % p)) % p, v3 * w % p⟩

/-- The base point `G`. -/
def Curve.G (c : Curve) : Point := .affine c.Gx c.Gy

/-- `[u]G + [v]Q`. The bits of `u` and `v` are read together from the most significant one
    down. At each bit the sum so far is doubled, and `G`, `Q` or `G + Q` is added to it when
    the bit is set in `u`, in `v` or in both. -/
@[specialize] def Curve.combinationWith (c : Curve) (twice : Projective → Projective)
    (u v : Nat) (Q : Point) : Point := Id.run do
  let G := c.G.toProjective
  let Q := Q.toProjective
  let GQ := c.add G Q
  let bits := Nat.log2 (max u v) + 1
  let mut R := Projective.infinity
  for i in [0:bits] do
    R := twice R
    match u.testBit (bits - 1 - i), v.testBit (bits - 1 - i) with
    | true, true => R := c.add R GQ
    | true, false => R := c.add R G
    | false, true => R := c.add R Q
    | false, false => pure ()
  return c.toAffine R

/-- Compute the double-scalar combination using the general doubling formula. -/
def Curve.combination (c : Curve) : Nat → Nat → Point → Point :=
  c.combinationWith c.double

private abbrev Curve.signatureCombination (c : Curve) : Nat → Nat → Point → Point :=
  c.combination

private def Curve.signatureCombinationImpl (c : Curve) : Nat → Nat → Point → Point :=
  if c.a + 3 = c.p then c.combinationWith c.doubleMinusThree else c.combination

/-- Signature verification may select its doubling formula once from the public parameters. -/
@[csimp] theorem Curve.signatureCombination_eq :
    Curve.signatureCombination = Curve.signatureCombinationImpl := by
  funext c
  unfold Curve.signatureCombination Curve.signatureCombinationImpl
  split
  · next h => rw [c.doubleMinusThree_eq h]; rfl
  · rfl

/-- `[0]G, [1]G, …, [count − 1]G` by repeated addition under the group law of Appendix A.1.1. -/
def Curve.multiplesAffine (c : Curve) (count : Nat) : Array Point := Id.run do
  let mut multiples := #[]
  let mut sum := Point.infinity
  for _ in [0:count] do
    multiples := multiples.push sum
    sum := c.addAffine sum c.G
  return multiples

-- For each curve: `G` is a point of the curve; for small `k` and `j` the projective formulas
-- give for `[k]G + [j]G` and for `[k]G + [1]([j]G)` the point that the group law of Appendix
-- A.1.1 gives for `[k + j]G`; `[n − 1]G = −G`; and `[n]G = ∅`.
#guard [P256, P384, P521].all fun c =>
  let multiples := c.multiplesAffine 24
  c.validPublicKey c.G &&
  (List.range 12).all (fun k => (List.range 12).all fun j =>
    c.combination k j c.G == multiples[k + j]! &&
    c.combination k 1 multiples[j]! == multiples[k + j]!) &&
  c.combination (c.n - 1) 0 .infinity == .affine c.Gx (c.p - c.Gy) &&
  c.combination (c.n - 1) 1 c.G == .infinity &&
  c.combination c.n 0 .infinity == .infinity

/-- FIPS 186-5 §6.4.2 with the standard's step numbers, for a public key `Q` and a signature
    `(r, s)`. The public key is validated first, as the standard says it should be. -/
def Curve.verify (c : Curve) (Hash : Bytes → Bytes) (Q : Point) (M : Bytes) (r s : Nat) : Bool :=
  Id.run do
  unless c.validPublicKey Q do return false
  unless 1 ≤ r && r < c.n && 1 ≤ s && s < c.n do return false              -- 1
  let H := Hash M                                                         -- 2
  let hashlen := 8 * H.size
  let length := Nat.log2 c.n + 1                   -- ⌈log2 n⌉, as n is not a power of 2
  let e := if length ≥ hashlen then toInt H        -- 3: E = H, or its leftmost ⌈log2 n⌉ bits
    else toInt H >>> (hashlen - length)
  let some sInverse := inverse s c.n | return false                       -- 4
  let u := e * sInverse % c.n                                             -- 5
  let v := r * sInverse % c.n
  let R1 := c.signatureCombination u v Q                                           -- 6
  let .affine xR _ := R1 | return false
  let r1 := xR                                                            -- 7, 8
  return r == r1 % c.n                                                    -- 9

/-- The length of an uncompressed point, `0x04 ‖ X ‖ Y`: 65, 97 and 133 bytes. -/
def Curve.publicKeyLength (c : Curve) : Nat := 2 * ((Nat.log2 c.p + 8) / 8) + 1

/-- The length of a fixed-width signature, `r ‖ s`: 64, 96 and 132 bytes. -/
def Curve.fixedLength (c : Curve) : Nat := 2 * ((Nat.log2 c.n + 8) / 8)

#guard [P256, P384, P521].map (·.publicKeyLength) == [65, 97, 133]
#guard [P256, P384, P521].map (·.fixedLength) == [64, 96, 132]

/-- SEC 1 §2.3.4, step 3, without the checks of steps 3.3 to 3.5, which `Curve.validPublicKey`
    makes: the point that `0x04 ‖ X ‖ Y` stands for, where `X` and `Y` have ⌈(log2 p)/8⌉ bytes
    each. A compressed point, the one-byte point at infinity and every other form are refused. -/
def Curve.decodePoint (c : Curve) (M : Bytes) : Option Point :=
  let length := (Nat.log2 c.p + 8) / 8
  if M.size == c.publicKeyLength && M[0]! == 0x04 then
    some (.affine (toInt (M.extract 1 (length + 1))) (toInt (M.extract (length + 1) (2 * length + 1))))
  else none

/-- The fixed-width signature of the Web Cryptography API (§23.7.1, ECDSA, Sign) and of
    RFC 7518 §3.4: `r ‖ s`, each in as many bytes as the order `n` has, most significant byte
    first. A signature of another length is refused. -/
def Curve.decodeFixed (c : Curve) (signature : Bytes) : Option (Nat × Nat) :=
  let length := (Nat.log2 c.n + 8) / 8
  if signature.size == c.fixedLength then
    some (toInt (signature.extract 0 length), toInt (signature.extract length (2 * length)))
  else none

/-- X.690 §8.1.3 with §10.1: the definite length at the start of `bytes`, in the minimum
    number of octets, and the bytes after it. -/
def derLength (bytes : Bytes) : Option (Nat × Bytes) := do
  guard (bytes.size ≥ 1)
  let initial := bytes[0]!.toNat
  if initial < 128 then return (initial, bytes.extract 1 bytes.size)      -- §8.1.3.4, short form
  let count := initial - 128                                              -- §8.1.3.5, long form
  guard (1 ≤ count && count < 127 && bytes.size ≥ 1 + count)
  let length := toInt (bytes.extract 1 (1 + count))
  guard (bytes[1]! != 0 && length ≥ 128)                                  -- §10.1, minimum number
  return (length, bytes.extract (1 + count) bytes.size)

/-- X.690 §8.1: the contents of the value with identifier octet `tag` at the start of `bytes`,
    and the bytes after the value. -/
def derValue (tag : UInt8) (bytes : Bytes) : Option (Bytes × Bytes) := do
  guard (bytes.size ≥ 1 && bytes[0]! == tag)
  let (length, rest) ← derLength (bytes.extract 1 bytes.size)
  guard (length ≤ rest.size)
  return (rest.extract 0 length, rest.extract length rest.size)

/-- X.690 §8.3: the INTEGER at the start of `bytes`, which must not be negative, and the bytes
    after it. `r` and `s` are positive, so a negative INTEGER is refused here. -/
def derNatural (bytes : Bytes) : Option (Nat × Bytes) := do
  let (contents, rest) ← derValue 0x02 bytes
  guard (contents.size ≥ 1)                                               -- §8.3.1
  guard (contents[0]! < 128)                                              -- §8.3.3, not negative
  guard (contents.size == 1 || !(contents[0]! == 0 && contents[1]! < 128))  -- §8.3.2 b)
  return (toInt contents, rest)

/-- The DER signature of RFC 3279 §2.2.3, `Ecdsa-Sig-Value ::= SEQUENCE { r INTEGER,
    s INTEGER }`. Only the one DER encoding of a pair is accepted: an encoding that is valid
    BER but not DER, and bytes after the value, are refused. -/
def decodeDer (signature : Bytes) : Option (Nat × Nat) := do
  let (contents, rest) ← derValue 0x30 signature                          -- X.690 §8.9
  guard rest.isEmpty
  let (r, afterR) ← derNatural contents
  let (s, afterS) ← derNatural afterR
  guard afterS.isEmpty
  return (r, s)

/-- A fixed-width signature has the length the curve gives it. -/
theorem size_of_decodeFixed {c : Curve} {signature : Bytes} {pair : Nat × Nat}
    (decoded : c.decodeFixed signature = some pair) : signature.size = c.fixedLength := by
  unfold Curve.decodeFixed at decoded
  split at decoded
  · simp_all
  · simp at decoded

/-- A public key has the length the curve gives it. -/
theorem size_of_decodePoint {c : Curve} {M : Bytes} {Q : Point}
    (decoded : c.decodePoint M = some Q) : M.size = c.publicKeyLength := by
  unfold Curve.decodePoint at decoded
  split at decoded
  · simp_all
  · simp at decoded

def sha256 (M : Bytes) : Bytes := (Hash.Sha256.sha256 M).bytes

/-- ECDSA over a curve with a hash function, by the name used for it here. -/
structure Algorithm where
  name : String
  curve : Curve
  Hash : Bytes → Bytes

/-- ECDSA over P-256 with SHA-256, over P-384 with SHA-384 and over P-521 with SHA-512: for
    each curve the hash function of FIPS 180-4 that is as strong as the curve. -/
def P256_SHA256 : Algorithm := ⟨"ecdsa-p256-sha256", P256, sha256⟩
def P384_SHA384 : Algorithm := ⟨"ecdsa-p384-sha384", P384, Sha512.sha384⟩
def P521_SHA512 : Algorithm := ⟨"ecdsa-p521-sha512", P521, Sha512.sha512⟩

/-- Verification on byte strings: the public key is an uncompressed point and `decode` is the
    decoder of the signature encoding that the caller means. -/
def verifyBytes (c : Curve) (Hash : Bytes → Bytes) (decode : Bytes → Option (Nat × Nat))
    (pk M signature : Bytes) : Bool :=
  match c.decodePoint pk, decode signature with
  | some Q, some (r, s) => c.verify Hash Q M r s
  | _, _ => false

/-- Whatever the encoding of the signature, a signature is accepted only if the key decodes
    to a point `Q`, the signature to a pair `(r, s)`, and `Curve.verify` accepts them. -/
theorem verify_of_verifyBytes {c : Curve} {Hash : Bytes → Bytes}
    {decode : Bytes → Option (Nat × Nat)} {pk M signature : Bytes}
    (accepted : verifyBytes c Hash decode pk M signature = true) :
    ∃ Q r s, c.decodePoint pk = some Q ∧ decode signature = some (r, s) ∧
      c.verify Hash Q M r s = true := by
  unfold verifyBytes at accepted
  split at accepted
  · next Q r s point pair => exact ⟨Q, r, s, point, pair, accepted⟩
  · simp at accepted

end SafeVote.Sig.Ecdsa

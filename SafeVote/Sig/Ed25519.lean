import SafeVote.Sig.Sha512

/-!
# Ed25519 signature verification

RFC 8032 (January 2017), Section 5.1: Ed25519 without a context and without a prehash, which
is what C2SP signed-note and tlog-cosignature name. Section and step numbers are the RFC's.
The byte-level verdict proof is in proofs/p384/CurveProof/EdVerdict.lean.

Four points of Section 5.1.7 are decided here, and said in the assurance notes:

* An encoding of a point that Section 5.1.3 does not decode is refused, for the public key
  and for `R` alike: a `y` that is not below `p`, and `x = 0` with the sign bit set.
* `S` must be below `L`.
* The equation checked is `[S]B = R + [k]A'`, which the RFC calls sufficient and which its
  own code in Section 6 checks, with `k` reduced modulo `L` as that code does. A signature
  accepted here therefore also satisfies `[8][S]B = [8]R + [8][k]A'`.
* A public key or an `R` of small order is refused: one of the eight points that the cofactor
  8 takes to the neutral element. The RFC does not ask for this and C2SP says nothing of it.
  The Web Cryptography API does (Section 25.3.2: "represents an invalid point or a small-order
  element on the Elliptic Curve of Ed25519, return false", for the key and for `R`), Node 26
  does it and other verifiers do not, so this is the only rule under which every verifier of
  a record can be made to give one verdict. Under the neutral element as the key, the
  equation holds for a signature that anyone can make for any message. No key made as
  Section 5.1.5 says is such a point, and a signature made as Section 5.1.6 says has such an
  `R` only if a SHA-512 output is a multiple of `L`.

Every signature accepted here is one that Section 5.1.7 accepts.
-/

namespace SafeVote.Sig.Ed25519

abbrev Bytes := ByteArray

/-- Section 5.1, Table 1: the field, the curve constant `d` and the order `L` of the base
    point. -/
def p : Nat := 2 ^ 255 - 19
def d : Nat := 37095705934669439343138083508754565189542113879843219016388785533085940283555
def L : Nat := 2 ^ 252 + 27742317777372353535851937790883648493

-- Table 1: `d` is −121665/121666.
#guard d < p && (d * 121666 + 121665) % p == 0

/-- Section 5.1.4: a point `(x, y)` in extended homogeneous coordinates, with `x = X/Z`,
    `y = Y/Z` and `x·y = T/Z`. -/
structure Point where
  X : Int
  Y : Int
  Z : Int
  T : Int

/-- Section 5.1.4: the neutral point `(0, 1)`. -/
def neutral : Point := ⟨0, 1, 1, 0⟩

/-- Section 5.1, Table 1: the base point. -/
def B : Point :=
  let x := 15112221349535400772501151409588531511454012693041857206046113283949847762202
  let y := 46316835694926478169428394003475163141307993866256225615783033603165251855960
  ⟨x, y, 1, x * y % p⟩

/-- Section 5.1.4: point addition. The formulas are complete: they hold for any two points
    of the curve, equal ones included. -/
def point_add (P Q : Point) : Point :=
  let A := (P.Y - P.X) * (Q.Y - Q.X) % p
  let B := (P.Y + P.X) * (Q.Y + Q.X) % p
  let C := P.T * 2 * d * Q.T % p
  let D := P.Z * 2 * Q.Z % p
  let E := B - A
  let F := D - C
  let G := D + C
  let H := B + A
  ⟨E * F % p, G * H % p, F * G % p, E * H % p⟩

/-- Section 6, `point_mul`: `[s]P` by doubling and adding, from the lowest bit of `s`. -/
def point_mul (s : Nat) (P : Point) : Point := Id.run do
  let mut Q := neutral
  let mut P := P
  for i in [0:Nat.log2 s + 1] do
    if s.testBit i then Q := point_add Q P
    P := point_add P P
  return Q

/-- Section 6, `point_equal`: `x1/z1 = x2/z2` and `y1/z1 = y2/z2`. -/
def point_equal (P Q : Point) : Bool :=
  (P.X * Q.Z - Q.X * P.Z) % p == 0 && (P.Y * Q.Z - Q.Y * P.Z) % p == 0

/-- Whether a point satisfies the curve equation `−x² + y² = 1 + d·x²·y²` (Section 5.1), in
    extended coordinates: `−X² + Y² = Z² + d·T²` and `X·Y = Z·T`. -/
def onCurve (P : Point) : Bool :=
  (P.Y * P.Y - P.X * P.X - P.Z * P.Z - d * P.T * P.T) % p == 0 &&
    (P.X * P.Y - P.Z * P.T) % p == 0 && P.Z % p != 0

-- Table 1: the base point has `y = 4/5` and an even `x`, lies on the curve and has order `L`.
#guard B.Y * 5 % p == 4 && B.X % 2 == 0 && onCurve B
#guard point_equal (point_mul L B) neutral && !point_equal (point_mul 1 B) neutral
#guard point_equal (point_mul (L - 1) B) ⟨-B.X, B.Y, 1, -B.T⟩

/-- Whether a point is one of the eight of small order: those that 8, the cofactor of
    Table 1, takes to the neutral element. -/
def smallOrder (P : Point) : Bool := point_equal (point_mul 8 P) neutral

-- The neutral element and the point of order 2, `(0, −1)`, have small order. The base point
-- has not.
#guard smallOrder neutral && smallOrder ⟨0, -1, 1, 0⟩ && !smallOrder B

/-- Section 5.1.2: a string of octets as an integer, little-endian. -/
def toInt (h : Bytes) : Nat := Id.run do
  let mut total := 0
  for i in [0:h.size] do
    total := total + h[i]!.toNat <<< (8 * i)
  return total

/-- Section 5.1.3: decoding a point given as 32 octets, with the RFC's step numbers. -/
def decode (s : Bytes) : Option Point := do
  guard (s.size == 32)
  let value := toInt s                                                      -- 1
  let x_0 := value >>> 255
  let y := value % 2 ^ 255
  guard (y < p)
  let u := (y * y + p - 1) % p                                              -- 2
  let v := (d * y * y + 1) % p
  let x := u * v ^ 3 * Nat.powMod (u * v ^ 7) ((p - 5) / 8) p % p
  let x ←                                                                   -- 3
    if v * x * x % p == u then some x
    else if v * x * x % p == (p - u) % p then some (x * Nat.powMod 2 ((p - 1) / 4) p % p)
    else none
  guard !(x == 0 && x_0 == 1)                                               -- 4
  let x := if x % 2 != x_0 then p - x else x
  return ⟨x, y, 1, x * y % p⟩

-- The base point is the decoding of `y = 4/5` with the sign bit clear.
#guard (decode ⟨#[0x58] ++ Array.replicate 31 0x66⟩).any (point_equal B)

def SHA512 (M : Bytes) : Bytes := Sha512.sha512 M

/-- Section 5.1.7, with the RFC's step numbers. A public key that is not 32 octets or a
    signature that is not 64 octets is refused, and so is a public key or an `R` of small
    order, which is the one check here that the RFC does not have. -/
def verify (publicKey M signature : Bytes) : Bool := Id.run do
  unless publicKey.size == 32 && signature.size == 64 do return false
  let Rs := signature.extract 0 32                                          -- 1
  let some R := decode Rs | return false
  let S := toInt (signature.extract 32 64)
  unless S < L do return false
  let some A' := decode publicKey | return false
  if smallOrder R || smallOrder A' then return false
  let k := toInt (SHA512 (Rs ++ publicKey ++ M))                            -- 2
  return point_equal (point_mul S B) (point_add R (point_mul (k % L) A'))   -- 3

/-- Successful verification requires canonical decodings in both positions
    and excludes every point killed by the cofactor, independently of the
    final signature equation. -/
theorem verified_points {key message signature : Bytes} (ok : verify key message signature = true) :
    ∃ A R, decode key = some A ∧ decode (signature.extract 0 32) = some R ∧
      smallOrder A = false ∧ smallOrder R = false := by
  cases ha : decode key with
  | none =>
    cases hr : decode (signature.extract 0 32) <;> simp [verify, hr, ha, Id.run, pure] at ok
  | some A =>
    cases hr : decode (signature.extract 0 32) with
    | none => simp [verify, hr, Id.run, pure] at ok
    | some R =>
      refine ⟨A, R, rfl, rfl, ?_⟩
      by_cases h : smallOrder R || smallOrder A
      · simp [verify, hr, ha, h, Id.run, pure] at ok
      · simpa [Bool.or_eq_true, not_or, and_comm] using h

end SafeVote.Sig.Ed25519

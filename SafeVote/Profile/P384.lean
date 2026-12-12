import SafeVote.Profile.Suite
import SafeVote.Sig.Ecdsa

/-! Public P-384 group operations and the fixed-width point encoding of Format 2 §1.4. -/
namespace SafeVote.Profile.P384
open Sig.Ecdsa (Point)

private abbrev curve := Sig.Ecdsa.P384

private def encodePoint (a : Point) : Bytes :=
  match a with
  | .infinity => zeros 49
  | .affine x y => (ByteArray.empty.push (2 + y % 2).toUInt8) ++ fixed 48 x

/-- Keep one representation per group element for equality in Suite.Laws.
    Projective coordinates stay internal to the curve arithmetic. -/
def suite : Suite Point where
  q := curve.n
  one := .infinity
  g := curve.G
  gInv := .affine curve.Gx (curve.p - curve.Gy)
  mul a b := curve.toAffine (curve.add a.toProjective b.toProjective)
  power a n := curve.combination 0 n a
  member pt :=
    pt == .infinity || (curve.validPublicKey pt && curve.combination 0 curve.n pt == .infinity)
  eltBytes := 49
  encode := encodePoint
  scalarBytes := 48
  challenge bytes := num (Sig.Sha512.sha512 bytes) % curve.n

private def decompress (raw : Bytes) : Option Point := do
  guard (raw.size == 49)
  if raw == zeros 49 then return .infinity
  let tag := raw[0]!
  guard (tag == 2 || tag == 3)
  let x := num (raw.extract 1 49)
  guard (x < curve.p)
  let rhs := (x ^ 3 + curve.a * x + curve.b) % curve.p
  let root := Nat.powMod rhs ((curve.p + 1) / 4) curve.p
  let y := if root % 2 == tag.toNat % 2 then root else curve.p - root
  return .affine x y

/-- Decode the all-zero identity or a compressed SEC 1 finite point. Membership
    rejects nonresidues, and re-encoding checks the exact parity and wire bytes. -/
def decode (raw : Bytes) : Option Point := do
  let a ← decompress raw
  if suite.member a && suite.encode a == raw then return a else none

theorem decode_ok {raw : Bytes} {a : Point} (h : decode raw = some a) :
    suite.encode a = raw ∧ suite.member a = true := by
  unfold decode at h
  cases point : decompress raw with
  | none => simp [point] at h
  | some p =>
    rw [point] at h
    change (if suite.member p && suite.encode p == raw then some p else none) = some a at h
    split at h
    · cases h
      rename_i valid
      simp only [Bool.and_eq_true, beq_iff_eq] at valid
      exact ⟨valid.2, valid.1⟩
    · cases h

end SafeVote.Profile.P384

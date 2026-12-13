import Mathlib.AlgebraicGeometry.EllipticCurve.Affine.Point
import Mathlib.Algebra.Field.ZMod
import SafeVote.Sig.Ecdsa

/-! Canonical SafeVote short Weierstrass points and Mathlib's nonsingular affine points
on the same curve. The runtime represents infinity separately and requires
finite coordinates to be the least nonnegative residues. -/
namespace CurveProof.Short

open SafeVote.Sig.Ecdsa (Point Curve)

variable (c : Curve)

abbrev Field := ZMod c.p

def curve : WeierstrassCurve.Affine (Field c) :=
  ⟨0, 0, 0, c.a, c.b⟩

theorem equation_iff (x y : Nat) :
    (curve c).Equation (x : Field c) (y : Field c) ↔
      y ^ 2 % c.p = (x ^ 3 + c.a * x + c.b) % c.p := by
  rw [(curve c).equation_iff, ← ZMod.natCast_eq_natCast_iff']
  simp [curve, Nat.cast_pow]

variable [Fact (Nat.Prime c.p)] [(curve c).IsElliptic]

theorem validPublicKey_iff (x y : Nat) :
    c.validPublicKey (.affine x y) = true ↔
      x < c.p ∧ y < c.p ∧ (curve c).Nonsingular (x : Field c) (y : Field c) := by
  rw [← (curve c).equation_iff_nonsingular, equation_iff]
  simp [SafeVote.Sig.Ecdsa.Curve.validPublicKey, and_assoc]

/-- Canonical group points include the identity. Public *keys* must be finite. -/
def Canonical : Point → Prop
  | .infinity => True
  | .affine x y => c.validPublicKey (.affine x y) = true

def toMathlib : (P : Point) → Canonical c P → (curve c).Point
  | .infinity, _ => .zero
  | .affine x y, h => .some x y ((validPublicKey_iff c x y).mp h).2.2

def fromMathlib : (curve c).Point → Point
  | .zero => .infinity
  | .some x y _ => .affine x.val y.val

@[simp] theorem fromMathlib_toMathlib (P : Point) (h : Canonical c P) :
    fromMathlib c (toMathlib c P h) = P := by
  cases P with
  | infinity => rfl
  | affine x y =>
    obtain ⟨hx, hy, _⟩ := (validPublicKey_iff c x y).mp h
    simp only [toMathlib, fromMathlib, ZMod.val_natCast_of_lt hx, ZMod.val_natCast_of_lt hy]

theorem fromMathlib_canonical (P : (curve c).Point) : Canonical c (fromMathlib c P) := by
  cases P with
  | zero => trivial
  | some x y h =>
    apply (validPublicKey_iff c x.val y.val).mpr
    exact ⟨x.val_lt, y.val_lt, by simpa only [ZMod.natCast_zmod_val] using h⟩

@[simp] theorem toMathlib_fromMathlib (P : (curve c).Point) :
    toMathlib c (fromMathlib c P) (fromMathlib_canonical c P) = P := by
  cases P with
  | zero => rfl
  | some x y h => simp only [fromMathlib, toMathlib, ZMod.natCast_zmod_val]

/-- The equivalence preserves the two coordinates and the unique infinity.
Compatibility with addition requires the runtime addition formula separately. -/
def equiv : {P : Point // Canonical c P} ≃ (curve c).Point where
  toFun P := toMathlib c P.val P.property
  invFun P := ⟨fromMathlib c P, fromMathlib_canonical c P⟩
  left_inv P := Subtype.ext (fromMathlib_toMathlib c P.val P.property)
  right_inv := toMathlib_fromMathlib c

end CurveProof.Short

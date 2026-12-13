import Mathlib.AlgebraicGeometry.EllipticCurve.Affine.Point
import Mathlib.Algebra.Field.ZMod
import SafeVote.Sig.Ecdsa
import CurveProof.FieldPrime

/-! Canonical SafeVote P-384 points and Mathlib's nonsingular affine points
on the same curve. The runtime represents infinity separately and requires
finite coordinates to be the least nonnegative residues. -/
namespace CurveProof.P384

open SafeVote.Sig.Ecdsa (Point P384)

abbrev Field := ZMod P384.p

def curve : WeierstrassCurve.Affine Field :=
  ⟨0, 0, 0, P384.a, P384.b⟩

/-- Kernel reduction evaluates the discriminant for the runtime coefficients
modulo its actual field modulus. -/
theorem discriminant_ne_zero : curve.Δ ≠ 0 := by decide

instance : Fact (Nat.Prime P384.p) := ⟨CurveProof.p_prime⟩

instance : curve.IsElliptic := ⟨isUnit_iff_ne_zero.mpr discriminant_ne_zero⟩

theorem equation_iff (x y : Nat) :
    curve.Equation (x : Field) (y : Field) ↔
      y ^ 2 % P384.p = (x ^ 3 + P384.a * x + P384.b) % P384.p := by
  rw [curve.equation_iff, ← ZMod.natCast_eq_natCast_iff']
  simp [curve, Nat.cast_pow]

theorem validPublicKey_iff (x y : Nat) :
    P384.validPublicKey (.affine x y) = true ↔
      x < P384.p ∧ y < P384.p ∧ curve.Nonsingular (x : Field) (y : Field) := by
  rw [← curve.equation_iff_nonsingular, equation_iff]
  simp [SafeVote.Sig.Ecdsa.Curve.validPublicKey, and_assoc]

/-- Canonical group points include the identity. Public *keys* must be finite. -/
def Canonical : Point → Prop
  | .infinity => True
  | .affine x y => P384.validPublicKey (.affine x y) = true

def toMathlib : (P : Point) → Canonical P → curve.Point
  | .infinity, _ => .zero
  | .affine x y, h => .some x y ((validPublicKey_iff x y).mp h).2.2

def fromMathlib : curve.Point → Point
  | .zero => .infinity
  | .some x y _ => .affine x.val y.val

@[simp] theorem fromMathlib_toMathlib (P : Point) (h : Canonical P) :
    fromMathlib (toMathlib P h) = P := by
  cases P with
  | infinity => rfl
  | affine x y =>
    obtain ⟨hx, hy, _⟩ := (validPublicKey_iff x y).mp h
    simp only [toMathlib, fromMathlib, ZMod.val_natCast_of_lt hx, ZMod.val_natCast_of_lt hy]

theorem fromMathlib_canonical (P : curve.Point) : Canonical (fromMathlib P) := by
  cases P with
  | zero => trivial
  | some x y h =>
    apply (validPublicKey_iff x.val y.val).mpr
    exact ⟨x.val_lt, y.val_lt, by simpa only [ZMod.natCast_zmod_val] using h⟩

@[simp] theorem toMathlib_fromMathlib (P : curve.Point) :
    toMathlib (fromMathlib P) (fromMathlib_canonical P) = P := by
  cases P with
  | zero => rfl
  | some x y h => simp only [fromMathlib, toMathlib, ZMod.natCast_zmod_val]

/-- The equivalence preserves the two coordinates and the unique infinity.
Compatibility with addition requires the runtime addition formula separately. -/
def equiv : {P : Point // Canonical P} ≃ curve.Point where
  toFun P := toMathlib P.val P.property
  invFun P := ⟨fromMathlib P, fromMathlib_canonical P⟩
  left_inv P := Subtype.ext (fromMathlib_toMathlib P.val P.property)
  right_inv := toMathlib_fromMathlib

end CurveProof.P384

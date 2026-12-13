import CurveProof.Add
import CurveProof.Combination
import CurveProof.Domains
import SafeVote.Sig.VerifyEquation

/-! Relate the signature verifier to scalar multiplication in the affine group.
The digest is an arbitrary byte string. The theorem makes no assumption about
the verification result or the coordinates supplied by the caller. -/
namespace CurveProof
open SafeVote.Sig.Ecdsa
open Short (curve Rep fromMathlib toMathlib)

variable (d : Domain)
local instance : Fact d.c.p.Prime := d.fieldPrime
local instance : Fact d.c.n.Prime := d.scalarPrime
local instance : (curve d.c).IsElliptic := d.smooth

private theorem rep_to (a : Point) (h : Short.Canonical d.c a) :
    Rep d.c a.toProjective (toMathlib d.c a h) := by
  simpa only [Short.fromMathlib_toMathlib] using Short.rep_from d.c (toMathlib d.c a h)

theorem combination_eq (u v : Nat) (q : Point) (hq : Short.Canonical d.c q) :
    d.c.combination u v q = fromMathlib d.c
      (u • toMathlib d.c d.c.G d.base + v • toMathlib d.c q hq) :=
  combination_nsmul d.c (Rep d.c) (fun P a => P = fromMathlib d.c a)
    (by change (0 : Int) = 0; rfl) (Short.add_rep d.c) (Short.double_rep d.c)
    (Short.Rep.toAffine d.c) u v q _ _ (rep_to d d.c.G d.base) (rep_to d q hq)

/-- Infinity fails. At a finite point, use the least nonnegative x before
reducing it modulo the scalar order. -/
def matchesX (r : Nat) : (curve d.c).Point → Prop
  | .zero => False
  | .some x _ _ => r = x.val % d.c.n

private theorem finite_iff (r : Nat) (a : (curve d.c).Point) :
    (∃ u v, fromMathlib d.c a = .affine u v ∧ r = u % d.c.n) ↔ matchesX d r a := by
  cases a <;> simp [fromMathlib, matchesX]

/-- The public key must be a finite point with canonical coordinates.
Both scalars range over the entire nonzero interval. -/
def GroupEquation (digest : Bytes) (x y r s : Nat) : Prop :=
  x < d.c.p ∧ y < d.c.p ∧ 0 < r ∧ r < d.c.n ∧ 0 < s ∧ s < d.c.n ∧
  ∃ h : (curve d.c).Nonsingular x y,
    let w := ((s : ZMod d.c.n)⁻¹).val
    matchesX d r ((digestScalar d.c.n digest * w % d.c.n) • toMathlib d.c d.c.G d.base +
      (r * w % d.c.n) • (.some x y h : (curve d.c).Point))

theorem equation_iff (digest : Bytes) (x y r s : Nat) :
    Equation d.c digest x y r s ↔ GroupEquation d digest x y r s := by
  have key : d.c.validPublicKey (.affine x y) = true ↔
      x < d.c.p ∧ y < d.c.p ∧ y ^ 2 % d.c.p = (x ^ 3 + d.c.a * x + d.c.b) % d.c.p := by
    simp [Curve.validPublicKey, and_assoc]
  constructor
  · rintro ⟨hx, hy, eq, hr, lr, hs, ls, w, u, v, lt, prod, out, rx⟩
    have valid := key.mpr ⟨hx, hy, eq⟩
    have inv := inverse_iff.mpr ⟨hs, ls, lt, prod⟩
    rw [inverse_eq_zmod hs ls] at inv
    cases Option.some.inj inv
    rw [combination_eq d _ _ (.affine x y) valid] at out
    exact ⟨hx, hy, hr, lr, hs, ls, ((Short.validPublicKey_iff d.c x y).mp valid).2.2,
      (finite_iff d r _).mp ⟨u, v, out, rx⟩⟩
  · rintro ⟨hx, hy, hr, lr, hs, ls, smooth, result⟩
    have valid := (Short.validPublicKey_iff d.c x y).mpr ⟨hx, hy, smooth⟩
    obtain ⟨_, _, lt, prod⟩ := inverse_some (inverse_eq_zmod hs ls)
    obtain ⟨u, v, out, rx⟩ := (finite_iff d r _).mpr result
    refine ⟨hx, hy, (key.mp valid).2.2, hr, lr, hs, ls, _, u, v, lt, prod, ?_, rx⟩
    rw [combination_eq d _ _ (.affine x y) valid]
    exact out

end CurveProof

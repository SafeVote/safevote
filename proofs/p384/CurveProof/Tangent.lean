module

public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.Ring

/-! Projective doubling after mapping the integer coordinates of
`SafeVote.Sig.Ecdsa.Curve.double` into the field of residues. -/

@[expose] public section

namespace CurveProof

variable {F : Type*} [Field F]

/-- The field operations in the order used by `Curve.double` and its
    `doubledCoordinates` helper. Coordinates represent `(X/Z,Y/Z)`. -/
def doubleCoordinates (a X Y Z : F) : F × F × F :=
  let w := 3 * X ^ 2 + a * Z ^ 2
  let s := Y * Z
  let B := X * Y * s
  let h := w ^ 2 - 8 * B
  (2 * h * s, w * (4 * B - h) - 8 * Y ^ 2 * s ^ 2, 8 * s ^ 3)

def tangentSlope (a x y : F) : F := (3 * x ^ 2 + a) / (2 * y)

/-- When the tangent is finite, the runtime's three field coordinates represent
    the usual affine doubling formulas with a nonzero projective denominator. -/
theorem doubleCoordinates_tangent (a X Y Z x y : F) (hX : X = x * Z) (hY : Y = y * Z)
    (hZ : Z ≠ 0) (finite : 2 * y ≠ 0) :
    let r := doubleCoordinates a X Y Z
    let slope := tangentSlope a x y
    let x₃ := slope ^ 2 - 2 * x
    let y₃ := slope * (x - x₃) - y
    r.1 = x₃ * r.2.2 ∧ r.2.1 = y₃ * r.2.2 ∧ r.2.2 ≠ 0 := by
  subst X
  subst Y
  have hw : 3 * (x * Z) ^ 2 + a * Z ^ 2 = tangentSlope a x y * (2 * y) * Z ^ 2 := by
    rw [tangentSlope, div_mul_cancel₀ _ finite]
    ring
  dsimp only [doubleCoordinates]
  rw [hw]
  refine ⟨by ring, by ring, ?_⟩
  have hz₃ : 8 * (y * Z * Z) ^ 3 = (2 * y * Z ^ 2) ^ 3 := by ring
  rw [hz₃]
  exact pow_ne_zero _ (mul_ne_zero finite (pow_ne_zero _ hZ))

/-- A vertical tangent yields a zero projective denominator. -/
theorem doubleCoordinates_vertical (a X Y Z y : F) (hY : Y = y * Z) (vertical : 2 * y = 0) :
    (doubleCoordinates a X Y Z).2.2 = 0 := by
  subst Y
  change 8 * (y * Z * Z) ^ 3 = 0
  calc
    _ = (2 * y * Z ^ 2) ^ 3 := by ring
    _ = 0 := by simp [vertical]

end CurveProof

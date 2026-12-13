module

public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.Ring

@[expose] public section

namespace CurveProof

/-- Over a field, the distinct-x branch of `Curve.add` returns homogeneous
coordinates for the affine secant sum. The intermediate products follow the
runtime expression after casting modular reductions into the field. -/
theorem secant_coordinates {F : Type*} [Field F]
    {x₁ y₁ x₂ y₂ X₁ Y₁ Z₁ X₂ Y₂ Z₂ : F}
    (hX₁ : X₁ = x₁ * Z₁) (hY₁ : Y₁ = y₁ * Z₁)
    (hX₂ : X₂ = x₂ * Z₂) (hY₂ : Y₂ = y₂ * Z₂)
    (hZ₁ : Z₁ ≠ 0) (hZ₂ : Z₂ ≠ 0) (hx : x₁ ≠ x₂) :
    let u := Y₂ * Z₁ - Y₁ * Z₂
    let v := X₂ * Z₁ - X₁ * Z₂
    let w := Z₁ * Z₂
    let xz := X₁ * Z₂
    let v₂ := v ^ 2
    let v₃ := v₂ * v
    let a := u ^ 2 * w - v₂ * (xz + X₂ * Z₁)
    let X₃ := v * a
    let Y₃ := u * (v₂ * xz - a) - v₃ * (Y₁ * Z₂)
    let Z₃ := v₃ * w
    let slope := (y₂ - y₁) / (x₂ - x₁)
    let x₃ := slope ^ 2 - x₁ - x₂
    let y₃ := slope * (x₁ - x₃) - y₁
    v ≠ 0 ∧ Z₃ ≠ 0 ∧ X₃ = x₃ * Z₃ ∧ Y₃ = y₃ * Z₃ := by
  subst X₁; subst Y₁; subst X₂; subst Y₂
  dsimp only
  have hd : x₂ - x₁ ≠ 0 := sub_ne_zero.mpr hx.symm
  have hw := mul_ne_zero hZ₁ hZ₂
  have hv : x₂ * Z₂ * Z₁ - x₁ * Z₁ * Z₂ ≠ 0 := by
    rw [show x₂ * Z₂ * Z₁ - x₁ * Z₁ * Z₂ = (x₂ - x₁) * (Z₁ * Z₂) by ring]
    exact mul_ne_zero hd hw
  refine ⟨hv, mul_ne_zero (mul_ne_zero (pow_ne_zero 2 hv) hv) hw, ?_, ?_⟩
  · field_simp [hd]
    ring
  · field_simp [hd]
    ring

end CurveProof

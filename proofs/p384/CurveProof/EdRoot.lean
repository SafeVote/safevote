import CurveProof.EdNonSquare

namespace CurveProof.Ed
open SafeVote.Sig.Ed25519 (p d)

private theorem root_fourth (x v : F) (hv : v ≠ 0) :
    let u := v * x^2
    let r := u * v^3 * (u * v^7)^((p-5)/8)
    r^4 = x^4 := by
  dsimp only
  by_cases hx : x = 0
  · simp [hx]
  let t := x * v^4
  let k := (p-5)/8
  have ht : t ≠ 0 := mul_ne_zero hx (pow_ne_zero _ hv)
  have e : 4 + 8*k = p - 1 := by decide +kernel
  have form : v*x^2*v^3 = x*t := by dsimp [t]; ring
  have square : v*x^2*v^7 = t^2 := by dsimp [t]; ring
  rw [form, square]
  change (x*t*(t^2)^k)^4 = x^4
  calc
    _ = x^4 * t^(4 + 8*k) := by
      rw [pow_add, show 8*k = 2*k*4 by omega, pow_mul t (2*k) 4, pow_mul t 2 k]
      ring
    _ = _ := by rw [e, ZMod.pow_card_sub_one_eq_one ht, mul_one]

private theorem candidate {x y : Nat} (h : On (x : F) (y : F)) :
    let u := (y*y+p-1)%p
    let v := (d*y*y+1)%p
    let r := u*v^3 * Nat.powMod (u*v^7) ((p-5)/8) p % p
    (u : F) = (v : F)*(x : F)^2 ∧ (r : F)^4 = (x : F)^4 := by
  let u := (y*y+p-1)%p
  let v := (d*y*y+1)%p
  let r := u*v^3 * Nat.powMod (u*v^7) ((p-5)/8) p % p
  have pp : 0 < p := by decide
  have ucast : (u : F) = (y : F)^2 - 1 := by
    simp only [u, ZMod.natCast_mod, Nat.cast_sub (show 1 ≤ y*y+p by omega),
      Nat.cast_add, Nat.cast_mul, ZMod.natCast_self, Nat.cast_one, add_zero, pow_two]
  have vcast : (v : F) = 1 + D*(y : F)^2 := by
    simp only [v, ZMod.natCast_mod, Nat.cast_add, Nat.cast_one, Nat.cast_mul, D]
    ring
  have hu : (u : F) = (v : F)*(x : F)^2 := by
    rw [ucast, vcast]
    unfold On at h
    linear_combination h
  have hr : (r : F) = (u : F)*(v : F)^3*((u : F)*(v : F)^7)^((p-5)/8) := by
    simp only [r, Nat.powMod_def, ZMod.natCast_mod, Nat.cast_mul, Nat.cast_pow]
  refine ⟨hu, ?_⟩
  show (r : F)^4 = (x : F)^4
  rw [hr, hu]
  exact root_fourth _ _ (vcast ▸ decode_nonzero _)

/-- For an Edwards point the root candidate in the shipped decoder reaches
one of the two RFC 8032 branches, including when the x-coordinate is zero. -/
theorem root_choice {x y : Nat} (_hy : y < p) (h : On (x : F) (y : F)) :
    let u := (y*y+p-1)%p
    let v := (d*y*y+1)%p
    let r := u*v^3 * Nat.powMod (u*v^7) ((p-5)/8) p % p
    v*r*r%p = u ∨ v*r*r%p = (p-u)%p := by
  let u := (y*y+p-1)%p
  let v := (d*y*y+1)%p
  let r := u*v^3 * Nat.powMod (u*v^7) ((p-5)/8) p % p
  change v*r*r%p = u ∨ v*r*r%p = (p-u)%p
  have pp : 0 < p := by decide
  have um : u < p := Nat.mod_lt _ pp
  obtain ⟨hu, fourth⟩ : (u : F) = (v : F)*(x : F)^2 ∧ (r : F)^4 = (x : F)^4 := candidate h
  have pairs : ((v*r*r : Nat) : F)^2 = (u : F)^2 := by
    simp only [Nat.cast_mul]
    rw [hu]
    calc
      _ = (v : F)^2 * (r : F)^4 := by ring
      _ = _ := by rw [fourth]; ring
  rcases sq_eq_sq_iff_eq_or_eq_neg.mp pairs with pos | neg
  · left
    simpa only [Nat.mod_eq_of_lt um] using (ZMod.natCast_eq_natCast_iff' _ _ _).mp pos
  · right
    apply (ZMod.natCast_eq_natCast_iff' _ _ _).mp
    rw [Nat.cast_sub (Nat.le_of_lt um), ZMod.natCast_self, zero_sub]
    exact neg

/-- On a point with nonzero canonical x, neither root offered by the decoder can
trigger the rejection of a zero root with its sign bit set. -/
theorem root_nonzero {x y : Nat} (_hy : y < p) (hx : x < p) (h : On (x : F) (y : F))
    (hn : x ≠ 0) :
    let u := (y*y+p-1)%p
    let v := (d*y*y+1)%p
    let r := u*v^3 * Nat.powMod (u*v^7) ((p-5)/8) p % p
    r ≠ 0 ∧ (r * Nat.powMod 2 ((p-1)/4) p % p) ≠ 0 := by
  let u := (y*y+p-1)%p
  let v := (d*y*y+1)%p
  let r := u*v^3 * Nat.powMod (u*v^7) ((p-5)/8) p % p
  change r ≠ 0 ∧ (r * Nat.powMod 2 ((p-1)/4) p % p) ≠ 0
  have nx : (x : F) ≠ 0 := by
    intro zero
    have eq := congrArg ZMod.val zero
    exact hn (by simpa [ZMod.val_natCast_of_lt hx] using eq)
  have fourth : (r : F)^4 = (x : F)^4 := (candidate h).2
  have nr : (r : F) ≠ 0 := by
    intro zero
    rw [zero, zero_pow (by decide)] at fourth
    exact pow_ne_zero 4 nx fourth.symm
  have nc : ((Nat.powMod 2 ((p-1)/4) p : Nat) : F) ≠ 0 := by
    intro zero
    have one := correction_square
    rw [zero, zero_pow (by decide)] at one
    exact neg_ne_zero.mpr (one_ne_zero : (1 : F) ≠ 0) one.symm
  constructor
  · intro zero
    exact nr (by simp [zero])
  · intro zero
    have eq := congrArg (fun n : Nat => (n : F)) zero
    exact mul_ne_zero nr nc (by simpa only [ZMod.natCast_mod, Nat.cast_mul, Nat.cast_zero] using eq)

end CurveProof.Ed

import SafeVote.Sig.EdDispatch

/-! The curve equation for both successful root choices in RFC 8032 §5.1.3. -/
namespace SafeVote.Sig.Ed25519

set_option maxRecDepth 4096

private abbrev red (x : Int) : Int := x % (p : Int)

private theorem mul_congr {a b c e : Int} (ab : red a = red b) (ce : red c = red e) :
    red (a*c) = red (b*e) := by
  unfold red at *
  rw [Int.mul_emod a c, Int.mul_emod b e, ab, ce]

private theorem sub_congr {a b c e : Int} (ab : red a = red b) (ce : red c = red e) :
    red (a-c) = red (b-e) := by
  unfold red at *
  rw [Int.sub_emod a c, Int.sub_emod b e, ab, ce]

private theorem drop_mod (x : Int) : red (red x) = red x := Int.emod_emod _ _

private abbrev correction := Nat.powMod 2 ((p-1)/4) p

private theorem correction_square : red ((correction : Int) * correction) = red (-1) := by
  decide

private theorem corrected {v x u : Nat} (hu : u ≤ p)
    (checked : v*x*x % p = (p-u)%p) :
    red ((v : Int) * ((x*correction % p : Nat) : Int) * ((x*correction % p : Nat) : Int)) =
      red (u : Int) := by
  have h := congrArg (fun n : Nat => (n : Int)) checked
  simp only [Int.natCast_emod, Int.natCast_mul, Int.natCast_sub hu] at h
  have neg : red ((v : Int)*x*x) = red (-(u : Int)) := by
    rw [show (p : Int) - u = -((u : Int)) + p by omega, Int.add_emod_right] at h
    exact h
  have prod := mul_congr neg correction_square
  simp only [Int.natCast_emod, Int.natCast_mul]
  calc
    red ((v : Int) * red (x*correction) * red (x*correction)) =
        red ((v : Int) * (x*correction) * (x*correction)) :=
      mul_congr (mul_congr rfl (drop_mod _)) (drop_mod _)
    _ = red (((v : Int)*x*x) * ((correction : Int)*correction)) := by congr 1; ac_rfl
    _ = red (-(u : Int) * -1) := prod
    _ = _ := by simp

private def finish (x y sign : Nat) : Option Point := do
  guard !(x == 0 && sign == 1)
  let a := if x % 2 != sign then p-x else x
  return ⟨a,y,1,a*y % p⟩

private theorem signed_root {v x u sign : Nat} (hx : x ≤ p)
    (root : red ((v : Int)*x*x) = red (u : Int)) :
    let a := if x % 2 != sign then p-x else x
    red ((v : Int)*a*a) = red (u : Int) := by
  dsimp only
  split
  · rw [Int.natCast_sub hx]
    have h : red ((p : Int)-x) = red (-(x : Int)) := by
      rw [show (p : Int)-x = -(x : Int) + p by omega]
      exact Int.add_emod_right _ _
    calc
      _ = red ((v : Int)*(-x)*(-x)) := mul_congr (mul_congr rfl h) h
      _ = red ((v : Int)*x*x) := by congr 1; grind only
      _ = _ := root
  · exact root

private theorem affine_curve (x y : Nat)
    (root : red (((d : Int)*y*y+1)*x*x) = red ((y : Int)*y-1)) :
    onCurve ⟨x,y,1,x*y%p⟩ = true := by
  let t : Int := ((x*y%p : Nat) : Int)
  have ht : red t = red ((x : Int)*y) := by
    simpa only [t, Int.natCast_emod, Int.natCast_mul] using drop_mod ((x : Int)*y)
  have eq : red ((y : Int)*y-x*x-1) = red ((d : Int)*t*t) := by
    calc
      _ = red (((y : Int)*y-1) - x*x) := by congr 1; omega
      _ = red ((((d : Int)*y*y+1)*x*x) - x*x) := sub_congr root.symm rfl
      _ = red ((d : Int)*((x : Int)*y)*((x : Int)*y)) := by congr 1; grind only
      _ = _ := mul_congr (mul_congr rfl ht.symm) ht.symm
  have first := Int.emod_eq_emod_iff_emod_sub_eq_zero.mp eq
  have second := Int.emod_eq_emod_iff_emod_sub_eq_zero.mp ht.symm
  change ((red ((y : Int)*y-x*x-1*1-d*t*t) == 0) &&
    (red ((x : Int)*y-1*t) == 0) && (red 1 != 0)) = true
  simp only [Int.mul_one, Int.one_mul, first, second]
  decide

private theorem finish_curve {r y sign : Nat} {point : Point} (hr : r ≤ p)
    (root : red ((((d*y*y+1)%p : Nat) : Int)*r*r) = red (((y*y+p-1)%p : Nat) : Int))
    (ok : finish r y sign = some point) : onCurve point = true := by
  by_cases legal : (!(r == 0 && sign == 1)) = true
  · simp only [finish, guard, legal, ↓reduceIte] at ok
    cases ok
    let a := if r % 2 != sign then p-r else r
    have selected : red ((((d*y*y+1)%p : Nat) : Int)*a*a) =
        red (((y*y+p-1)%p : Nat) : Int) :=
      signed_root (v := (d*y*y+1)%p) (u := (y*y+p-1)%p) (sign := sign) hr root
    apply affine_curve a y
    have pos : 0 < p := by decide
    have enough : 1 ≤ y*y+p := by omega
    simp only [Int.natCast_emod, Int.natCast_sub enough, Int.natCast_add,
      Int.natCast_mul, Int.natCast_one] at selected
    calc
      _ = red (red ((d : Int)*y*y+1)*a*a) :=
        mul_congr (mul_congr (drop_mod _).symm rfl) rfl
      _ = _ := selected
      _ = red ((y : Int)*y+p-1) := drop_mod _
      _ = red ((y : Int)*y-1) := by
        rw [show (y : Int)*y+p-1 = (y : Int)*y-1+p by omega]
        exact Int.add_emod_right _ _
  · simp only [finish, guard, legal] at ok
    cases ok

private def pickRoot (size y sign x z : Nat) (first second : Bool) : Option Point := do
  guard (size == 32)
  guard (y < p)
  let r ← if first then some x else if second then some z else none
  finish r y sign

private theorem chosen {size y sign x z : Nat} {a b : Bool} {point : Point}
    (ok : pickRoot size y sign x z a b = some point) :
    (a = true ∧ finish x y sign = some point) ∨
    (b = true ∧ finish z y sign = some point) := by
  simp only [pickRoot, Option.bind_eq_bind, Option.bind_eq_some_iff] at ok
  obtain ⟨_, _, _, _, done⟩ := ok
  cases a <;> cases b <;> simp_all

private theorem curve_from_pick {size y sign x : Nat} {point : Point} (hx : x < p)
    (ok : let u := (y*y+p-1)%p
          let v := (d*y*y+1)%p
          pickRoot size y sign x (x*correction%p) (v*x*x%p == u)
            (v*x*x%p == (p-u)%p) = some point) :
    onCurve point = true := by
  let u := (y*y+p-1)%p
  let v := (d*y*y+1)%p
  have hp : 0 < p := by decide
  have hu : u < p := Nat.mod_lt _ hp
  have branch := chosen (a := v*x*x%p == u) (b := v*x*x%p == (p-u)%p)
    (size := size) (y := y) (sign := sign) (x := x) (z := x*correction%p) ok
  rcases branch with ⟨direct,finished⟩ | ⟨other,finished⟩
  · have h := congrArg (fun n : Nat => (n : Int)) (beq_iff_eq.mp direct)
    simp only [Int.natCast_emod, Int.natCast_mul] at h
    have hred : red (u : Int) = (u : Int) := by
      unfold red
      rw [← Int.natCast_emod, Nat.mod_eq_of_lt hu]
    exact finish_curve (r := x) (y := y) (Nat.le_of_lt hx) (h.trans hred.symm) finished
  · exact finish_curve (r := x*correction%p) (y := y) (Nat.le_of_lt (Nat.mod_lt _ hp))
      (corrected (u := u) (v := v) (x := x) (Nat.le_of_lt hu) (beq_iff_eq.mp other)) finished

/-- Every value returned by the actual byte decoder satisfies the curve equation,
    the extended coordinate relation and the nonzero-Z check. -/
theorem decode_onCurve {raw : Bytes} {point : Point} (ok : decode raw = some point) :
    onCurve point = true := by
  let y := toInt raw % 2^255
  let u := (y*y+p-1)%p
  let v := (d*y*y+1)%p
  let x := u*v^3 * Nat.powMod (u*v^7) ((p-5)/8) p % p
  exact curve_from_pick (size := raw.size) (y := y) (sign := toInt raw >>> 255) (x := x) (Nat.mod_lt _ (by decide : 0 < p)) ok

/-- The curve check and the canonical field bounds, encoded y and sign bit
    refer to the same point produced by the public byte decoder. -/
theorem decode_curve_fields {raw : Bytes} {point : Point} (ok : decode raw = some point) :
    onCurve point = true ∧ raw.size = 32 ∧ point.Y.toNat < p ∧ point.X.toNat < p ∧
    point.Y.toNat = littleEndian raw.data.toList % 2^255 ∧
    point.X.toNat % 2 = littleEndian raw.data.toList / 2^255 :=
  ⟨decode_onCurve ok, decode_fields ok⟩

end SafeVote.Sig.Ed25519

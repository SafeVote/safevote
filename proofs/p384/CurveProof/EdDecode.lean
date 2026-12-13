import CurveProof.EdRoot
import CurveProof.EdUnique
import CurveProof.EdLift
import SafeVote.Sig.EdCurveDecode

/-! The RFC 8032 §5.1.3 byte encoding selects an affine Ed25519 point
by its canonical y-coordinate and the parity of its canonical x-coordinate. -/
namespace CurveProof.Ed
open SafeVote.Sig.Ed25519

def Encodes (raw : Bytes) (x y : F) : Prop :=
  raw.size = 32 ∧ y.val = littleEndian raw.data.toList % 2^255 ∧
    x.val % 2 = littleEndian raw.data.toList / 2^255

private def finish (candidate y sign : Nat) : Option Point := do
  guard !(candidate == 0 && sign == 1)
  let a := if candidate % 2 != sign then p - candidate else candidate
  return ⟨a, y, 1, a*y % p⟩

private def pick (raw : Bytes) (y sign r z : Nat) (first second : Bool) : Option Point := do
  guard (raw.size == 32)
  guard (y < p)
  let a ← if first then some r else if second then some z else none
  finish a y sign

private abbrev uOf (y : Nat) := (y*y+p-1)%p
private abbrev vOf (y : Nat) := (d*y*y+1)%p
private abbrev rOf (y : Nat) :=
  uOf y * vOf y ^ 3 * Nat.powMod (uOf y * vOf y ^ 7) ((p-5)/8) p % p
private abbrev zOf (y : Nat) := rOf y * Nat.powMod 2 ((p-1)/4) p % p

private theorem decode_pick (raw : Bytes) :
    let y := toInt raw % 2^255
    decode raw = pick raw y (toInt raw >>> 255) (rOf y) (zOf y)
      (vOf y*rOf y*rOf y%p == uOf y) (vOf y*rOf y*rOf y%p == (p-uOf y)%p) := rfl

private theorem finish_shape {r y sign : Nat} {a : Point} (h : finish r y sign = some a) :
    ∃ m n : Nat, a = ⟨m,n,1,m*n%p⟩ := by
  by_cases legal : (!(r == 0 && sign == 1)) = true
  · simp only [finish,guard,legal,↓reduceIte] at h
    cases h
    exact ⟨_,_,rfl⟩
  · simp only [finish,guard,legal] at h
    cases h

private theorem pick_shape {raw : Bytes} {y sign r z : Nat} {f s : Bool} {a : Point}
    (h : pick raw y sign r z f s = some a) : ∃ m n : Nat, a = ⟨m,n,1,m*n%p⟩ := by
  simp only [pick, Option.bind_eq_bind, Option.bind_eq_some_iff] at h
  obtain ⟨_, _, _, _, last⟩ := h
  cases f <;> cases s <;> simp at last
  all_goals exact finish_shape last

theorem decode_sound {raw : Bytes} {a : Point} (h : decode raw = some a) :
    ∃ x y : F, On x y ∧ Encodes raw x y ∧ a = lift x y := by
  obtain ⟨curve, size, ylt, xlt, yenc, xenc⟩ := decode_curve_fields h
  rw [decode_pick] at h
  obtain ⟨m,n,rfl⟩ := pick_shape h
  change n < p at ylt
  change m < p at xlt
  have mx : (m : F).val = m := ZMod.val_natCast_of_lt xlt
  have ny : (n : F).val = n := ZMod.val_natCast_of_lt ylt
  have same : (⟨m,n,1,m*n%p⟩ : Point) = lift (m : F) (n : F) := by
    simp only [lift,mx,ny,Int.natCast_emod,Int.natCast_mul]
  refine ⟨m,n, on_lift (same ▸ curve), ⟨size,?_,?_⟩, same⟩
  · rw [ny]; exact yenc
  · rw [mx]; exact xenc

private theorem pick_exists {raw : Bytes} {y sign r z : Nat} {f s : Bool}
    (size : raw.size = 32) (bound : y < p) (branch : f = true ∨ s = true)
    (legal : sign = 1 → r ≠ 0 ∧ z ≠ 0) :
    ∃ a, pick raw y sign r z f s = some a := by
  have finish_ok (c : Nat) (hz : sign = 1 → c ≠ 0) : ∃ a, finish c y sign = some a := by
    have safe : (!(c == 0 && sign == 1)) = true := by
      by_cases signed : sign = 1
      · simp [hz signed]
      · simp [signed]
    simp only [finish,guard,safe,↓reduceIte]
    exact ⟨_,rfl⟩
  cases f <;> cases s <;> simp_all only [Bool.false_eq_true, or_self,
    or_true, true_or, pick, beq_self_eq_true, guard, ↓reduceIte,
    Option.bind_eq_bind, Option.bind_some, pure]
  all_goals first | exact finish_ok r fun eq => (legal eq).1 | exact finish_ok z fun eq => (legal eq).2

theorem decode_complete {raw : Bytes} {x y : F} (h : On x y) (e : Encodes raw x y) :
    decode raw = some (lift x y) := by
  obtain ⟨size,ye,xe⟩ := e
  rw [← toInt_eq_littleEndian] at ye xe
  have converted : On (x.val : F) (y.val : F) := by simpa only [ZMod.natCast_zmod_val] using h
  have branch := root_choice (x := x.val) (y := y.val) y.val_lt converted
  have legal (sgn : toInt raw >>> 255 = 1) : rOf y.val ≠ 0 ∧ zOf y.val ≠ 0 := by
    rw [Nat.shiftRight_eq_div_pow] at sgn
    have xn : x.val ≠ 0 := by omega
    exact root_nonzero y.val_lt x.val_lt converted xn
  have picked : ∃ a, decode raw = some a := by
    rw [decode_pick, ← ye]
    apply pick_exists size y.val_lt _ legal
    simpa only [beq_iff_eq] using branch
  obtain ⟨a,ok⟩ := picked
  obtain ⟨u,v,curve,⟨_,vy,ux⟩,hl⟩ := decode_sound ok
  rw [← toInt_eq_littleEndian] at vy ux
  have yy : v = y := ZMod.val_injective p (vy.trans ye.symm)
  subst v
  have xx := same_x curve h (ux.trans xe.symm)
  simpa only [hl,xx] using ok

end CurveProof.Ed

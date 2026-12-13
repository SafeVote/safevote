import SafeVote.Sig.Sha512State
import SafeVote.Sig.Sha512Constants

/-! One FIPS 180-4 §6.4.2 round on 64-bit vectors. The round takes the
constant and message-schedule word separately, as in the standard. -/

namespace SafeVote.Sig.Sha512Spec

/-- Equations (4.8)–(4.11) and the simultaneous update of the eight working words. -/
def step (v : State) (k w : BitVec 64) : State :=
  let ch := (v.e &&& v.f) ^^^ (~~~v.e &&& v.g)
  let maj := (v.a &&& v.b) ^^^ (v.a &&& v.c) ^^^ (v.b &&& v.c)
  let sum0 := v.a.rotateRight 28 ^^^ v.a.rotateRight 34 ^^^ v.a.rotateRight 39
  let sum1 := v.e.rotateRight 14 ^^^ v.e.rotateRight 18 ^^^ v.e.rotateRight 41
  let t1 := v.h + sum1 + ch + k + w
  let t2 := sum0 + maj
  ⟨t1 + t2, v.a, v.b, v.c, v.d + t1, v.e, v.f, v.g⟩

/-- One iteration of the working-variable loop in `Sha512.hash`. -/
def machineStep (v : Sha512.Words) (t : Nat) (w : UInt64) : Sha512.Words :=
  let t1 := v.h + Sha512.«Σ1» v.e + Sha512.Ch v.e v.f v.g + Sha512.K[t]! + w
  let t2 := Sha512.«Σ0» v.a + Sha512.Maj v.a v.b v.c
  ⟨t1 + t2, v.a, v.b, v.c, v.d + t1, v.e, v.f, v.g⟩

theorem step_eq (v : Sha512.Words) (t : Nat) (ht : t < 80) (w : UInt64) :
    view (machineStep v t w) = step (view v) (roundK t) w.toBitVec := by
  rw [← roundK_eq t ht]
  rfl

end SafeVote.Sig.Sha512Spec

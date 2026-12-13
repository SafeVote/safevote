import SafeVote.Sig.Sha512Word
import SafeVote.Sig.Sha512State

/-! The SHA-512 message schedule from FIPS 180-4 §6.4.2, step 1.
The specification names previous words by their indices in the recurrence. -/
namespace SafeVote.Sig.Sha512Spec

private def smallSigma0 (x : BitVec 64) := x.rotateRight 1 ^^^ x.rotateRight 8 ^^^ (x >>> 7)
private def smallSigma1 (x : BitVec 64) := x.rotateRight 19 ^^^ x.rotateRight 61 ^^^ (x >>> 6)

/-- Word t of the schedule of the i-th 128-byte block, counting both from zero. -/
def schedule (P : ByteArray) (i t : Nat) : BitVec 64 :=
  if t < 16 then readWord P (128*i + 8*t)
  else smallSigma1 (schedule P i (t-2)) + schedule P i (t-7) +
    smallSigma0 (schedule P i (t-15)) + schedule P i (t-16)
termination_by t
decreasing_by all_goals omega

private theorem sigma0_eq (x : UInt64) : (Sha512.σ0 x).toBitVec = smallSigma0 x.toBitVec := by rfl
private theorem sigma1_eq (x : UInt64) : (Sha512.σ1 x).toBitVec = smallSigma1 x.toBitVec := by rfl

private def Prefix (spec : Nat → BitVec 64) (n : Nat) (words : Array UInt64) : Prop :=
  words.size = n ∧ ∀ t < n, words[t]!.toBitVec = spec t

private theorem push_prefix {spec : Nat → BitVec 64} {n : Nat} {words : Array UInt64}
    (inv : Prefix spec n words) (x : UInt64) (hx : x.toBitVec = spec n) :
    Prefix spec (n+1) (words.push x) := by
  obtain ⟨size, prev⟩ := inv
  refine ⟨by simp [size], ?_⟩
  intro t ht
  by_cases h : t < words.size
  · rw [getElem!_pos _ _ (by simp; omega), Array.getElem_push_lt h, ← getElem!_pos words t h]
    exact prev t (by omega)
  · have last : t = words.size := by omega
    subst t
    rw [getElem!_pos _ _ (by simp), Array.getElem_push_eq, size]
    exact hx

/-- Appending the next correct word preserves the whole schedule prefix. -/
private theorem build_prefix (spec : Nat → BitVec 64) (next : Nat → Array UInt64 → UInt64)
    (n len : Nat) (words : Array UInt64) (init : Prefix spec n words)
    (step : ∀ j, n ≤ j → j < n + len → ∀ acc, Prefix spec j acc →
      (next j acc).toBitVec = spec j) :
    Prefix spec (n + len) ((forIn (m := Id) (List.range' n len) words
      (fun j acc => pure (.yield (acc.push (next j acc))))).run) := by
  induction len generalizing n words with
  | zero => simpa using init
  | succ k ih =>
    rw [List.range'_succ, List.forIn_cons]
    change Prefix spec (n+(k+1)) ((forIn (m := Id) (List.range' (n+1) k) _ _).run)
    rw [show n+(k+1) = (n+1)+k by omega]
    exact ih _ _ (push_prefix init _ (step n (by omega) (by omega) words init))
      (fun j lo hi acc inv => step j (by omega) (by omega) acc inv)

/-- Each of the 80 array slots computed by the executable schedule is the
corresponding indexed FIPS word. The entire block must be present in P. -/
theorem schedule_eq (P : ByteArray) (i : Nat) (hi : i < P.size / 128) (t : Nat) (ht : t < 80) :
    ((machineSchedule P i)[t]!).toBitVec = schedule P i t := by
  let load := fun j (_ : Array UInt64) => Sha512.word P (128*i + 8*j)
  let extend := fun (j : Nat) (w : Array UInt64) =>
    Sha512.σ1 w[j-2]! + w[j-7]! + Sha512.σ0 w[j-15]! + w[j-16]!
  have first := build_prefix (schedule P i) load 0 16 (Array.emptyWithCapacity 80)
    ⟨rfl, by omega⟩ (by
      intro j _ hj _ _
      rw [schedule, ite_eq_left (by omega)]
      apply word_eq
      omega)
  have whole := build_prefix (schedule P i) extend 16 64 _ first (by
    intro j lo _ w inv
    rw [schedule, ite_eq_right (by omega)]
    simp only [extend, UInt64.toBitVec_add, sigma0_eq, sigma1_eq,
      inv.2 (j-2) (by omega), inv.2 (j-7) (by omega),
      inv.2 (j-15) (by omega), inv.2 (j-16) (by omega)])
  unfold machineSchedule
  simp only [Std.Legacy.Range.forIn_eq_forIn_range']
  exact whole.2 t ht

end SafeVote.Sig.Sha512Spec

import SafeVote.Sig.MlPolyLoop
import SafeVote.Sig.MlCoefficient

/-! FIPS 204 Algorithm 30 with the verifier's 298-draw resource limit.
Each successful draw contributes one coefficient in increasing stream order. -/
namespace SafeVote.Sig.MlSpec

private def accepted (M : ByteArray) (n : Nat) : List Nat :=
  ((List.range n).filterMap (draw M)).take 256

/-- Select the first 256 successes from the 298 independent, indexed SHAKE128 draws. -/
def sample (M : ByteArray) : Option MlDsa.Poly :=
  let xs := accepted M 298
  if xs.length = 256 then some xs.toArray else none

private theorem accepted_succ (M : ByteArray) (n : Nat) :
    accepted M (n+1) = if (accepted M n).length < 256
      then accepted M n ++ (draw M n).toList else accepted M n := by
  let xs := (List.range n).filterMap (draw M)
  have append : (List.range (n+1)).filterMap (draw M) = xs ++ (draw M n).toList := by
    simp only [List.range_succ, List.filterMap_append]
    cases h : draw M n <;> simp [xs, h]
  unfold accepted
  rw [append]
  change (xs ++ (draw M n).toList).take 256 =
    if (xs.take 256).length < 256 then xs.take 256 ++ (draw M n).toList else xs.take 256
  by_cases h : xs.length < 256
  · rw [List.take_of_length_le (Nat.le_of_lt h), ite_eq_left h, List.take_of_length_le]
    have : (draw M n).toList.length ≤ 1 := by cases draw M n <;> simp
    simp only [List.length_append]
    omega
  · have full : 256 ≤ xs.length := by omega
    simp [List.take_append_of_le_length full, List.length_take, Nat.min_eq_left full]

private def padded (xs : List Nat) : List Nat := xs ++ List.replicate (256 - xs.length) 0

private theorem fill (xs : List Nat) (h : xs.length < 256) (v : Nat) :
    (padded xs).set xs.length v = padded (xs ++ [v]) := by
  have next : 256 - xs.length = (256 - (xs.length + 1)) + 1 := by omega
  simp [padded, next, List.replicate_succ, List.set_append_right]

private def Matches (M : ByteArray) (i : Nat) (a : Acc) : Prop :=
  a.1 = (accepted M i).length ∧ a.2.2.toList = padded (accepted M i) ∧
    (a.1 < 256 → KeccakSpec.Cursor (KeccakSpec.absorb 168 M) 168 (3*i) a.2.1)

private theorem matches_step (M : ByteArray) (i : Nat) (a : Acc) (h : Matches M i a) :
    Matches M (i+1) (step a) := by
  obtain ⟨count, bytes, cursor⟩ := h
  by_cases active : a.1 < 256
  · have room : (accepted M i).length < 256 := count ▸ active
    obtain ⟨value, next⟩ := draw_eq M i a.2.1 (cursor active)
    cases found : draw M i with
    | none =>
      rw [found] at value
      simp only [Matches, accepted_succ, ite_eq_left room, found, Option.toList_none, List.append_nil,
        step, ite_eq_left active, value]
      exact ⟨count, bytes, fun _ => next⟩
    | some c =>
      rw [found] at value
      simp only [Matches, accepted_succ, ite_eq_left room, found, Option.toList_some, step, ite_eq_left active, value]
      refine ⟨by simp [count], ?_, fun _ => next⟩
      rw [Array.toList_set!, bytes, count, fill _ room]
  · have full : ¬ (accepted M i).length < 256 := count ▸ active
    simp only [Matches, accepted_succ, ite_eq_right full, step, ite_eq_right active]
    exact ⟨count, bytes, fun bad => (active bad).elim⟩

private theorem matches_run (M : ByteArray) (i : Nat) : Matches M i (run M i) := by
  induction i with
  | zero =>
    refine ⟨rfl, ?_, fun _ => MlShake.G_absorb M⟩
    exact Array.toList_replicate
  | succ i ih => exact matches_step M i _ ih

theorem sample_eq (M : ByteArray) : MlDsa.RejNTTPoly M = sample M := by
  obtain ⟨count, bytes, _⟩ := matches_run M 298
  rw [rej_loop, count]
  unfold sample
  split
  · rename_i full
    simp only [full, ite_true, Option.some.injEq]
    rw [← Array.toList_inj, List.toList_toArray, bytes, padded, full]
    simp
  · rename_i partialCount
    simp [partialCount]

end SafeVote.Sig.MlSpec

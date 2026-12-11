import SafeVote.Profile.ScalarSelect

/-! # Integer-suite simulation labels

Derive both scalar candidates for every public branch, including the honest
one. Substitute the honest pair with a mask at every position. The mark
does not select a derivation label or a list address. This makes no timing
claim about the compiled prover. -/

namespace SafeVote.Format2.SimulationScan
open Profile

abbrev Pair := Scalar256 × Scalar256

def selectPair (i mark : UInt64) (x y : Pair) : Pair :=
  (Scalar256.selectEq i mark x.1 y.1, Scalar256.selectEq i mark x.2 y.2)

theorem selectPair_eq (i mark : UInt64) (x y : Pair) :
    selectPair i mark x y = if i = mark then x else y := by
  simp only [selectPair, Scalar256.selectEq_eq]
  split <;> rfl

/-- One evaluation per public branch in ascending order. Budget for both
    scalar derivations even at the honest position. -/
def publicPairs {α : Type} (atBranch : UInt64 → α) (bound : Nat) : List α :=
  (List.range (bound + 1)).map fun i => atBranch i.toUInt64

/-- Reuse the same full list for the commitment and response passes.
    Neither pass skips or directly indexes the honest position. -/
def scan (pairs : List Pair) (mark : Nat) (honest : Pair) : List Pair :=
  pairs.zipIdx.map fun (pair, i) => selectPair i.toUInt64 mark.toUInt64 honest pair

theorem scan_eq (pairs : List Pair) (mark : Nat) (honest : Pair)
    (fits : pairs.length ≤ 2^64) (valid : mark < pairs.length) :
    scan pairs mark honest = pairs.take mark ++ honest :: pairs.drop (mark + 1) := by
  suffices scan pairs mark honest = pairs.set mark honest by
    rw [this, List.set_eq_take_append_cons_drop, ite_eq_left valid]
  apply List.ext_getElem
  · simp [scan]
  intro i _ hi
  rw [List.length_set] at hi
  simp only [scan, List.getElem_map, List.getElem_zipIdx, Nat.zero_add,
    selectPair_eq, List.getElem_set, ← UInt64.toNat_inj, UInt64.toNat_ofNat',
    Nat.mod_eq_of_lt (Nat.lt_of_lt_of_le hi fits),
    Nat.mod_eq_of_lt (Nat.lt_of_lt_of_le valid fits), eq_comm (a := i)]

/-- Specification only. The original prover expects the compact list
    obtained by removing the candidate at the honest branch. -/
noncomputable def simulated (pairs : List Pair) (mark : Nat) : List Pair :=
  pairs.take mark ++ pairs.drop (mark + 1)

theorem scan_sims (pairs : List Pair) (mark : Nat) (honest : Pair)
    (fits : pairs.length ≤ 2^64) (valid : mark < pairs.length) :
    scan pairs mark honest = (simulated pairs mark).take mark ++
      honest :: (simulated pairs mark).drop mark := by
  have len := List.length_take_of_le (Nat.le_of_lt valid)
  have left : (simulated pairs mark).take mark = pairs.take mark := by
    simpa only [simulated, len] using
      (List.take_left (l₁ := pairs.take mark) (l₂ := pairs.drop (mark + 1)))
  have right : (simulated pairs mark).drop mark = pairs.drop (mark + 1) := by
    simpa only [simulated, len] using
      (List.drop_left (l₁ := pairs.take mark) (l₂ := pairs.drop (mark + 1)))
  rw [left, right, scan_eq pairs mark honest fits valid]

/-- Removing the honest candidate gives the same nonce labels and order
    as the previous skip-index calculation, including either endpoint. -/
theorem simulated_eq (atBranch : UInt64 → Pair) (bound mark : Nat) (valid : mark ≤ bound) :
    simulated (publicPairs atBranch bound) mark = (List.range bound).map fun i =>
      atBranch (if i < mark then i else i + 1).toUInt64 := by
  have len : ((publicPairs atBranch bound).take mark).length = mark :=
    List.length_take_of_le (by simp [publicPairs]; omega)
  unfold simulated
  apply List.ext_getElem
  · rw [List.length_append, len]
    simp only [List.length_drop, publicPairs, List.length_map, List.length_range]
    omega
  intro i _ _
  by_cases h : i < mark
  · rw [List.getElem_append_left (by rw [len]; exact h), List.getElem_take]
    simp only [publicPairs, List.getElem_map, List.getElem_range, ite_eq_left h]
  · rw [List.getElem_append_right (by rw [len]; omega), List.getElem_drop]
    simp only [len]
    simp only [publicPairs, List.getElem_map, List.getElem_range, ite_eq_right h]
    congr 2
    omega

end SafeVote.Format2.SimulationScan

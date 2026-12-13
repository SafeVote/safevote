import SafeVote.Sig.MlDsa

/-! The sparse coefficient positions for one hint polynomial in FIPS 204
Algorithm 21 occupy a half-open interval. Accept strictly increasing positions
and mark their entries in the indicated polynomial. -/
namespace SafeVote.Sig.MlSpec
open MlDsa

abbrev HintState := Option (Option (Array Poly)) × Array Poly × Nat

private def mark (y : Bytes) (i : Nat) (h : Array Poly) (j : Nat) : Array Poly :=
  h.modify i (·.set! y[j]!.toNat 1)

private def ordered (y : Bytes) (first j : Nat) : Bool :=
  decide (j ≤ first ∨ y[j-1]! < y[j]!)

private def decodeRange (y : Bytes) (i first : Nat) (js : List Nat) (h : Array Poly) :
    Option (Array Poly) :=
  if js.all (ordered y first) then some (js.foldl (mark y i) h) else none

def hintRow (y : Bytes) (i first stop : Nat) (h : Array Poly) : Option (Array Poly) :=
  decodeRange y i first (List.range' first (stop-first)) h

private def iter (y : Bytes) (i first _ : Nat) (s : HintState) : Id (ForInStep HintState) :=
  let h := s.2.1
  let j := s.2.2
  let advance := fun (_ : Unit) => pure (.yield (none, mark y i h j, j+1))
  if j > first then
    if y[j-1]! ≥ y[j]! then pure (.done (some none, h, j))
    else advance ()
  else advance ()

def machineHintRow (y : Bytes) (i first stop : Nat) (h : Array Poly) : HintState :=
  (forIn [first:stop] (none,h,first) (iter y i first) : Id HintState).run

private def Agrees (out : HintState) (decoded : Option (Array Poly)) (stop : Nat) : Prop :=
  match out with
  | (some answer, _, _) => answer = none ∧ decoded = none
  | (none, h, cursor) => decoded = some h ∧ cursor = stop

private theorem range_eq (y : Bytes) (i first start len : Nat) (h : Array Poly) :
    let js := List.range' start len
    Agrees (forIn js (none,h,start) (iter y i first) : Id HintState).run
      (decodeRange y i first js h) (start+len) := by
  induction len generalizing start h with
  | zero => exact ⟨rfl,rfl⟩
  | succ len ih =>
    dsimp only
    rw [List.range'_succ, List.forIn_cons]
    by_cases later : start > first
    · by_cases bad : y[start-1]! ≥ y[start]!
      · have val : ordered y first start = false := by
          simp [ordered, Nat.not_le.mpr later, UInt8.not_lt.mpr bad]
        simp [iter, decodeRange, val, Agrees, later, bad]
      · have val : ordered y first start = true := by simp [ordered, UInt8.not_le.mp bad]
        simp only [decodeRange, List.all_cons, List.foldl_cons, val, Bool.true_and]
        simpa [iter, decodeRange, later, bad, Nat.add_assoc, Nat.add_comm len 1] using
          ih (start+1) (mark y i h start)
    · have val : ordered y first start = true := by simp [ordered, Nat.le_of_not_gt later]
      simp only [decodeRange, List.all_cons, List.foldl_cons, val, Bool.true_and]
      simpa [iter, decodeRange, later, Nat.add_assoc, Nat.add_comm len 1] using
        ih (start+1) (mark y i h start)

theorem hintRow_eq (y : Bytes) (i first stop : Nat) (h : Array Poly) (le : first ≤ stop) :
    match machineHintRow y i first stop h with
    | (some answer, _, _) => answer = none ∧ hintRow y i first stop h = none
    | (none, out, cursor) => hintRow y i first stop h = some out ∧ cursor = stop := by
  change Agrees (machineHintRow ..) (hintRow y i first stop h) stop
  unfold machineHintRow hintRow
  rw [Std.Legacy.Range.forIn_eq_forIn_range']
  simpa only [Std.Legacy.Range.size, Nat.add_one_sub_one, Nat.div_one, Nat.add_sub_of_le le] using
    range_eq y i first first (stop-first) h

/-- Every accepted noninitial byte index names a strictly larger position than
its predecessor in this row. Empty and singleton rows satisfy this condition. -/
theorem hintRow_accepts_iff (y : Bytes) (i first stop : Nat) (h : Array Poly) :
    (∃ out, hintRow y i first stop h = some out) ↔
      ∀ j, first < j → j < stop → y[j-1]! < y[j]! := by
  unfold hintRow decodeRange
  split
  next ok =>
    simp only [Option.some.injEq, exists_eq', true_iff]
    intro j lo hi
    have yes := List.all_eq_true.mp ok j (List.mem_range'_1.mpr ⟨by omega, by omega⟩)
    exact (of_decide_eq_true yes).resolve_left (by omega)
  next bad =>
    constructor
    · rintro ⟨_, contradiction⟩
      cases contradiction
    · intro ok
      exfalso
      apply bad
      apply List.all_eq_true.mpr
      intro j mem
      have bounds := List.mem_range'_1.mp mem
      apply decide_eq_true
      by_cases lo : first < j
      · exact Or.inr (ok j lo (by omega))
      · exact Or.inl (by omega)

end SafeVote.Sig.MlSpec

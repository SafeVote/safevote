import SafeVote.Sig.MlHintRow

/-! FIPS 204 Algorithm 21. Each row consumes the interval between two
successive cumulative byte counts. Any unused sparse positions must be zero. -/
namespace SafeVote.Sig.MlSpec
open MlDsa

private def zeroPadding (y : Bytes) (start stop : Nat) : Bool :=
  (List.range' start (stop - start)).all fun j => y[j]! == 0

private def hintRows (p : Params) (y : Bytes) : List Nat → Array Poly → Nat → Option (Array Poly)
  | [], h, start => if zeroPadding y start p.ω then some h else none
  | i :: rest, h, start => do
    let stop := y[p.ω + i]!.toNat
    guard (start ≤ stop && stop ≤ p.ω)
    let out ← hintRow y i start stop h
    hintRows p y rest out stop

/-- The end table partitions the sparse indices into rows. A successful
decode starts with k zero polynomials, each with 256 coefficients. -/
def hint (p : Params) (y : Bytes) : Option (Array Poly) :=
  hintRows p y (List.range p.k) (Array.replicate p.k (Array.replicate 256 0)) 0

private abbrev PadState := Option (Option (Array Poly)) × Unit

private def padStep (y : Bytes) (j : Nat) (_ : PadState) : Id (ForInStep PadState) :=
  if y[j]! != 0 then pure (.done (some none, ())) else pure (.yield (none, ()))

private theorem padLoop (y : Bytes) (js : List Nat) :
    (forIn (m := Id) js (none, ()) (padStep y)).1 =
      (if js.all (fun j => y[j]! == 0) then none else some none) := by
  induction js with
  | nil => rfl
  | cons j js ih =>
    by_cases zero : y[j]! = 0
    · simpa [List.forIn_cons, padStep, zero, pure, bind] using ih
    · simp [List.forIn_cons, padStep, zero, pure, bind]

private def finish (p : Params) (y : Bytes) (s : HintState) : Option (Array Poly) :=
  match s.1 with
  | some result => result
  | none =>
    if zeroPadding y s.2.2 p.ω then some s.2.1 else none

private def machineFinish (p : Params) (y : Bytes) (s : HintState) : Option (Array Poly) :=
  match s.1 with
  | some result => result
  | none =>
    match (forIn (m := Id) [s.2.2:p.ω] (none, ()) (padStep y)).1 with
    | some result => result
    | none => some s.2.1

private theorem finish_eq (p : Params) (y : Bytes) (s : HintState) :
    machineFinish p y s = finish p y s := by
  unfold machineFinish finish
  cases s.1 with
  | some => rfl
  | none =>
    simp only [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
      Nat.add_sub_cancel, Nat.div_one, padLoop, zeroPadding]
    by_cases ok : (List.range' s.2.2 (p.ω - s.2.2)).all (fun j => y[j]! == 0) = true <;> simp [ok]

private def outerStep (p : Params) (y : Bytes) (i : Nat) (s : HintState) : Id (ForInStep HintState) :=
  let start := s.2.2
  let stop := y[p.ω + i]!.toNat
  if stop < start || stop > p.ω then .done (some none, s.2)
  else
    let out := machineHintRow y i start stop s.2.1
    match out.1 with
    | some answer => .done (some answer, out.2)
    | none => .yield (none, out.2)

private theorem outerLoop (p : Params) (y : Bytes) (is : List Nat) (h : Array Poly) (start : Nat) :
    finish p y (forIn (m := Id) is (none, h, start) (outerStep p y)) =
      hintRows p y is h start := by
  induction is generalizing h start with
  | nil => rfl
  | cons i is ih =>
    let stop := y[p.ω + i]!.toNat
    have atEnd : y[p.ω + i]!.toNat = stop := rfl
    by_cases valid : start ≤ stop ∧ stop ≤ p.ω
    · have bound : (decide (stop < start) || decide (stop > p.ω)) = false := by
        simp only [Bool.or_eq_false_iff, decide_eq_false_iff_not]; omega
      have check := hintRow_eq y i start stop h valid.1
      generalize result : machineHintRow y i start stop h = state at check
      obtain ⟨status, out, cursor⟩ := state
      cases status with
      | some answer =>
        obtain ⟨rfl, refused⟩ := check
        simp [List.forIn_cons, outerStep, hintRows, atEnd,
          bound, valid.1, valid.2, result, refused, finish, guard, pure, bind]
      | none =>
        obtain ⟨accepted, rfl⟩ := check
        simpa [List.forIn_cons, outerStep, hintRows, atEnd, bound, valid.1, valid.2, result,
          accepted, guard, pure, bind]
          using ih out stop
    · have bound : (decide (stop < start) || decide (stop > p.ω)) = true := by
        simp only [Bool.or_eq_true, decide_eq_true_eq]; omega
      simp [List.forIn_cons, outerStep, hintRows, atEnd, bound, valid, finish, guard, pure, bind, failure]

theorem hint_eq (p : Params) (y : Bytes) : HintBitUnpack p y = hint p y := by
  let initial : HintState := (none, Array.replicate p.k (Array.replicate 256 0), 0)
  refine Eq.trans (b := machineFinish p y (forIn (m := Id) [:p.k] initial (outerStep p y))) ?_ ?_
  · rfl'
  · simp only [finish_eq, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one, ← List.range_eq_range']
    exact outerLoop p y _ _ _

/-- A valid end table is nondecreasing and never exceeds ω. Each sparse
interval is strictly ordered, and all unused positions are zero. -/
def ValidHintRows (p : Params) (y : Bytes) : List Nat → Nat → Prop
  | [], start => ∀ j, start ≤ j → j < p.ω → y[j]! = 0
  | i :: rest, start =>
    let stop := y[p.ω + i]!.toNat
    start ≤ stop ∧ stop ≤ p.ω ∧ (∀ j, start < j → j < stop → y[j-1]! < y[j]!) ∧
      ValidHintRows p y rest stop

private theorem padding_iff (y : Bytes) (start stop : Nat) :
    zeroPadding y start stop = true ↔ ∀ j, start ≤ j → j < stop → y[j]! = 0 := by
  simp only [zeroPadding, List.all_eq_true, beq_iff_eq, List.mem_range'_1]
  constructor
  · intro h j lo hi; exact h j ⟨lo, by omega⟩
  · intro h j mem; apply h j mem.1; omega

private theorem accepts_rows (p : Params) (y : Bytes) (is : List Nat) (h : Array Poly) (start : Nat) :
    (∃ out, hintRows p y is h start = some out) ↔ ValidHintRows p y is start := by
  induction is generalizing h start with
  | nil =>
    simp only [hintRows, ValidHintRows, ← padding_iff]
    split <;> simp_all
  | cons i is ih =>
    let stop := y[p.ω + i]!.toNat
    have atEnd : y[p.ω + i]!.toNat = stop := rfl
    by_cases bounds : start ≤ stop ∧ stop ≤ p.ω
    · simp only [hintRows, ValidHintRows, atEnd, bounds.1, bounds.2, decide_true, Bool.true_and,
        guard, ite_true, pure, bind, Option.bind_some, true_and]
      cases row : hintRow y i start stop h with
      | none =>
        constructor
        · rintro ⟨_, impossible⟩; cases impossible
        · rintro ⟨sorted, _⟩
          obtain ⟨_, ok⟩ := (hintRow_accepts_iff y i start stop h).mpr sorted
          rw [row] at ok
          contradiction
      | some marked =>
        have sorted := (hintRow_accepts_iff y i start stop h).mp ⟨_, row⟩
        exact ⟨fun ok => ⟨sorted, (ih marked stop).mp ok⟩, fun ok => (ih marked stop).mpr ok.2⟩
    · simp [hintRows, ValidHintRows, atEnd, bounds, guard, failure, bind]
      intro lo hi
      exact False.elim (bounds ⟨lo,hi⟩)

/-- Acceptance is exactly the ordering, count and padding predicate over
the full vector, including runs of empty rows. -/
theorem hint_accepts_iff (p : Params) (y : Bytes) :
    (∃ out, HintBitUnpack p y = some out) ↔ ValidHintRows p y (List.range p.k) 0 := by
  rw [hint_eq]
  exact accepts_rows _ _ _ _ _

/-- The accepted row sets precisely the positions named in its sparse
interval, leaving all other coefficients and rows untouched. -/
theorem hintRow_output {y : Bytes} {i first stop : Nat} {h out : Array Poly}
    (accepted : hintRow y i first stop h = some out) :
    out = (List.range' first (stop-first)).foldl (fun a j => a.modify i (·.set! y[j]!.toNat 1)) h := by
  let js := List.range' first (stop-first)
  change (if js.all (fun j => decide (j ≤ first ∨ y[j-1]! < y[j]!)) then
    some (js.foldl (fun a j => a.modify i (·.set! y[j]!.toNat 1)) h) else none) = some out at accepted
  split at accepted
  · exact (Option.some.inj accepted).symm
  · contradiction

end SafeVote.Sig.MlSpec

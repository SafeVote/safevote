import SafeVote.Format2.OpenAgreement
import SafeVote.Format2.OpenColumnPosition

/-! The final-stage column selected by a successful open count. Each unit
retains its chunk and ballot order. A unit without the contest contributes
the identity, even if it has ballots for other contests. -/
namespace SafeVote.Format2.OpenColumnProduct
open Profile Cbor OpenTotals OpenAgreement OpenColumnPosition
open OpenCellProduct (Cell)

/-- Pair lists by position, retaining the offset in the original list
throughout the traversal. This also distinguishes repeated values. -/
inductive AtEach {α β : Type} (P : Nat → α → β → Prop) :
    Nat → List α → List β → Prop where
  | nil {i} : AtEach P i [] []
  | cons {i x y xs ys} (here : P i x y) (rest : AtEach P (i+1) xs ys) :
      AtEach P i (x::xs) (y::ys)

private theorem collect {α β : Type} {P : Nat → α → β → Prop}
    (xs : List α) (start : Nat)
    (one : ∀ i x, xs[i]? = some x → ∃ y, P (start+i) x y) :
    ∃ ys, AtEach P start xs ys := by
  induction xs generalizing start with
  | nil => exact ⟨[], .nil⟩
  | cons x xs ih =>
    obtain ⟨y, here⟩ := one 0 x rfl
    obtain ⟨ys, rest⟩ := ih (start+1) (fun i a ha => by
      simpa [Nat.add_assoc, Nat.add_comm 1] using one (i+1) a (by simpa using ha))
    exact ⟨y::ys,.cons here rest⟩

def product {α : Type} (f : α → Nat) (xs : List α) := (xs.map f).foldr mul 1

private theorem combine {α β : Type} {P : Nat → α → β → Prop}
    (weight : α → Nat) (factor : β → Nat)
    (one : ∀ i x y, P i x y → factor y = power g (weight x))
    {start xs ys} (paired : AtEach P start xs ys) :
    product factor ys = power g (xs.map weight).sum := by
  induction paired with
  | nil => simp [product,power_zero]
  | cons here _ ih =>
    simp only [product,List.map_cons,List.foldr_cons,List.sum_cons,one _ _ _ here]
    unfold product at ih
    rw [ih, power_add]

abbrev UnitColumn := List (List Cell)

def ChunkAt {a code root keys} (u : UnitEvidence a code root keys) (i j k : Nat)
    (b : BallotsRow.Body) (cells : List Cell) : Prop :=
  AtEach (fun r ballot cell => Located u k r i j cell ∧
    OpenCellProduct.unmasked cell = power g (reportedMark i ballot j)) 0 b.ballots.val cells

def UnitAt {a code root keys} (target : Token) (width j : Nat)
    (u : UnitEvidence a code root keys) (chunks : UnitColumn) : Prop :=
  match selected target u.opened with
  | none => chunks = []
  | some x => u.opened.ids[x.index]? = some target ∧ x.width = width ∧
    x.chunks = u.opened.bodies ∧ AtEach (ChunkAt u x.index j) 0 x.chunks.toList chunks

/-- Each position corresponds to a checked unit, including an empty list
for every unit that omits this contest. -/
def Column {a code root keys} (target : Token) (width j : Nat)
    (units : List (UnitEvidence a code root keys)) (cells : List UnitColumn) : Prop :=
  AtEach (fun _ => UnitAt target width j) 0 units cells

theorem column_of_count {a code root keys target width j}
    {units : List (UnitEvidence a code root keys)} {t : Totals}
    (ok : count target width units = .ok t) (hj : j < width) :
    ∃ cells, Column target width j units cells := by
  apply collect
  intro n u atUnit
  simp only [UnitAt]
  cases pick : selected target u.opened with
  | none => exact ⟨[],rfl⟩
  | some x =>
    have hw := count_width ok (x := x) (List.mem_filterMap.mpr
      ⟨u,List.mem_of_getElem? atUnit,pick⟩)
    obtain ⟨c,id,atContest,cols,_,bodies⟩ := selected_at pick
    have hcols : j < c.markColumns := by rwa [← cols,hw]
    suffices ∃ chunks, AtEach (ChunkAt u x.index j) 0 x.chunks.toList chunks by
      obtain ⟨chunks, good⟩ := this
      exact ⟨chunks,id,hw,bodies,good⟩
    apply collect
    intro k b atBody
    have found : u.opened.bodies[k]? = some b := by simpa [bodies] using atBody
    apply collect
    intro r ballot atBallot
    simpa only [Nat.zero_add] using locate u found atBallot atContest hcols

private def chunkMarks (i j : Nat) (b : BallotsRow.Body) :=
  (b.ballots.val.map fun ballot => reportedMark i ballot j).sum

private def unitMarks {a code root keys} (target : Token) (j : Nat)
    (u : UnitEvidence a code root keys) : Nat :=
  match selected target u.opened with
  | none => 0
  | some x => (x.chunks.toList.map (chunkMarks x.index j)).sum

def finalProduct := product (product (product OpenCellProduct.unmasked))

theorem column_product {a code root keys target width j}
    {units : List (UnitEvidence a code root keys)} {cells : List UnitColumn}
    (aligned : Column target width j units cells) :
    finalProduct cells = power g (columnSum (contributions target units) j) := by
  have marks : columnSum (contributions target units) j =
      (units.map (unitMarks target j)).sum := by
    clear aligned
    induction units with
    | nil => rfl
    | cons u us ih =>
      simp only [contributions,columnSum,List.filterMap_cons,List.map_cons,List.sum_cons,
        unitMarks] at ih ⊢
      cases selected target u.opened <;> simp only [List.map_cons,List.sum_cons,Nat.zero_add]
      · exact ih
      · rw [ih]; rfl
  rw [marks]
  refine combine _ _ ?_ aligned
  intro _ u chunks traced
  change UnitAt target width j u chunks at traced
  unfold UnitAt at traced
  unfold unitMarks
  split at traced <;> rename_i pick
  · simp [traced,product,power_zero]
  · rename_i x
    refine combine (chunkMarks x.index j) _ ?_ traced.2.2.2
    intro k b rows paired
    exact combine (fun ballot => reportedMark x.index ballot j) _ (fun _ _ _ h => h.2) paired

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base} {state row}

/-- The remaining condition for a nonempty contest is preservation of a
public group product. Existence of an aligned trace follows from the two
verified opening readers and the recount, independently of agreement. -/
theorem accepted_iff_preserved (verified : Tally.Verified v state row)
    {body : CountPath.OpenBody} {units : List (UnitEvidence d.election.authorities code
      v.canvass.body.root v.admitted.result.keys)}
    (opened : Recounted body verified.grouped.contest.shape.id verified.grouped.contest.shape.columns units) :
    (∃ checked, OpenCrossCheck.verify opened.totals.columns
      (Tally.result verified.signed.body verified.unknown) = .ok checked) ↔
    ∀ j < verified.grouped.contest.shape.columns, ∀ cells,
      Column verified.grouped.contest.shape.id verified.grouped.contest.shape.columns j units cells →
      finalProduct cells = publicProduct j verified.signed.body.groups verified.grouped.outputs := by
  rw [accepted_iff_public_products verified opened]
  constructor
  · intro same j hj cells linked
    rw [column_product linked, same j hj]
  · intro preserved j hj
    obtain ⟨cells, linked⟩ := column_of_count opened.counted hj
    exact (column_product linked).symm.trans (preserved j hj cells linked)

end SafeVote.Format2.OpenColumnProduct

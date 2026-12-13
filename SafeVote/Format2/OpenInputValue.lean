import SafeVote.Format2.OpenDecrypt
import SafeVote.Format2.OpenTally

/-! The input column selected for a contest in a prepared shuffle unit. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile Cbor OpenTotals

private abbrev Field := (Token × OpenPlaintext.Contest) × Nat

private def pick (target : Token) (prior : Option Nat) (f : Field) : Option Nat :=
  if f.1.1.val == target.val then some f.2 else prior

def position (target : Token) (p : MixInput.Prepared) : Option Nat :=
  ((p.shapes.map ContestShape.id).zip (OpenTally.layout p)).zipIdx.foldl (pick target) none

def inputValue (x : Nat) (target : Token) (j : Nat) (p : MixInput.Prepared) : Nat :=
  match position target p with
  | none => 1
  | some i => rowProduct x (OpenPlaintext.offset OpenPlaintext.Contest.width (OpenTally.layout p) i + j)
      p.initial

/-- Project the verified count's own selection to a position, preserving its traversal order. -/
theorem position_eq (target : Token) {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base} {p u} (o : OpenTally.Opened v p u) :
    position target p = (OpenAgreement.selected target o.evidence.opened).map Contribution.index := by
  unfold position OpenAgreement.selected
  apply List.foldl_hom (init := none) (Option.map Contribution.index)
  rintro prior ⟨⟨id,c⟩,i⟩
  change (if id.val == target.val then some i else prior.map Contribution.index) =
    Option.map Contribution.index (if id.val == target.val then
      some ⟨i,c.markColumns,c.text,o.evidence.opened.bodies⟩ else prior)
  split <;> rfl

private theorem fold_none (target : Token) (xs : List Field) (prior : Option Nat) :
    xs.foldl (pick target) prior = none ↔ prior = none ∧ ∀ f ∈ xs, f.1.1 ≠ target := by
  induction xs generalizing prior with
  | nil => simp
  | cons f fs ih =>
    rw [List.foldl_cons, ih]
    by_cases equal : f.1.1 = target
    · simp [pick,equal]
    · have diff : f.1.1.val ≠ target.val := fun h => equal (Subtype.ext h)
      simp [pick,diff,equal]

theorem position_none_iff {target : Token} {p : MixInput.Prepared}
    (length : p.shapes.length = (OpenTally.layout p).length) :
    position target p = none ↔ target ∉ p.shapes.map ContestShape.id := by
  unfold position
  rw [fold_none]
  simp only [true_and]
  constructor
  · intro absent member
    obtain ⟨i,atId⟩ := List.mem_iff_getElem?.mp member
    have hi := (List.getElem?_eq_some_iff.mp atId).1
    have hl : i < (OpenTally.layout p).length := by simpa [← length] using hi
    exact absent ((target,(OpenTally.layout p)[i]),i) (List.mk_mem_zipIdx_iff_getElem?.mpr
      (List.getElem?_zip_eq_some.mpr ⟨atId,List.getElem?_eq_getElem hl⟩)) rfl
  · rintro absent ⟨⟨id,c⟩,i⟩ member rfl
    exact absent (List.mem_of_getElem? (List.getElem?_zip_eq_some.mp
      (List.mk_mem_zipIdx_iff_getElem?.mp member)).1)

theorem position_some_at {target : Token} {p : MixInput.Prepared} {i : Nat}
    (found : position target p = some i) : (p.shapes.map ContestShape.id)[i]? = some target := by
  let valid (acc : Option Nat) := ∀ j, acc = some j → (p.shapes.map ContestShape.id)[j]? = some target
  have finished : valid (position target p) := by
    apply List.foldlRecOn (motive := valid) _ (pick target) (by intro j h; cases h)
    rintro prior validPrior ⟨⟨id,c⟩,j⟩ member
    by_cases equal : id.val = target.val
    · cases Subtype.ext equal
      intro k h
      simp [pick] at h
      cases h
      exact (List.getElem?_zip_eq_some.mp (List.mk_mem_zipIdx_iff_getElem?.mp member)).1
    · simpa [pick,equal] using validPrior
  exact finished i found

end SafeVote.Format2.OpenDecrypt

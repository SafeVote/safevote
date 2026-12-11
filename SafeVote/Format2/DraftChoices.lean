import SafeVote.Format2.ChoiceWire
import SafeVote.Format2.ChoiceName
import SafeVote.Format2.ChoiceDefinition
import SafeVote.Format2.DraftSession

/-! # Map named choices to the active definition's encryption columns

The display order of the options in a style may differ from their
cryptographic order. Clients name every contest, with an empty list for
an explicit undervote. No positional option number crosses this boundary.
This bounded profile supports binary marks and no write-in text. -/
namespace SafeVote.Format2.DraftChoices
open Profile Cbor

abbrev Selection := Token × List Token

/-- Cache the padded names before scanning so each pair uses a fixed-width
    comparison. An accepted contest visits every pair, including after a match. -/
private def matchBit (id : ChoiceName.Key) (ids : List ChoiceName.Key) : Nat :=
  (ids.foldl (fun acc x => acc ||| (ChoiceName.equal id x).toUInt8) (0 : UInt8)).toNat

private theorem matchBit_eq (id : Token) (ids : List Token) :
    matchBit (ChoiceName.prepare id) (ids.map ChoiceName.prepare) =
      if id ∈ ids then 1 else 0 := by
  have fold (acc : UInt8) :
      (ids.map ChoiceName.prepare).foldl (fun a x =>
        a ||| (ChoiceName.equal (ChoiceName.prepare id) x).toUInt8) acc =
        if id ∈ ids then acc ||| 1 else acc := by
    induction ids generalizing acc with
    | nil => simp
    | cons x xs ih =>
      rw [List.map_cons, List.foldl_cons, ih, ChoiceName.equal_prepare]
      by_cases same : id = x
      · simp [same, Bool.toUInt8, UInt8.or_assoc]
      · simp [same, Bool.toUInt8, show id.val ≠ x.val from fun h => same (Subtype.ext h)]
  rw [matchBit, fold]
  split <;> rfl

def columns (canonical selected : List Token) : List Nat :=
  let prepared := selected.map ChoiceName.prepare
  canonical.map fun id => matchBit (ChoiceName.prepare id) prepared

theorem columns_eq (canonical selected : List Token) :
    columns canonical selected = canonical.map fun id => if id ∈ selected then 1 else 0 := by
  simp only [columns, matchBit_eq]

theorem column_at {canonical selected : List Token} {j : Nat} {id : Token}
    (atOption : canonical[j]? = some id) :
    (columns canonical selected)[j]? = some (if id ∈ selected then 1 else 0) := by
  simp [columns_eq, atOption]

private theorem sum_filter (canonical selected : List Token) :
    (columns canonical selected).sum =
      (canonical.filter fun id => decide (id ∈ selected)).length := by
  induction canonical with
  | nil => rfl
  | cons x xs ih =>
    by_cases h : x ∈ selected <;> simp [columns_eq] at ih <;>
      simp [columns_eq, h, ih, Nat.add_comm]

/-- Reordering the options cannot change the number of marks. A duplicate
    in either list would invalidate this count, so we use both proofs. -/
theorem columns_sum {canonical selected : List Token} (distinct : canonical.Nodup)
    (unique : selected.Nodup) (known : ∀ id ∈ selected, id ∈ canonical) :
    (columns canonical selected).sum = selected.length := by
  rw [sum_filter]
  apply List.Perm.length_eq
  apply (List.perm_ext_iff_of_nodup (distinct.filter _) unique).mpr
  intro id
  simp only [List.mem_filter, decide_eq_true_eq]
  exact ⟨And.right, fun h => ⟨known id h, h⟩⟩

private theorem perm_of_distinct_subset {xs ys : List Token} (distinct : xs.Nodup)
    (subset : xs ⊆ ys) (size : xs.length = ys.length) : xs.Perm ys := by
  induction xs generalizing ys with
  | nil => cases ys <;> simp_all
  | cons x xs ih =>
    obtain ⟨absent, rest⟩ := List.nodup_cons.mp distinct
    have present : x ∈ ys := subset List.mem_cons_self
    apply List.cons_perm_iff_perm_erase.mpr
    refine ⟨present, ih rest ?_ ?_⟩
    · intro y hy
      have ne : y ≠ x := by rintro rfl; exact absent hy
      exact (List.mem_erase_of_ne ne).mpr (subset (List.mem_cons_of_mem _ hy))
    · rw [List.length_erase_of_mem present, ← size]
      simp

/-- The definition parser has already certified that canonical names are distinct.
    Only one mark can be made per name. A missing or repeated name must leave
    fewer marks than requested. This replaces two further searches over private names. -/
theorem columns_complete {canonical selected : List Token} (distinct : canonical.Nodup) :
    (columns canonical selected).sum = selected.length ↔
      selected.Nodup ∧ ∀ id ∈ selected, id ∈ canonical := by
  refine ⟨fun size => ?_, fun h => columns_sum distinct h.1 h.2⟩
  rw [sum_filter] at size
  have same := perm_of_distinct_subset (distinct.filter _) (ys := selected)
    (fun _ h => of_decide_eq_true (List.mem_filter.mp h).2) size
  exact ⟨same.nodup (distinct.filter _),
    fun _ h => (List.mem_filter.mp (same.symm.subset h)).1⟩

/-- Exact correspondence in both directions. No omitted or extra contest
    can be hidden by a zip. Every selected option belongs to its contest. -/
inductive Aligned (e : Definition.Election) :
    List ContestShape → List Selection → List (List Nat) → Prop where
  | nil : Aligned e [] [] []
  | cons {shape : ContestShape} {rest choices rows} {selected : List Token}
      (contest : Definition.Contest)
      (declared : e.contests.find? (fun c => c.shape.id == shape.id) = some contest)
      (width : contest.canonical.length = shape.columns)
      (unique : selected.Nodup)
      (known : ∀ id ∈ selected, id ∈ contest.canonical)
      (allowed : selected.length ≤ shape.votesAllowed)
      (tail : Aligned e rest choices rows) :
      Aligned e (shape :: rest) ((shape.id, selected) :: choices)
        (columns contest.canonical selected :: rows)

def align (e : Definition.Election) (distinct : ∀ c ∈ e.contests, c.canonical.Nodup) :
    (shapes : List ContestShape) → (choices : List Selection) →
    Check { rows : List (List Nat) // Aligned e shapes choices rows }
  | [], [] => .ok ⟨[], .nil⟩
  | shape :: rest, (id, selected) :: more => do
    if name : id = shape.id then
      match declared : e.contests.find? (fun c => c.shape.id == shape.id) with
      | none => throw "ballot.style"
      | some c =>
        let canonical := c.canonical
        if width : canonical.length = shape.columns then
          if allowed : selected.length ≤ shape.votesAllowed then
            let marks := columns canonical selected
            if filled : marks.sum = selected.length then
              let tail ← align e distinct rest more
              return ⟨marks :: tail.val, by
                subst id
                have names := (columns_complete
                  (distinct c (List.mem_of_find?_eq_some declared))).mp filled
                exact .cons c declared width names.1 names.2 allowed tail.property⟩
            else throw "ballot.option"
          else throw "ballot.overvote"
        else throw "ballot.style"
    else throw "ballot.style"
  | _, _ => throw "ballot.style"

theorem Aligned.atContest {e : Definition.Election} {shapes : List ContestShape}
    {choices : List Selection} {rows : List (List Nat)} (ok : Aligned e shapes choices rows)
    {i : Nat} {shape : ContestShape} (present : shapes[i]? = some shape) :
    ∃ c selected, e.contests.find? (fun t => t.shape.id == shape.id) = some c ∧
      choices[i]? = some (shape.id, selected) ∧ selected.Nodup ∧
      (∀ id ∈ selected, id ∈ c.canonical) ∧ selected.length ≤ shape.votesAllowed ∧
      rows[i]? = some (columns c.canonical selected) := by
  induction ok generalizing i with
  | nil => simp at present
  | cons c declared width unique known allowed tail ih =>
    cases i with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at present
      subst shape
      exact ⟨c, _, declared, rfl, unique, known, allowed, rfl⟩
    | succ i => exact ih (i := i) present

variable {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}

structure Mapped (a : AuthenticatedDraft.Authorized v handle credential) (raw : Bytes) where
  input : ChoiceWire.Input
  decoded : ChoiceWire.read raw = .ok input
  amendment : input.amendment = a.snapshot.binding.amendment
  style : input.styleId = a.style.ballot.id
  marks : List (List Nat)
  aligned : Aligned (AuthenticatedDraft.current v) a.style.ballot.contests input.choices marks

def resolve (a : AuthenticatedDraft.Authorized v handle credential) (raw : Bytes) :
    Check (Mapped a raw) := do
  match decoded : ChoiceWire.read raw with
  | .error e => throw e
  | .ok input =>
    if amendment : input.amendment = a.snapshot.binding.amendment then
      if style : input.styleId = a.style.ballot.id then
        let m ← align (AuthenticatedDraft.current v)
          (Definition.parse_marks v.timeline.view.current.checked.parsed).1
          a.style.ballot.contests input.choices
        return ⟨input, decoded, amendment, style, m.val, m.property⟩
      else throw "ballot.style"
    else throw "ballot.state"

/-- Mark bytes stay in memory. The session retains only the public draft. -/
def beginReview (a : AuthenticatedDraft.Authorized v handle credential)
    (seed : Nonce.Seed) (raw : Bytes) : BaseIO (Check DraftSession.Review) := do
  match resolve a raw with
  | .error e => return .error e
  | .ok choices => DraftSession.beginAuthorized a seed choices.marks

end SafeVote.Format2.DraftChoices

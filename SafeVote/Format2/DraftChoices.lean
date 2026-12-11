import SafeVote.Format2.ChoiceWire
import SafeVote.Format2.DraftSession

/-! # Map named choices to the active definition's encryption columns

The display order of the options in a style may differ from their
cryptographic order. Clients name every contest, with an empty list for
an explicit undervote. No positional option number crosses this boundary.
This bounded profile supports binary marks and no write-in text. -/
namespace SafeVote.Format2.DraftChoices
open Profile Cbor

abbrev Selection := Token × List Token

/-- Visit each name even after a match. This fixes the number of token
    comparisons for given list lengths. String equality and parsing can
    still take variable time. -/
private def matchBit (id : Token) (ids : List Token) : Nat :=
  (ids.foldl (fun acc x => acc ||| (id == x).toUInt8) (0 : UInt8)).toNat

private theorem matchBit_eq (id : Token) (ids : List Token) :
    matchBit id ids = if id ∈ ids then 1 else 0 := by
  have fold (acc : UInt8) :
      ids.foldl (fun a x => a ||| (id == x).toUInt8) acc =
        if id ∈ ids then acc ||| 1 else acc := by
    induction ids generalizing acc with
    | nil => simp
    | cons x xs ih =>
      rw [List.foldl_cons, ih]
      by_cases same : id = x
      · simp [same, Bool.toUInt8, UInt8.or_assoc]
      · simp [same, Bool.toUInt8, show id.val ≠ x.val from fun h => same (Subtype.ext h)]
  rw [matchBit, fold]
  split <;> rfl

def columns (canonical selected : List Token) : List Nat :=
  canonical.map fun id => matchBit id selected

theorem columns_eq (canonical selected : List Token) :
    columns canonical selected = canonical.map fun id => if id ∈ selected then 1 else 0 := by
  simp only [columns, matchBit_eq]

theorem column_at {canonical selected : List Token} {j : Nat} {id : Token}
    (atOption : canonical[j]? = some id) :
    (columns canonical selected)[j]? = some (if id ∈ selected then 1 else 0) := by
  simp [columns_eq, atOption]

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

def align (e : Definition.Election) : (shapes : List ContestShape) → (choices : List Selection) →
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
            if unique : selected.Nodup then
              if matched : ∀ opt ∈ selected, matchBit opt canonical = 1 then
                let tail ← align e rest more
                return ⟨columns canonical selected :: tail.val, by
                  subst id
                  exact .cons c declared width unique
                    (by simpa [matchBit_eq, canonical] using matched) allowed tail.property⟩
              else throw "ballot.option"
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
        let m ← align (AuthenticatedDraft.current v) a.style.ballot.contests input.choices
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

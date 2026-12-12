import SafeVote.Format2.SumAggregate
import SafeVote.Profile.Checked

/-! # Reusing public column checks from ballot admission

An admitted part needs no second subgroup verification at tally time.
Only the proof-indexed operations below use the lighter column decoder.
The ordinary tally reader remains the reference, including for refusals. -/

namespace SafeVote.Format2.SumAggregate
open Profile Cbor

variable {shape : ContestShape} {budget : ContestRandomness.Budget} {ballot expected : Digest}
  {key : Nat} {raw : Bytes}

theorem read_of_verified (ok : ContestProof.verify shape budget ballot key expected raw = .ok ()) :
    ∃ cs, read shape raw = .ok cs := by
  unfold ContestProof.verify at ok
  obtain ⟨_, preflight, rest⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, dimensions, _⟩ := Profile.Checked.bind_ok.mp preflight
  obtain ⟨_, noText, _⟩ := Profile.Checked.bind_ok.mp dimensions
  obtain ⟨part, bound, verified⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨small, _, _, inspect⟩ := BallotPart.bind_ok bound
  obtain ⟨cols, proofs, limit, text, rfl, _, _⟩ := BallotPart.inspect_ok inspect
  have columns : ∃ cs, cols.mapM ContestProof.readColumn = .ok cs := by
    cases limit with
    | array limits =>
      cases text with
      | array tail =>
        cases tail with
        | nil =>
          obtain ⟨cs, parsed, _⟩ := Profile.Checked.bind_ok.mp verified
          exact ⟨cs, parsed⟩
        | cons => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from verified)
      | _ => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from verified)
    | _ => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from verified)
  obtain ⟨cs, parsed⟩ := columns
  refine ⟨cs, ?_⟩
  unfold BallotPart.bind at bound
  split at bound
  · cases bound
  split at bound
  · cases bound
  split at bound
  · cases bound
  next fits =>
    split at bound
    · cases bound
    next value decoded =>
      split at bound
      · cases bound
      cases bound
      unfold read
      refine Profile.Checked.bind_ok.mpr ⟨_, noText, Profile.Checked.bind_ok.mpr ⟨(), Profile.Checked.require_ok.mpr (decide_eq_true small),
        Profile.Checked.bind_ok.mpr ⟨(), Profile.Checked.require_ok.mpr (by simpa using fits), ?_⟩⟩⟩
      rw [decoded]
      exact Profile.Checked.bind_ok.mpr ⟨(), inspect, parsed⟩

/-- The witness concerns the actual part bytes. No digest equality or
    assumption about collision resistance can stand in for a successful check. -/
def Admitted (raw : Bytes) : Prop :=
  ∃ shape budget ballot key expected, ContestProof.verify shape budget ballot key expected raw = .ok ()

private def column : Value → Check Cipher
  | .array [.bytes a, .bytes b] => do
    require (a.size == 512 && b.size == 512) "suite.element"
    let ct : Cipher := ⟨num a, num b⟩
    require (ct.a != 1) "ballot.shape"
    return ct
  | _ => .error "ballot.shape"

private theorem column_eq {v : Value} {ct : Cipher}
    (ok : ContestProof.readColumn v = .ok ct) : column v = .ok ct := by
  unfold ContestProof.readColumn at ok
  split at ok
  · obtain ⟨_, size, rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, rest⟩ := Profile.Checked.bind_ok.mp rest
    exact Profile.Checked.bind_ok.mpr ⟨_, size, rest⟩
  · cases ok

private theorem columns_eq {vs : List Value} {cs : List Cipher}
    (ok : vs.mapM ContestProof.readColumn = .ok cs) : vs.mapM column = .ok cs := by
  induction vs generalizing cs with
  | nil => exact ok
  | cons v vs ih =>
    rw [List.mapM_cons] at ok ⊢
    obtain ⟨ct, head, rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨tail, parsed, done⟩ := Profile.Checked.bind_ok.mp rest
    exact Profile.Checked.bind_ok.mpr ⟨ct, column_eq head, Profile.Checked.bind_ok.mpr ⟨tail, ih parsed, done⟩⟩

private def lightweight (shape : ContestShape) (raw : Bytes) : Check (List Cipher) := do
  require (shape.textCiphertexts == 0) "class.unsupported"
  require (raw.size ≤ BallotPart.maxBytes) "row.oversize"
  require (withinNodes raw (BallotPart.nodeBudget shape) 1 0) "limits.exceeded"
  match Cbor.decode ⟨16, BallotPart.maxBytes⟩ raw with
  | .error e => throw e.code
  | .ok part =>
    BallotPart.inspect shape part
    let .array [_, .array columns, _, _, _] := part | throw "ballot.shape"
    columns.mapM column

/-- Only the subgroup checks depend solely on the decoded coordinates.
    Recheck the complete structural contract for the requested shape.
    A different shape can still refuse with exactly the original error. -/
def reread (shape : ContestShape) (raw : Bytes) (_ : Admitted raw) : Check (List Cipher) :=
  lightweight shape raw

theorem reread_eq (target : ContestShape) (raw : Bytes) (h : Admitted raw) :
    reread target raw h = read target raw := by
  obtain ⟨_, _, _, _, _, verified⟩ := h
  obtain ⟨cs, ok⟩ := read_of_verified verified
  unfold read at ok
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · cases ok
  next part decoded =>
    obtain ⟨u, inspect, rest⟩ := Profile.Checked.bind_ok.mp ok
    cases u
    obtain ⟨cols, proofs, limit, text, rfl, _, _⟩ := BallotPart.inspect_ok inspect
    have full : cols.mapM ContestProof.readColumn = .ok cs := rest
    simp only [reread, lightweight, read, decoded, full, columns_eq full]

/-- All supplied parts must have passed admission. This evidence is erased. -/
def aggregateAdmitted (shape : ContestShape) (parts : List Bytes)
    (_ : ∀ raw ∈ parts, Admitted raw) : Check (List Cipher) := do
  require (!parts.isEmpty) "tally.group"
  let rows ← parts.mapM (lightweight shape)
  return Profile.Columns.combine shape.columns rows

theorem aggregateAdmitted_eq (shape : ContestShape) (parts : List Bytes)
    (h : ∀ raw ∈ parts, Admitted raw) :
    aggregateAdmitted shape parts h = aggregate shape parts := by
  have same : parts.mapM (lightweight shape) = parts.mapM (read shape) := by
    induction parts with
    | nil => rfl
    | cons x xs ih =>
      have eq : lightweight shape x = read shape x :=
        reread_eq shape x (h x (List.mem_cons_self ..))
      rw [List.mapM_cons, List.mapM_cons, eq, ih (fun y hy => h y (List.mem_cons_of_mem x hy))]
  simp only [aggregateAdmitted, aggregate, same]

end SafeVote.Format2.SumAggregate

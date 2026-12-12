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
  obtain ⟨small, hash, part, rfl, inspect, checked⟩ := ContestProof.verify_bound ok
  have bound := BallotPart.bind_encode inspect small expected
  rw [ite_eq_left hash] at bound
  obtain ⟨depth, count⟩ := BallotPart.inspect_bounds inspect
  have cap : BallotPart.maxBytes < 2^64 := by decide
  have nodes := withinNodes_encode (Nat.lt_of_le_of_lt small cap) count
  have decoded := Cbor.decode_encode (limits := ⟨16, BallotPart.maxBytes⟩) cap depth small
  obtain ⟨cols, proofs, limit, text, rfl, _, _⟩ := BallotPart.inspect_ok inspect
  have textOK := ContestProof.verify_text ok bound
  have columns : ∃ cs, cols.mapM ContestProof.readColumn = .ok cs := by
    cases limit with
    | array limits =>
      obtain ⟨cs, parsed, _⟩ := Profile.Checked.bind_ok.mp checked
      exact ⟨cs, parsed⟩
    | _ => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from checked)
  obtain ⟨cs, parsed⟩ := columns
  refine ⟨cs, ?_⟩
  simp [read, require, small, nodes, decoded, inspect, textOK, parsed]
  rfl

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
  require (raw.size ≤ BallotPart.maxBytes) "row.oversize"
  require (withinNodes raw (BallotPart.nodeBudget shape) 1 0) "limits.exceeded"
  match Cbor.decode ⟨16, BallotPart.maxBytes⟩ raw with
  | .error e => throw e.code
  | .ok part =>
    BallotPart.inspect shape part
    let .array [_, .array columns, _, _, _] := part | throw "ballot.shape"
    columns.mapM column

/-- The original admission checked every mark and text ciphertext. The
    product only needs the mark columns, so their lightweight decoder
    and omission of a second text subgroup check agree with the full reader.
    Recheck the complete structural contract for the requested shape.
    A different shape can still refuse with exactly the original error. -/
def reread (shape : ContestShape) (raw : Bytes) (_ : Admitted raw) : Check (List Cipher) :=
  lightweight shape raw

theorem reread_eq (target : ContestShape) (raw : Bytes) (h : Admitted raw) :
    reread target raw h = read target raw := by
  obtain ⟨_, _, _, _, _, verified⟩ := h
  obtain ⟨cs, ok⟩ := read_of_verified verified
  unfold read at ok
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · cases ok
  next part decoded =>
    obtain ⟨u, inspect, rest⟩ := Profile.Checked.bind_ok.mp ok
    cases u
    obtain ⟨cols, proofs, limit, text, rfl, _, _⟩ := BallotPart.inspect_ok inspect
    obtain ⟨u, textOK, full⟩ := Profile.Checked.bind_ok.mp rest
    cases u
    change cols.mapM ContestProof.readColumn = .ok cs at full
    simp only [reread, lightweight, read, decoded, full, columns_eq full, textOK]
    rfl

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

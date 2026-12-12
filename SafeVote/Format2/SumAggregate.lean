import SafeVote.Format2.ContestProof
import SafeVote.Profile.Columns

/-! # Encrypted column products for one tally group (§10.1)

The caller supplies the authenticated shape and exactly the already verified
parts selected for this group and contest. This step does not check membership
in the counted set, header digests or range proofs. It reads the ciphertexts
again from those bytes. No plaintext, totals or decryption shares enter here. -/

namespace SafeVote.Format2.SumAggregate
open Profile Cbor

/-- Reuse the admission parser's shape and integer element checks. The
    definition and caller workload limits have already bounded the shape.
    A text-bearing contest contributes its mark columns, including slot marks.
    Its separate encrypted text belongs to the mix, and never to the product. -/
def read (shape : ContestShape) (raw : Bytes) : Check (List Cipher) := do
  require (raw.size ≤ BallotPart.maxBytes) "row.oversize"
  require (withinNodes raw (BallotPart.nodeBudget shape) 1 0) "limits.exceeded"
  match Cbor.decode ⟨16, BallotPart.maxBytes⟩ raw with
  | .error e => throw e.code
  | .ok part =>
    BallotPart.inspect shape part
    let .array [_, .array columns, _, _, text] := part | throw "ballot.shape"
    ContestProof.checkText text
    columns.mapM ContestProof.readColumn

/-- A contest with no ballots has no groups. A group cannot be empty. -/
def aggregate (shape : ContestShape) (parts : List Bytes) : Check (List Cipher) := do
  require (!parts.isEmpty) "tally.group"
  let rows ← parts.mapM (read shape)
  return Profile.Columns.combine shape.columns rows

private theorem bind_ok {α β : Type} {a : Check α} {f : α → Check β} {y : β}
    (h : (a >>= f) = .ok y) : ∃ x, a = .ok x ∧ f x = .ok y := by
  cases a with
  | error => contradiction
  | ok x => exact ⟨x, rfl, h⟩

private theorem map_ok {α β : Type} {f : α → Check β} {xs : List α} {ys : List β}
    (ok : xs.mapM f = .ok ys) :
    ys.length = xs.length ∧ ∀ y ∈ ys, ∃ x ∈ xs, f x = .ok y := by
  induction xs generalizing ys with
  | nil => cases ok; simp
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨y, hy, rest⟩ := bind_ok ok
    obtain ⟨tail, ht, final⟩ := bind_ok rest
    cases final
    obtain ⟨length, mem⟩ := ih ht
    refine ⟨by simp [length], ?_⟩
    intro z hz
    rcases List.mem_cons.mp hz with rfl | hz
    · exact ⟨_, List.mem_cons_self .., hy⟩
    · obtain ⟨w, hw, eq⟩ := mem z hz
      exact ⟨_, List.mem_cons_of_mem _ hw, eq⟩

variable {shape : ContestShape} {raw : Bytes} {out : List Cipher}

/-- Any accepted read uses the inspected fields and exactly the mark columns
    of this decoded part, after validating the separate text ciphertexts. -/
theorem read_inspected {part : Value} (ok : read shape raw = .ok out)
    (decoded : Cbor.decode ⟨16, BallotPart.maxBytes⟩ raw = .ok part) :
    BallotPart.inspect shape part = .ok () ∧ ∃ columns proofs limit text,
      part = .array [.text shape.id.val, .array columns, .array proofs, limit, text] ∧
      ContestProof.checkText text = .ok () ∧ columns.mapM ContestProof.readColumn = .ok out := by
  unfold read at ok
  iterate 2 obtain ⟨_, _, ok⟩ := bind_ok ok
  rw [decoded] at ok
  obtain ⟨u, inspected, ok⟩ := bind_ok ok
  cases u
  obtain ⟨cols, proofs, limit, text, rfl, _, _⟩ := BallotPart.inspect_ok inspected
  obtain ⟨u, checked, mapped⟩ := bind_ok ok
  cases u
  exact ⟨inspected, cols, proofs, limit, text, rfl, checked, mapped⟩

/-- The exact encoded contest and column list, in order. -/
theorem read_ok (ok : read shape raw = .ok out) :
    out.length = shape.columns ∧ ∃ columns proofs limit text,
      raw = Cbor.encode (.array [.text shape.id.val, .array columns, .array proofs, limit, text]) ∧
      columns.mapM ContestProof.readColumn = .ok out := by
  unfold read at ok
  obtain ⟨_, _, ok⟩ := bind_ok ok
  obtain ⟨_, _, ok⟩ := bind_ok ok
  split at ok
  · contradiction
  next part decoded =>
    obtain ⟨u, inspect, rest⟩ := bind_ok ok
    cases u
    obtain ⟨columns, proofs, limit, text, rfl, width, _⟩ := BallotPart.inspect_ok inspect
    obtain ⟨_, _, mapped⟩ := bind_ok rest
    exact ⟨(map_ok mapped).1.trans width, columns, proofs, limit, text,
      Cbor.encode_of_decode decoded, mapped⟩

/-- Every output column multiplies exactly one ciphertext from every input
    part. In particular, neither zip truncation nor a missing column can
    remove a contribution. -/
theorem aggregate_ok {parts : List Bytes} (ok : aggregate shape parts = .ok out) :
    parts ≠ [] ∧ out.length = shape.columns ∧
    ∃ rows, parts.mapM (read shape) = .ok rows ∧ rows.length = parts.length ∧
      ∀ j < shape.columns, (rows.filterMap (·[j]?)).length = parts.length ∧
        out[j]? = some (int4096.product (rows.filterMap (·[j]?))) := by
  unfold aggregate at ok
  obtain ⟨_, nonempty, rest⟩ := bind_ok ok
  obtain ⟨rows, mapped, done⟩ := bind_ok rest
  cases done
  obtain ⟨length, mem⟩ := map_ok mapped
  have width : ∀ row ∈ rows, row.length = shape.columns := by
    intro row h
    obtain ⟨_, _, readRow⟩ := mem row h
    exact (read_ok readRow).1
  refine ⟨?_, Profile.Columns.combine_length width, rows, mapped, length, ?_⟩
  · intro empty
    subst parts
    contradiction
  · intro j hj
    refine ⟨?_, Profile.Columns.combine_column hj width⟩
    rw [← length, List.filterMap_length_eq_length]
    intro row h
    simp [width row h, hj]

/-- If the selected column has the stated openings under one key, its
    product encrypts the sum with the summed nonce. The openings occur
    only in this proposition and are never requested by the verifier. -/
theorem aggregate_lifted {parts : List Bytes} {rows : List (List Cipher)}
    {key j : Nat} {openings : List (Nat × Nat)}
    (ok : aggregate shape parts = .ok out)
    (mapped : parts.mapM (read shape) = .ok rows) (hj : j < shape.columns)
    (hk : member key = true)
    (encryptions : rows.filterMap (·[j]?) =
      openings.map (fun x => int4096.lifted key x.1 x.2)) :
    openings.length = parts.length ∧
    out[j]? = some (int4096.lifted key (openings.map Prod.fst).sum (openings.map Prod.snd).sum) := by
  obtain ⟨_, _, matrix, actual, _, columns⟩ := aggregate_ok ok
  cases Except.ok.inj (actual.symm.trans mapped)
  obtain ⟨count, product⟩ := columns j hj
  rw [encryptions, List.length_map] at count
  rw [encryptions, int4096_laws.product_lifted hk] at product
  exact ⟨count, product⟩

end SafeVote.Format2.SumAggregate

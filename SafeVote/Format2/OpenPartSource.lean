import SafeVote.Format2.OpenAggregateProduct
import SafeVote.Format2.MixInputSource
import SafeVote.Format2.ReviewedSelection

namespace SafeVote.Format2.OpenDecrypt
open Profile

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base}

/-- The signed slot can be located in the final account's immutable style,
    even when the credential has since changed. -/
private theorem signed_part {id : Cbor.Token} {c : SumInput.Contribution}
    (counted : c.ballot ∈ v.counted) (signed : SumInput.SignedAt v id c)
    {parts} (collected : SumInput.collect v id = .ok parts) :
    ∃ other ∈ parts, other.ballot = c.ballot ∧ other.part = c.part := by
  obtain ⟨entry, item, h, _, _, slot, _, digest, rawAt, itemAt, admitted, handle,
    _, _, _, _, partAt, refAt, _, _⟩ := signed
  obtain ⟨i, atBallot⟩ := List.mem_iff_getElem?.mp (Canvass.counted_selected counted).1
  obtain ⟨row, actual, rowAt, decoded, kind, _, _, index⟩ := v.ballot_at atBallot
  obtain ⟨encoding, small⟩ := LogEntry.decode_ok decoded
  rw [List.getElem?_map, rowAt, Option.map_some, Option.some.injEq] at rawAt
  have same := LogEntry.codec.encode_injective
    (show (LogEntry.codec.encode actual).size < 2^64 by
      rw [← encoding]; exact Nat.lt_of_le_of_lt small (by decide)) (encoding.symm.trans rawAt)
  subst actual
  obtain ⟨h', old, _, registration, _, checked⟩ :=
    v.admitted.scan.steps.atHeader rowAt decoded kind itemAt
  have heq := Except.ok.inj (checked.1.symm.trans admitted.1)
  subst h'
  obtain ⟨account, atAccount, reg⟩ := Option.map_eq_some_iff.mp registration
  rw [handle] at atAccount
  obtain ⟨s⟩ := checked.2.2.2.1
  have heq := Except.ok.inj (s.bound.symm.trans checked.1)
  have verified := s.verified
  rw [heq] at verified
  unfold DraftBallot.checkParts at verified
  iterate 6 obtain ⟨_, _, verified⟩ := Profile.Checked.bind_ok.mp verified
  obtain ⟨_, styled, _⟩ := Profile.Checked.bind_ok.mp verified
  have ids : h.parts.val.map Prod.fst = account.registration.style.ballot.contests.map ContestShape.id := by
    rw [reg]
    exact (BallotPart.checkStyle_ok styled).2.1
  have target : (account.registration.style.ballot.contests.map ContestShape.id)[slot]? = some id := by
    rw [← ids, List.getElem?_map, refAt]; rfl
  have participates : SumInput.participates v id c.ballot = true := by
    simp only [SumInput.participates, atAccount, Option.any_some, List.contains_iff_mem]
    exact List.mem_of_getElem? target
  obtain ⟨order, sources⟩ := SumInput.collect_ok collected
  have hit : c.ballot ∈ parts.map SumInput.Contribution.ballot := by
    rw [order]; exact List.mem_filter.mpr ⟨counted, participates⟩
  obtain ⟨other, inside, sameBallot⟩ := List.mem_map.mp hit
  refine ⟨other, inside, sameBallot, ?_⟩
  obtain ⟨n, otherItem, otherAccount, otherSlot, _, atOtherBallot, atOtherItem, atOtherAccount,
    _, _, _, _, _, otherPart, unique⟩ := sources other inside
  rw [sameBallot] at atOtherBallot atOtherAccount
  cases Option.some.inj (atOtherAccount.symm.trans atAccount)
  cases v.index_of_position atOtherBallot atBallot rfl
  rw [Audit.headerIndex, index] at itemAt
  cases Option.some.inj (atOtherItem.symm.trans itemAt)
  cases unique slot target
  exact Option.some.inj (otherPart.symm.trans partAt)

private theorem read_member {xs : List Cbor.Value} {ys : List Cipher}
    (mapped : xs.mapM ContestProof.readColumn = .ok ys) {ct : Cipher} (inside : ct ∈ ys) :
    int4096.InGroup ct := by
  induction xs generalizing ys with
  | nil => cases mapped; simp at inside
  | cons x xs ih =>
    rw [List.mapM_cons] at mapped
    obtain ⟨y, first, tail⟩ := Checked.bind_ok.mp mapped
    obtain ⟨rest, more, done⟩ := Checked.bind_ok.mp tail
    cases done
    rcases List.mem_cons.mp inside with rfl | hit
    · exact ContestProof.member_column first
    · exact ih more hit

/-- A real mark in the initial mix has the same group value as its collected
    sum-tally part. Merged-unit padding for an absent contest opens to one. -/
theorem block_part {s : MixInput.Selection v} {merged b block}
    (source : MixInput.BlockSource s merged b block) (x j : Nat) (hj : j < s.shape.columns) :
    (∃ c ∈ s.parts, SumInput.Source v s.shape.id c ∧ c.ballot = b.ref ∧
        rowValue x j block = partValue x j s.shape c.part) ∨
      (SumInput.participates v s.shape.id b.ref = false ∧ rowValue x j block = 1) := by
  rcases source with ⟨_, c, marks, chunks, same, counted, signed, read, _, rfl, _⟩ |
    ⟨_, _, absent, rfl⟩
  · obtain ⟨other, inside, ballot, part⟩ := signed_part (same.symm ▸ counted) signed s.collected
    refine .inl ⟨other, inside, (SumInput.collect_ok s.collected).2 other inside, ballot.trans same, ?_⟩
    obtain ⟨width, _, _, _, _, _, mapped⟩ := SumAggregate.read_ok read
    have bound : j < marks.length := width ▸ hj
    have bound' : j < (marks.map ShuffleOpening.encode).length := by simpa using bound
    change rowValue x j (marks.map ShuffleOpening.encode ++ _) = _
    simp only [rowValue, List.getElem?_append_left bound', List.getElem?_map,
      List.getElem?_eq_getElem bound, Option.map_some, Option.getD_some, part, partValue, read,
      ShuffleOpening.decode_encode (read_member mapped (List.getElem_mem bound))]
  · refine .inr ⟨absent, ?_⟩
    have bound : j < s.shape.columns + s.shape.textCiphertexts := by omega
    have one : ShuffleOpening.decode (point 1, point 1) = ⟨1,1⟩ :=
      ShuffleOpening.decode_encode (ct := ⟨1,1⟩) ⟨member_one, member_one⟩
    simp [rowValue, bound, one, clear_one]

end SafeVote.Format2.OpenDecrypt

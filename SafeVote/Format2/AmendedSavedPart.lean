import SafeVote.Format2.FinalResponse
import SafeVote.Format2.AmendedTallySound

/-! # A saved signed contest in an amended count

The selected receipt and the matching original slot are explicit premises.
Amendments may remove a contest and later restore it under the same id.
Keep the original slot for its bytes and test every intervening void. -/
namespace SafeVote.Format2.AmendedTally
open Profile Cbor AmendedCanvass

/-- For an actual returned contest, identify whether a selected saved ballot
    contributes, including when the count has no groups. Every contribution
    at its log position uses its original part, or two distinct attachment
    strings hash to the same value. Equality of trackers alone is insufficient. -/
theorem Checked.saved_part {pin code : Digest} {base : AmendedCanvass.Input}
    {v : AmendedCanvass.Checked .test pin code base} {suffix : TallyLog.Input}
    (t : Checked v suffix) {ri : Nat} {out : Tally.Result}
    (returned : t.results[ri]? = some out)
    {y : AdmissionWire.Input} {s : Pending.Saved} (r : Pending.Checked pin code y s)
    (hit : Pending.classify y s = .exact)
    (same : base.admission.rules.entries[s.position]? = y.rules.entries[s.position]?)
    {b : AmendedScan.Receipt} (selected : b ∈ v.selected) (position : b.position = s.position)
    {i : Nat} {part : Bytes} (attached : s.ballot.body.parts[i]? = some part)
    (reference : r.header.parts.val[i]? = some (out.contest, ContestProof.digest part)) :
    b.tracker = s.tracker ∧
    ∃ row, suffix.rows[ri]? = some row ∧
    ∃ verified : Verified v
        ((suffix.rows.take ri).foldl TallyLog.advance (TallyLog.startWith v.schedule.canvass)) row,
      out = Tally.result verified.auth.signed.body verified.auth.unknown ∧
      ∃ item, base.admission.ballots[Pending.bodyIndex base.admission s.position]? = some item ∧
      ((item = s.ballot.body ∧ b.header = r.header ∧
        ∃ style ∈ v.audit.timeline.view.current.checked.election.styles,
          style.ballot.id = r.header.styleId ∧
          let inputs := verified.grouped.collected.inputs
          ((∃ c ∈ inputs, c.ballot.position = s.position) ↔
            out.contest ∈ style.ballot.contests.map ContestShape.id ∧
            out.contest ∉ DefinitionSelection.voided r.header.state.toNat
              v.audit.timeline.view.changes) ∧
          (∀ c ∈ inputs, c.ballot.position = s.position → c.part = part)) ∨
        Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
          (item.header :: item.credential :: item.parts)) := by
  obtain ⟨row, located, verified, result⟩ := t.checked.atIndex returned
  obtain ⟨index, receipt, unique⟩ := v.receipt_index selected
  obtain ⟨entry, item, raw, evidence, count, ⟨source⟩⟩ := v.audit.trace.source receipt
  rw [position, same, (r.classification.2.1.mp hit).1] at raw
  have entryEq : s.ballot.decoded = entry := LogEntry.codec.encode_injective
    (by
      rw [← s.ballot.canonical]
      exact Nat.lt_of_le_of_lt (LogEntry.decode_ok s.ballot.parsed).2 (by decide))
    (s.ballot.canonical.symm.trans (Option.some.inj raw))
  subst entry
  rw [position] at count
  refine ⟨source.tracker.trans r.identified, row, located, verified, result, item, ?_, ?_⟩
  · rw [Pending.bodyIndex, count, evidence]
  obtain ⟨_, _, _, _, _, ⟨update⟩⟩ := r.authorized
  obtain ⟨original⟩ := update.checked.2.2.2.1
  obtain ⟨later⟩ := source.update.checked.2.2.2.1
  rcases original.checked.same_attachments (left := s.ballot.body) (right := item) later.checked
      with ⟨bytes, header⟩ | collision
  · have h := later.same.symm.trans (header.symm.trans original.same)
    obtain ⟨_, style, listed, named, kept⟩ := source.retained
    refine .inl ⟨bytes.symm, h, style, listed, named.trans (congrArg BallotHeader.styleId h), ?_⟩
    have contest := congrArg Tally.Result.contest result
    change out.contest = verified.auth.signed.body.contestId at contest
    have declared : out.contest ∈ v.audit.timeline.view.current.checked.election.contests.map
        (fun c => c.shape.id) := by
      refine List.mem_map.mpr ⟨_, List.mem_of_find?_eq_some verified.grouped.declared, ?_⟩
      have sameName := List.find?_some verified.grouped.declared
      exact (eq_of_beq sameName).trans contest.symm
    have sameReceipt (o : AmendedScan.Receipt) (mem : o ∈ v.selected)
        (pos : o.position = s.position) : o = b := by
      obtain ⟨j, other, _⟩ := v.receipt_index mem
      rw [unique j o other (pos.trans position.symm)] at other
      exact Option.some.inj (other.symm.trans receipt)
    constructor
    · constructor
      · rintro ⟨c, mem, pos⟩
        obtain ⟨o, sel, hash, retained, ballot, _⟩ := verified.grouped.collected.source c mem
        rw [ballot] at pos
        rw [sameReceipt o sel pos, ← contest] at retained
        have ok := ((kept _).mp retained).2.2
        rw [h] at ok
        exact ok
      · rintro ⟨inStyle, live⟩
        have ret : (out.contest, ContestProof.digest part) ∈ b.retained := by
          rw [kept, h]
          exact ⟨List.mem_of_getElem? reference, declared, inStyle, live⟩
        have present : asBallot b ∈ verified.grouped.collected.inputs.map
            SumInput.Contribution.ballot := by
          rw [verified.grouped.collected.ordered, ← contest]
          exact List.mem_map_of_mem (List.mem_filter.mpr
            ⟨selected, List.any_eq_true.mpr ⟨_, ret, beq_self_eq_true _⟩⟩)
        obtain ⟨c, mem, ballot⟩ := List.mem_map.mp present
        exact ⟨c, mem, by rw [ballot]; exact position⟩
    · intro c mem pos
      obtain ⟨o, sel, hash, _, ballot, signed, partEq, _⟩ :=
        verified.grouped.collected.source c mem
      rw [ballot] at pos
      cases sameReceipt o sel pos
      have indexEq := unique signed.index _ signed.receipt rfl
      have itemEq := Option.some.inj (signed.attached.symm.trans (indexEq.symm ▸ evidence))
      rw [← h, contest] at reference
      have slot := signed.unique i _ reference
      have actual := signed.part
      rw [itemEq, ← bytes, ← slot, attached] at actual
      exact partEq.trans (Option.some.inj actual).symm
  · exact .inr collision

end SafeVote.Format2.AmendedTally

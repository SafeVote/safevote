import SafeVote.Format2.AmendedDispute
import SafeVote.Format2.AmendedSavedPart

/-! # Reading a saved ballot back from an amended tally -/
namespace SafeVote.Format2.AmendedDispute
open Profile
variable {pin code : Digest} {admission final : Bytes} {y : AdmissionWire.Input}

-- This is definitionally the verifier's private receipt lookup.
private theorem receipt_ok {rows : List AmendedScan.Receipt} {position : Nat}
    {tracker : Digest} {revision : UInt64} {u : Unit}
    (ok : (do
      let [r] := rows.filter (fun r => r.position == position) | throw "row.missing"
      require (r.tracker == tracker && r.header.revision == revision) "row.missing" : Check Unit) =
        .ok u) :
    ∃ b ∈ rows, b.position = position ∧ b.tracker = tracker ∧ b.header.revision = revision ∧
      ∀ c ∈ rows, c.position = position → c = b := by
  split at ok
  · rename_i b eq
    have h := Profile.Checked.require_ok.mp ok
    simp only [Bool.and_eq_true, beq_iff_eq] at h
    have mem : b ∈ rows.filter (fun r => r.position == position) := by rw [eq]; simp
    obtain ⟨inside, pos⟩ := List.mem_filter.mp mem
    refine ⟨b, inside, eq_of_beq pos, h.1, h.2, ?_⟩
    intro c hc same
    have hit : c ∈ rows.filter (fun r => r.position == position) :=
      List.mem_filter.mpr ⟨hc, by simp [same]⟩
    rwa [eq, List.mem_singleton] at hit
  · contradiction

/-- Both consistent verdicts identify a unique final receipt. Selection
    is membership of that receipt, even if all its parts were voided. -/
theorem consistent_receipt {verdict : Ballot} {position : Nat} {tracker : Digest} {revision : UInt64}
    (read : AdmissionWire.read admission = .ok y) (valid : position < y.rules.entries.length)
    (ok : verify pin code position tracker revision admission final =
      .ok ⟨.consistent, verdict, none⟩) :
    ∃ f : AmendedTally.View .test pin code,
      AmendedTally.read .test pin code final = .ok f ∧
      y.rules.locked = f.base.admission.rules.locked ∧
      y.rules.changes = f.base.admission.rules.changes.take y.rules.changes.length ∧
      (f.base.admission.rules.entries.take f.closed.certified.voting.body.size.toNat).take
        y.rules.entries.length = y.rules.entries ∧
      position < f.closed.certified.voting.body.size.toNat ∧
      f.base.admission.rules.entries[position]? = y.rules.entries[position]? ∧
      ∃ b ∈ f.closed.audit.receipts, b.position = position ∧ b.tracker = tracker ∧
        b.header.revision = revision ∧
        (verdict = .selected ↔ b ∈ f.closed.selected) ∧
        (verdict = .excluded ↔ b ∉ f.closed.selected) := by
  unfold verify at ok
  obtain ⟨_, initial, ok⟩ := Profile.Checked.bind_ok.mp ok
  cases Except.ok.inj (initial.symm.trans read)
  obtain ⟨admitted, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨f, tally, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, locked, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, changes, ok⟩ := Profile.Checked.bind_ok.mp ok
  dsimp only at ok
  let n := f.closed.certified.voting.body.size.toNat
  let compare := Dispute.compareHistory y.rules.entries (f.base.admission.rules.entries.take n)
  have prefixOf (h : compare.1 = .consistent) (d : compare.2 = none) :
      (f.base.admission.rules.entries.take n).take y.rules.entries.length = y.rules.entries ∧
        position < n := by
    have classified := Dispute.compareHistory_classified y.rules.entries
      (f.base.admission.rules.entries.take n)
    have eq : compare = (.consistent, none) := Prod.ext h d
    unfold compare at eq
    rw [eq] at classified
    cases classified with
    | consistent shared =>
      have length := congrArg List.length shared
      simp only [List.length_take] at length
      exact ⟨shared, by omega⟩
  split at ok
  · rename_i outside
    obtain ⟨_, _, done⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨h, _, d⟩ := Finding.mk.inj (Profile.Checked.pure_ok.mp done)
    exact False.elim (Nat.not_le_of_lt (prefixOf h d).2 outside)
  split at ok
  · rename_i conflict
    obtain ⟨_, _, done⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨h, _, d⟩ := Finding.mk.inj (Profile.Checked.pure_ok.mp done)
    change Dispute.slotConflict _ _ position compare = true at conflict
    rw [show compare = (.consistent, none) from Prod.ext h d] at conflict
    contradiction
  obtain ⟨u, checked, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, found, done⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨history, rfl, first⟩ := Finding.mk.inj (Profile.Checked.pure_ok.mp done)
  obtain ⟨shared, before⟩ := prefixOf history first
  refine ⟨f, tally, eq_of_beq (Profile.Checked.require_ok.mp locked), ?_, shared, before, ?_, ?_⟩
  · rw [first] at changes
    exact eq_of_beq (Profile.Checked.require_ok.mp changes)
  · simpa [List.getElem?_take, valid, before] using congrArg (fun xs => xs[position]?) shared
  · obtain ⟨b, mem, pos, tag, rev, unique⟩ := receipt_ok
      (rows := f.closed.audit.receipts) (position := position) (tracker := tracker)
      (revision := revision) (u := u) checked
    refine ⟨b, mem, pos, tag, rev, ?_⟩
    rw [← Profile.Checked.pure_ok.mp found]
    split
    · rename_i hit
      obtain ⟨c, member, fields⟩ := List.any_eq_true.mp hit
      simp only [Bool.and_eq_true, beq_iff_eq] at fields
      rw [unique c (f.closed.original c member) fields.1.1] at member
      simp [member]
    · rename_i miss
      have absent : b ∉ f.closed.selected := fun member =>
        miss (List.any_eq_true.mpr ⟨b, member, by simp [pos, tag, rev]⟩)
      simp [absent]

/-- A consistent, selected finding identifies a receipt before voting close.
    The entire saved entry sequence and its signed amendment pairs agree
    byte for byte, even if the final election has since changed. -/
theorem consistent_selected {position : Nat} {tracker : Digest} {revision : UInt64}
    (read : AdmissionWire.read admission = .ok y) (valid : position < y.rules.entries.length)
    (ok : verify pin code position tracker revision admission final =
      .ok ⟨.consistent, .selected, none⟩) :
    ∃ f : AmendedTally.View .test pin code,
      AmendedTally.read .test pin code final = .ok f ∧
      y.rules.locked = f.base.admission.rules.locked ∧
      y.rules.changes = f.base.admission.rules.changes.take y.rules.changes.length ∧
      (f.base.admission.rules.entries.take f.closed.certified.voting.body.size.toNat).take
        y.rules.entries.length = y.rules.entries ∧
      position < f.closed.certified.voting.body.size.toNat ∧
      f.base.admission.rules.entries[position]? = y.rules.entries[position]? ∧
      ∃ b ∈ f.closed.selected, b.position = position ∧ b.tracker = tracker ∧
        b.header.revision = revision := by
  obtain ⟨f, tally, locked, changes, shared, before, same, b, _, pos, tag, rev, selected, _⟩ :=
    consistent_receipt read valid ok
  exact ⟨f, tally, locked, changes, shared, before, same, b, selected.mp rfl, pos, tag, rev⟩

/-- No assumption of a matching final entry or a selected receipt is needed.
    For a returned contest referenced by an exact saved ballot, participation
    requires both final style membership and survival of every intervening
    amendment. A different set of attachments yields an explicit collision. -/
theorem selected_part {s : Pending.Saved} (r : Pending.Checked pin code y s)
    (hit : Pending.classify y s = .exact) (read : AdmissionWire.read admission = .ok y)
    (ok : verify pin code s.position s.tracker r.header.revision admission final =
      .ok ⟨.consistent, .selected, none⟩)
    {f : AmendedTally.View .test pin code} (tally : AmendedTally.read .test pin code final = .ok f)
    {ri : Nat} {out : Tally.Result} (returned : f.tally.results[ri]? = some out)
    {i : Nat} {part : Bytes} (attached : s.ballot.body.parts[i]? = some part)
    (reference : r.header.parts.val[i]? = some (out.contest, ContestProof.digest part)) :
    ∃ b ∈ f.closed.selected, b.position = s.position ∧ b.tracker = s.tracker ∧
    ∃ row, f.suffix.rows[ri]? = some row ∧
    ∃ verified : AmendedTally.Verified f.closed
        ((f.suffix.rows.take ri).foldl TallyLog.advance
          (TallyLog.startWith f.closed.schedule.canvass)) row,
      out = Tally.result verified.auth.signed.body verified.auth.unknown ∧
      ∃ item, f.base.admission.ballots[Pending.bodyIndex f.base.admission s.position]? = some item ∧
      ((item = s.ballot.body ∧ b.header = r.header ∧
        ∃ style ∈ f.closed.audit.timeline.view.current.checked.election.styles,
          style.ballot.id = r.header.styleId ∧
          let inputs := verified.grouped.collected.inputs
          ((∃ c ∈ inputs, c.ballot.position = s.position) ↔
            out.contest ∈ style.ballot.contests.map ContestShape.id ∧
            out.contest ∉ DefinitionSelection.voided r.header.state.toNat
              f.closed.audit.timeline.view.changes) ∧
          (∀ c ∈ inputs, c.ballot.position = s.position → c.part = part)) ∨
        Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
          (item.header :: item.credential :: item.parts)) := by
  obtain ⟨valid, _⟩ := List.getElem?_eq_some_iff.mp (r.classification.2.1.mp hit).1
  obtain ⟨_, checked, _, _, _, _, same, b, selected, position, _⟩ :=
    consistent_selected read valid ok
  cases Except.ok.inj (checked.symm.trans tally)
  exact ⟨b, selected, position,
    f.tally.saved_part returned r hit same selected position attached reference⟩

end SafeVote.Format2.AmendedDispute

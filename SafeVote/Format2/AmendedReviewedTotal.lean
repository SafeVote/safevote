import SafeVote.Format2.AmendedDisputeProof
import SafeVote.Format2.ReviewedTotal

/-! # A reviewed option in an amended count

The original column comes from the signed submission. The amended canvass
decides whether its contest part survives. Only then does the signed cell
partition locate its group and the occurrence within the group's matrix. -/
namespace SafeVote.Format2
open Profile Cbor ContestProof SumInput

namespace AmendedTally
variable {pin code : Digest} {f : View .test pin code}
  {ri : Nat} {out : Tally.Result} {s : Pending.Saved}

/-- Identify the signed group and matrix position, not just a ciphertext
    equal to the one in the submission. Only the other rows need openings. -/
def View.IncludesMark (f : View .test pin code) (ri : Nat) (out : Tally.Result)
    (s : Pending.Saved) (part : Bytes) (j nonce bit : Nat) : Prop :=
  let timeline := f.closed.audit.timeline
  ∃ gi reported, ∃ e : GroupEvidence f.tally ri gi out reported,
    ∃ k : Nat, ∃ c : Contribution, ∃ row : List Cipher, ∃ n : Nat,
      (e.verified.grouped.collected.inputs.filter (fun a => reported.1.cells.contains a.cell))[k]? =
        some c ∧ c.ballot.position = s.position ∧ c.ballot.tracker = s.tracker.val ∧
      c.part = part ∧
      e.matrix[k]? = some row ∧
      row[j]? = some (int4096.lifted timeline.ceremony.keys.joint nonce bit) ∧
      reported.2[j]? = some n ∧
      Tally.MarkedColumn timeline.ceremony.keys.joint
        timeline.start.checked.election.authorities.threshold.toNat
        reported.1.ballots e.matrix e.shares k j n bit

/-- Keep the very same verified row used by the amended selection proof,
    even when other ballots have identical parts or reporting cells. -/
private theorem locate {source : TallyLog.Row}
    (returned : f.tally.results[ri]? = some out) (loc : f.suffix.rows[ri]? = some source)
    (v : Verified f.closed
      ((f.suffix.rows.take ri).foldl TallyLog.advance (TallyLog.startWith f.closed.schedule.canvass))
      source)
    (result : out = Tally.result v.auth.signed.body v.auth.unknown)
    {c : Contribution} (mem : c ∈ v.grouped.collected.inputs) (position : c.ballot.position = s.position)
    (tracker : c.ballot.tracker = s.tracker.val)
    {shape : ContestShape} {columns proofs limits : List Value} {j nonce bit : Nat}
    (bound : BallotPart.bind shape (digest c.part) c.part =
      .ok (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]))
    (marked : columns[j]? = some (ciphertext
      (int4096.lifted f.closed.audit.timeline.ceremony.keys.joint nonce bit))) :
    f.IncludesMark ri out s c.part j nonce bit := by
  have cell := (v.grouped.partition.exactCells c.cell).mpr (List.mem_map_of_mem mem)
  obtain ⟨g, member, inside⟩ := List.mem_flatMap.mp cell
  obtain ⟨gi, atGroup⟩ := List.mem_iff_getElem?.mp member
  obtain ⟨cts, computed, size, product, _⟩ := v.grouped.products.atGroup gi g atGroup
  rw [List.getElem?_map] at atGroup
  obtain ⟨⟨group, totals, shares⟩, signed, rfl⟩ := Option.map_eq_some_iff.mp atGroup
  obtain ⟨opened⟩ := v.combined.atIndex signed computed
  rw [Nat.zero_add] at opened
  obtain ⟨_, _, matrix, decoded, height, _⟩ := SumAggregate.aggregate_ok product
  have found : out.groups[gi]? = some (group, totals) := by
    rw [result, Tally.result, List.getElem?_map, signed]; rfl
  let e : GroupEvidence f.tally ri gi out (group, totals) :=
    ⟨returned, found, source, loc, v, result, shares, signed, cts, computed, size,
      product, opened, matrix, decoded⟩
  have inGroup : c ∈ v.grouped.collected.inputs.filter (fun a => group.cells.contains a.cell) :=
    List.mem_filter.mpr ⟨mem, List.contains_iff_mem.mpr inside⟩
  obtain ⟨k, slot⟩ := List.mem_iff_getElem?.mp inGroup
  have hk : k < matrix.length := by
    rw [height, parts, List.length_map]
    exact (List.getElem?_eq_some_iff.mp slot).choose
  have atRow := List.getElem?_eq_getElem hk
  obtain ⟨input⟩ := e.signed_row atRow
  have read := input.read
  rw [Option.some.inj (input.slot.symm.trans slot)] at read
  have atCol := read_mark bound marked f.closed.audit.timeline.ceremony.keys.member read
  have hj : j < totals.length := by
    rw [show totals.length = (matrix[k]).length from
      opened.width.trans (SumAggregate.read_ok read).1.symm]
    exact (List.getElem?_eq_some_iff.mp atCol).choose
  have claimed := List.getElem?_eq_getElem hj
  exact ⟨gi, _, e, k, c, _, _, slot, position, tracker, rfl, atRow, atCol, claimed,
    Tally.marked_column atRow atCol (fun {_ _} => e.honest_total claimed)⟩

/-- A row at this ballot position in any reported group, without a
    constraint on the part, ciphertext or total. -/
def View.HasRow (f : View .test pin code) (ri : Nat) (out : Tally.Result)
    (position : Nat) : Prop :=
  ∃ gi reported, ∃ e : GroupEvidence f.tally ri gi out reported,
    ∃ c ∈ e.verified.grouped.collected.inputs.filter (fun a => reported.1.cells.contains a.cell),
      c.ballot.position = position

/-- A voided contest is absent from every group, including when a later
    amendment restores it. For a survivor, give the exact column and sum.
    Different attachment bytes would have to collide. -/
def View.MarkOutcome (f : View .test pin code) (ri : Nat) (out : Tally.Result)
    (s : Pending.Saved) (header : BallotHeader) (part : Bytes) (j nonce bit : Nat) : Prop :=
  ∃ item, f.base.admission.ballots[Pending.bodyIndex f.base.admission s.position]? = some item ∧
  ((item = s.ballot.body ∧
    ∃ style ∈ f.closed.audit.timeline.view.current.checked.election.styles,
      style.ballot.id = header.styleId ∧
      let survives := out.contest ∈ style.ballot.contests.map ContestShape.id ∧
        out.contest ∉ DefinitionSelection.voided header.state.toNat
          f.closed.audit.timeline.view.changes
      (f.HasRow ri out s.position ↔ survives) ∧
      (survives → f.IncludesMark ri out s part j nonce bit)) ∨
    Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
      (item.header :: item.credential :: item.parts))

private theorem selected_mark {y : AdmissionWire.Input} {admission final : Bytes}
    {i j nonce bit : Nat} {part : Bytes} {shape : ContestShape} {columns proofs limits : List Value}
    (r : Pending.Checked pin code y s) (hit : Pending.classify y s = .exact)
    (read : AdmissionWire.read admission = .ok y)
    (ok : AmendedDispute.verify pin code s.position s.tracker r.header.revision admission final =
      .ok ⟨.consistent, .selected, none⟩)
    (tally : AmendedTally.read .test pin code final = .ok f)
    (returned : f.tally.results[ri]? = some out)
    (attached : s.ballot.body.parts[i]? = some part)
    (reference : r.header.parts.val[i]? = some (out.contest, digest part))
    (bound : BallotPart.bind shape (digest part) part =
      .ok (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]))
    (marked : columns[j]? = some (ciphertext
      (int4096.lifted f.closed.audit.timeline.ceremony.keys.joint nonce bit))) :
    f.MarkOutcome ri out s r.header part j nonce bit := by
  obtain ⟨b, selected, position, tracker, source, loc, v, result, item, found, same⟩ :=
    AmendedDispute.selected_part r hit read ok tally returned attached reference
  refine ⟨item, found, ?_⟩
  rcases same with ⟨bytes, _, style, listed, named, present, original⟩ | collision
  · refine .inl ⟨bytes, style, listed, named, ?_⟩
    dsimp only
    suffices includeMark : (∃ c ∈ v.grouped.collected.inputs, c.ballot.position = s.position) →
        f.IncludesMark ri out s part j nonce bit by
      refine ⟨⟨?_, ?_⟩, fun h => includeMark (present.mpr h)⟩
      · rintro ⟨_, _, e, c, mem, pos⟩
        have name : out.contest = v.auth.signed.body.contestId := congrArg Tally.Result.contest result
        have seen : c.ballot ∈ v.grouped.collected.inputs.map Contribution.ballot := by
          rw [v.grouped.collected.ordered, ← name, ← e.authenticated.2.2.2.2]
          exact List.mem_map_of_mem (List.mem_filter.mp mem).1
        obtain ⟨c', member, ballot⟩ := List.mem_map.mp seen
        exact present.mp ⟨c', member, by rw [ballot, pos]⟩
      · intro h
        obtain ⟨gi, reported, e, _, c, _, _, slot, pos, _⟩ := includeMark (present.mpr h)
        exact ⟨gi, reported, e, c, List.mem_of_getElem? slot, pos⟩
    rintro ⟨c, mem, pos⟩
    have exactPart := original c mem pos
    rw [← exactPart] at bound ⊢
    apply locate returned loc v result mem pos _ bound marked
    obtain ⟨other, sel, _, _, ballot, _⟩ := v.grouped.collected.source c mem
    obtain ⟨_, receipt, unique⟩ := f.closed.receipt_index selected
    obtain ⟨k, receipt', _⟩ := f.closed.receipt_index sel
    rw [ballot] at pos ⊢
    rw [unique k other receipt' (pos.trans position.symm)] at receipt'
    cases Option.some.inj (receipt'.symm.trans receipt)
    exact congrArg Subtype.val tracker
  · exact .inr collision

end AmendedTally

namespace DraftPresentation
open DraftBallot
variable {pin code : Digest} {x y : AdmissionWire.Input} {s : Pending.Saved}
  {f : AmendedTally.View .test pin code}

/-- For a returned contest, bind the original reviewed option to the
    amended group's column if it survives, or show that the ballot has no
    row for that contest. The group total is conditional on the remaining
    openings, the sum bound and honest shares described by MarkedColumn.
    The history, election key and attachment comparisons retain their
    explicit hash-collision alternatives. -/
theorem Position.reviewed_amended_total {handle : Digest}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential}
    {i : Nat} {shape : ContestShape} {c : Definition.Contest} {id : Token}
    {request : DraftSelection.Request} {raw : Bytes} {seed : Nonce.Seed}
    (p : Position c id) (accepted : DraftSelection.packet a request = .ok raw)
    {m : DraftChoices.Mapped a raw} (resolved : DraftChoices.resolve a raw = .ok m)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c)
    {d : Reviewed a.snapshot Audit.work}
    (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes}
    (taken : DraftSession.TookReview (a := a) token w d)
    {submission admission final : Bytes}
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok submission))
    (saved : SubmissionWire.read submission = .ok s.ballot)
    (checked : Pending.Checked pin code y s)
    (position : s.position = v.timeline.checkpoint.checkpoint.size)
    (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
    (hit : Pending.classify y s = .exact)
    (read : AdmissionWire.read admission = .ok y)
    (compared : AmendedDispute.verify pin code s.position s.tracker checked.header.revision admission final =
      .ok ⟨.consistent, .selected, none⟩)
    (tally : AmendedTally.read .test pin code final = .ok f)
    {ri : Nat} {out : Tally.Result} (returned : f.tally.results[ri]? = some out)
    (named : out.contest = shape.id) :
    let binding := BallotHeader.binding a.snapshot.binding.amendment checked.header
    let ctx : Nonce.Context := ⟨seed, binding.digest, shape.id⟩
    let nonce := Nonce.derive .int4096 ctx (.enc p.index.toUInt64)
    (y.rules.entries.take (s.position + 1) = x.rules.entries ++ [s.ballot.entry] ∨
      Log.CollideIn (Log.mthInputs (y.rules.entries.take s.position)) (Log.mthInputs x.rules.entries)) ∧
    ∃ r : ChoiceWire.Contest, ∃ part,
      request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      s.ballot.body.parts[i]? = some part ∧
      checked.header.parts.val[i]? = some (shape.id, digest part) ∧
      ((a.snapshot.key = f.closed.audit.timeline.ceremony.keys.joint ∧
        f.MarkOutcome ri out s checked.header part p.index nonce.val
          (if id ∈ r.selected.val then 1 else 0)) ∨
       (a.snapshot.key ≠ f.closed.audit.timeline.ceremony.keys.joint ∧
        Log.Collide a.request.history.keyInput
          (ElectionContext.keysInput
            (ElectionContext.roll (ElectionContext.definition f.closed.audit.timeline.start.pin)
              (digest f.base.admission.rules.head))
            f.closed.audit.timeline.ceremony.digest f.closed.audit.timeline.ceremony.keys))) := by
  constructor
  · exact (checked.reviewed_append v position root hit).2.imp_left (fun h => h.2.1)
  obtain ⟨completed, ok, _, body⟩ := SubmissionWire.routed_input m made taken routed saved
  obtain ⟨_, encoded, _, _, r, part, columns, proofs, limits, _, _, choice, atPart, ref, _,
    bound, _, marked, _⟩ := p.submitted_response accepted resolved row active made taken ok
  obtain ⟨_, _, _, limit, headerBytes, _⟩ := BallotHeader.bind_ok checked.bound
  have header : checked.header = completed.header := BallotHeader.codec.encode_injective
    (by rw [← headerBytes]; exact Nat.lt_of_le_of_lt limit (by decide))
    (headerBytes.symm.trans ((congrArg LockedLog.Earlier.header body).trans encoded))
  have attached := (congrArg (fun b : LockedLog.Earlier => b.parts[i]?) body).trans atPart
  have reference := (congrArg (fun h : BallotHeader => h.parts.val[i]?) header).trans ref
  refine ⟨r, part, choice, attached, reference, ?_⟩
  by_cases joint : a.snapshot.key = f.closed.audit.timeline.ceremony.keys.joint
  · refine .inl ⟨joint, ?_⟩
    rw [← named] at reference
    rw [joint, ← header] at marked
    exact AmendedTally.selected_mark checked hit read compared tally returned attached
      reference bound marked
  · have same := a.bound.1.trans f.closed.ballotCode_eq.symm
    exact .inr ⟨joint, fun equal => joint (ElectionContext.keysInput_fixes equal).2.2.2,
      Subtype.mk.inj same⟩

end DraftPresentation
end SafeVote.Format2

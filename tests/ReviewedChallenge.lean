import SafeVote.Format2.ReviewedSelection

open SafeVote SafeVote.Format2 SafeVote.Profile

/- Check that both end-to-end proofs compose at the actual reviewed and
   reported positions. No separately supplied group, share keys, openings
   or sum bound may be needed to obtain the challenge disjunction. -/
section Reviewed
open Cbor DraftBallot DraftPresentation

variable {pin code handle : Digest} {x y : AdmissionWire.Input} {s : Pending.Saved}
  {v : AdmissionReport.Checked .test pin code x} {credential : Bytes}
  {a : AuthenticatedDraft.Authorized v handle credential}
  {i : Nat} {shape : ContestShape} {c : Definition.Contest} {id : Token}
  {request : DraftSelection.Request} {raw : Bytes} {seed : Nonce.Seed}
  (p : Position c id) (accepted : DraftSelection.packet a request = .ok raw)
  {m : DraftChoices.Mapped a raw} (resolved : DraftChoices.resolve a raw = .ok m)
  (row : a.style.ballot.contests[i]? = some shape)
  (active : (AuthenticatedDraft.current v).contests.find? (fun t => t.shape.id == shape.id) = some c)
  {d : Reviewed a.snapshot Audit.work} (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
  {token : DraftSession.Token} {w : Void IO.RealWorld}
  {definition election evidence signature submission admission final : Bytes}
  (taken : DraftSession.TookReview (a := a) token w d)
  (routed : DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
    some (.ok submission))
  (saved : SubmissionWire.read submission = .ok s.ballot)
  (checked : Pending.Checked pin code y s)
  (position : s.position = v.timeline.checkpoint.checkpoint.size)
  (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
  (hit : Pending.classify y s = .exact) (read : AdmissionWire.read admission = .ok y)

include accepted resolved row active made taken routed saved position root hit read

example {f : TallyReport.View .test pin code}
    (compared : Dispute.verify pin code s.position s.tracker checked.header.revision admission final =
      .ok ⟨.consistent, .counted, none⟩)
    (tally : TallyReport.read .test pin code final = .ok f) :
    (∃ r, request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      ∃ ri gi out group, ∃ e : Tally.GroupEvidence f.tally ri gi out group, ∃ k b n,
        out.contest = shape.id ∧
        (e.verified.grouped.inputs.filter (fun a => group.1.cells.contains a.cell))[k]? = some b ∧
        b.ballot.position = s.position ∧ group.2[p.index]? = some n ∧
        Tally.ReviewedBinary (Tally.parameters f.closed) out.contest gi group.1.ballots
          e.matrix e.shares k p.index n (if id ∈ r.selected.val then 1 else 0) (e.SelectionHit p.index)) ∨
    (∃ item, f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows s.position]? = some item ∧
      Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
        (item.header :: item.credential :: item.parts)) ∨
    Log.Collide a.request.history.keyInput
      (ElectionContext.keysInput
        (ElectionContext.roll (ElectionContext.definition pin) (ContestProof.digest f.base.snapshot.rollHead))
        f.closed.admitted.result.digest f.closed.admitted.result.keys) := by
  obtain ⟨r, _, choice, _, _, result⟩ := p.reviewed_total_pinned accepted resolved row active
    made taken routed saved checked position root hit read compared tally
  rcases result with ⟨_, included⟩ | ⟨_, collision⟩
  · rcases included.bit_total with
      ⟨ri, gi, out, group, e, k, b, _, n, name, slot, pos, _, _, _, _, _, claimed, total⟩ | collision
    · exact .inl ⟨r, choice, ri, gi, out, group, e, k, b, n, name, slot, pos, claimed,
        e.reviewed_binary claimed total⟩
    · exact .inr (.inl collision)
  · exact .inr (.inr collision)

example {f : AmendedTally.View .test pin code}
    (compared : AmendedDispute.verify pin code s.position s.tracker checked.header.revision admission final =
      .ok ⟨.consistent, .selected, none⟩)
    (tally : AmendedTally.read .test pin code final = .ok f)
    {ri : Nat} {out : Tally.Result} (returned : f.tally.results[ri]? = some out)
    (named : out.contest = shape.id) :
    (∃ item, f.base.admission.ballots[Pending.bodyIndex f.base.admission s.position]? = some item ∧
      ((∃ style ∈ f.closed.audit.timeline.view.current.checked.election.styles,
          style.ballot.id = checked.header.styleId ∧
          let survives := out.contest ∈ style.ballot.contests.map ContestShape.id ∧
            out.contest ∉ DefinitionSelection.voided checked.header.state.toNat
              f.closed.audit.timeline.view.changes
          (f.HasRow ri out s.position ↔ survives) ∧
          (survives → ∃ r, request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
            ∃ gi group, ∃ e : AmendedTally.GroupEvidence f.tally ri gi out group, ∃ k b n,
              (e.verified.grouped.collected.inputs.filter
                (fun a => group.1.cells.contains a.cell))[k]? = some b ∧
              b.ballot.position = s.position ∧ e.verified.grouped.contest.canonical[p.index]? = some id ∧
              group.2[p.index]? = some n ∧
              Tally.ReviewedBinary (AmendedTally.parameters f.closed) out.contest gi group.1.ballots
                e.matrix e.shares k p.index n (if id ∈ r.selected.val then 1 else 0) (e.SelectionHit p.index))) ∨
        Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
          (item.header :: item.credential :: item.parts))) ∨
    Log.CollideIn (Log.mthInputs (y.rules.entries.take s.position)) (Log.mthInputs x.rules.entries) ∨
    (∃ epoch, f.closed.audit.timeline.epochAt? checked.header.state.toNat = some epoch ∧
      Log.Collide v.timeline.view.current.raw epoch.raw) ∨
    Log.Collide a.request.history.keyInput
      (ElectionContext.keysInput
        (ElectionContext.roll (ElectionContext.definition f.closed.audit.timeline.start.pin)
          (ContestProof.digest f.base.admission.rules.head))
        f.closed.audit.timeline.ceremony.digest f.closed.audit.timeline.ceremony.keys) := by
  obtain ⟨r, _, choice, _, _, result⟩ := p.reviewed_amended_option accepted resolved row active
    made taken routed saved checked position root hit read compared tally returned named
  apply result.imp_left
  rintro ⟨item, found, same⟩
  refine ⟨item, found, same.imp_left ?_⟩
  rintro ⟨_, style, listed, name, present, kept⟩
  refine ⟨style, listed, name, present, fun survives => ?_⟩
  obtain ⟨gi, group, e, k, b, n, slot, pos, _, _, option, claimed, total⟩ :=
    (kept survives).bit_total
  exact ⟨r, choice, gi, group, e, k, b, n, slot, pos, option, claimed, e.reviewed_binary claimed total⟩

end Reviewed

import SafeVote.Format2.AmendedDisputeProof

/-! # Reviewed responses at amended voting close

A selected ballot may lose every part. An excluded eligible ballot has a
later selected successor for its handle, with no fallback to its older parts.
The original responses are evidence about the submitted bytes, independently
of whether any of those bytes contribute to a tally. -/

namespace SafeVote.Format2
open Profile AmendedCanvass

variable {pin code : Digest} {base : AmendedCanvass.Input} {b : AmendedScan.Receipt}

/-- The replacement is a selected receipt, not just a later admission.
    A disqualified receipt need not have any successor. -/
theorem AmendedCanvass.Checked.eligible_successor (v : Checked .test pin code base)
    (member : b ∈ v.audit.receipts) (registered : b.header.handle.val ∈ handles (x := base) v.audit)
    (allowed : eligible (x := base) v.audit v.schedule (asBallot b))
    (excluded : b ∉ v.selected) :
    ∃ later ∈ v.selected, later.header.handle = b.header.handle ∧ b.position < later.position := by
  let choices := v.schedule.ballots.filter (eligible (x := base) v.audit v.schedule)
  have scheduled : asBallot b ∈ v.schedule.ballots := by
    rw [← v.aligned]
    exact List.mem_map_of_mem member
  have inside : asBallot b ∈ choices := List.mem_filter.mpr ⟨scheduled, allowed⟩
  cases found : choices.reverse.find? (fun c => c.handle == b.header.handle.val) with
  | none =>
    have absent := List.find?_eq_none.mp found (asBallot b) (List.mem_reverse.mpr inside)
    simp [asBallot] at absent
  | some c =>
    have selected : c ∈ v.selected.map asBallot := by
      rw [v.exactOrder]
      exact List.mem_filterMap.mpr ⟨b.header.handle.val, registered, found⟩
    obtain ⟨later, kept, rfl⟩ := List.mem_map.mp selected
    obtain ⟨same, pre, post, split, last⟩ := Canvass.last_iff.mp found
    refine ⟨later, kept, Subtype.ext (eq_of_beq same), ?_⟩
    have ordered := (Lifecycle.schedule_ordered v.scheduled).1.filter
      (eligible (x := base) v.audit v.schedule)
    unfold choices at inside split
    rw [split] at inside ordered
    rcases List.mem_append.mp inside with earlier | tail
    · exact (List.pairwise_append.mp ordered).2.2 (asBallot b) earlier (asBallot later) (.head _)
    rcases List.mem_cons.mp tail with eq | after
    · obtain ⟨i, loc, unique⟩ := v.receipt_index kept
      obtain ⟨j, other⟩ := List.mem_iff_getElem?.mp member
      rw [unique j b other (congrArg Canvass.Ballot.position eq)] at other
      exact False.elim (excluded ((Option.some.inj (loc.symm.trans other)) ▸ kept))
    · have no := last (asBallot b) after
      simp [asBallot] at no

namespace AmendedTally
variable {f : View .test pin code}

/-- For each returned contest, identify its authenticated input list.
    Every contribution at the saved position uses the original signed
    part at its own index, independent of the final contest order. -/
def View.Contributions (f : View .test pin code) (b : AmendedScan.Receipt)
    (item : LockedLog.Earlier) : Prop :=
  ∀ (ri : Nat) out, f.tally.results[ri]? = some out →
    ∃ row, f.suffix.rows[ri]? = some row ∧
    ∃ verified : Verified f.closed
        ((f.suffix.rows.take ri).foldl TallyLog.advance
          (TallyLog.startWith f.closed.schedule.canvass)) row,
      out = Tally.result verified.auth.signed.body verified.auth.unknown ∧
      let inputs := verified.grouped.collected.inputs
      ((∃ c ∈ inputs, c.ballot.position = b.position) ↔
        b ∈ f.closed.selected ∧ AmendedSum.participates out.contest b) ∧
      (∀ c ∈ inputs, c.ballot.position = b.position →
        ∀ (i : Nat) digest, b.header.parts.val[i]? = some (out.contest, digest) →
          item.parts[i]? = some c.part)

private theorem contributions {item : LockedLog.Earlier}
    (member : b ∈ f.closed.audit.receipts)
    (attached : f.base.admission.ballots[Pending.bodyIndex f.base.admission b.position]? = some item) :
    f.Contributions b item := by
  intro ri out returned
  obtain ⟨row, located, verified, rfl⟩ := f.tally.checked.atIndex returned
  refine ⟨row, located, verified, rfl, ?_⟩
  obtain ⟨j, receipt⟩ := List.mem_iff_getElem?.mp member
  have same (o : AmendedScan.Receipt) (sel : o ∈ f.closed.selected)
      (pos : (asBallot o).position = b.position) : o = b := by
    obtain ⟨k, hit, unique⟩ := f.closed.receipt_index sel
    rw [unique j b receipt pos.symm] at receipt
    exact Option.some.inj (hit.symm.trans receipt)
  constructor
  · constructor
    · rintro ⟨c, mem, pos⟩
      obtain ⟨o, sel, digest, retained, ballot, _⟩ := verified.grouped.collected.source c mem
      rw [ballot] at pos
      cases same o sel pos
      exact ⟨sel, List.any_eq_true.mpr ⟨_, retained, beq_self_eq_true _⟩⟩
    · rintro ⟨sel, participates⟩
      have present : asBallot b ∈ verified.grouped.collected.inputs.map
          SumInput.Contribution.ballot := by
        rw [verified.grouped.collected.ordered]
        exact List.mem_map_of_mem (List.mem_filter.mpr ⟨sel, participates⟩)
      obtain ⟨c, mem, ballot⟩ := List.mem_map.mp present
      exact ⟨c, mem, by rw [ballot]; rfl⟩
  · intro c mem pos i digest reference
    obtain ⟨o, sel, _, _, ballot, signed, part, _⟩ := verified.grouped.collected.source c mem
    rw [ballot] at pos
    cases same o sel pos
    have atBody := signed.attached
    rw [← signed.indexed] at atBody
    have eq := Option.some.inj (attached.symm.trans atBody)
    rw [eq, signed.unique i digest reference, part]
    exact signed.part

end AmendedTally

variable {y : AdmissionWire.Input} {s : Pending.Saved}

/-- The selector is evaluated against the amended canvass. Retention is
    an independent test for every original reference, so it also describes
    removed contests for which no count row is returned. -/
def Pending.Checked.AmendedDisposition (r : Pending.Checked pin code y s)
    (final : Bytes) (verdict : AmendedDispute.Ballot) : Prop :=
  ∃ f : AmendedTally.View .test pin code,
    AmendedTally.read .test pin code final = .ok f ∧
    y.rules.locked = f.base.admission.rules.locked ∧
    y.rules.changes = f.base.admission.rules.changes.take y.rules.changes.length ∧
    (f.base.admission.rules.entries.take f.closed.certified.voting.body.size.toNat).take
      y.rules.entries.length = y.rules.entries ∧
    s.position < f.closed.certified.voting.body.size.toNat ∧
    f.base.admission.rules.entries[s.position]? = some s.ballot.entry ∧
    ∃ b ∈ f.closed.audit.receipts, b.position = s.position ∧ b.tracker = s.tracker ∧
      b.header.revision = r.header.revision ∧ b.header.handle = r.header.handle ∧
      (verdict = .selected ↔ b ∈ f.closed.selected) ∧
      (verdict = .excluded ↔ b ∉ f.closed.selected) ∧
      (verdict = .selected ↔ Canvass.Last (fun a => a.handle == b.header.handle.val)
        (f.closed.schedule.ballots.filter
          (AmendedCanvass.eligible (x := f.base) f.closed.audit f.closed.schedule)) (asBallot b)) ∧
      (verdict = .excluded →
        AmendedCanvass.eligible (x := f.base) f.closed.audit f.closed.schedule (asBallot b) →
        ∃ later ∈ f.closed.selected,
          later.header.handle = r.header.handle ∧ s.position < later.position) ∧
      (∃ style ∈ f.closed.audit.timeline.view.current.checked.election.styles,
        style.ballot.id = b.header.styleId ∧
        ∀ part, part ∈ b.retained ↔ part ∈ b.header.parts.val ∧
          part.1 ∈ f.closed.audit.timeline.view.current.checked.election.contests.map
            (fun contest => contest.shape.id) ∧
          part.1 ∈ style.ballot.contests.map ContestShape.id ∧
          part.1 ∉ DefinitionSelection.voided b.header.state.toNat
            f.closed.audit.timeline.view.changes) ∧
      ∃ item, f.base.admission.ballots[Pending.bodyIndex f.base.admission s.position]? = some item ∧
        f.Contributions b item ∧
        ((item = s.ballot.body ∧ b.header = r.header) ∨
          Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
            (item.header :: item.credential :: item.parts))

/-- A checked exact retry and the real consistent SVX1 comparison suffice
    for both verdicts. No premise assumes a selected receipt or surviving part. -/
theorem Pending.Checked.amended_disposition {admission final : Bytes}
    {verdict : AmendedDispute.Ballot} (r : Pending.Checked pin code y s)
    (hit : Pending.classify y s = .exact) (read : AdmissionWire.read admission = .ok y)
    (compared : AmendedDispute.verify pin code s.position s.tracker r.header.revision admission final =
      .ok ⟨.consistent, verdict, none⟩) : r.AmendedDisposition final verdict := by
  have slot := (r.classification.2.1.mp hit).1
  obtain ⟨valid, _⟩ := List.getElem?_eq_some_iff.mp slot
  obtain ⟨f, tally, locked, changes, shared, before, same, b, member, pos, tag, rev, sel, excluded⟩ :=
    AmendedDispute.consistent_receipt read valid compared
  obtain ⟨index, receipt⟩ := List.mem_iff_getElem?.mp member
  obtain ⟨entry, item, raw, evidence, count, ⟨source⟩⟩ := f.closed.audit.trace.source receipt
  rw [pos, same, slot] at raw
  have entryEq : s.ballot.decoded = entry := LogEntry.codec.encode_injective
    (by
      rw [← s.ballot.canonical]
      exact Nat.lt_of_le_of_lt (LogEntry.decode_ok s.ballot.parsed).2 (by decide))
    (s.ballot.canonical.symm.trans (Option.some.inj raw))
  subst entry
  have attached : f.base.admission.ballots[Pending.bodyIndex f.base.admission b.position]? =
      some item := by rw [Pending.bodyIndex, count, evidence]
  have owner : b.header.handle = r.header.handle := by
    have fields := (BallotHeader.bind_ok source.update.checked.1).2.2.2.2.2.2.2.symm.trans
      (BallotHeader.bind_ok r.bound).2.2.2.2.2.2.2
    simp only [BallotHeader.publicFields, List.cons.injEq, Cbor.Value.bytes.injEq] at fields
    exact Subtype.ext fields.1
  have registration := source.registration
  rw [f.closed.audit.trace.registration_eq] at registration
  obtain ⟨_, found, _⟩ := Option.map_eq_some_iff.mp registration
  obtain ⟨reg, listed, eq, _⟩ := (f.closed.audit.index.lookup _ _).mp found
  have registered : b.header.handle.val ∈ handles (x := f.base) f.closed.audit :=
    List.mem_map.mpr ⟨reg, listed, eq⟩
  refine ⟨f, tally, locked, changes, shared, before, same.trans slot, b, member, pos, tag, rev,
    owner, sel, excluded, ?_, ?_, source.retained.2, item, pos ▸ attached,
    AmendedTally.contributions member attached, ?_⟩
  · rw [sel]
    constructor
    · exact fun chosen => ((f.closed.selected_iff (asBallot b)).mp (List.mem_map_of_mem chosen)).2
    · intro last
      obtain ⟨o, chosen, sameBallot⟩ := List.mem_map.mp
        ((f.closed.selected_iff (asBallot b)).mpr ⟨registered, last⟩)
      obtain ⟨_, loc, unique⟩ := f.closed.receipt_index chosen
      rw [unique index b receipt (congrArg Canvass.Ballot.position sameBallot.symm)] at receipt
      exact (Option.some.inj (loc.symm.trans receipt)) ▸ chosen
  · intro no allowed
    obtain ⟨later, chosen, sameHandle, lt⟩ :=
      f.closed.eligible_successor member registered allowed (excluded.mp no)
    exact ⟨later, chosen, sameHandle.trans owner, pos ▸ lt⟩
  · obtain ⟨_, _, _, _, _, ⟨update⟩⟩ := r.authorized
    obtain ⟨original⟩ := update.checked.2.2.2.1
    obtain ⟨later⟩ := source.update.checked.2.2.2.1
    exact (original.checked.same_attachments (left := s.ballot.body) (right := item)
      later.checked).imp_left fun h =>
        ⟨h.1.symm, later.same.symm.trans (h.2.symm.trans original.same)⟩

namespace DraftPresentation
open Cbor DraftBallot ContestProof

/-- The signed recording uses the same refresh as the worker. The retry
    may use a longer SVA1. Both logs extend the review at the saved position
    unless one of the two prefix comparisons exhibits a Merkle collision.
    AmendedDisposition ties the original ordered parts to all final contest
    inputs or exhibits an attachment collision. No premise equates a hash
    match with byte equality, and no honest-decryption premise is needed. -/
theorem Position.amended_final_response {pin code handle : Digest} {x : AdmissionWire.Input}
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
    {refresh signature note : Bytes} {reply : String}
    (taken : DraftSession.TookReview (a := a) token w d)
    {submission admission final : Bytes} {verdict : AmendedDispute.Ballot}
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token pin.val code.val refresh signature w).val =
      some (.ok submission))
    (recorded : Recording.check 0 pin.val code.val
      (fixed 4 refresh.size ++ refresh ++ fixed 4 submission.size ++ submission ++ note) = .ok reply)
    (saved : SubmissionWire.read submission = .ok s.ballot)
    (checked : Pending.Checked pin code y s)
    (position : s.position = v.timeline.checkpoint.checkpoint.size)
    (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
    (hit : Pending.classify y s = .exact)
    (read : AdmissionWire.read admission = .ok y)
    (compared : AmendedDispute.verify pin code s.position s.tracker checked.header.revision admission final =
      .ok ⟨.consistent, verdict, none⟩) :
    ∃ out : DraftSession.Completed,
    let binding := BallotHeader.binding a.snapshot.binding.amendment out.header
    let ctx : Nonce.Context := ⟨seed, binding.digest, shape.id⟩
    let j := p.index.toUInt64
    let nonce := Nonce.derive .int4096 ctx (.enc j)
    s.ballot.decoded = out.entry ∧ s.ballot.body = out.body ∧
    s.tracker = tracker d ∧ checked.header = out.header ∧
    Pending.resolve checked = .seen ∧ checked.AmendedDisposition final verdict ∧
    (∃ (prior : AdmissionWire.Input) (before : AdmissionReport.Checked .test pin code prior)
        (result : Recording.Recorded before s.ballot note),
      let next := Recording.extend prior s.ballot note
      AdmissionWire.read refresh = .ok prior ∧ AdmissionReport.verify .test pin code prior = .ok before ∧
      DraftSession.SameCheckpoint v before ∧ Recording.record before s.ballot note = .ok result ∧
      AdmissionWire.read result.history = .ok next ∧
      AdmissionReport.verify .test pin code next = .ok result.replay ∧
      result.candidate.header = out.header ∧
      ((next.rules.entries = x.rules.entries ++ [s.ballot.entry] ∧
        y.rules.entries.take (s.position + 1) = next.rules.entries ∧
        next.ballots[x.ballots.length]? = some out.body ∧
        y.ballots[x.ballots.length]? = some out.body ∧
        ∃ kept, result.replay.receipts[x.ballots.length]? =
          some ⟨s.position, s.tracker, out.header, kept⟩) ∨
        Log.CollideIn (Log.mthInputs prior.rules.entries) (Log.mthInputs x.rules.entries) ∨
        Log.CollideIn (Log.mthInputs (y.rules.entries.take s.position))
          (Log.mthInputs x.rules.entries))) ∧
    out.body.header = BallotHeader.codec.encode out.header ∧ out.header.signature.val = signature ∧
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      (BallotHeader.signingInput 1 code out.header) out.header.signature.val SignedBallot.context = true ∧
    ∃ r part columns proofs limits rows rs,
      request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      out.body.parts[i]? = some part ∧ out.header.parts.val[i]? = some (shape.id, digest part) ∧
      verify shape Audit.work binding.digest a.snapshot.key (digest part) part = .ok () ∧
      BallotPart.bind shape (digest part) part =
        .ok (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]) ∧
      let bit := if id ∈ r.selected.val then 1 else 0
      j.toNat = p.index ∧
      columns[p.index]? = some (ciphertext (int4096.lifted a.snapshot.key nonce.val bit)) ∧
      proofs.mapM readProof = .ok rows ∧ rows[p.index]? = some rs ∧
      ResponseBinding rs shape.bound bit nonce (Nonce.derive .int4096 ctx (.selU j)) (fun k =>
        (Nonce.derive .int4096 ctx (.selC j k), Nonce.derive .int4096 ctx (.selV j k))) := by
  obtain ⟨out, ok, entry, body⟩ := SubmissionWire.routed_input m made taken routed saved
  obtain ⟨_, response⟩ := p.submitted_response accepted resolved row active made taken ok
  obtain ⟨_, prior, before, result, parsed, initial, verified, done, same, decoded, replay,
    _, _, _, _, tracked, appended⟩ := Recording.check_reviewed_append m made taken routed recorded
  cases Except.ok.inj (parsed.symm.trans saved)
  have tag := checked.identified.symm.trans tracked
  obtain ⟨_, _, _, limit, encoded, _⟩ := BallotHeader.bind_ok checked.bound
  have header : checked.header = out.header := BallotHeader.codec.encode_injective
    (by rw [← encoded]; exact Nat.lt_of_le_of_lt limit (by decide))
    (encoded.symm.trans ((congrArg LockedLog.Earlier.header body).trans response.1))
  have signed : result.candidate.header = out.header := by
    have eq := (BallotHeader.bind_ok result.candidate.update.checked.1).2.2.2.2.1
    exact BallotHeader.codec.encode_injective
      (by rw [← eq]; exact Nat.lt_of_le_of_lt limit (by decide))
      (eq.symm.trans ((congrArg LockedLog.Earlier.header body).trans response.1))
  obtain ⟨seen, retry⟩ := checked.reviewed_append v position root hit
  refine ⟨out, entry, body, tag, header, seen, checked.amended_disposition hit read compared,
    ⟨prior, before, result, initial, verified, same, done, decoded, replay, signed, ?_⟩, response⟩
  rcases appended with ⟨_, rows, attached, kept, receipt⟩ | collision
  · rcases retry with ⟨_, prefixRows, _, savedBody, _⟩ | collision
    · exact .inl ⟨rows, prefixRows.trans rows.symm, body ▸ attached, body ▸ savedBody,
        kept, by rw [position, tag, ← signed]; exact receipt⟩
    · exact .inr (.inr collision)
  · exact .inr (.inl collision)

end DraftPresentation

end SafeVote.Format2

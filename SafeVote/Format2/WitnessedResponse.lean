import SafeVote.Format2.SubmittedResponse
import SafeVote.Format2.Recording

/-! # Labeled responses in a witnessed append

The log counts every entry, while bodies and receipts count ballot headers
only. Recover the receipt produced by the independent scan at the final
log row and keep the exact signed body, including its ordered parts. -/

namespace SafeVote.Format2.Recording
open Profile

/-- A trailing ballot produces the final receipt and consumes exactly
    the final body, even across earlier amendments and replacements. -/
private theorem last_receipt {mode c styles} {t : DefinitionTimeline.Result mode}
    {table final : Audit.Accounts c styles} {pos ids rows items changes receipts}
    {s : SubmissionWire.Input} {prior : List Bytes}
    (trace : AmendedScan.Trace t table pos ids rows items changes final receipts)
    (last : rows = prior ++ [s.entry]) (kind : s.decoded.rowType.val = "ballot-header") :
    ∃ earlier body h kept,
      items = earlier ++ [body] ∧ body.header = BallotHeader.codec.encode h ∧
      receipts[earlier.length]? = some ⟨pos + prior.length, s.decoded.id, h, kept⟩ := by
  induction trace generalizing prior with
  | done => simp at last
  | @ballot _ _ _ _ _ item _ _ _ _ _ _ _ _ decoded _ u _ tail ih =>
    cases prior with
    | nil =>
      obtain ⟨raw, rest⟩ := List.cons.inj last
      rw [raw, s.parsed, Except.ok.injEq] at decoded
      cases rest
      cases tail
      rw [decoded]
      exact ⟨[], item, _, _, rfl, (BallotHeader.bind_ok u.checked.1).2.2.2.2.1, rfl⟩
    | cons head rest =>
      obtain ⟨earlier, body, h, kept, bodies, encoded, hit⟩ := ih (List.cons.inj last).2
      refine ⟨item :: earlier, body, h, kept, by rw [bodies]; rfl, encoded, ?_⟩
      simpa [Nat.add_assoc, Nat.add_comm 1] using hit
  | replace decoded other _ _ _ ih | amend decoded other _ ih | skip decoded other _ _ _ ih =>
    cases prior with
    | nil =>
      rw [(List.cons.inj last).1, s.parsed, Except.ok.injEq] at decoded
      rw [← decoded, kind] at other
      simp at other
    | cons head rest =>
      simpa [Nat.add_assoc, Nat.add_comm 1] using ih (List.cons.inj last).2

variable {pin code : Digest} {x : AdmissionWire.Input} {s : SubmissionWire.Input} {note : Bytes}
  {v : AdmissionReport.Checked .test pin code x false}

/-- The independently replayed receipt, including its typed signed header,
    occupies the first free ballot index at the previous checkpoint size. -/
theorem Recorded.receipt (r : Recorded v s note) :
    ∃ kept, r.replay.receipts[x.ballots.length]? =
      some ⟨v.timeline.checkpoint.checkpoint.size, s.decoded.id, r.candidate.header, kept⟩ := by
  have verified := BallotHeader.bind_ok r.candidate.update.checked.1
  obtain ⟨earlier, body, h, kept, bodies, encoded, hit⟩ :=
    last_receipt (s := s) (prior := x.rules.entries) r.replay.trace r.extension verified.2.1
  change x.ballots ++ [s.body] = earlier ++ [body] at bodies
  obtain ⟨rfl, rfl⟩ := List.append_singleton_inj.mp bodies
  have size : s.body.header.size ≤ headerLimit := verified.2.2.2.1
  have same : h = r.candidate.header := BallotHeader.codec.encode_injective
    (by rw [← encoded]; exact Nat.lt_of_le_of_lt size (by decide))
    (encoded.symm.trans verified.2.2.2.2.1)
  have prior := DefinitionTimeline.verifyRows_pins v.replayed
  have length : v.timeline.checkpoint.checkpoint.size = x.rules.entries.length := by
    rw [← prior.length, ← prior.entries, List.length_map]
  rw [Nat.zero_add, same] at hit
  rw [length]
  exact ⟨kept, hit⟩

/-- The recording operation is supplied the original typed entry and
    body. The transport from SVB1 bytes to that input is a caller premise.
    The returned SVA1 bytes themselves are parsed and replayed here. -/
theorem record_readback {out : DraftSession.Completed} {history : Bytes}
    (entry : s.decoded = out.entry) (body : s.body = out.body)
    (encoded : out.body.header = BallotHeader.codec.encode out.header)
    (recorded : (record v s note).map (fun r => r.history) = .ok history) :
    let position := v.timeline.checkpoint.checkpoint.size
    ∃ (y : AdmissionWire.Input) (audit : AdmissionReport.Checked .test pin code y false), ∃ kept,
      AdmissionWire.read history = .ok y ∧ AdmissionReport.verify .test pin code y = .ok audit ∧
      audit.timeline.checkpoint.checkpoint.size = position + 1 ∧
      audit.timeline.checkpoint.checkpoint.origin = v.timeline.checkpoint.checkpoint.origin ∧
      y.rules.note = note ∧ y.rules.entries = x.rules.entries ++ [LogEntry.codec.encode out.entry] ∧
      Log.mth y.rules.entries = audit.timeline.checkpoint.checkpoint.root ∧
      Log.mth (y.rules.entries.take position) = v.timeline.checkpoint.checkpoint.root ∧
      y.rules.entries[position]? = some (LogEntry.codec.encode out.entry) ∧
      y.ballots[x.ballots.length]? = some out.body ∧
      audit.receipts[x.ballots.length]? = some ⟨position, out.entry.id, out.header, kept⟩ := by
  cases done : record v s note with
  | error e => rw [done] at recorded; cases recorded
  | ok r =>
    rw [done] at recorded
    have result : r.history = history := Except.ok.inj recorded
    obtain ⟨root, row⟩ := r.prefix r.exactBytes
    obtain ⟨kept, hit⟩ := r.receipt
    have verified := BallotHeader.bind_ok r.candidate.update.checked.1
    have same : r.candidate.header = out.header := by
      have size : s.body.header.size ≤ headerLimit := verified.2.2.2.1
      have bytes : s.body.header = BallotHeader.codec.encode r.candidate.header := verified.2.2.2.2.1
      exact BallotHeader.codec.encode_injective
        (by rw [← bytes]; exact Nat.lt_of_le_of_lt size (by decide))
        (bytes.symm.trans ((congrArg LockedLog.Earlier.header body).trans encoded))
    refine ⟨_, r.replay, kept, result ▸ r.exactBytes, r.verified, r.appended.1, r.origin, rfl,
      ?_, ?_, root, ?_, ?_, ?_⟩
    · rw [r.extension, s.canonical, entry]
    · conv => lhs; rw [r.extension, s.canonical]
      exact r.appended.2
    · rw [entry] at row
      exact row
    · change (x.ballots ++ [s.body])[x.ballots.length]? = _
      simp [body]
    · rw [entry, same] at hit
      exact hit

end SafeVote.Format2.Recording

namespace SafeVote.Format2.DraftPresentation
open Profile Cbor DraftBallot ContestProof

/-- Record the same typed candidate against any verified prefix under the
    same pins. The replay's actual receipt identifies the signed part in
    the returned history, down to the ciphertext and decoded response at
    the displayed option. No later inclusion or tally result is claimed. -/
theorem Position.witnessed_response {pin code handle : Digest} {x : AdmissionWire.Input}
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
    {definition election evidence signature : Bytes} {out : DraftSession.Completed}
    (taken : DraftSession.TookReview (a := a) token w d)
    (ok : (DraftSession.finishFrom token definition election evidence signature w).val = .ok out)
    {prior : AdmissionWire.Input} {before : AdmissionReport.Checked .test pin code prior false}
    {s : SubmissionWire.Input} {note history : Bytes}
    (entry : s.decoded = out.entry) (body : s.body = out.body)
    (recorded : (Recording.record before s note).map (fun r => r.history) = .ok history) :
    let position := before.timeline.checkpoint.checkpoint.size
    let binding := BallotHeader.binding a.snapshot.binding.amendment out.header
    let ctx : Nonce.Context := ⟨seed, binding.digest, shape.id⟩
    let j := p.index.toUInt64
    let nonce := Nonce.derive .int4096 ctx (.enc j)
    out.entry.id = tracker d ∧ out.body.header = BallotHeader.codec.encode out.header ∧
    ∃ (y : AdmissionWire.Input) (audit : AdmissionReport.Checked .test pin code y false),
      AdmissionWire.read history = .ok y ∧ AdmissionReport.verify .test pin code y = .ok audit ∧
      audit.timeline.checkpoint.checkpoint.size = position + 1 ∧
      audit.timeline.checkpoint.checkpoint.origin = before.timeline.checkpoint.checkpoint.origin ∧
      y.rules.note = note ∧ y.rules.entries = prior.rules.entries ++ [LogEntry.codec.encode out.entry] ∧
      Log.mth y.rules.entries = audit.timeline.checkpoint.checkpoint.root ∧
      Log.mth (y.rules.entries.take position) = before.timeline.checkpoint.checkpoint.root ∧
      y.rules.entries[position]? = some (LogEntry.codec.encode out.entry) ∧
      y.ballots[prior.ballots.length]? = some out.body ∧
      ∃ kept r part columns proofs limits rows rs,
        audit.receipts[prior.ballots.length]? = some ⟨position, out.entry.id, out.header, kept⟩ ∧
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
  obtain ⟨_, encoded, _, _, r, part, columns, proofs, limits, rows, rs, responses⟩ :=
    p.submitted_response accepted resolved row active made taken ok
  obtain ⟨y, audit, kept, read, checked, size, origin, noteEq, entries, rooted, root, atLog, atBody, receipt⟩ :=
    Recording.record_readback entry body encoded recorded
  exact ⟨(DraftSession.finish_bound taken ok).1, encoded, y, audit, read, checked, size, origin,
    noteEq, entries, rooted, root, atLog, atBody, kept, r, part, columns, proofs, limits, rows, rs,
    receipt, responses⟩

end SafeVote.Format2.DraftPresentation

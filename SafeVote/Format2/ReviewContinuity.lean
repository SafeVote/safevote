import SafeVote.Format2.RecordedResponse
import SafeVote.Format2.Pending

/-! # Continuity with the reviewed log

Two distinct ways to establish the saved boundary: a later exact check
against the review head, or recording against the very SVA1 supplied at
finish. No global assumption about SHA-256 is needed. If the committed
rows differ we exhibit a collision in the two specific Merkle trees. -/

namespace SafeVote.Format2
open Profile

variable {pin code : Digest} {x y : AdmissionWire.Input}

private theorem reviewed_log (v : AdmissionReport.Checked .test pin code x) :
    x.rules.entries.length = v.timeline.checkpoint.checkpoint.size ∧
    Log.mth x.rules.entries = v.timeline.checkpoint.checkpoint.root ∧
    (LockedLog.publicHeaders x.rules.entries).length = x.ballots.length := by
  have h := DefinitionTimeline.verifyRows_pins v.replayed
  have count := congrArg List.length v.trace.consumed.2.1
  simp only [List.length_map] at count
  exact ⟨by rw [← h.entries, List.length_map, h.length], by rw [← h.entries, h.root], count.symm⟩

/-- An exact check against the saved review head recovers every earlier
    committed row, then the exact submission at the first free position,
    or gives an explicit tree-hash collision. The ballot body and receipt
    are indexed by the number of reviewed ballots, even after other rows
    were added. The authenticated history may have grown beyond the slot. -/
theorem Pending.Checked.reviewed_append {s : Pending.Saved}
    (r : Pending.Checked pin code y s)
    (v : AdmissionReport.Checked .test pin code x)
    (position : s.position = v.timeline.checkpoint.checkpoint.size)
    (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
    (hit : Pending.classify y s = .exact) :
    let prefixRows := y.rules.entries.take s.position
    Pending.resolve r = .seen ∧
    ((prefixRows = x.rules.entries ∧
      y.rules.entries.take (s.position + 1) = x.rules.entries ++ [s.ballot.entry] ∧
      (r.audit.timeline.checkpoint.checkpoint.size = s.position + 1 →
        y.rules.entries = x.rules.entries ++ [s.ballot.entry]) ∧
      y.ballots[x.ballots.length]? = some s.ballot.body ∧
      ∃ kept, r.audit.receipts[x.ballots.length]? = some ⟨s.position, s.tracker, r.header, kept⟩) ∨
    Log.CollideIn (Log.mthInputs prefixRows) (Log.mthInputs x.rules.entries)) := by
  obtain ⟨size, hashed, dense⟩ := reviewed_log v
  refine ⟨r.exact_seen hit, ?_⟩
  have n : (y.rules.entries.take s.position).length = x.rules.entries.length := by
    rw [List.length_take, Nat.min_eq_left r.covered, position, size]
  rcases Log.mth_injective n (r.rooted.trans (root.trans hashed.symm)) with same | collision
  · have index : Pending.bodyIndex y s.position = x.ballots.length := by
      rw [Pending.bodyIndex, same, dense]
    have append := (r.exact_prefix hit).1
    rw [same] at append
    refine Or.inl ⟨same, append, ?_, ?_, ?_⟩
    · intro immediate
      rw [← immediate, ← (reviewed_log r.audit).1, List.take_length] at append
      exact append
    · rw [← index]
      exact (r.classification.2.1.mp hit).2
    · rw [← index]
      exact r.exact_receipt hit
  · exact Or.inr collision

/-- A stronger, immediate path when recording receives the exact refresh
    evidence from finish. This derives checkpoint identity from the worker
    check. Pin equality alone cannot give this conclusion for a different
    recording prefix. Prior witness signatures need not be identical. -/
theorem Recording.check_reviewed_append {handle : Digest}
    {v : AdmissionReport.Checked .test pin code x} {credential raw : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential} {seed : Nonce.Seed}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {token : DraftSession.Token} {w : Void IO.RealWorld}
    {refresh signature submission note : Bytes} {reply : String}
    (m : DraftChoices.Mapped a raw) (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    (taken : DraftSession.TookReview (a := a) token w d)
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token pin.val code.val refresh signature w).val =
      some (.ok submission))
    (recorded : Recording.check 0 pin.val code.val
      (fixed 4 refresh.size ++ refresh ++ fixed 4 submission.size ++ submission ++ note) = .ok reply) :
    ∃ (s : SubmissionWire.Input) (prior : AdmissionWire.Input)
      (before : AdmissionReport.Checked .test pin code prior)
      (r : Recording.Recorded before s note),
    let position := v.timeline.checkpoint.checkpoint.size
    let next := Recording.extend prior s note
    SubmissionWire.read submission = .ok s ∧ AdmissionWire.read refresh = .ok prior ∧
    AdmissionReport.verify .test pin code prior = .ok before ∧
    Recording.record before s note = .ok r ∧ DraftSession.SameCheckpoint v before ∧
    AdmissionWire.read r.history = .ok next ∧ AdmissionReport.verify .test pin code next = .ok r.replay ∧
    r.replay.timeline.checkpoint.checkpoint.size = position + 1 ∧
    r.replay.timeline.checkpoint.checkpoint.origin = v.timeline.checkpoint.checkpoint.origin ∧
    Log.mth (next.rules.entries.take position) = v.timeline.checkpoint.checkpoint.root ∧
    next.rules.entries[position]? = some s.entry ∧ s.decoded.id = DraftBallot.tracker d ∧
    ((prior.rules.entries = x.rules.entries ∧ next.rules.entries = x.rules.entries ++ [s.entry] ∧
      next.ballots[x.ballots.length]? = some s.body ∧
      ∃ kept, r.replay.receipts[x.ballots.length]? =
        some ⟨position, DraftBallot.tracker d, r.candidate.header, kept⟩) ∨
      Log.CollideIn (Log.mthInputs prior.rules.entries) (Log.mthInputs x.rules.entries)) := by
  obtain ⟨s, prior, before, r, _, read, initial, verified, done, _, _⟩ := Recording.check_readback recorded
  obtain ⟨out, ok, entry, _⟩ := SubmissionWire.routed_input m made taken routed read
  have same : DraftSession.SameCheckpoint v before := by
    apply Classical.byContradiction
    intro changed
    have pinned (b : Digest) : DefinitionReport.digest b.val = .ok b := by
      simp only [DefinitionReport.digest, b.property, ↓reduceDIte]
    rw [DraftSession.replay_changed taken (pinned pin) (pinned code) initial verified changed] at ok
    cases ok
  obtain ⟨origin, length, root⟩ := same.2.2
  have tracked : s.decoded.id = DraftBallot.tracker d := by
    rw [entry, (DraftSession.finish_bound taken ok).1]
  obtain ⟨oldRoot, row⟩ := r.prefix r.exactBytes
  rw [← s.canonical] at row
  refine ⟨s, prior, before, r, read, initial, verified, done, same, r.exactBytes, r.verified,
    r.appended.1.trans (congrArg (· + 1) length.symm), r.origin.trans origin.symm, ?_, ?_, tracked, ?_⟩
  · rw [length, root]; exact oldRoot
  · rw [length]; exact row
  obtain ⟨n, hashed, dense⟩ := reviewed_log v
  obtain ⟨n', hashed', dense'⟩ := reviewed_log before
  rcases Log.mth_injective (n'.trans (length.symm.trans n.symm))
      (hashed'.trans (root.symm.trans hashed.symm)) with eq | collision
  · have index : prior.ballots.length = x.ballots.length := by
      rw [← dense', eq, dense]
    refine Or.inl ⟨eq, ?_, ?_, ?_⟩
    · rw [← eq]; exact r.extension
    · change (prior.ballots ++ [s.body])[x.ballots.length]? = _
      simp [← index]
    · rw [← index, length, ← tracked]
      exact r.receipt
  · exact Or.inr collision

end SafeVote.Format2

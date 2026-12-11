import SafeVote.Format2.DraftMemory
import SafeVote.Format2.DraftHeaderBounds
import SafeVote.Format2.DraftPartBounds

/-! # Successful named drafts fit the private worker's submission checks

The size bound covers one SVB1 reply. It says nothing about remaining
capacity in an election history or the memory needed to assemble it. -/

namespace SafeVote.Format2.DraftMemory
open Profile

private theorem frames_size (parts : List Bytes) (acc : Bytes) :
    (parts.foldl (fun out b => out ++ (fixed 4 b.size ++ b)) acc).size =
      acc.size + 4 * parts.length + (parts.map ByteArray.size).sum := by
  induction parts generalizing acc with
  | nil => simp
  | cons b rest ih =>
    rw [List.foldl_cons, ih, ByteArray.size_append, ByteArray.size_append, fixed_size,
      List.length_cons, List.map_cons, List.sum_cons]
    omega

/-- Magic, three framed fields, a count word and one length word per part. -/
theorem submission_size (out : DraftSession.Completed) :
    (PrivateDraft.submission out).size =
      20 + (LogEntry.codec.encode out.entry).size + out.body.header.size +
      out.body.credential.size + 4 * out.body.parts.length + (out.body.parts.map ByteArray.size).sum := by
  let frame := fun (b : Bytes) => fixed 4 b.size ++ b
  let fields := "SVB1".toUTF8 ++ frame (LogEntry.codec.encode out.entry) ++
    frame out.body.header ++ frame out.body.credential ++ fixed 4 out.body.parts.length
  change (out.body.parts.foldl (fun acc part => acc ++ frame part) fields).size = _
  rw [frames_size]
  simp only [fields, frame, ByteArray.size_append, fixed_size,
    show "SVB1".toUTF8.size = 4 by decide]
  omega

variable {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential raw : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential} {seed : Nonce.Seed}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes} {out : DraftSession.Completed}

/-- The token take connects the completed candidate to the prepared parts.
    Count up to 2,762,496 bytes of parts, 1 MiB of signed header, 291 bytes
    of log entry, 2,149 of credential and 1,044 of framing. A refreshed
    witness envelope need not be byte-identical to the original. -/
theorem finish_fits (m : DraftChoices.Mapped a raw)
    (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    (taken : DraftSession.TookReview (a := a) token w d)
    (ok : (DraftSession.finishFrom token definition election evidence signature w).val = .ok out) :
    Fits out ∧ (PrivateDraft.submission out).size ≤ 3814556 := by
  obtain ⟨_, _, _, _, b, r, p, same, _, rfl⟩ := DraftSession.finish_candidate taken ok
  obtain ⟨entry, header, cred⟩ := p.field_sizes b
  have parts := m.parts_size made
  rw [← same, ← p.bound.1] at parts
  obtain ⟨count, total, positive⟩ := parts
  have size : (PrivateDraft.submission ⟨p.entry, p.header, p.body⟩).size ≤ 3814556 := by
    rw [submission_size]
    dsimp only
    unfold headerLimit at header
    omega
  refine ⟨⟨Nat.le_trans size (by decide), ⟨entry.1, Nat.le_trans entry.2 (by decide)⟩,
    header, ⟨cred.1, Nat.le_trans cred.2 (by decide)⟩, count, ?_⟩, size⟩
  intro part mem
  refine ⟨positive part mem, ?_⟩
  obtain ⟨left, right, split⟩ := List.append_of_mem (show part ∈ p.body.parts from mem)
  rw [split, List.map_append, List.sum_append, List.map_cons, List.sum_cons] at total
  unfold BallotPart.maxBytes
  omega

/-- For a taken, successfully prepared named review, successful completion
    routes the exact signed submission without an extra size premise. -/
theorem finish_exact (m : DraftChoices.Mapped a raw)
    (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    (taken : DraftSession.TookReview (a := a) token w d)
    (ok : (DraftSession.finishFrom token definition election evidence signature w).val = .ok out) :
    finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok (PrivateDraft.submission out)) := by
  rw [finish_success ok, ite_eq_left (finish_fits m made taken ok).1]

/-- Connect the stored review and its token to both modeled worker replies.
    The signed header recovers the same signing bytes under the reviewed
    election code. The submission carries the reviewed tracker, parts and
    credential. The host must deliver intact bytes and perform the token take. -/
theorem review_finish_exact (m : DraftChoices.Mapped a raw)
    {start storedAt : Void IO.RealWorld} {review : DraftSession.Review}
    (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    (stored : DraftSession.StoredReview a d start storedAt review)
    (taken : DraftSession.TookReview (a := a) review.token w d)
    (ok : (DraftSession.finishFrom review.token definition election evidence signature w).val = .ok out) :
    reviewFields ("SVP1".toUTF8 ++ review.tracker.val ++ review.signingInput) =
      some (out.entry.id.val, BallotHeader.signingInput 1 code out.header) ∧
    finishRoute (PrivateDraft.finish review.token definition election evidence signature w).val =
      some (.ok (PrivateDraft.submission out)) ∧
    out.entry.id = review.tracker ∧
    BallotHeader.signingInput 1 code out.header = review.signingInput ∧
    out.body.header = BallotHeader.codec.encode out.header ∧
    out.body.parts = d.val.parts ∧ out.body.credential = credential ∧
    out.header.signature.val = signature ∧
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      review.signingInput signature SignedBallot.context = true := by
  obtain ⟨tracker, input, header, parts, cred, sig, checked⟩ :=
    DraftSession.finish_bound taken ok
  refine ⟨?_, finish_exact m made taken ok, ?_, input.trans stored.1.symm,
    header, parts, cred, sig, ?_⟩
  · rw [review_exact made stored, tracker, input]
    rfl
  · rw [tracker, stored.2.1, stored.1]
    rfl
  · rw [stored.1]
    exact checked

end SafeVote.Format2.DraftMemory

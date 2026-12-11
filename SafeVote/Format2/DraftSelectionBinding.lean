import SafeVote.Format2.DraftFits

/-! # From raw interactive choices to the signed worker reply

Invert the existing selection order using the returned token. All evidence
of authorization, preparation and storage comes from the same call. The
runtime must still return this review on the matching token take. -/

namespace SafeVote.Format2.DraftMemory
open Profile PrivateDraft.Selection

private theorem passed {α : Type} {w : Void IO.RealWorld} {output : Output}
    {result : Check α} {next : α → Prop}
    (present : ∀ e, ¬Refused w output e) (step : Step w output result next) :
    ∃ a, result = .ok a ∧ next a := by
  cases result with
  | error e => exact False.elim (present e step)
  | ok a => exact ⟨a, rfl, step⟩

/-- A worker-routed submission can supply the successful completion premise
    below. A rejected completion or a transport error cannot supply it. -/
theorem finish_submitted {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature submission : Bytes}
    (routed : finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok submission)) :
    ∃ out, (DraftSession.finishFrom token definition election evidence signature w).val = .ok out ∧
      Fits out ∧ submission = PrivateDraft.submission out := by
  cases h : (DraftSession.finishFrom token definition election evidence signature w).val with
  | error e =>
    rw [finish_refused h] at routed
    split at routed <;> cases routed
  | ok out =>
    rw [finish_success h] at routed
    split at routed
    · exact ⟨out, rfl, by assumption, (Except.ok.inj (Option.some.inj routed)).symm⟩
    · cases routed

-- Inspect the recorded checks without evaluating the view hash or the preparation.
attribute [local irreducible] Hash.Sha256.Hex.encode PrivateDraft.Selection.Step in
/-- The review and all intermediate witnesses are fixed before the
    signature, refresh evidence and token take are supplied. -/
theorem select_finish_exact
    {definition election voter credential seed choices evidence reply : Bytes}
    {start : Void IO.RealWorld} {token : DraftSession.Token}
    (selected : (PrivateDraft.select definition election voter credential seed choices evidence start).val =
      (reply, some token)) :
    ∃ (hs : seed.size = 32) (request : DraftSelection.Request) (pin code handle : Digest)
      (x : AdmissionWire.Input) (v : AdmissionReport.Checked .test pin code x false)
      (a : AuthenticatedDraft.Authorized v handle credential) (wire : Bytes)
      (m : DraftChoices.Mapped a wire) (d : DraftBallot.Reviewed a.snapshot Audit.work)
      (review : DraftSession.Review),
      choices.size ≤ ChoiceWire.maxBytes ∧ credential.size ≤ headerLimit ∧
      DraftSelection.read choices = .ok request ∧
      DefinitionReport.digest definition = .ok pin ∧ DefinitionReport.digest election = .ok code ∧
      DefinitionReport.digest voter = .ok handle ∧ AdmissionWire.read evidence = .ok x ∧
      AdmissionReport.verify .test pin code x = .ok v ∧
      AuthenticatedDraft.authorize v handle credential = .ok a ∧
      DraftSelection.packet a request = .ok wire ∧ DraftChoices.resolve a wire = .ok m ∧
      AuthenticatedDraft.prepare a ⟨seed, hs⟩ m.marks = .ok d ∧
      DraftSession.StoredReview a d start
        (PrivateDraft.select definition election voter credential seed choices evidence start).state review ∧
      token = review.token ∧ reply = "SVP1".toUTF8 ++ review.tracker.val ++ review.signingInput ∧
      reviewFields reply = some (review.tracker.val, review.signingInput) ∧
      ∀ (w : Void IO.RealWorld) (newDefinition newElection refresh signature : Bytes)
        (out : DraftSession.Completed),
        DraftSession.TookReview (a := a) token w d →
        (DraftSession.finishFrom token newDefinition newElection refresh signature w).val = .ok out →
        finishRoute (PrivateDraft.finish token newDefinition newElection refresh signature w).val =
          some (.ok (PrivateDraft.submission out)) ∧
        (PrivateDraft.submission out).size ≤ 3814556 ∧
        out.entry.id = review.tracker ∧
        BallotHeader.signingInput 1 code out.header = review.signingInput ∧
        out.body.header = BallotHeader.codec.encode out.header ∧
        out.body.parts = d.val.parts ∧ out.body.credential = credential ∧
        out.header.signature.val = signature ∧
        Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
          review.signingInput signature SignedBallot.context = true := by
  have present : ∀ e, ¬Refused start
      (PrivateDraft.select definition election voter credential seed choices evidence start) e := by
    intro e refused
    unfold Refused at refused
    rw [refused] at selected
    cases selected
  have run := PrivateDraft.select_order definition election voter credential seed choices evidence start
  unfold Outcome at run
  split at run
  case isFalse => exact False.elim (present _ run)
  rename_i small
  split at run
  case isFalse => exact False.elim (present _ run)
  rename_i hs
  obtain ⟨request, parsed, run⟩ := passed present run
  obtain ⟨pin, pinned, run⟩ := passed present run
  obtain ⟨code, coded, run⟩ := passed present run
  obtain ⟨handle, named, run⟩ := passed present run
  split at run
  case isFalse => exact False.elim (present _ run)
  rename_i bounded
  obtain ⟨x, decoded, run⟩ := passed present run
  obtain ⟨v, verified, run⟩ := passed present run
  obtain ⟨a, authorized, run⟩ := passed present run
  obtain ⟨view, rendered, run⟩ := passed present run
  split at run
  case isFalse => exact False.elim (present _ run)
  rename_i current
  obtain ⟨wire, encoded, run⟩ := passed present run
  have packed : DraftSelection.packet a request = .ok wire := by
    unfold DraftSelection.packet
    exact Checked.bind_ok.mpr ⟨view, rendered, Checked.bind_ok.mpr ⟨(),
      Checked.require_ok.mpr (beq_iff_eq.mpr current), encoded⟩⟩
  obtain ⟨m, resolved, run⟩ := passed present run
  obtain ⟨d, made, result⟩ := passed present run
  obtain ⟨review, world, stored, returned⟩ := result
  rw [returned] at selected
  obtain ⟨rfl, same⟩ := Prod.mk.inj selected
  cases Option.some.inj same
  refine ⟨hs, request, pin, code, handle, x, v, a, wire, m, d, review, small, bounded,
    parsed, pinned, coded, named, decoded, verified, authorized, packed, resolved, made,
    ?_, rfl, rfl, ?_, ?_⟩
  · rw [returned]
    exact stored
  · rw [review_exact made stored, stored.2.1, stored.1]
  · intro w newDefinition newElection refresh signature out taken ok
    obtain ⟨_, route, bound⟩ := review_finish_exact m made stored taken ok
    exact ⟨route, (finish_fits m made taken ok).2, bound⟩

end SafeVote.Format2.DraftMemory

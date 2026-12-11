import SafeVote.Format2.Submission
import SafeVote.Format2.AdmissionReplay

/-! # Timeline facts for a verified one-ballot extension

Both timelines must pass the normal row verifier under the same pins.
The results below concern the inputs to account replay. They neither
authenticate a new witness note on their own nor check its proposed text.
-/
namespace SafeVote.Format2.DefinitionTimeline
open Profile

/-- The ceremony consumes only the initial rows determined by the enrolled
    guardians. A successful replay already had every one of those rows. -/
private theorem ceremony_append {caps mode pin raw} {d : Definition.Checked caps mode pin raw}
    {budget : Ceremony.Budget} {rows : List RollPrefix.Row} {bodies : List Bytes}
    {result : Ceremony.Result}
    (ok : Ceremony.replay d budget rows bodies = .ok result)
    (suffix : List RollPrefix.Row) :
    Ceremony.replay d budget (rows ++ suffix) bodies = .ok result := by
  let n := d.election.authorities.guardians.length
  have enough : n * (n + 1) ≤ rows.length := by
    unfold Ceremony.replay at ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, shape, _⟩ := Profile.Checked.bind_ok.mp ok
    have size := eq_of_beq (Bool.and_eq_true_iff.mp (Profile.Checked.require_ok.mp shape)).1
    rw [List.length_take] at size
    exact size ▸ Nat.min_le_right _ _
  unfold Ceremony.replay at ok ⊢
  dsimp only [n] at enough
  simp (config := {zetaHave := true}) only [List.take_append_of_le_length enough]
  exact ok

private theorem project_unique {i : Nat} {rows : List RollPrefix.Row}
    {xs ys : List RollAmendment.Evidence}
    (left : RollPrefix.Projection i rows xs) (right : RollPrefix.Projection i rows ys) :
    xs = ys := by
  induction left generalizing ys with
  | nil => cases right; rfl
  | amend decoded _ attached _ _ ih =>
    cases right with
    | other _ _ empty _ => cases attached.symm.trans empty
    | amend read _ body _ tail =>
      cases Except.ok.inj (decoded.symm.trans read)
      cases Option.some.inj (attached.symm.trans body)
      rw [ih tail]
  | other _ _ empty _ ih =>
    cases right with
    | amend _ _ attached _ _ => cases attached.symm.trans empty
    | other _ _ _ tail => exact ih tail

private theorem unchanged {pin code : Digest} {x : DefinitionWire.Input}
    {rows : List RollPrefix.Row} {r : Result .test}
    (verified : verifyRows .test pin code x rows false = .ok r)
    (fixed : x.changes = []) :
    r.view.current = r.start ∧ r.view.ids = [] ∧ r.view.successors = [] ∧
      r.view.changes = [] := by
  have empty := (verifyRows_pins verified).successors
  rw [fixed, List.map_nil, List.map_eq_nil_iff] at empty
  obtain ⟨active, len, size⟩ := verifyRows_current verified
  rw [empty, List.length_nil] at size
  have ids := List.length_eq_zero_iff.mp size.symm
  rw [Result.epochAt?, ids, List.length_nil, List.getElem?_cons_zero] at active
  exact ⟨(Option.some.inj active).symm, ids, empty, List.length_eq_zero_iff.mp (len.trans size.symm)⟩

/-- A ballot changes neither the locked rules nor the authenticated
    ceremony and roll-amendment evidence. Older credential replacements
    are allowed here. This specialization excludes definition amendments. -/
theorem same_rules {pin code : Digest} {x : AdmissionWire.Input} {later : Result .test}
    (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (c : Submission.Candidate v s) (note : Bytes)
    (fixed : x.rules.changes = [])
    (replayed : verifyRows .test pin code
      {x.rules with note, entries := x.rules.entries ++ [s.entry]}
      (x.rows ++ [⟨s.entry, none⟩]) false = .ok later) :
    AmendedScan.SameRules v.timeline later ∧ later.ceremony = v.timeline.ceremony ∧
      later.projected = v.timeline.projected := by
  obtain ⟨⟨a, ha, before⟩, _, ceremony, _⟩ := replay_facts v.replayed
  obtain ⟨⟨b, hb, after⟩, _, next, _⟩ := replay_facts replayed
  have start := after.symm.trans ((congrArg Subtype.val (Except.ok.inj (hb.symm.trans ha))).trans before)
  obtain ⟨current, ids, successors, changes⟩ := unchanged v.replayed fixed
  obtain ⟨current', ids', successors', changes'⟩ := unchanged replayed fixed
  refine ⟨⟨start, current'.trans (start.trans current.symm), ids'.trans ids.symm,
    successors'.trans successors.symm, changes'.trans changes.symm⟩, ?_, ?_⟩
  · rw [start] at next
    exact Except.ok.inj (next.symm.trans (ceremony_append ceremony _))
  · have prior := RollPrefix.project_ok (verifyRows_pins v.replayed).projected
    have added := RollPrefix.project_ok (verifyRows_pins replayed).projected
    have header := (BallotHeader.bind_ok c.update.checked.1).2.1
    exact project_unique added (prior.append_other s.parsed (by simp [header]))

end SafeVote.Format2.DefinitionTimeline

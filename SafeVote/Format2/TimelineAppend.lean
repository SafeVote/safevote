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

private theorem link_unique {a code} {old : Epoch mode} {n e body raw}
    (x y : ComputedLink a code old n e body raw) : x = y := by
  obtain ⟨lx, vx, hx⟩ := x
  obtain ⟨ly, vy, hy⟩ := y
  cases Except.ok.inj (hx.symm.trans hy)
  rfl

/-- An extra row cannot consume a definition change if the prior scan
    already consumed every attachment. The ballot-header list may grow. -/
private theorem Trace.append_same {a code first} {start last last' : Epoch mode}
    {ids rows bodies out report headers successors out' report' headers' successors' raw}
    (t : Trace a code first start ids rows bodies last out report headers successors)
    (t' : Trace a code first start ids (rows ++ [raw]) bodies
      last' out' report' headers' successors') :
    last' = last ∧ out' = out ∧ report' = report ∧ successors' = successors := by
  induction t generalizing last' out' report' headers' successors' with
  | done =>
    cases t' with
    | header _ _ _ _ _ tail | skip _ _ _ tail => cases tail; exact ⟨rfl, rfl, rfl, rfl⟩
  | amend decoded kind step _ ih =>
    cases t' with
    | amend read _ step' tail =>
      cases Except.ok.inj (decoded.symm.trans read)
      cases link_unique step step'
      obtain ⟨current, ids, changes, successors⟩ := ih tail
      exact ⟨current, ids, congrArg _ changes, congrArg _ successors⟩
    | header read other _ _ _ _ =>
      cases Except.ok.inj (decoded.symm.trans read)
      simp [kind] at other
    | skip read other _ _ =>
      cases Except.ok.inj (decoded.symm.trans read)
      exact False.elim (other kind)
  | header decoded kind _ _ _ _ ih =>
    cases t' with
    | amend read other _ _ =>
      cases Except.ok.inj (decoded.symm.trans read)
      simp [kind] at other
    | header _ _ _ _ _ tail | skip _ _ _ tail => exact ih tail
  | skip decoded other _ _ ih =>
    cases t' with
    | amend read kind _ _ =>
      cases Except.ok.inj (decoded.symm.trans read)
      exact False.elim (other kind)
    | header _ _ _ _ _ tail | skip _ _ _ tail => exact ih tail

/-- A ballot changes neither the locked rules nor the authenticated
    ceremony and roll-amendment evidence. This includes histories with
    earlier definition amendments and credential replacements. -/
theorem same_rules {pin code : Digest} {x : AdmissionWire.Input} {later : Result .test}
    (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (c : Submission.Candidate v s) (note : Bytes)
    (replayed : verifyRows .test pin code
      {x.rules with note, entries := x.rules.entries ++ [s.entry]}
      (x.rows ++ [⟨s.entry, none⟩]) false = .ok later) :
    AmendedScan.SameRules v.timeline later ∧ later.ceremony = v.timeline.ceremony ∧
      later.projected = v.timeline.projected := by
  obtain ⟨⟨a, ha, before⟩, _, ceremony, view⟩ := replay_facts v.replayed
  obtain ⟨⟨b, hb, after⟩, _, next, view'⟩ := replay_facts replayed
  have start := after.symm.trans ((congrArg Subtype.val (Except.ok.inj (hb.symm.trans ha))).trans before)
  rw [start] at next
  have same := Except.ok.inj (next.symm.trans (ceremony_append ceremony _))
  refine ⟨?_, same, ?_⟩
  · obtain ⟨_, raw, _⟩ := (verifyRows_pins v.replayed).lock
    rw [(verifyRows_pins v.replayed).entries] at raw
    obtain ⟨inside, _⟩ := List.getElem?_eq_some_iff.mp raw
    have locked : x.rules.entries.drop v.timeline.ceremony.entries.length ≠ [] := by
      intro empty
      rw [← List.head?_drop, empty] at raw
      cases raw
    dsimp only at view'
    rw [start, same, List.drop_append_of_le_length (Nat.le_of_lt inside), List.tail_append_of_ne_nil locked] at view'
    obtain ⟨current, ids, changes, successors⟩ := (scan_trace view).append_same (scan_trace view')
    exact ⟨start, current, ids, successors, changes⟩
  · have prior := RollPrefix.project_ok (verifyRows_pins v.replayed).projected
    have added := RollPrefix.project_ok (verifyRows_pins replayed).projected
    have header := (BallotHeader.bind_ok c.update.checked.1).2.1
    exact project_unique added (prior.append_other s.parsed (by simp [header]))

end SafeVote.Format2.DefinitionTimeline

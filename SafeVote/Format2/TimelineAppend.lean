import SafeVote.Format2.Submission
import SafeVote.Format2.AdmissionReplay

/-! # Timeline facts for a verified one-row extension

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

/-- Split a verified projection at an already verified prefix. In particular,
    the next row is projected at the original length, not a supplied index. -/
private theorem project_append {i : Nat} {rows : List RollPrefix.Row} {row : RollPrefix.Row}
    {xs ys : List RollAmendment.Evidence}
    (prior : RollPrefix.Projection i rows xs)
    (added : RollPrefix.Projection i (rows ++ [row]) ys) :
    ∃ es, RollPrefix.Projection (i + rows.length) [row] es ∧ ys = xs ++ es := by
  induction prior generalizing ys with
  | nil => exact ⟨ys, added, rfl⟩
  | amend decoded _ attached _ _ ih =>
    cases added with
    | other _ _ empty _ => cases attached.symm.trans empty
    | amend read _ body _ tail =>
      cases Except.ok.inj (decoded.symm.trans read)
      cases Option.some.inj (attached.symm.trans body)
      obtain ⟨es, last, rfl⟩ := ih tail
      exact ⟨es, by simpa only [List.length_cons, Nat.add_right_comm _ 1, Nat.add_assoc] using last, rfl⟩
  | other _ _ empty _ ih =>
    cases added with
    | amend _ _ attached _ _ => cases attached.symm.trans empty
    | other _ _ _ tail =>
      obtain ⟨es, last, rfl⟩ := ih tail
      exact ⟨es, by simpa only [List.length_cons, Nat.add_right_comm _ 1, Nat.add_assoc] using last, rfl⟩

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

private theorem append_rules {pin code : Digest} {x : AdmissionWire.Input} {later : Result .test}
    (v : AdmissionReport.Checked .test pin code x false)
    (row : RollPrefix.Row) (note : Bytes)
    (replayed : verifyRows .test pin code
      {x.rules with note, entries := x.rules.entries ++ [row.raw]}
      (x.rows ++ [row]) false = .ok later) :
    AmendedScan.SameRules v.timeline later ∧ later.ceremony = v.timeline.ceremony ∧
      ∃ es, RollPrefix.Projection v.timeline.checkpoint.checkpoint.size [row] es ∧
        later.projected = v.timeline.projected ++ es := by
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
    rw [← (verifyRows_pins v.replayed).length, ← Nat.zero_add x.rows.length]
    exact project_append prior added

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
  obtain ⟨same, ceremony, es, last, projected⟩ :=
    append_rules v ⟨s.entry, none⟩ note replayed
  refine ⟨same, ceremony, ?_⟩
  cases last with
  | amend read kind _ _ _ =>
    cases Except.ok.inj (s.parsed.symm.trans read)
    have header := (BallotHeader.bind_ok c.update.checked.1).2.1
    simp [header] at kind
  | other _ _ _ tail =>
    cases tail
    exact projected.trans (List.append_nil _)

section
variable {pin code : Digest} {x : AdmissionWire.Input} {later : Result .test}
    (v : AdmissionReport.Checked .test pin code x false)
    (entry : LogEntry) (raw credential note : Bytes)
    (replayed : verifyRows .test pin code
      {x.rules with note, entries := x.rules.entries ++ [LogEntry.codec.encode entry]}
      (x.rows ++ [⟨LogEntry.codec.encode entry, some (raw, credential)⟩]) false = .ok later)

include replayed in
private theorem reissue_facts :
    AmendedScan.SameRules v.timeline later ∧ later.ceremony = v.timeline.ceremony ∧
      LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (LogEntry.codec.encode entry) = .ok entry ∧
      later.projected = v.timeline.projected ++
        [⟨v.timeline.checkpoint.checkpoint.size.toUInt64, entry, raw, credential⟩] := by
  obtain ⟨same, ceremony, es, last, projected⟩ :=
    append_rules v ⟨LogEntry.codec.encode entry, some (raw, credential)⟩ note replayed
  refine ⟨same, ceremony, ?_⟩
  cases last with
  | other _ _ empty _ => cases empty
  | amend decoded _ attached _ tail =>
    cases tail
    obtain ⟨rfl, rfl⟩ := Option.some.inj attached
    obtain ⟨bytes, fits⟩ := LogEntry.decode_ok decoded
    cases LogEntry.codec.encode_injective (Nat.lt_of_le_of_lt fits (by decide)) bytes
    exact ⟨decoded, projected⟩

include replayed in
/-- A credential replacement leaves the authenticated rules and ceremony
    intact. Its sole extra evidence contains the exact entry and attachment
    at the next position after the signed prefix. -/
theorem reissue_same_rules :
    AmendedScan.SameRules v.timeline later ∧ later.ceremony = v.timeline.ceremony ∧
      later.projected = v.timeline.projected ++
        [⟨v.timeline.checkpoint.checkpoint.size.toUInt64, entry, raw, credential⟩] := by
  obtain ⟨same, ceremony, _, projected⟩ := reissue_facts v entry raw credential note replayed
  exact ⟨same, ceremony, projected⟩

include v replayed in
/-- The accepted last row decodes to the original entry, with no assumption
    about hash injectivity or the size of arbitrary encodings. -/
theorem reissue_decoded :
    LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (LogEntry.codec.encode entry) = .ok entry :=
  (reissue_facts v entry raw credential note replayed).2.2.1

end
end SafeVote.Format2.DefinitionTimeline

import SafeVote.Format2.AdmissionReadback
import SafeVote.Format2.Reissue
import SafeVote.Format2.PacketBounds

/-! # The recorder's witnesses meet the SVA1 encoder preconditions

Timeline replay supplies the definition limits and row alignment. The
admission scan supplies the account limits. The reader accounts separately
for the byte caps on fields and the aggregate number of contest parts. -/

namespace SafeVote.Format2.Recording
open Profile PacketReader

variable {pin code : Digest} {x y : AdmissionWire.Input}
  {v : AdmissionReport.Checked .test pin code x false} {entry note : Bytes}

private theorem replay_limits (v : AdmissionReport.Checked .test pin code x false)
    (count : x.rules.entries.length ≤ 256) :
    x.rules.prior.length ≤ 64 ∧ x.rules.ceremony.length ≤ 256 ∧ x.rules.changes.length ≤ 64 := by
  have replay := v.replayed
  unfold DefinitionTimeline.verifyRows at replay
  obtain ⟨_, bounds, _⟩ := Checked.bind_ok.mp replay
  have changes := Checked.require_ok.mp bounds
  simp only [Bool.and_eq_true, decide_eq_true_eq] at changes
  obtain ⟨_, ⟨_, prior, _⟩, ceremony, _⟩ := DefinitionTimeline.replay_facts v.replayed
  unfold DefinitionHistory.verify at prior
  obtain ⟨_, cap, _⟩ := Checked.bind_ok.mp prior
  have drafts := of_decide_eq_true (Checked.require_ok.mp cap)
  rw [List.length_take] at drafts
  unfold Ceremony.replay at ceremony
  obtain ⟨_, _, ceremony⟩ := Checked.bind_ok.mp ceremony
  obtain ⟨_, cap, _⟩ := Checked.bind_ok.mp ceremony
  have lengths := Checked.require_ok.mp cap
  simp only [Bool.and_eq_true, beq_iff_eq, List.length_take] at lengths
  have aligned := congrArg List.length (DefinitionTimeline.verifyRows_pins v.replayed).entries
  rw [List.length_map] at aligned
  exact ⟨by omega, by omega, changes.2⟩

private theorem pair_bounds : Measures (do return (← frame headerLimit, ← frame headerLimit))
    (fun p => p.1.size ≤ headerLimit ∧ p.2.size ≤ headerLimit) (fun _ => 0) := by
  intro s t p ok
  obtain ⟨a, u, ha, ok⟩ := unbind ok
  obtain ⟨b, w, hb, done⟩ := unbind ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj done)
  exact ⟨⟨(frame_bounds ha).1, (frame_bounds hb).1⟩, (frame_bounds hb).2.trans (frame_bounds ha).2⟩

private theorem change_bounds :
    Measures (do return (← number, ← frame headerLimit, ← frame headerLimit))
    (fun c => c.2.1.size ≤ headerLimit ∧ c.2.2.size ≤ headerLimit) (fun _ => 0) := by
  intro s t c ok
  obtain ⟨i, u, hi, ok⟩ := unbind ok
  obtain ⟨a, w, ha, ok⟩ := unbind ok
  obtain ⟨b, z, hb, done⟩ := unbind ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj done)
  exact ⟨⟨(frame_bounds ha).1, (frame_bounds hb).1⟩,
    (frame_bounds hb).2.trans ((frame_bounds ha).2.trans (number_parts hi))⟩

private theorem lifted {α : Type} {r : Check α} {s t : Cursor} {a : α}
    (ok : (liftM r : Reader α).run s = .ok (a, t)) : r = .ok a ∧ s = t := by
  cases r with
  | error => contradiction
  | ok =>
    obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
    exact ⟨rfl, rfl⟩

/-- The field and aggregate part limits hold on any successfully read SVA1,
    before any election or signature checks. -/
theorem read_fields {raw : Bytes} (parsed : AdmissionWire.read raw = .ok x) :
    raw.size ≤ DefinitionWire.maxBytes ∧
    (∀ p ∈ x.roll, p.1.size ≤ headerLimit ∧ p.2.size ≤ headerLimit) ∧
    (∀ c ∈ Attachments.extract x.rows, c.2.1.size ≤ headerLimit ∧ c.2.2.size ≤ headerLimit) ∧
    (x.ballots.map (fun b => b.parts.length)).sum ≤ 4096 ∧
    (∀ b ∈ x.ballots, FitsBallot b) := by
  unfold AdmissionWire.read at parsed
  obtain ⟨_, size, parsed⟩ := Checked.bind_ok.mp parsed
  obtain ⟨⟨result, t⟩, ok, done⟩ := Checked.bind_ok.mp parsed
  rw [← Checked.pure_ok.mp done]
  obtain ⟨_, a, magic, ok⟩ := unbind ok
  split at ok <;> try contradiction
  obtain ⟨_, b, roll, ok⟩ := unbind ok
  obtain ⟨_, c, changes, ok⟩ := unbind ok
  obtain ⟨_, d, ballots, ok⟩ := unbind ok
  obtain ⟨_, e, packet, ok⟩ := unbind ok
  obtain ⟨_, f, rules, ok⟩ := unbind ok
  split at ok <;> try contradiction
  obtain ⟨_, g, pairs, ok⟩ := unbind ok
  obtain ⟨_, h, bodies, ok⟩ := unbind ok
  obtain ⟨_, i, evidence, ok⟩ := unbind ok
  simp only [StateT.run_bind, StateT.run_get, pure_bind] at ok
  split at ok <;> try contradiction
  obtain ⟨_, j, attached, ok⟩ := unbind ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  obtain ⟨_, eachPair, pg⟩ := pair_bounds.uncharged pairs
  obtain ⟨_, eachChange, ph⟩ := change_bounds.uncharged bodies
  obtain ⟨_, eachBallot, parts⟩ := ballot_bounds.many evidence
  rw [ph, pg, ← (lifted rules).2, (frame_bounds packet).2, (count_bounds ballots).2,
    (count_bounds changes).2, (count_bounds roll).2, number_parts magic] at parts
  refine ⟨of_decide_eq_true (Checked.require_ok.mp size), eachPair, ?_, ?_, eachBallot⟩
  · dsimp only
    rw [(Attachments.attach_ok (lifted attached).1).2]
    exact eachChange
  · exact Nat.le_trans (Nat.le_add_left ..) (Nat.le_of_eq parts)

private theorem submitted_fields {raw : Bytes} {s : SubmissionWire.Input}
    (parsed : SubmissionWire.read raw = .ok s) : FitsBallot s.body := by
  unfold SubmissionWire.read at parsed
  obtain ⟨_, _, parsed⟩ := Checked.bind_ok.mp parsed
  obtain ⟨⟨result, _⟩, ok, done⟩ := Checked.bind_ok.mp parsed
  rw [← Checked.pure_ok.mp done]
  obtain ⟨_, _, _, ok⟩ := unbind ok
  split at ok <;> try contradiction
  obtain ⟨_, _, _, ok⟩ := unbind ok
  split at ok <;> try contradiction
  obtain ⟨_, _, fields, ok⟩ := unbind ok
  simp only [StateT.run_bind, StateT.run_get, pure_bind] at ok
  split at ok <;> try contradiction
  obtain ⟨rfl, _⟩ := Prod.mk.inj (Except.ok.inj ok)
  exact (ballot_bounds fields).1

/-- The typed prior is checked and its actual SVA1 and the new SVB1 were
    read. Only the combined limits remain. No read or verification of the
    extended history is needed. -/
theorem read_ballot_append {prior submission : Bytes} {s : SubmissionWire.Input}
    (v : AdmissionReport.Checked .test pin code x false)
    (before : AdmissionWire.read prior = .ok x) (incoming : SubmissionWire.read submission = .ok s)
    (size : (encode (extend x s note)).size ≤ DefinitionWire.maxBytes)
    (counts : AdmissionAppend.fits (extend x s note) = true)
    (parts : (x.ballots.map (fun b => b.parts.length)).sum + s.body.parts.length ≤ 4096) :
    AdmissionWire.read (encode (extend x s note)) = .ok (extend x s note) := by
  obtain ⟨_, pairs, changes, _, evidence⟩ := read_fields before
  simp only [AdmissionAppend.fits, Bool.and_eq_true, decide_eq_true_eq] at counts
  have entries := counts.1.2
  change (x.rules.entries ++ [s.entry]).length ≤ 256 at entries
  rw [List.length_append, List.length_singleton] at entries
  obtain ⟨drafts, ceremony, amendments⟩ := replay_limits v (by omega)
  apply read_encode
  refine ⟨size, ⟨Nat.le_trans (encoded_rules_le _) size, drafts, Nat.le_trans counts.1.2 (by decide),
    ceremony, amendments⟩, counts.1.2, ?_, counts.1.1, pairs, ?_, counts.2, ?_, ?_⟩
  · simp [extend, AdmissionAppend.next, (DefinitionTimeline.verifyRows_pins v.replayed).entries]
  · simpa [extend, AdmissionAppend.next, Attachments.extract, List.zipIdx_append] using changes
  · simpa [extend, AdmissionAppend.next] using parts
  · intro b hb
    change b ∈ x.ballots ++ [s.body] at hb
    rcases List.mem_append.mp hb with hb | hb
    · exact evidence b hb
    · exact (List.mem_singleton.mp hb).symm ▸ submitted_fields incoming

/-- A reissue adds only one replacement pair. In particular it does not
    consume any of the remaining contest-part budget. -/
theorem read_reissue_append {prior raw credential : Bytes}
    (c : Reissue.Candidate v raw credential)
    (before : AdmissionWire.read prior = .ok x)
    (body : raw.size ≤ headerLimit) (cred : credential.size ≤ headerLimit)
    (size : (encode (Reissue.extend c note)).size ≤ DefinitionWire.maxBytes)
    (counts : AdmissionAppend.fits (Reissue.extend c note) = true) :
    AdmissionWire.read (encode (Reissue.extend c note)) = .ok (Reissue.extend c note) := by
  obtain ⟨_, pairs, changes, parts, evidence⟩ := read_fields before
  simp only [AdmissionAppend.fits, Bool.and_eq_true, decide_eq_true_eq] at counts
  have entries := counts.1.2
  change (x.rules.entries ++ [LogEntry.codec.encode c.entry]).length ≤ 256 at entries
  rw [List.length_append, List.length_singleton] at entries
  obtain ⟨drafts, ceremony, amendments⟩ := replay_limits v (by omega)
  apply read_encode
  refine ⟨size, ⟨Nat.le_trans (encoded_rules_le _) size, drafts, Nat.le_trans counts.1.2 (by decide),
    ceremony, amendments⟩, counts.1.2, ?_, counts.1.1, pairs, ?_, counts.2, parts, evidence⟩
  · simp [Reissue.extend, (DefinitionTimeline.verifyRows_pins v.replayed).entries]
  · have appended : Attachments.extract (Reissue.extend c note).rows =
        Attachments.extract x.rows ++ [(x.rows.length, raw, credential)] := by
      simp [Reissue.extend, Attachments.extract, List.zipIdx_append]
    rw [appended]
    intro p hp
    rcases List.mem_append.mp hp with hp | hp
    · exact changes p hp
    · rw [List.mem_singleton.mp hp]
      exact ⟨body, cred⟩

theorem confirm_history {extension : y.rules.entries = x.rules.entries ++ [entry]}
    {run : Replay pin code y} {r : Witnessed v entry y}
    (ok : confirm v entry y extension run = .ok r) : r.history = encode y := by
  unfold confirm at ok
  dsimp only at ok
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  rw [← Checked.pure_ok.mp ok]

/-- Both ballot and reissue confirmations return the actual encoder output.
    Their checks discharge the full set of readback hypotheses. -/
theorem confirm_bounded {extension : y.rules.entries = x.rules.entries ++ [entry]}
    {run : Replay pin code y} {r : Witnessed v entry y}
    (ok : confirm v entry y extension run = .ok r) :
    r.history = encode y ∧ AdmissionBounded y := by
  have bytes := confirm_history ok
  obtain ⟨size, roll, changes, parts, evidence⟩ := read_fields r.exactBytes
  rw [bytes] at size
  have limits := (AdmissionReport.verify_computed r.verified).bounded
  simp only [Bool.and_eq_true, decide_eq_true_eq] at limits
  obtain ⟨prior, ceremony, amendments⟩ := replay_limits r.replay limits.1.2
  exact ⟨bytes, size, ⟨Nat.le_trans (encoded_rules_le y) size, prior,
    Nat.le_trans limits.1.2 (by decide), ceremony, amendments⟩, limits.1.2,
    (DefinitionTimeline.verifyRows_pins r.replay.replayed).entries, limits.1.1,
    roll, changes, limits.2, parts, evidence⟩

theorem record_bounded {s : SubmissionWire.Input} {r : Recorded v s note}
    {strategy : ∀ c : Submission.Candidate v s, Submission.validate v s = .ok c →
      Replay pin code (extend x s note)}
    (ok : record v s note strategy = .ok r) :
    r.history = encode (extend x s note) ∧ AdmissionBounded (extend x s note) := by
  unfold record at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  unfold recordCandidate at ok
  obtain ⟨_, confirmed, ok⟩ := Checked.bind_ok.mp ok
  rw [← Checked.pure_ok.mp ok]
  exact confirm_bounded confirmed

end SafeVote.Format2.Recording

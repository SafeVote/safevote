import SafeVote.Format2.OpenRecording

/-! # Evidence for a witnessed open-election ballot append -/
namespace SafeVote.Format2.OpenRecording
open Profile
open Lean (Json toJson)

private theorem proposal_text {x : AdmissionWire.Input} {entry text : Bytes} {old : Log.Checkpoint}
    (ok : Submission.proposalFor x entry old = .ok text) :
    Log.printCheckpoint ⟨old.origin, x.rules.entries.length + 1,
      Log.mth (x.rules.entries ++ [entry]), []⟩ = some text := by
  unfold Submission.proposalFor at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  simp only [List.length_append, List.length_cons, List.length_nil, Nat.zero_add] at ok
  split at ok
  · cases Profile.Checked.pure_ok.mp ok
    assumption
  · contradiction

private theorem tree_append {pin code x} {s : SubmissionWire.Input} {note : Bytes}
    (prior : OpenAdmission.Checked pin code x)
    (later : OpenAdmission.Checked pin code (Recording.extend x s note)) :
    let old := prior.verified.view.witnessed.log.checkpoint
    let newHead := later.verified.view.witnessed.log.checkpoint
    newHead.size = old.size + 1 ∧
    newHead.root = Log.mth (x.rules.entries ++ [LogEntry.codec.encode s.decoded]) ∧
    Log.mth ((Recording.extend x s note).rules.entries.take old.size) = old.root ∧
    (Recording.extend x s note).rules.entries[old.size]? = some (LogEntry.codec.encode s.decoded) := by
  dsimp only
  rw [← prior.head.2.1, ← later.head.2.1, ← later.head.2.2, ← prior.head.2.2, ← s.canonical]
  simp [Recording.extend, AdmissionAppend.next]

/-- The packet returned by the recorder is a full admission replay of precisely the
    earlier history and the submitted entry and attachments. At the old witnessed
    size the tree still has the old root; the next leaf is the canonical submission. -/
theorem Recorded.witnessed_append {pin code x} {s : SubmissionWire.Input} {note : Bytes}
    {prior : OpenAdmission.Checked pin code x} (r : Recorded prior s note) :
    let next := Recording.extend x s note
    let old := prior.verified.view.witnessed.log.checkpoint
    let newHead := r.replay.verified.view.witnessed.log.checkpoint
    AdmissionWire.read r.history = .ok next ∧
    OpenAdmission.check pin code next = .ok r.replay ∧
    newHead.size = old.size + 1 ∧
    newHead.root = Log.mth (x.rules.entries ++ [LogEntry.codec.encode s.decoded]) ∧
    Log.mth (next.rules.entries.take old.size) = old.root ∧
    next.rules.entries[old.size]? = some (LogEntry.codec.encode s.decoded) :=
  ⟨r.exactBytes, r.verified, tree_append prior r.replay⟩

/-- The supplied note contains the requested signing text. Its checkpoint names
    the old origin and commits to the same size and root as the final replay. -/
theorem Recorded.signed_append {pin code x} {s : SubmissionWire.Input} {note : Bytes}
    {prior : OpenAdmission.Checked pin code x} (r : Recorded prior s note) :
    let old := prior.verified.view.witnessed.log.checkpoint
    let newHead := r.replay.verified.view.witnessed.log.checkpoint
    Log.readNote note = some r.signed ∧
    Log.printCheckpoint ⟨old.origin, newHead.size, newHead.root, []⟩ = some r.signed.text ∧
    r.replay.definition.election.authorities.trust.verify note = .ok r.replay.verified.view.witnessed.log := by
  dsimp only
  refine ⟨r.parsed, ?_, r.replay.head.1⟩
  rw [← r.replay.head.2.1, ← r.replay.head.2.2]
  simpa only [Recording.extend, AdmissionAppend.next, List.length_append, List.length_cons,
    List.length_nil, Nat.zero_add] using proposal_text r.proposed

/-- Success at the byte-level recording entry point uses the supplied election pins,
    a checked prior SVA1 and the SVB1 and note from the same request. The returned
    report is produced by the record whose bytes and checkpoint are certified above. -/
theorem check_recorded {mode definition election input reply}
    (ok : check mode definition election input = .ok reply) :
    mode = 0 ∧ ∃ pin code prefixBytes ballotBytes note cursor x ballot,
      DefinitionReport.digest definition = .ok pin ∧ DefinitionReport.digest election = .ok code ∧
      Recording.parse.run {input, remaining := Recording.maxBytes} =
        .ok ((prefixBytes, ballotBytes, note), cursor) ∧
      AdmissionWire.read prefixBytes = .ok x ∧ SubmissionWire.read ballotBytes = .ok ballot ∧
      ∃ prior : OpenAdmission.Checked pin code x, ∃ r : Recorded prior ballot note,
        OpenAdmission.check pin code x = .ok prior ∧ record prior ballot note = .ok r ∧
        report r = .ok reply := by
  unfold check at ok
  obtain ⟨_, test, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨pin, pinRead, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨code, codeRead, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨⟨prefixBytes, ballotBytes, note⟩, cursor⟩, framed, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨ballot, ballotRead, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨x, priorRead, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨prior, verified, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨r, recorded, rendered⟩ := Profile.Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Profile.Checked.require_ok.mp test), pin, code, prefixBytes, ballotBytes, note,
    cursor, x, ballot, pinRead, codeRead, framed, priorRead, ballotRead,
    prior, r, verified, recorded, rendered⟩

/-- If the signer and recorder were given the same pins, prior history and ballot,
    the checkpoint shown in the proposal is the exact text in the accepted note. -/
theorem Recorded.proposal_reply {pin code x} {s : SubmissionWire.Input} {note : Bytes}
    {prior : OpenAdmission.Checked pin code x} (r : Recorded prior s note)
    {definition election input prefixBytes ballotBytes : Bytes} {reply : String}
    (pinRead : DefinitionReport.digest definition = .ok pin)
    (codeRead : DefinitionReport.digest election = .ok code)
    (pairRead : TallyReport.pair DefinitionWire.maxBytes input = .ok (prefixBytes, ballotBytes))
    (priorRead : AdmissionWire.read prefixBytes = .ok x)
    (ballotRead : SubmissionWire.read ballotBytes = .ok s)
    (verified : OpenAdmission.check pin code x = .ok prior)
    (ok : propose 0 definition election input = .ok reply) :
    ∃ (candidate : Candidate prior s) (encoded : String),
      validate prior s = .ok candidate ∧ String.fromUTF8? (Log.base64 r.signed.text) = some encoded ∧
      reply = (Json.mkObj [("checkpoint",toJson encoded),("check",toJson "candidate"),
        ("root",toJson (Hash.Sha256.Hex.encode prior.verified.view.witnessed.log.checkpoint.root)),
        ("position",toJson prior.verified.view.witnessed.log.checkpoint.size),
        ("revision",toJson candidate.header.revision.toNat),
        ("tracker",toJson (Hash.Sha256.Hex.encode s.decoded.id.val))]).compress := by
  unfold propose at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  simp only [pinRead, codeRead, pairRead, ballotRead, priorRead, verified,
    Bind.bind, Except.bind] at ok
  cases accepted : validate prior s with
  | error e => simp [accepted] at ok
  | ok candidate =>
    simp only [accepted, r.proposed] at ok
    split at ok
    · rename_i encoded matched
      exact ⟨candidate, encoded, rfl, matched, (Profile.Checked.pure_ok.mp ok).symm⟩
    · contradiction

end SafeVote.Format2.OpenRecording

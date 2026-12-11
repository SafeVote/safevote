import SafeVote.Format2.SubmissionReadback
import SafeVote.Format2.WitnessedResponse

/-! # From the private worker's signed bytes to the witnessed recording reply

The submission in the recording request is the exact SVB1 reply. We invert
the actual byte-level recording command, including its public JSON result.
The prefix may have advanced since the review under the same two pins. -/

namespace SafeVote.Format2.Recording
open Profile PacketReader
open Lean (Json toJson)

private theorem cut (pre field tail : Bytes) :
    (pre ++ (field ++ tail)).extract pre.size (pre.size + field.size) = field := by
  have h := ByteArray.extract_append_size_add (a := pre) (b := field ++ tail)
    (i := 0) (j := field.size)
  rwa [Nat.add_zero, ByteArray.extract_append_eq_left rfl] at h

private theorem frame_ok {s t : Cursor} {pre field tail result : Bytes} {cap : Nat}
    (small : s.input.size ≤ maxBytes)
    (input : s.input = pre ++ (fixed 4 field.size ++ (field ++ tail)))
    (atPre : s.pos = pre.size) (ok : (frame cap).run s = .ok (result, t)) :
    result = field ∧ t.input = s.input ∧ t.pos = (pre ++ fixed 4 field.size ++ field).size := by
  have size := small
  simp only [input, ByteArray.size_append, fixed_size] at size
  have fits : field.size < 256 ^ 4 := by
    have : maxBytes < 256 ^ 4 := by decide
    omega
  have word : HistoryWire.word s.input s.pos = field.size := by
    have h := cut pre (fixed 4 field.size) (field ++ tail)
    rw [fixed_size] at h
    rw [HistoryWire.word, input, atPre, h, num_fixed fits]
  have avail : s.pos + 4 ≤ s.input.size := by
    simp only [input, atPre, ByteArray.size_append, fixed_size]; omega
  have stop : s.pos + 4 + field.size ≤ s.input.size := by
    simp only [input, atPre, ByteArray.size_append, fixed_size]; omega
  have read : s.input.extract (s.pos + 4) (s.pos + 4 + field.size) = field := by
    have h := cut (pre ++ fixed 4 field.size) field tail
    rwa [ByteArray.append_assoc, ByteArray.size_append, fixed_size, ← atPre, ← input] at h
  by_cases allowed : field.size ≤ cap <;> by_cases budget : field.size ≤ s.remaining <;>
    simp only [frame, count, number, StateT.run_bind, StateT.run_get, StateT.run_set,
      StateT.run_pure, pure_bind, avail, ↓reduceIte, word, allowed, budget, stop, read] at ok <;>
    try contradiction
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  exact ⟨rfl, rfl, by simp only [ByteArray.size_append, fixed_size, atPre]⟩

-- A proof-local name for the private command parser. Its identity is
-- checked by definitional equality when inverting Recording.check below.
private noncomputable abbrev unpack : Reader (Bytes × Bytes × Bytes) := do
  let history ← frame DefinitionWire.maxBytes
  let ballot ← frame SubmissionWire.maxBytes
  let s ← get
  unless s.pos < s.input.size do throw "invalid-wire"
  unless s.input.size - s.pos ≤ Log.maxNoteBytes do throw "limits.exceeded"
  return (history, ballot, s.input.extract s.pos s.input.size)

private theorem packet_ok {prior submission note : Bytes} {s t : Cursor} {triple}
    (input : s.input = fixed 4 prior.size ++ prior ++ fixed 4 submission.size ++ submission ++ note)
    (start : s.pos = 0) (small : s.input.size ≤ maxBytes)
    (ok : unpack.run s = .ok (triple, t)) : triple = (prior, submission, note) := by
  simp only [unpack, StateT.run_bind, StateT.run_get, pure_bind] at ok
  obtain ⟨⟨p, a⟩, first, rest⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨rfl, aInput, aPos⟩ := frame_ok (pre := ByteArray.empty) (field := prior)
    (tail := fixed 4 submission.size ++ (submission ++ note)) small
    (by simp [input, ByteArray.append_assoc]) start first
  obtain ⟨⟨b, u⟩, second, last⟩ := Profile.Checked.bind_ok.mp rest
  simp only [ByteArray.empty_append] at aPos
  obtain ⟨rfl, uInput, uPos⟩ := frame_ok (field := submission) (tail := note)
    (aInput ▸ small : a.input.size ≤ maxBytes) (by rw [aInput, input]; simp [ByteArray.append_assoc])
    aPos second
  split at last <;> try contradiction
  split at last <;> try contradiction
  have same := (Prod.mk.inj (Except.ok.inj last)).1
  simp only [uPos, uInput, aInput, input] at same
  rw [ByteArray.extract_append_eq_right rfl ByteArray.size_append] at same
  exact same.symm

/-- Invert an accepted framed request and its actual public JSON reply.
    The returned base64 text is made from exactly the replayed history. -/
theorem check_readback {pin code : Digest} {prefixBytes submission note : Bytes} {reply : String}
    (ok : check 0 pin.val code.val
      (fixed 4 prefixBytes.size ++ prefixBytes ++ fixed 4 submission.size ++ submission ++ note) =
        .ok reply) :
    ∃ (s : SubmissionWire.Input) (prior : AdmissionWire.Input)
      (before : AdmissionReport.Checked .test pin code prior false)
      (r : Recorded before s note) (text : String),
      SubmissionWire.read submission = .ok s ∧ AdmissionWire.read prefixBytes = .ok prior ∧
      AdmissionReport.verify .test pin code prior = .ok before ∧ record before s note = .ok r ∧
      String.fromUTF8? (Log.base64 r.history) = some text ∧
      reply = (Json.mkObj [("check", toJson "recorded"),
        ("position", toJson before.timeline.checkpoint.checkpoint.size),
        ("tracker", toJson (Hash.Sha256.Hex.encode s.decoded.id.val)),
        ("root", toJson (Hash.Sha256.Hex.encode r.replay.timeline.checkpoint.checkpoint.root)),
        ("revision", toJson r.candidate.header.revision.toNat),
        ("history", toJson text), ("windowHead", r.toWitnessed.windowHead)]).compress := by
  unfold check at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, pinEq, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, codeEq, ok⟩ := Profile.Checked.bind_ok.mp ok
  simp only [DefinitionReport.digest, pin.property, code.property, ↓reduceDIte,
    Except.ok.injEq] at pinEq codeEq
  subst_vars
  obtain ⟨_, small, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨triple, t⟩, parsed, ok⟩ := Profile.Checked.bind_ok.mp ok
  have limit := of_decide_eq_true (Profile.Checked.require_ok.mp small)
  have parts := packet_ok (prior := prefixBytes) (submission := submission) (note := note)
    (s := {input := _, remaining := maxBytes}) rfl rfl limit parsed
  subst triple
  obtain ⟨s, read, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨prior, initial, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨before, verified⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨r, recorded, ok⟩ := Profile.Checked.bind_ok.mp ok
  rw [record_eq_full] at recorded
  split at ok <;> try contradiction
  exact ⟨s, prior, before, r, _, read, initial, verified, recorded, by assumption, (Except.ok.inj ok).symm⟩

end SafeVote.Format2.Recording

namespace SafeVote.Format2.DraftPresentation
open Profile Cbor DraftBallot ContestProof
open Lean (Json toJson)

/-- The named selection reaches the exact receipt and the part replayed
    from the history in a successful recording reply. Assumes the runtime
    took the same review and delivered the worker's SVB1 bytes unchanged.
    The recorder verifies its own prior history under the same pins. This
    proves a witnessed append. Later storage and counting are outside its scope. -/
theorem Position.recorded_response {pin code handle : Digest} {x : AdmissionWire.Input}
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
    {definition election evidence signature : Bytes}
    (taken : DraftSession.TookReview (a := a) token w d)
    {submission prefixBytes note : Bytes} {reply : String}
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok submission))
    (recorded : Recording.check 0 pin.val code.val
      (fixed 4 prefixBytes.size ++ prefixBytes ++ fixed 4 submission.size ++ submission ++ note) =
        .ok reply) :
    ∃ (out : DraftSession.Completed) (s : SubmissionWire.Input) (prior : AdmissionWire.Input)
      (before : AdmissionReport.Checked .test pin code prior false)
      (result : Recording.Recorded before s note) (text : String),
    let y := Recording.extend prior s note
    let audit := result.replay
    let history := result.history
    let position := before.timeline.checkpoint.checkpoint.size
    let binding := BallotHeader.binding a.snapshot.binding.amendment out.header
    let ctx : Nonce.Context := ⟨seed, binding.digest, shape.id⟩
    let j := p.index.toUInt64
    let nonce := Nonce.derive .int4096 ctx (.enc j)
    (DraftSession.finishFrom token definition election evidence signature w).val = .ok out ∧
    submission = PrivateDraft.submission out ∧ SubmissionWire.read submission = .ok s ∧
    s.decoded = out.entry ∧ s.body = out.body ∧
    AdmissionWire.read prefixBytes = .ok prior ∧
    AdmissionReport.verify .test pin code prior = .ok before ∧
    Recording.record before s note = .ok result ∧
    String.fromUTF8? (Log.base64 history) = some text ∧
    reply = (Json.mkObj [("check", toJson "recorded"), ("position", toJson position),
      ("tracker", toJson (Hash.Sha256.Hex.encode (tracker d).val)),
      ("root", toJson (Hash.Sha256.Hex.encode audit.timeline.checkpoint.checkpoint.root)),
      ("revision", toJson out.header.revision.toNat),
      ("history", toJson text), ("windowHead", result.toWitnessed.windowHead)]).compress ∧
    out.entry.id = tracker d ∧ out.body.header = BallotHeader.codec.encode out.header ∧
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
  obtain ⟨s, prior, before, result, text, read, initial, verified, done, base64, json⟩ :=
    Recording.check_readback recorded
  obtain ⟨out, ok, entry, body⟩ := SubmissionWire.routed_input m made taken routed read
  obtain ⟨_, finished, _, rawEq⟩ := DraftMemory.finish_submitted routed
  cases Except.ok.inj (finished.symm.trans ok)
  have saved : (Recording.record before s note).map (fun r => r.history) = .ok result.history := by
    rw [done]; rfl
  obtain ⟨tracked, encoded, y, audit, parsed, checked, size, origin, noteEq, entries, root, prefixRoot,
      atLog, atBody, kept, r, part, columns, proofs, limits, rows, rs, receipt, responses⟩ :=
    p.witnessed_response accepted resolved row active made taken ok entry body saved
  cases Except.ok.inj (parsed.symm.trans result.exactBytes)
  cases Except.ok.inj (checked.symm.trans result.verified)
  obtain ⟨_, same⟩ := result.receipt
  have hdr := congrArg AmendedScan.Receipt.header (Option.some.inj (same.symm.trans receipt))
  change result.candidate.header = out.header at hdr
  rw [entry, tracked, hdr] at json
  exact ⟨out, s, prior, before, result, text, ok, rawEq, read, entry, body, initial, verified, done,
    base64, json, tracked, encoded, parsed, checked, size, origin, noteEq, entries, root, prefixRoot,
    atLog, atBody, kept, r, part, columns, proofs, limits, rows, rs, receipt, responses⟩

end SafeVote.Format2.DraftPresentation

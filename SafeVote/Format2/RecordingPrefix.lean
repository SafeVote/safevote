import SafeVote.Format2.RecordedResponse
import SafeVote.Format2.AdmissionPrefix

/-! # The witnessed append already establishes the admission prefix check

Only the exact prior packet and returned history are covered. This does
not validate other bytes read back from storage or received from a peer. -/

namespace SafeVote.Format2.Recording
open Profile PacketReader
open Lean (Json toJson)

private theorem read_limit {b : Bytes} {x : AdmissionWire.Input}
    (read : AdmissionWire.read b = .ok x) : b.size ≤ DefinitionWire.maxBytes := by
  unfold AdmissionWire.read at read
  obtain ⟨_, size, _⟩ := Profile.Checked.bind_ok.mp read
  exact of_decide_eq_true (Profile.Checked.require_ok.mp size)

private theorem first_frame (a b : Bytes) (small : a.size ≤ DefinitionWire.maxBytes) :
    let input := fixed 4 a.size ++ a ++ b
    let cap := DefinitionWire.maxBytes
    (frame cap).run {input, remaining := cap} =
      .ok (a, {input, pos := 4 + a.size, remaining := cap - a.size}) := by
  let input := fixed 4 a.size ++ a ++ b
  have wrd : HistoryWire.word input 0 = a.size := by
    have fit : a.size < 256 ^ 4 := Nat.lt_of_le_of_lt small (by decide)
    rw [HistoryWire.word, Nat.zero_add, show input = fixed 4 a.size ++ (a ++ b) from
      ByteArray.append_assoc, ByteArray.extract_append_eq_left (fixed_size ..).symm, num_fixed fit]
  have field : input.extract 4 (4 + a.size) = a := by
    have e := ByteArray.extract_append_size_add (a := fixed 4 a.size) (b := a ++ b)
      (i := 0) (j := a.size)
    rw [Nat.add_zero, fixed_size, ByteArray.extract_append_eq_left rfl] at e
    rwa [← ByteArray.append_assoc] at e
  have available : 4 + a.size ≤ input.size := by
    simp only [input, ByteArray.size_append, fixed_size]; omega
  have four : 4 ≤ input.size := Nat.le_trans (Nat.le_add_right ..) available
  dsimp only [input] at wrd field available four
  simp only [frame, count, number, StateT.run_bind, StateT.run_get, StateT.run_set,
    StateT.run_pure, pure_bind, Nat.zero_add, four, ↓reduceIte, wrd, small, available, field]
  rfl

variable {pin code : Digest} {x y : AdmissionWire.Input}
  {before : AdmissionReport.Checked .test pin code x}
  {prefixBytes entry : Bytes}

/-- Applies also to a witnessed non-ballot append. Both lengths follow
    from the successful packet readers, including the two-packet bound. -/
theorem Witnessed.check_prefix (r : Witnessed before entry y)
    (initial : AdmissionWire.read prefixBytes = .ok x)
    (verified : AdmissionReport.verify .test pin code x = .ok before) :
    let prior := before.timeline.checkpoint.checkpoint
    let current := r.replay.timeline.checkpoint.checkpoint
    AdmissionPrefix.check 0 pin.val code.val (fixed 4 prefixBytes.size ++ prefixBytes ++ r.history) =
      .ok (Json.mkObj [("size",toJson current.size),
        ("root",toJson (Hash.Sha256.Hex.encode current.root)),
        ("replacements",toJson r.replay.changes.length), ("priorSize",toJson prior.size),
        ("priorRoot",toJson (Hash.Sha256.Hex.encode prior.root)),
        ("priorReplacements",toJson before.changes.length)]).compress := by
  let input := fixed 4 prefixBytes.size ++ prefixBytes ++ r.history
  have old := read_limit initial
  have new := read_limit r.exactBytes
  have total : input.size ≤ 4 + 2 * DefinitionWire.maxBytes := by
    simp only [input, ByteArray.size_append, fixed_size]; omega
  have last : input.size - (4 + prefixBytes.size) ≤ DefinitionWire.maxBytes := by
    simp only [input, ByteArray.size_append, fixed_size]; omega
  have suffix : input.extract (4 + prefixBytes.size) input.size = r.history :=
    ByteArray.extract_append_eq_right (by rw [ByteArray.size_append, fixed_size]) ByteArray.size_append
  have raw : LockedLog.rawPrefix x.rules.entries y.rules.entries = true := by
    simp [LockedLog.rawPrefix, r.extension]
  have pinned (d : Digest) : DefinitionReport.digest d.val = .ok d := by
    simp only [DefinitionReport.digest, d.property, ↓reduceDIte]
  have mode : ((0 : UInt32) ≤ 1) := by decide
  dsimp only [input] at total last suffix
  simp only [AdmissionPrefix.check, require, mode, total, last, decide_true, ↓reduceIte, pinned,
    first_frame _ _ old, suffix, initial, r.exactBytes,
    AdmissionPrefix.report, raw, Bind.bind, Except.bind]
  rw [ite_eq_left (by decide), verified, r.verified]

/-- The exact SVA1 in the successful recording reply and the exact
    input SVA1 necessarily pass the separate prefix command. Its two
    heads are the authenticated old head and the one-row extension
    reported by recording. No additional input bounds are premises. -/
theorem check_prefix {submission note : Bytes} {reply : String}
    (ok : check 0 pin.val code.val
      (fixed 4 prefixBytes.size ++ prefixBytes ++ fixed 4 submission.size ++ submission ++ note) =
        .ok reply) :
    ∃ (s : SubmissionWire.Input) (prior : AdmissionWire.Input)
      (v : AdmissionReport.Checked .test pin code prior)
      (r : Recorded v s note) (text : String),
    let old := v.timeline.checkpoint.checkpoint
    let current := r.replay.timeline.checkpoint.checkpoint
    SubmissionWire.read submission = .ok s ∧ AdmissionWire.read prefixBytes = .ok prior ∧
    AdmissionReport.verify .test pin code prior = .ok v ∧ record v s note = .ok r ∧
    String.fromUTF8? (Log.base64 r.history) = some text ∧
    reply = (Json.mkObj [("check", toJson "recorded"), ("position", toJson old.size),
      ("tracker", toJson (Hash.Sha256.Hex.encode s.decoded.id.val)),
      ("root", toJson (Hash.Sha256.Hex.encode current.root)),
      ("revision", toJson r.candidate.header.revision.toNat),
      ("history", toJson text), ("windowHead", r.toWitnessed.windowHead)]).compress ∧
    current.size = old.size + 1 ∧
    AdmissionPrefix.check 0 pin.val code.val (fixed 4 prefixBytes.size ++ prefixBytes ++ r.history) =
      .ok (Json.mkObj [("size",toJson current.size),
        ("root",toJson (Hash.Sha256.Hex.encode current.root)),
        ("replacements",toJson r.replay.changes.length), ("priorSize",toJson old.size),
        ("priorRoot",toJson (Hash.Sha256.Hex.encode old.root)),
        ("priorReplacements",toJson v.changes.length)]).compress := by
  obtain ⟨s, prior, v, r, text, read, initial, verified, done, base64, json⟩ := check_readback ok
  exact ⟨s, prior, v, r, text, read, initial, verified, done, base64, json, r.appended.1,
    r.toWitnessed.check_prefix initial verified⟩

end SafeVote.Format2.Recording

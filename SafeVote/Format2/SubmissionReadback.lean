import SafeVote.Format2.DraftSelectionBinding
import SafeVote.Format2.SubmissionWire
import SafeVote.Format2.PacketReadback

/-! # Reading the submission returned by the private worker

Read every frame with PacketReader, including the counted loop over all
contest parts. The unread suffix always fits in the remaining byte budget.
The final cursor is at exact EOF. All computations here are proof-local. -/

namespace SafeVote.Format2.SubmissionWire
open Profile PacketReader

-- Proof-only right-associated view of the producer's left fold.
private noncomputable abbrev fields (xs : List Bytes) : Bytes :=
  xs.foldr (fun b rest => fixed 4 b.size ++ (b ++ rest)) ByteArray.empty

private theorem join_fields (bs : List Bytes) (acc : Bytes) :
    bs.foldl (fun out part => out ++ (fixed 4 part.size ++ part)) acc = acc ++ fields bs := by
  induction bs generalizing acc with
  | nil => simp [fields]
  | cons b bs ih =>
    rw [List.foldl_cons, ih, ByteArray.append_assoc, ByteArray.append_assoc]
    rfl

private theorem read_submission (out : DraftSession.Completed) (fits : DraftMemory.Fits out)
    (limit : (LogEntry.codec.encode out.entry).size ≤ Log.maxEntryBytes)
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (LogEntry.codec.encode out.entry) =
      .ok out.entry) :
    read (PrivateDraft.submission out) = .ok ⟨_, out.body, out.entry, decoded⟩ := by
  let input := PrivateDraft.submission out
  let start : Cursor := {input, remaining := maxBytes}
  let e := LogEntry.codec.encode out.entry
  let b := out.body
  have small : input.size ≤ maxBytes := fits.1
  have h : Remaining start (fixed 4 0x53564231 ++ (fixed 4 e.size ++ (e ++
      (fixed 4 b.header.size ++ (b.header ++ (fixed 4 b.credential.size ++
      (b.credential ++ (fixed 4 b.parts.length ++ fields b.parts)))))))) := by
    have init : Remaining start input :=
      ⟨⟨.empty, by simp [start], rfl⟩, small, Nat.le_refl _⟩
    refine Eq.mp (congrArg (Remaining start) ?_) init
    change b.parts.foldl (fun acc p => acc ++ (fixed 4 p.size ++ p))
      ("SVB1".toUTF8 ++ (fixed 4 e.size ++ e) ++ (fixed 4 b.header.size ++ b.header) ++
        (fixed 4 b.credential.size ++ b.credential) ++ fixed 4 b.parts.length) = _
    rw [join_fields, show "SVB1".toUTF8 = fixed 4 0x53564231 by decide +kernel]
    simp only [ByteArray.append_assoc]
  obtain ⟨u, magic, rest, pu⟩ := read_number h (by decide)
  obtain ⟨v, row, left, pv⟩ := read_frame rest limit
  have room : 256 ≤ v.parts := by rw [pv, pu]; exact (by decide : 256 ≤ 4096)
  obtain ⟨_, _, hdr, cred, n, each⟩ := fits
  obtain ⟨t, body, done, _⟩ := read_ballot b hdr.2 cred.2 n.2 (fun p hp => (each p hp).2)
    (tail := .empty) left (Nat.le_trans n.2 room)
  change LogEntry.decode ⟨16, Log.maxEntryBytes⟩ e = .ok out.entry at decoded
  exact read_result input e out.entry b u v t small magic row decoded body done.done

private theorem entry_depth {e : LogEntry} {h : BallotHeader}
    (same : e.publicFields = h.publicFields) : (LogEntry.codec.enc e).depth ≤ 16 := by
  change (Cbor.Value.array [.text e.rowType.val, .uint e.version,
    .uint (if e.critical then 1 else 0), .bytes e.id.val, .bytes e.bodyDigest.val,
    .array e.publicFields]).depth ≤ 16
  rw [same]
  simp [BallotHeader.publicFields, Cbor.Value.depth, Cbor.depths]

private theorem read_completion {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes} {out : DraftSession.Completed}
    (ok : (DraftSession.finishFrom token definition election evidence signature w).val = .ok out)
    (fits : DraftMemory.Fits out) :
    ∃ s code, read (PrivateDraft.submission out) = .ok s ∧ s.decoded = out.entry ∧
      s.body = out.body ∧ DefinitionReport.digest election = .ok code ∧
      BallotHeader.bind 1 code s.decoded s.body.header = .ok out.header ∧
      out.header.signature.val = signature := by
  obtain ⟨_, code, _, _, _, _, b, _, p, _, coded, _, _, _, _, _, rfl⟩ :=
    DraftSession.finish_rechecked ok
  have size : (LogEntry.codec.encode p.entry).size ≤ Log.maxEntryBytes :=
    Nat.le_trans (p.field_sizes b).1.2 (by decide)
  have decoded := LogEntry.decode_encode (limits := ⟨16, Log.maxEntryBytes⟩) (by decide)
    p.entry (entry_depth (h := p.header) rfl) size size
  obtain ⟨u⟩ := p.possible
  have bound : BallotHeader.bind 1 b.snapshot.election p.entry p.body.header = .ok p.header :=
    u.checked.1
  rw [b.bound.1] at bound
  exact ⟨_, code, read_submission _ fits size decoded, rfl, rfl, coded, bound, p.bound.2.2.2.1⟩

/-- Successful named completion yields a well-framed candidate. In particular
    the ordered ciphertext parts and signed header are recovered by
    the actual submission reader, with no separate decoding assumption. -/
theorem finish_readback {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential raw : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential} {seed : Nonce.Seed}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes} {out : DraftSession.Completed}
    (m : DraftChoices.Mapped a raw) (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    (taken : DraftSession.TookReview (a := a) token w d)
    (ok : (DraftSession.finishFrom token definition election evidence signature w).val = .ok out) :
    DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok (PrivateDraft.submission out)) ∧
    ∃ s, read (PrivateDraft.submission out) = .ok s ∧ s.decoded = out.entry ∧ s.body = out.body := by
  refine ⟨DraftMemory.finish_exact m made taken ok, ?_⟩
  have fits := (DraftMemory.finish_fits m made taken ok).1
  obtain ⟨s, _, parsed, entry, body, _⟩ := read_completion ok fits
  exact ⟨s, parsed, entry, body⟩

/-- Every successfully routed worker reply reads back under the refreshed
    election code, even without a supplied review or preparation witness.
    The route supplies the framing bounds. This says nothing about which
    choices were displayed, delivery of the reply, or acceptance in a log. -/
theorem routed_readback {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature submission : Bytes}
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok submission)) :
    ∃ out s code, (DraftSession.finishFrom token definition election evidence signature w).val = .ok out ∧
      submission = PrivateDraft.submission out ∧ read submission = .ok s ∧
      s.entry = LogEntry.codec.encode out.entry ∧ s.decoded = out.entry ∧ s.body = out.body ∧
      DefinitionReport.digest election = .ok code ∧
      BallotHeader.bind 1 code s.decoded s.body.header = .ok out.header ∧
      out.header.signature.val = signature := by
  obtain ⟨out, ok, fits, rfl⟩ := DraftMemory.finish_submitted routed
  obtain ⟨s, code, parsed, entry, body, coded, bound, sig⟩ := read_completion ok fits
  exact ⟨out, s, code, ok, rfl, parsed, by rw [s.canonical, entry], entry, body, coded, bound, sig⟩

/-- For the actual routed reply, pin the typed input consumed by the
    recorder to the very same successful completion. -/
theorem routed_input {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential raw : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential} {seed : Nonce.Seed}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature submission : Bytes} {s : Input}
    (m : DraftChoices.Mapped a raw) (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    (taken : DraftSession.TookReview (a := a) token w d)
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok submission))
    (readback : read submission = .ok s) :
    ∃ out, (DraftSession.finishFrom token definition election evidence signature w).val = .ok out ∧
      s.decoded = out.entry ∧ s.body = out.body := by
  obtain ⟨out, ok, _, rfl⟩ := DraftMemory.finish_submitted routed
  obtain ⟨_, actual, parsed, entry, body⟩ := finish_readback m made taken ok
  have same := Except.ok.inj (readback.symm.trans parsed)
  exact ⟨out, ok, same ▸ entry, same ▸ body⟩

end SafeVote.Format2.SubmissionWire

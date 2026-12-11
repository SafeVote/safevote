import SafeVote.Format2.DraftSelectionBinding
import SafeVote.Format2.SubmissionWire

/-! # Reading the submission returned by the private worker

Read every frame with PacketReader, including the counted loop over all
contest parts. The unread suffix always fits in the remaining byte budget.
The final cursor is at exact EOF. All computations here are proof-local. -/

namespace SafeVote.Format2.SubmissionWire
open Profile PacketReader

private theorem ok_bind {α β : Type} (a : α) (f : α → Check β) :
    ((Except.ok a : Check α) >>= f) = f a := rfl

/-- The cursor points immediately after a consumed prefix. The byte budget
    covers the entire suffix, even though length words are not charged. -/
private def Remaining (s : Cursor) (tail : Bytes) : Prop :=
  (∃ pre : Bytes, s.input = pre ++ tail ∧ s.pos = pre.size) ∧
  tail.size ≤ s.remaining ∧ s.remaining ≤ maxBytes

private theorem Remaining.cut {s : Cursor} {field tail : Bytes}
    (h : Remaining s (field ++ tail)) :
    s.input.extract s.pos (s.pos + field.size) = field ∧
    s.pos + field.size ≤ s.input.size ∧ field.size ≤ s.remaining ∧
    (∃ pre : Bytes, s.input = pre ++ tail ∧ s.pos + field.size = pre.size) := by
  obtain ⟨⟨pre, data, pos⟩, small, _⟩ := h
  rw [ByteArray.size_append] at small
  rw [data, pos]
  refine ⟨?_, by rw [ByteArray.size_append, ByteArray.size_append]; omega, by omega, pre ++ field,
    ByteArray.append_assoc.symm, ByteArray.size_append.symm⟩
  have split := ByteArray.extract_append_size_add (a := pre) (b := field ++ tail)
    (i := 0) (j := field.size)
  rw [Nat.add_zero, ByteArray.extract_append_eq_left rfl] at split
  exact split

private theorem read_number {s : Cursor} {n : Nat} {tail : Bytes}
    (h : Remaining s (fixed 4 n ++ tail)) (fit : n < 256^4) :
    ∃ t, number.run s = .ok (n, t) ∧ Remaining t tail ∧ t.parts = s.parts := by
  obtain ⟨word, avail, _, left⟩ := h.cut
  rw [fixed_size] at word avail left
  refine ⟨{s with pos := s.pos + 4}, ?_, ⟨left, ?_, h.2.2⟩, rfl⟩
  · simp only [number, StateT.run_bind, StateT.run_get, pure_bind, ite_eq_left avail,
      StateT.run_set, StateT.run_pure, HistoryWire.word, word, num_fixed fit]
    rfl
  · exact Nat.le_trans (by rw [ByteArray.size_append]; omega) h.2.1

private theorem read_count {s : Cursor} {n cap : Nat} {tail : Bytes}
    (h : Remaining s (fixed 4 n ++ tail)) (fit : n < 256^4) (small : n ≤ cap) :
    ∃ t, (count cap).run s = .ok (n, t) ∧ Remaining t tail ∧ t.parts = s.parts := by
  obtain ⟨t, read, rest, ps⟩ := read_number h fit
  refine ⟨t, ?_, rest, ps⟩
  simp only [count, StateT.run_bind, read, ok_bind, ite_eq_left small]
  rfl

private theorem read_frame {s : Cursor} {field tail : Bytes} {cap : Nat}
    (h : Remaining s (fixed 4 field.size ++ (field ++ tail))) (small : field.size ≤ cap) :
    ∃ t, (frame cap).run s = .ok (field, t) ∧ Remaining t tail ∧ t.parts = s.parts := by
  have size := Nat.le_trans h.2.1 h.2.2
  rw [ByteArray.size_append, ByteArray.size_append] at size
  have fit : field.size < 256 ^ 4 := by
    have : maxBytes < 256 ^ 4 := by decide
    omega
  obtain ⟨t, read, rest, ps⟩ := read_count h fit small
  obtain ⟨value, avail, budget, left⟩ := rest.cut
  refine ⟨{t with pos := t.pos + field.size, remaining := t.remaining - field.size},
    ?_, ⟨left, ?_, ?_⟩, ps⟩
  · simp only [frame, StateT.run_bind, read, StateT.run_get, StateT.run_set, StateT.run_pure,
      ok_bind, pure_bind, ↓reduceIte, budget, avail, value]
    rfl
  · have enough := rest.2.1
    rw [ByteArray.size_append] at enough
    exact Nat.le_sub_of_add_le (by omega)
  · exact Nat.le_trans (Nat.sub_le ..) rest.2.2

-- Proof-only right-associated view of the producer's left fold.
private noncomputable abbrev fields (xs : List Bytes) : Bytes :=
  xs.foldr (fun b rest => fixed 4 b.size ++ (b ++ rest)) ByteArray.empty

private theorem read_fields (bs : List Bytes) {s : Cursor}
    (h : Remaining s (fields bs)) (small : ∀ b ∈ bs, b.size ≤ BallotPart.maxBytes)
    (start : Nat) (acc : List Bytes) :
    ∃ t, (forIn (List.range' start bs.length) acc (fun _ old => do
      let next ← frame BallotPart.maxBytes
      pure (ForInStep.yield (next :: old)))).run s = .ok (bs.reverse ++ acc, t) ∧
      t.pos = t.input.size := by
  induction bs generalizing start s acc with
  | nil =>
    obtain ⟨⟨pre, input, pos⟩, _⟩ := h
    exact ⟨s, rfl, by simp [input, pos, fields]⟩
  | cons b bs ih =>
    obtain ⟨u, read, left, _⟩ := read_frame (tail := fields bs) h (small b (by simp))
    obtain ⟨t, run, done⟩ := ih left (fun c member => small c (List.mem_cons_of_mem _ member))
      (start + 1) (b :: acc)
    refine ⟨t, ?_, done⟩
    simp only [List.length_cons, List.range'_succ, List.forIn_cons, StateT.run_bind, read,
      ok_bind, StateT.run_pure, pure_bind, List.reverse_cons, List.append_assoc,
      List.singleton_append]
    exact run

private theorem read_many {bs : List Bytes} {s : Cursor}
    (h : Remaining s (fields bs)) (small : ∀ b ∈ bs, b.size ≤ BallotPart.maxBytes) :
    ∃ t, (many bs.length (frame BallotPart.maxBytes)).run s = .ok (bs, t) ∧
      t.pos = t.input.size := by
  obtain ⟨t, run, done⟩ := read_fields bs h small 0 []
  refine ⟨t, ?_, done⟩
  simp only [many, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one, StateT.run_bind, run, ok_bind,
    List.append_nil, List.reverse_reverse]
  rfl

private theorem read_ballot (b : LockedLog.Earlier) {s : Cursor}
    (h : Remaining s (fixed 4 b.header.size ++ (b.header ++
      (fixed 4 b.credential.size ++ (b.credential ++ (fixed 4 b.parts.length ++ fields b.parts))))))
    (room : 256 ≤ s.parts) (header : b.header.size ≤ headerLimit)
    (credential : b.credential.size ≤ headerLimit) (count : b.parts.length ≤ 256)
    (small : ∀ p ∈ b.parts, p.size ≤ BallotPart.maxBytes) :
    ∃ t, ballot.run s = .ok (b, t) ∧ t.pos = t.input.size := by
  obtain ⟨u, hu, a, pa⟩ := read_frame h header
  obtain ⟨v, hv, d, pd⟩ := read_frame a credential
  obtain ⟨w, hw, rest, pw⟩ := read_count d (by omega) count
  have fits : b.parts.length ≤ w.parts := by omega
  let next := {w with parts := w.parts - b.parts.length}
  obtain ⟨t, read, done⟩ := read_many (s := next) rest small
  refine ⟨t, ?_, done⟩
  unfold next at read
  simp only [ballot, StateT.run_bind, hu, hv, hw, ok_bind, StateT.run_get, pure_bind,
    ite_eq_left fits, StateT.run_set, read]
  rfl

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
  obtain ⟨t, body, done⟩ := read_ballot b left room hdr.2 cred.2 n.2 (fun p hp => (each p hp).2)
  change LogEntry.decode ⟨16, Log.maxEntryBytes⟩ e = .ok out.entry at decoded
  exact read_result input e out.entry b u v t small magic row decoded body done

private theorem entry_depth {e : LogEntry} {h : BallotHeader}
    (same : e.publicFields = h.publicFields) : (LogEntry.codec.enc e).depth ≤ 16 := by
  change (Cbor.Value.array [.text e.rowType.val, .uint e.version,
    .uint (if e.critical then 1 else 0), .bytes e.id.val, .bytes e.bodyDigest.val,
    .array e.publicFields]).depth ≤ 16
  rw [same]
  simp [BallotHeader.publicFields, Cbor.Value.depth, Cbor.depths]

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
  obtain ⟨_, _, _, _, b, _, p, _, _, rfl⟩ := DraftSession.finish_candidate taken ok
  have size : (LogEntry.codec.encode p.entry).size ≤ Log.maxEntryBytes :=
    Nat.le_trans (p.field_sizes b).1.2 (by decide)
  have decoded := LogEntry.decode_encode (limits := ⟨16, Log.maxEntryBytes⟩) (by decide)
    p.entry (entry_depth (h := p.header) rfl) size size
  exact ⟨_, read_submission _ fits size decoded, rfl, rfl⟩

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

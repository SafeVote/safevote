import SafeVote.Format2.Recording

/-! # One proposal followed by its signed note

Only the proposal step takes pins, a history and a ballot. The transport
consumes this private state once, with just the note. The equations below
cover the entire reply, including every refusal, of the one-shot commands.
No signature or durable reservation is granted by a prepared proposal. -/
namespace SafeVote.Format2.RecordingSession
open Profile PacketReader

structure Prepared where
  private mk ::
  private checked : Submission.Prepared

def Prepared.proposal (p : Prepared) : String := p.checked.reply

def prepare (definition election history ballot : Bytes) : Check Prepared :=
  (Submission.prepare 0 definition election (fixed 4 history.size ++ history ++ ballot) true).map
    Prepared.mk

def finish (p : Prepared) (note : Bytes) : Check String := do
  let x := p.checked
  require (0 < note.size) "invalid-wire"
  require (note.size ≤ Log.maxNoteBytes) "limits.exceeded"
  Recording.checkSize x.prefixSize x.ballotSize x.history note
  let r ← Recording.recordCandidate x.prior x.ballot note x.candidate
    (Recording.afterBallot x.prior x.ballot note x.verified x.candidate x.accepted)
  Recording.report r

theorem prepare_eq (definition election history ballot : Bytes) :
    (prepare definition election history ballot).map Prepared.proposal =
      Submission.check 0 definition election (fixed 4 history.size ++ history ++ ballot) true := by
  unfold prepare Submission.check
  cases Submission.prepare 0 definition election (fixed 4 history.size ++ history ++ ballot) true <;>
    rfl

private theorem pair_ok {a b : Bytes} {pair : Bytes × Bytes}
    (ok : TallyReport.pair DefinitionWire.maxBytes (fixed 4 a.size ++ a ++ b) = .ok pair) :
    pair = (a, b) ∧ a.size ≤ DefinitionWire.maxBytes ∧ b.size ≤ SubmissionWire.maxBytes := by
  let input := fixed 4 a.size ++ a ++ b
  unfold TallyReport.pair at ok
  obtain ⟨_, small, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, bounds, ok⟩ := Profile.Checked.bind_ok.mp ok
  have size := of_decide_eq_true (Profile.Checked.require_ok.mp small)
  simp only [ByteArray.size_append, fixed_size] at size
  have fit : a.size < 256 ^ 4 := by
    have : 4 + 2 * DefinitionWire.maxBytes < 256 ^ 4 := by decide
    omega
  have word : HistoryWire.word input 0 = a.size := by
    rw [HistoryWire.word, Nat.zero_add, show input = fixed 4 a.size ++ (a ++ b) from
      ByteArray.append_assoc, ByteArray.extract_append_eq_left (fixed_size ..).symm, num_fixed fit]
  have first : input.extract 4 (4 + a.size) = a := by
    have e := ByteArray.extract_append_size_add (a := fixed 4 a.size) (b := a ++ b)
      (i := 0) (j := a.size)
    rw [Nat.add_zero, fixed_size, ByteArray.extract_append_eq_left rfl] at e
    rwa [← ByteArray.append_assoc] at e
  have second : input.extract (4 + a.size) input.size = b :=
    ByteArray.extract_append_eq_right (by rw [ByteArray.size_append, fixed_size]) ByteArray.size_append
  dsimp only [input] at word first second
  simp only [word, first, second, Profile.Checked.pure_ok] at ok
  have h := Profile.Checked.require_ok.mp bounds
  simp only [word, ByteArray.size_append, fixed_size, Nat.add_sub_cancel_left,
    Bool.and_eq_true, decide_eq_true_eq] at h
  exact ⟨ok.symm, h⟩

private theorem frame_read (pre field tail : Bytes) (cap left : Nat)
    (allowed : field.size ≤ cap) (budget : field.size ≤ left)
    (short : cap < 256 ^ 4) :
    let input := pre ++ (fixed 4 field.size ++ (field ++ tail))
    (frame cap).run {input, pos := pre.size, remaining := left} = .ok
      (field, {input, pos := (pre ++ fixed 4 field.size ++ field).size, remaining := left - field.size}) := by
  let input := pre ++ (fixed 4 field.size ++ (field ++ tail))
  have word : HistoryWire.word input pre.size = field.size := by
    have h := ByteArray.extract_append_size_add (a := pre) (b := fixed 4 field.size ++ (field ++ tail))
      (i := 0) (j := 4)
    rw [Nat.add_zero, ByteArray.extract_append_eq_left (fixed_size ..).symm] at h
    rw [HistoryWire.word, show input = _ from rfl, h, num_fixed (Nat.lt_of_le_of_lt allowed short)]
  have get : input.extract (pre.size + 4) (pre.size + 4 + field.size) = field := by
    have h := ByteArray.extract_append_size_add (a := pre ++ fixed 4 field.size) (b := field ++ tail)
      (i := 0) (j := field.size)
    rwa [Nat.add_zero, ByteArray.extract_append_eq_left rfl, ByteArray.append_assoc,
      ByteArray.size_append, fixed_size] at h
  have four : pre.size + 4 ≤ input.size := by
    simp only [input, ByteArray.size_append, fixed_size]; omega
  have avail : pre.size + 4 + field.size ≤ input.size := by
    simp only [input, ByteArray.size_append, fixed_size]; omega
  dsimp only [input] at word get four avail
  simp only [frame, count, number, StateT.run_bind, StateT.run_get, StateT.run_set,
    StateT.run_pure, pure_bind, four, ↓reduceIte, word, allowed, budget, avail, get]
  simp only [ByteArray.size_append, fixed_size]
  rfl


private theorem ok_bind {α β : Type} (a : α) (f : α → Check β) :
    ((Except.ok a : Check α) >>= f) = f a := rfl

private theorem parse_recording (a b note : Bytes)
    (ha : a.size ≤ DefinitionWire.maxBytes) (hb : b.size ≤ SubmissionWire.maxBytes) :
    let head := fixed 4 a.size ++ a ++ fixed 4 b.size ++ b
    let input := head ++ note
    let last : Cursor := { input, pos := head.size, remaining := Recording.maxBytes - a.size - b.size }
    Recording.parse.run {input, remaining := Recording.maxBytes} =
      if 0 < note.size then
        if note.size ≤ Log.maxNoteBytes then .ok ((a, b, note), last)
        else .error "limits.exceeded"
      else .error "invalid-wire" := by
  have first := frame_read ByteArray.empty a (fixed 4 b.size ++ (b ++ note))
    DefinitionWire.maxBytes Recording.maxBytes ha (by unfold Recording.maxBytes; omega) (by decide)
  have second := frame_read (fixed 4 a.size ++ a) b note
    SubmissionWire.maxBytes (Recording.maxBytes - a.size) hb (by unfold Recording.maxBytes; omega)
    (by decide)
  simp only [ByteArray.empty_append, ← ByteArray.append_assoc, show ByteArray.empty.size = 0 from rfl] at first second
  let head := fixed 4 a.size ++ a ++ fixed 4 b.size ++ b
  have suffix : (head ++ note).extract head.size (head ++ note).size = note :=
    ByteArray.extract_append_eq_right rfl ByteArray.size_append
  have len : (head ++ note).size - head.size = note.size := by simp
  have nonempty : head.size < (head ++ note).size ↔ 0 < note.size := by simp
  dsimp only [head] at suffix len nonempty
  simp only [Recording.parse, StateT.run_bind, first, second, StateT.run_get, pure_bind,
    nonempty, len, suffix, ok_bind]
  split
  · split <;> rfl
  · rfl

/-- There is no bound or well-formedness assumption on the received note.
    A successful proposal already entails the original two frame bounds.
    The ordinary checker is applied to precisely those bytes and that note. -/
theorem finish_eq {definition election history ballot : Bytes} {p : Prepared}
    (ok : prepare definition election history ballot = .ok p) (note : Bytes) :
    finish p note = Recording.check 0 definition election
      (fixed 4 history.size ++ history ++ fixed 4 ballot.size ++ ballot ++ note) := by
  unfold prepare at ok
  cases made : Submission.prepare 0 definition election
      (fixed 4 history.size ++ history ++ ballot) true with
  | error err => rw [made] at ok; contradiction
  | ok prepared =>
    rw [made] at ok
    replace ok := Except.ok.inj ok
    subst p
    unfold Submission.prepare at made
    obtain ⟨_, _, made⟩ := Profile.Checked.bind_ok.mp made
    obtain ⟨pin, pinEq, made⟩ := Profile.Checked.bind_ok.mp made
    obtain ⟨code, codeEq, made⟩ := Profile.Checked.bind_ok.mp made
    obtain ⟨pair, parsed, made⟩ := Profile.Checked.bind_ok.mp made
    obtain ⟨rfl, ha, hb⟩ := pair_ok parsed
    obtain ⟨s, read, made⟩ := Profile.Checked.bind_ok.mp made
    obtain ⟨x, initial, made⟩ := Profile.Checked.bind_ok.mp made
    obtain ⟨v, verified, made⟩ := Profile.Checked.bind_ok.mp made
    obtain ⟨c, accepted, made⟩ := Profile.Checked.bind_ok.mp made
    obtain ⟨text, _, made⟩ := Profile.Checked.bind_ok.mp made
    replace made := Profile.Checked.pure_ok.mp made
    subst prepared
    have frame := parse_recording history ballot note ha hb
    let input := fixed 4 history.size ++ history ++ fixed 4 ballot.size ++ ballot ++ note
    have total (small : note.size ≤ Log.maxNoteBytes) : input.size ≤ Recording.maxBytes := by
      simp only [input, ByteArray.size_append, fixed_size, Recording.maxBytes]
      omega
    dsimp only [input] at total
    have mode : ((0 : UInt32) == 0) = true := by decide
    simp only [finish, Recording.check, mode, require, ↓reduceIte, ok_bind, pinEq, codeEq,
      frame, Recording.certified, Recording.record]
    by_cases small : note.size ≤ Log.maxNoteBytes
    · simp only [small, total small, decide_true, ↓reduceIte, ok_bind]
      by_cases nonempty : 0 < note.size
      · simp only [nonempty, decide_true, ↓reduceIte, ok_bind, read, initial, verified, accepted]
      · simp only [nonempty, decide_false, Bool.false_eq_true, ↓reduceIte]
        rfl
    · have nonempty : 0 < note.size := by omega
      simp only [small, nonempty, decide_false, decide_true, Bool.false_eq_true,
        ↓reduceIte, ok_bind]
      split <;> rfl

end SafeVote.Format2.RecordingSession

import SafeVote.Format2.Submission

/-! # One independent proposal check in two steps

Evaluate the prefix under the signer's own pins before receiving a ballot.
Readiness conveys no verdict. Keep even a failed replay private until after
ballot parsing, preserving the ordinary command's refusal order. -/
namespace SafeVote.Format2.ProposalSession
open Profile

structure Prepared where
  private mk ::
  private pin : Digest
  private code : Digest
  private size : Nat
  private prior : Check (Submission.Prior pin code)

@[noinline] def prepare (definition election history : Bytes) : Check Prepared := do
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  return ⟨pin, code, history.size, Submission.checkPrior pin code history⟩

def finish (p : Prepared) (submission : Bytes) : Check String := do
  let ballot ← SubmissionWire.read submission
  let prior ← p.prior
  (Submission.prepareCandidate prior ballot p.size submission.size true).map Submission.Prepared.reply

private theorem pair_layout (a b : Bytes) (fit : a.size < 256 ^ 4) :
    let input := fixed 4 a.size ++ a ++ b
    HistoryWire.word input 0 = a.size ∧ input.extract 4 (4 + a.size) = a ∧
      input.extract (4 + a.size) input.size = b := by
  let input := fixed 4 a.size ++ a ++ b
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
  exact ⟨word, first, second⟩

theorem pair_ok {a b : Bytes} {pair : Bytes × Bytes}
    (ok : TallyReport.pair DefinitionWire.maxBytes (fixed 4 a.size ++ a ++ b) = .ok pair) :
    pair = (a, b) ∧ a.size ≤ DefinitionWire.maxBytes ∧ b.size ≤ SubmissionWire.maxBytes := by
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
  obtain ⟨word, first, second⟩ := pair_layout a b fit
  simp only [word, first, second, Profile.Checked.pure_ok] at ok
  have h := Profile.Checked.require_ok.mp bounds
  simp only [word, ByteArray.size_append, fixed_size, Nat.add_sub_cancel_left,
    Bool.and_eq_true, decide_eq_true_eq] at h
  exact ⟨ok.symm, h⟩

private theorem pair_read (a b : Bytes)
    (ha : 0 < a.size ∧ a.size ≤ DefinitionWire.maxBytes)
    (hb : 0 < b.size ∧ b.size ≤ SubmissionWire.maxBytes) :
    TallyReport.pair DefinitionWire.maxBytes (fixed 4 a.size ++ a ++ b) = .ok (a,b) := by
  obtain ⟨word, first, second⟩ := pair_layout a b (Nat.lt_of_le_of_lt ha.2 (by decide))
  unfold SubmissionWire.maxBytes at hb
  simp only [ByteArray.size_append, fixed_size] at second
  have total : 4 + a.size + b.size ≤ 4 + 2 * DefinitionWire.maxBytes := by
    omega
  have room : 4 + a.size < 4 + a.size + b.size := by omega
  have min : 4 + a.size + b.size ≥ 4 := by omega
  simp only [TallyReport.pair, word, first, second, ByteArray.size_append, fixed_size,
    total, min, Nat.add_sub_cancel_left, ha.1, ha.2, room, hb.2, decide_true, Bool.and_true]
  rfl

/-- For any two fields accepted by the framing layer, even malformed
    ballots and invalid histories, the full result agrees with the CLI. -/
theorem finish_eq (definition election history ballot : Bytes)
    (ha : 0 < history.size ∧ history.size ≤ DefinitionWire.maxBytes)
    (hb : 0 < ballot.size ∧ ballot.size ≤ SubmissionWire.maxBytes) :
    (prepare definition election history >>= fun p => finish p ballot) =
      Submission.check 0 definition election (fixed 4 history.size ++ history ++ ballot) true := by
  unfold prepare Submission.check Submission.prepare
  rw [pair_read history ballot ha hb]
  cases DefinitionReport.digest definition with
  | error => rfl
  | ok pin =>
    cases DefinitionReport.digest election with
    | error => rfl
    | ok code =>
      have mode : ((0 : UInt32) == 0) = true := by decide
      simp only [finish, mode, require, ↓reduceIte, Bind.bind, Except.bind, Pure.pure, Except.pure]
      cases SubmissionWire.read ballot <;> cases Submission.checkPrior pin code history <;> rfl

end SafeVote.Format2.ProposalSession

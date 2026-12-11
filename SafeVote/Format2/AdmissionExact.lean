import SafeVote.Format2.PacketExtension
import SafeVote.Format2.DefinitionReply
import SafeVote.Format2.AdmissionReport

/-! # No accepted SVA1 is a proper prefix of another accepted history

Extend the actual admission reader through its nested definition, its
three counted lists and the final attachment check. The byte limit
takes precedence over the reader's EOF check. -/
namespace SafeVote.Format2.PacketReader
open Profile

variable {α β : Type}

/-- Lifting a check on a field already read does not change the cursor. -/
theorem stable_lift (x : Check α) : Stable (liftM x : Reader α) := by
  cases x with
  | error => intro _ _ _ ok; contradiction
  | ok a => exact Stable.pure a

/-- An attachment check after EOF can still refuse. It cannot consume
    a suffix when the same framed fields occur in a longer input. -/
theorem exact_eof_checked (x : Check α) (make : α → β) :
    Exact (do
      let s ← get
      unless s.pos == s.input.size do throw "invalid-wire"
      let y ← liftM x
      return make y) := by
  cases x with
  | error =>
    intro s _ _ ok
    simp only [StateT.run_bind, StateT.run_get, pure_bind] at ok
    split at ok <;> contradiction
  | ok a => exact exact_eof (make a)

theorem stable_header_pair : Stable (do return (← frame headerLimit, ← frame headerLimit)) :=
  Stable.bind (stable_frame headerLimit) fun _ =>
    Stable.bind (stable_frame headerLimit) fun _ => Stable.pure _

theorem stable_change : Stable (do return (← number, ← frame headerLimit, ← frame headerLimit)) :=
  Stable.bind stable_number fun _ => Stable.bind (stable_frame headerLimit) fun _ =>
    Stable.bind (stable_frame headerLimit) fun _ => Stable.pure _

/-- Transfer exactness through the outer payload limit. The initial
    budget for charged fields can differ from that limit. A continuation
    such as a tally audit is reached only after the packet has ended. -/
theorem read_append {r : Reader α} {raw : Bytes} {x : β} {cap budget : Nat}
    {next : α × Cursor → Check β}
    (ok : (do
      require (raw.size ≤ cap) "limits.exceeded"
      r.run {input := raw, remaining := budget} >>= next : Check β) = .ok x)
    (tail : Bytes) (nonempty : 0 < tail.size) (reader : Exact r) :
    (do
      require ((raw ++ tail).size ≤ cap) "limits.exceeded"
      r.run {input := raw ++ tail, remaining := budget} >>= next : Check β) =
      .error (if (raw ++ tail).size ≤ cap then "invalid-wire" else "limits.exceeded") := by
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨value, t⟩, parsed, _⟩ := Profile.Checked.bind_ok.mp ok
  have reject := (reader parsed).2.2 tail nonempty
  unfold Cursor.extend at reject
  by_cases small : (raw ++ tail).size ≤ cap
  · simp only [require, small, decide_true, ↓reduceIte, reject]
    rfl
  · simp only [require, small, decide_false, Bool.false_eq_true, ↓reduceIte]
    rfl

end SafeVote.Format2.PacketReader

namespace SafeVote.Format2.AdmissionWire
open Profile PacketReader

/-- Applies to every successfully parsed SVA1, before any signature checks. -/
theorem read_append {raw : Bytes} {x : Input} (ok : read raw = .ok x)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    read (raw ++ tail) =
      .error (if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold read at ok ⊢
  refine PacketReader.read_append ok tail nonempty ?_
  refine Stable.exact_bind stable_number fun _ => ?_
  split
  · refine Stable.exact_bind (stable_count 64) fun leaves =>
      Stable.exact_bind (stable_count 256) fun replacements =>
      Stable.exact_bind (stable_count 256) fun ballots =>
      Stable.exact_bind (stable_frame DefinitionWire.maxBytes) fun field =>
      Stable.exact_bind (stable_lift (DefinitionWire.read field)) fun rules => ?_
    split
    · dsimp only
      apply Stable.exact_bind
      · exact Stable.many stable_header_pair leaves
      intro roll
      apply Stable.exact_bind
      · exact Stable.many stable_change replacements
      intro changes
      apply Stable.exact_bind
      · exact Stable.many stable_ballot ballots
      intro evidence
      exact exact_eof_checked (Attachments.attach rules.entries changes)
        fun rows => (⟨rules, rows, roll, evidence⟩ : Input)
    · intro _ _ _ bad; contradiction
  · intro _ _ _ bad; contradiction

end SafeVote.Format2.AdmissionWire

namespace SafeVote.Format2.AdmissionReport
open Profile

/-- Keep the exact pins and mode of the accepted report. A suffix is
    refused at framing, before a second admission replay. -/
theorem check_append {mode : UInt32} {definition election raw : Bytes} {report : String}
    (ok : check mode definition election raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    check mode definition election (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold check at ok ⊢
  obtain ⟨_, valid, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, pin, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, code, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, read, _⟩ := Profile.Checked.bind_ok.mp ok
  simp only [valid, pin, code, AdmissionWire.read_append read tail nonempty,
    Bind.bind, Except.bind]

/-- The same refusal at the binary entry point, including the two pins. -/
theorem reply_append {mode : UInt32} {pin code : Digest} {raw : Bytes} {report : String}
    (ok : check mode pin.val code.val raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    reply mode (pin.val ++ code.val ++ raw ++ tail) =
      if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "refuse invalid-wire"
      else "refuse limits.exceeded" := by
  rw [reply, ByteArray.append_assoc, DefinitionReport.respond_error
    (pin := pin) (code := code) (check_append ok tail nonempty)]
  split <;> rfl

end SafeVote.Format2.AdmissionReport

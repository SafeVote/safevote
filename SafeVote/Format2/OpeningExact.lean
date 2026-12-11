import SafeVote.Format2.AdmissionExact
import SafeVote.Format2.OpeningReport

/-! # Exact end of witnessed opening evidence

The SVO1 body count fixes how many frames follow the witnessed history.
Extra bytes cannot supply another readiness statement or zero report,
even if the suffix is itself a well-formed frame. -/
namespace SafeVote.Format2.OpeningReport
open Profile PacketReader

/-- The outer packet ends after the last declared body, including the
    case of zero bodies. Parsing the nested SVA1 cannot consume a suffix. -/
theorem read_append {raw : Bytes} {x : AdmissionWire.Input × List Bytes}
    (ok : read raw = .ok x) (tail : Bytes) (nonempty : 0 < tail.size) :
    read (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold read at ok ⊢
  refine PacketReader.read_append ok tail nonempty ?_
  refine Stable.exact_bind stable_number fun _ => ?_
  split
  · exact Stable.exact_bind (stable_count 128) fun n =>
      Stable.exact_bind (stable_frame DefinitionWire.maxBytes) fun history =>
      Stable.exact_bind (Stable.many (stable_frame headerLimit) n) fun bodies =>
      exact_eof (history, bodies)
  · intro _ _ _ bad; contradiction

/-- Applies to any accepted opening report, regardless of quorum. -/
theorem check_append {mode : UInt32} {definition election raw : Bytes} {report : String}
    (ok : check mode definition election raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    check mode definition election (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold check at ok ⊢
  obtain ⟨_, valid, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, pin, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, code, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, parsed, _⟩ := Profile.Checked.bind_ok.mp ok
  simp only [valid, pin, code, read_append parsed tail nonempty, Bind.bind, Except.bind]

/-- The binary reply accounts for both independent 32-byte pins. -/
theorem reply_append {mode : UInt32} {pin code : Digest} {raw : Bytes} {report : String}
    (ok : check mode pin.val code.val raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    reply mode (pin.val ++ code.val ++ raw ++ tail) =
      if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "refuse invalid-wire"
      else "refuse limits.exceeded" := by
  rw [reply, ByteArray.append_assoc, DefinitionReport.respond_error
    (pin := pin) (code := code) (check_append ok tail nonempty)]
  split <;> rfl

end SafeVote.Format2.OpeningReport

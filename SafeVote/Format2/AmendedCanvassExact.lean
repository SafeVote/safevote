import SafeVote.Format2.AdmissionExact
import SafeVote.Format2.AmendedCanvass

/-! # Trailing bytes after an amended canvass

The SVC1 reader first isolates the nested admissions packet. The signed
history and the declared lifecycle bodies stay unchanged when bytes are
appended outside that frame. Only the outer limit and EOF check can then
reject the longer input. -/
namespace SafeVote.Format2.AmendedCanvass
open Profile PacketReader

/-- The framing result does not depend on authorization of either close. -/
theorem read_append {raw : Bytes} {x : Input} (ok : read raw = .ok x)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    read (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold read at ok ⊢
  refine PacketReader.read_append ok tail nonempty ?_
  refine Stable.exact_bind stable_number fun _ => ?_
  split
  · exact Stable.exact_bind (stable_count 256) fun n =>
      Stable.exact_bind (stable_frame DefinitionWire.maxBytes) fun history =>
      Stable.exact_bind (stable_lift (AdmissionWire.read history)) fun admission =>
      Stable.exact_bind (Stable.many (stable_frame headerLimit) n) fun bodies =>
      exact_eof (⟨admission, bodies⟩ : Input)
  · intro _ _ _ bad; contradiction

/-- For an accepted report the original mode and pins still pass. The
    suffix is refused before the lifecycle or the signatures are replayed. -/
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

/-- The binary entry point returns the same refusal after the two pins. -/
theorem reply_append {mode : UInt32} {pin code : Digest} {raw : Bytes} {report : String}
    (ok : check mode pin.val code.val raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    reply mode (pin.val ++ code.val ++ raw ++ tail) =
      if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "refuse invalid-wire"
      else "refuse limits.exceeded" := by
  rw [reply, ByteArray.append_assoc, DefinitionReport.respond_error
    (pin := pin) (code := code) (check_append ok tail nonempty)]
  split <;> rfl

end SafeVote.Format2.AmendedCanvass

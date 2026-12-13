import SafeVote.Format2.AdmissionExact
import SafeVote.Format2.AmendedTally

/-! # An accepted ordinary or amended sum tally ends exactly at EOF

SVT1 and SVX1 count their result rows up front. Neither reader can
reinterpret trailing bytes as additional rows. The proofs retain each
reader's own charged fields and payload budget. -/
namespace SafeVote.Format2.PacketReader
open Profile

private theorem stable_row (budgeted : Bool) :
    Stable (do
      return TallyLog.Row.mk (← frame Log.maxEntryBytes budgeted) (← frame DefinitionWire.maxBytes budgeted)) :=
  Stable.bind (stable_frame Log.maxEntryBytes budgeted) fun _ =>
    Stable.bind (stable_frame DefinitionWire.maxBytes budgeted) fun _ => Stable.pure _

end SafeVote.Format2.PacketReader

namespace SafeVote.Format2.TallyWire
open Profile PacketReader

/-- The wire refusal needs no assumptions about signatures or tally validity.
    The 16 MiB packet cap is independent of the 4 MiB charged-field budget. -/
theorem read_append {raw : Bytes} {x : Bytes × Lifecycle.Input × TallyLog.Input}
    (ok : read raw = .ok x) (tail : Bytes) (nonempty : 0 < tail.size) :
    read (raw ++ tail) =
      .error (if (raw ++ tail).size ≤ maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold read at ok ⊢
  refine PacketReader.read_append ok tail nonempty ?_
  refine Stable.exact_bind stable_number fun _ => ?_
  simp only [show Audit.Workload.preview ≠ .county by decide, ite_false]
  split
  · refine Stable.exact_bind (stable_count 256) fun nEntries =>
      Stable.exact_bind (stable_count 256) fun nCeremony =>
      Stable.exact_bind (stable_count 64) fun nLeaves =>
      Stable.exact_bind (stable_count nEntries) fun nChanges =>
      Stable.exact_bind (stable_count 256) fun nBallots =>
      Stable.exact_bind (stable_count 256) fun nLifecycle =>
      Stable.exact_bind (stable_count 256) fun nCounts => ?_
    refine Stable.exact_bind (stable_frame Authorities.maxBytes false) fun definition =>
      Stable.exact_bind (stable_frame Log.maxNoteBytes) fun note =>
      Stable.exact_bind (stable_frame headerLimit) fun lock =>
      Stable.exact_bind (stable_frame maxBytes) fun head =>
      Stable.exact_bind (stable_frame Log.maxNoteBytes false) fun finalNote => ?_
    apply Stable.exact_bind
    · exact Stable.many (stable_frame Log.maxEntryBytes) nEntries
    intro entries
    apply Stable.exact_bind
    · exact Stable.many (stable_frame headerLimit) nCeremony
    intro ceremony
    apply Stable.exact_bind
    · exact Stable.many stable_header_pair nLeaves
    intro leaves
    apply Stable.exact_bind
    · exact Stable.many stable_change nChanges
    intro changes
    apply Stable.exact_bind
    · exact Stable.many stable_ballot nBallots
    intro ballots
    apply Stable.exact_bind
    · exact Stable.many (stable_frame headerLimit) nLifecycle
    intro bodies
    apply Stable.exact_bind
    · exact Stable.many (stable_row false) nCounts
    intro suffix
    exact exact_eof_checked (Attachments.attach entries changes) fun rows =>
      ((definition, ⟨⟨rows, ceremony, note, lock, head, leaves, ballots⟩, bodies⟩, ⟨finalNote, suffix⟩) :
        Bytes × Lifecycle.Input × TallyLog.Input)
  · intro _ _ _ bad; contradiction

end SafeVote.Format2.TallyWire

namespace SafeVote.Format2.TallyReport
open Profile

theorem read_append {mode : Definition.Mode} {pin code : Digest} {raw : Bytes}
    {v : View mode pin code} (ok : read mode pin code raw = .ok v)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    read mode pin code (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ TallyWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold read at ok ⊢
  obtain ⟨_, parsed, _⟩ := Profile.Checked.bind_ok.mp ok
  rw [TallyWire.read_append parsed tail nonempty]
  rfl

theorem check_append {mode : UInt32} {definition election raw : Bytes} {report : String}
    (ok : check mode definition election raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    check mode definition election (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ TallyWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold check at ok ⊢
  obtain ⟨_, valid, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, pin, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, code, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, read, _⟩ := Profile.Checked.bind_ok.mp ok
  simp only [valid, pin, code, read_append read tail nonempty, Bind.bind, Except.bind]

theorem reply_append {mode : UInt32} {pin code : Digest} {raw : Bytes} {report : String}
    (ok : check mode pin.val code.val raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    reply mode (pin.val ++ code.val ++ raw ++ tail) =
      if (raw ++ tail).size ≤ TallyWire.maxBytes then "refuse invalid-wire"
      else "refuse limits.exceeded" := by
  change DefinitionReport.respond check mode _ = _
  rw [ByteArray.append_assoc, DefinitionReport.respond_error
    (pin := pin) (code := code) (check_append ok tail nonempty)]
  change (if (raw ++ tail).size ≤ TallyWire.maxBytes then _ else _) = _
  split <;> rfl

end SafeVote.Format2.TallyReport

namespace SafeVote.Format2.AmendedTally
open Profile PacketReader

/-- SVX1 reads its framed canvass and charged result rows before running
    the two audits. The hypothesis is success of that full computation. -/
theorem read_append {mode : Definition.Mode} {pin code : Digest} {raw : Bytes}
    {v : View mode pin code} (ok : read mode pin code raw = .ok v)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    read mode pin code (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold read at ok ⊢
  refine PacketReader.read_append ok tail nonempty ?_
  refine Stable.exact_bind stable_number fun _ => ?_
  split
  · refine Stable.exact_bind (stable_count 256) fun n =>
      Stable.exact_bind (stable_frame DefinitionWire.maxBytes) fun field =>
      Stable.exact_bind (stable_lift (AmendedCanvass.read field)) fun base =>
      Stable.exact_bind (stable_frame Log.maxNoteBytes) fun note => ?_
    apply Stable.exact_bind
    · exact Stable.many (stable_row true) n
    intro rows
    exact exact_eof ((base, ⟨note, rows⟩) : AmendedCanvass.Input × TallyLog.Input)
  · intro _ _ _ bad; contradiction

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
  simp only [valid, pin, code, read_append read tail nonempty, Bind.bind, Except.bind]

theorem reply_append {mode : UInt32} {pin code : Digest} {raw : Bytes} {report : String}
    (ok : check mode pin.val code.val raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    reply mode (pin.val ++ code.val ++ raw ++ tail) =
      if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "refuse invalid-wire"
      else "refuse limits.exceeded" := by
  rw [reply, ByteArray.append_assoc, DefinitionReport.respond_error
    (pin := pin) (code := code) (check_append ok tail nonempty)]
  split <;> rfl

end SafeVote.Format2.AmendedTally

import SafeVote.Format2.PacketExtension
import SafeVote.Format2.RecordedResponse

/-! # An SVB1 packet cannot be the proper prefix of another accepted packet

Apply the shared reader laws to the actual parser inferred from a
successful read. Inside the size bound, the old fields still parse and
the final EOF check fails. Above the bound, the size check fails first. -/
namespace SafeVote.Format2.SubmissionWire
open Profile PacketReader

private theorem after_eof {r : Reader Input} {raw : Bytes} {t : Cursor} {s : Input}
    (ok : r.run {input := raw, remaining := maxBytes} = .ok (s, t))
    (tail : Bytes) (nonempty : 0 < tail.size) (exactReader : Exact r) :
    r.run {input := raw ++ tail, remaining := maxBytes} = .error "invalid-wire" :=
  (exactReader ok).2.2 tail nonempty

/-- Appending even one byte to a well-framed submission is refused.
    This requires no assumption that its ballot is authorized. -/
theorem read_append {raw : Bytes} {s : Input} (ok : read raw = .ok s)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    read (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold read at ok ⊢
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨x,t⟩, parsed, _⟩ := Profile.Checked.bind_ok.mp ok
  by_cases small : (raw ++ tail).size ≤ maxBytes
  · have reject := after_eof parsed tail nonempty (by
      refine Stable.exact_bind stable_number fun n => ?_
      split
      · refine Stable.exact_bind (stable_frame Log.maxEntryBytes) fun e => ?_
        split
        · intro _ _ _ bad; contradiction
        · exact Stable.exact_bind stable_ballot fun b => exact_eof _
      · intro _ _ _ bad; contradiction)
    simp only [require, small, decide_true, ↓reduceIte, reject]
    rfl
  · simp only [require, small, decide_false, Bool.false_eq_true, ↓reduceIte]
    rfl

end SafeVote.Format2.SubmissionWire

namespace SafeVote.Format2.Recording
open Profile

/-- Even with an updated frame length and any prior history and signed note,
    the extended ballot cannot produce a successful recording reply. -/
theorem reject_trailing_ballot {raw : Bytes} {s : SubmissionWire.Input}
    (ok : SubmissionWire.read raw = .ok s) (tail : Bytes) (nonempty : 0 < tail.size)
    (pin code : Digest) (prior note : Bytes) (reply : String) :
    check 0 pin.val code.val (fixed 4 prior.size ++ prior ++
      fixed 4 (raw ++ tail).size ++ (raw ++ tail) ++ note) ≠ .ok reply := by
  intro accepted
  obtain ⟨_, _, _, _, _, read, _⟩ := check_readback accepted
  rw [SubmissionWire.read_append ok tail nonempty] at read
  contradiction

end SafeVote.Format2.Recording

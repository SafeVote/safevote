import SafeVote.Format2.DefinitionReport

/-! The common binary reply wrapper cuts two 32-byte pins and checks
the outer payload bound before forwarding a verifier's refusal. -/
namespace SafeVote.Format2.DefinitionReport
open Profile

/-- Under two external pins the native reply preserves the complete
    verifier output for every in-budget packet, including all refusals. -/
theorem respondBounded_eq (limit : Nat) (run : UInt32 → Bytes → Bytes → Bytes → Check String)
    (mode : UInt32) (pin code : Digest) (payload : Bytes) :
    respondBounded limit run mode (pin.val ++ code.val ++ payload) =
      if payload.size ≤ limit then
        match run mode pin.val code.val payload with
        | .ok result => result
        | .error reason => "refuse " ++ reason
      else "refuse limits.exceeded" := by
  let input := pin.val ++ code.val ++ payload
  have size : input.size = 64 + payload.size := by
    simp only [input, ByteArray.size_append, pin.property, code.property]
  have first : input.extract 0 32 = pin.val := by
    rw [show input = pin.val ++ (code.val ++ payload) from ByteArray.append_assoc,
      ByteArray.extract_append_eq_left pin.property.symm]
  have second : input.extract 32 64 = code.val := by
    have cut := ByteArray.extract_append_size_add (a := pin.val) (b := code.val ++ payload)
      (i := 0) (j := 32)
    rw [Nat.add_zero, pin.property, ByteArray.extract_append_eq_left code.property.symm] at cut
    rwa [← ByteArray.append_assoc] at cut
  have rest : input.extract 64 input.size = payload :=
    ByteArray.extract_append_eq_right
      (by rw [ByteArray.size_append, pin.property, code.property]) ByteArray.size_append
  have enough : ¬ input.size < 64 := by omega
  change respondBounded limit run mode input = _
  unfold respondBounded
  rw [ite_eq_right enough, first, second, rest]
  by_cases small : payload.size ≤ limit
  · rw [ite_eq_right (show ¬ input.size > 64 + limit by omega),
      ite_eq_left small]
    cases run mode pin.val code.val payload <;> rfl
  · rw [ite_eq_left (show input.size > 64 + limit by omega),
      ite_eq_right small]

theorem respond_error {run : UInt32 → Bytes → Bytes → Bytes → Check String} {mode : UInt32}
    {pin code : Digest} {payload : Bytes} {reason : String}
    (bad : run mode pin.val code.val payload = .error reason) :
    respond run mode (pin.val ++ code.val ++ payload) =
      if payload.size ≤ DefinitionWire.maxBytes then "refuse " ++ reason
      else "refuse limits.exceeded" := by
  rw [respond, respondBounded_eq, bad]

end SafeVote.Format2.DefinitionReport

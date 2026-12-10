import SafeVote.Cbor.Codec

/-! Worst-case sizes shared by the ballot header and its encrypted parts. -/
namespace SafeVote.Cbor

theorem head_bound (major n : Nat) : (head major n).size ≤ 9 := by
  rw [size_head]
  unfold tailOf
  split
  · decide
  · rw [size_digits]
    unfold width
    repeat' split
    all_goals decide

theorem token_bound (t : Token) : (encode (.text t.val)).size ≤ 73 := by
  have valid := t.property
  simp only [isToken, Bool.and_eq_true, decide_eq_true_eq] at valid
  rw [encode_text, ByteArray.size_append]
  exact Nat.add_le_add (head_bound _ _) valid.1.2

end SafeVote.Cbor

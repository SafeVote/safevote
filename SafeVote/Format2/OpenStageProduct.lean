import SafeVote.Format2.OpenDecrypt

/-! A permutation and rerandomization witness for each shuffle stage preserves
    the decrypted product of every column, counting repeated rows in full. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile ShuffleOpening

private theorem clear_zero (x s : Nat) : clear x (int4096.lifted (power g x) s 0) = 1 := by
  change mul (power (power (power g s) x) (q-1)) (mul (power (power g x) s) (power g 0)) = 1
  rw [power_zero, mul_one (power_lt ..), power_power g s x, power_power g x s, Nat.mul_comm x s,
      power_succ, Nat.sub_add_cancel q_pos, power_order_closed g_order]

private theorem decode_times (a b : Cipher) :
    decode (encode (int4096.times a b)) = a.times b := by
  change Cipher.mk (num (fixed 512 (mul a.a b.a))) (num (fixed 512 (mul a.b b.b))) = _
  rw [num_fixed (Nat.lt_trans (mul_lt ..) p_fits), num_fixed (Nat.lt_trans (mul_lt ..) p_fits)]
  rfl

private theorem clear_refresh {x : Nat} {a b : Cell}
    (refresh : Reencrypts (power g x) a b) : clear x (decode b) = clear x (decode a) := by
  obtain ⟨s, _, rfl⟩ := refresh
  rw [decode_times, clear_times, clear_zero, mul_one (clear_lt ..)]

private theorem row_refresh {x : Nat} {before after : List Cell}
    (row : Aligned (Reencrypts (power g x)) before after) (j : Nat) :
    rowValue x j after = rowValue x j before := by
  induction row generalizing j with
  | nil => rfl
  | cons pair _ ih =>
    cases j with
    | zero => exact clear_refresh pair
    | succ j => simpa [rowValue] using ih j

private theorem aligned_product {x : Nat} {before after : Rows}
    (rows : Aligned (Aligned (Reencrypts (power g x))) before after) (j : Nat) :
    rowProduct x j after = rowProduct x j before := by
  induction rows with
  | nil => rfl
  | cons row _ ih =>
    change mul _ (rowProduct _ _ _) = mul _ (rowProduct _ _ _)
    rw [row_refresh row j, ih]

private theorem perm_product {x j : Nat} {before after : Rows}
    (rows : before.Perm after) : rowProduct x j before = rowProduct x j after := by
  induction rows with
  | nil => rfl
  | cons _ _ ih => exact congrArg (mul _) ih
  | swap =>
    change mul _ (mul _ _) = mul _ (mul _ _)
    rw [← mul_assoc, mul_comm (rowValue ..) (rowValue ..), mul_assoc]
  | trans _ _ ih₁ ih₂ => exact ih₁.trans ih₂

theorem stages_product {x key : Nat} {before last : ShuffleOpening.Rows}
    {later : List ShuffleOpening.Rows} (joint : key = power g x)
    (chain : ShuffleOpening.Stages key before later last) (j : Nat) :
    rowProduct x j last = rowProduct x j before := by
  subst key
  induction chain with
  | nil => rfl
  | cons stage _ tail =>
    obtain ⟨ordered, perm, refresh⟩ := stage
    exact tail.trans ((aligned_product refresh j).trans (perm_product perm).symm)

end SafeVote.Format2.OpenDecrypt

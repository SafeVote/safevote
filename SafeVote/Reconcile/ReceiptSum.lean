import SafeVote.Reconcile.ReceiptMask

/-! Removing the public one-message factor from a commitment to a one and a
    zero leaves a generator power at the sum of their two masks modulo q. -/
namespace SafeVote.Reconcile.ReceiptPrivacy
open Profile

def removeOne (h value : Nat) : Nat := mul value (power h (q-1))

def addMask (x y : Fin q) : Fin q := ⟨(x.val + y.val) % q, Nat.mod_lt _ q_pos⟩

theorem remove_commit {h : Nat} (hm : member h = true) (r : Fin q) :
    removeOne h (commit h 1 r.val) = power g r.val := by
  obtain ⟨_,lt,order⟩ := member_iff.mp hm
  rw [removeOne, commit, power_one lt, mul_assoc, mul_comm h (power h (q-1)),
    power_succ, Nat.sub_add_cancel q_pos, order, mul_one (power_lt ..)]

theorem commit_zero (h : Nat) (r : Fin q) : commit h 0 r.val = power g r.val := by
  rw [commit, power_zero, mul_one (power_lt ..)]

theorem remove_sum {h : Nat} (hm : member h = true) (x y : Fin q) :
    removeOne h (mul (commit h 1 x.val) (commit h 0 y.val)) = power g (addMask x y).val := by
  calc
    _ = mul (removeOne h (commit h 1 x.val)) (commit h 0 y.val) := by
      simp only [removeOne, mul_assoc]
      rw [mul_comm (commit h 0 y.val)]
    _ = power g (x.val + y.val) := by rw [remove_commit hm, commit_zero, power_add]
    _ = _ := power_order g_order _

end SafeVote.Reconcile.ReceiptPrivacy

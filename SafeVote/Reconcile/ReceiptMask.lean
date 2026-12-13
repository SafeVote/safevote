import SafeVote.Profile.Group

/-! A uniform mask on the whole scalar field gives the same commitment
    distribution for any two messages. The coupling uses the mathematical
    witness for the base; a voter need not know that witness. -/
namespace SafeVote.Reconcile.ReceiptPrivacy
open Profile

def commit (h m r : Nat) : Nat := mul (power g r) (power h m)

structure Coupling (α : Type) where
  forward : α → α
  backward : α → α
  left : ∀ x, backward (forward x) = x
  right : ∀ x, forward (backward x) = x

private def shift (a : Nat) (r : Fin q) : Fin q :=
  ⟨(r.val + a % q) % q, Nat.mod_lt _ q_pos⟩

private def undo (a : Nat) (r : Fin q) : Fin q :=
  ⟨(r.val + (q - a % q)) % q, Nat.mod_lt _ q_pos⟩

private theorem undo_shift (a : Nat) (r : Fin q) : undo a (shift a r) = r := by
  apply Fin.ext
  change ((r.val + a%q)%q + (q-a%q))%q = r.val
  rw [Nat.mod_add_mod, Nat.add_assoc, Nat.add_sub_of_le (Nat.le_of_lt (Nat.mod_lt a q_pos)),
    Nat.add_mod_right, Nat.mod_eq_of_lt r.isLt]

private theorem shift_undo (a : Nat) (r : Fin q) : shift a (undo a r) = r := by
  apply Fin.ext
  change ((r.val + (q-a%q))%q + a%q)%q = r.val
  rw [Nat.mod_add_mod, Nat.add_assoc, Nat.sub_add_cancel (Nat.le_of_lt (Nat.mod_lt a q_pos)),
    Nat.add_mod_right, Nat.mod_eq_of_lt r.isLt]

/-- Keep the combined exponent r + k*m fixed modulo q when the message becomes n. -/
def maskChange (k m n : Nat) : Coupling (Fin q) where
  forward r := undo (k*n) (shift (k*m) r)
  backward r := undo (k*m) (shift (k*n) r)
  left r := by rw [shift_undo, undo_shift]
  right r := by rw [shift_undo, undo_shift]

theorem commit_change {h k : Nat} (hk : h = power g k) (m n : Nat) (r : Fin q) :
    commit h n ((maskChange k m n).forward r).val = commit h m r.val := by
  subst h
  simp only [commit, power_power, power_add]
  apply power_congr g_order
  have eq := congrArg Fin.val (shift_undo (k*n) (shift (k*m) r))
  change (((maskChange k m n).forward r).val + (k*n)%q)%q = (r.val + (k*m)%q)%q at eq
  simpa only [Nat.add_mod_mod] using eq

end SafeVote.Reconcile.ReceiptPrivacy

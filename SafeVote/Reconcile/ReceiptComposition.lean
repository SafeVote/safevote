import SafeVote.Reconcile.ReceiptMask

namespace SafeVote.Reconcile.ReceiptPrivacy

/-- Compose changes of uniform coins when the second bijection depends on the
    first coin. In reverse, recover the original first coin before selecting
    the inverse for the second. -/
theorem composeCoins {α β γ : Type} (f g : α → β → γ) (m : Coupling α)
    (step : ∀ x, ∃ c : Coupling β, ∀ y, g (m.forward x) (c.forward y) = f x y) :
    ∃ c : Coupling (α × β), ∀ z, g (c.forward z).1 (c.forward z).2 = f z.1 z.2 := by
  let next := fun x => Classical.choose (step x)
  let coupled : Coupling (α × β) := {
    forward := fun (x, y) => (m.forward x, (next x).forward y)
    backward := fun (x, y) => (m.backward x, (next (m.backward x)).backward y)
    left := by
      rintro ⟨x,y⟩
      simp only [m.left, Coupling.left]
    right := by
      rintro ⟨x,y⟩
      simp only [m.right, Coupling.right] }
  exact ⟨coupled, fun (x,y) => Classical.choose_spec (step x) y⟩

end SafeVote.Reconcile.ReceiptPrivacy

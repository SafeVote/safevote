import SafeVote.Reconcile.HiddenStatement

/-! Algebraic interpretation of the private reconciliation statement, given
actual witnesses for one branch. -/
namespace SafeVote.Reconcile.Hidden
open Profile

/-- Each exponent satisfies both equations in the same position. -/
def Witnesses : List Equation → List Nat → Prop
  | [], [] => True
  | e :: es, r :: rs =>
    (e.pair.a = power g r ∧ e.pair.b = power e.key r) ∧ Witnesses es rs
  | _, _ => False

private theorem undo {out base rerandomizer : Nat} (ho : member out = true)
    (hb : member base = true) (eq : mul out (power base (q-1)) = rerandomizer) :
    out = mul base rerandomizer := by
  rw [← eq, mul_comm base, mul_assoc, power_succ, Nat.sub_add_cancel q_pos,
    (member_iff.mp hb).2.2, mul_one (member_iff.mp ho).2.1]

private theorem column {out base : Cipher} {key r : Nat}
    (ho : int4096.InGroup out) (hb : int4096.InGroup base)
    (ea : (quotient out base).a = power g r)
    (eb : (quotient out base).b = power key r) :
    out = int4096.times base (int4096.lifted key r 0) := by
  have a := undo ho.1 hb.1 ea
  have b := undo ho.2 hb.2 eb
  change out = ⟨mul base.a (power g r), mul base.b (mul (power key r) (power g 0))⟩
  rw [power_zero, mul_one (power_lt key r), ← a, ← b]

/-- A witness for this branch opens the assigned schedule to its index and
explains both published columns as rerandomizations of exactly the products
returned by the selection rule. The two-column shapes are explicit. -/
theorem alternative_relation {inv : Inventory} {slots : List Nat} {index : Nat}
    {c₁ c₂ t₁ t₂ : Cipher} {eqs : List Equation} {r₀ r₁ r₂ : Nat}
    (computed : candidate slots inv.rows = .ok [c₁,c₂])
    (branch : alternative inv [t₁,t₂] slots index = .ok eqs)
    (ha : int4096.InGroup inv.assignment)
    (hc₁ : int4096.InGroup c₁) (hc₂ : int4096.InGroup c₂)
    (ht₁ : int4096.InGroup t₁) (ht₂ : int4096.InGroup t₂)
    (witnessed : Witnesses eqs [r₀,r₁,r₂]) :
    inv.assignment = int4096.lifted inv.registryKey r₀ index ∧
      t₁ = int4096.times c₁ (int4096.lifted inv.tallyKey r₁ 0) ∧
      t₂ = int4096.times c₂ (int4096.lifted inv.tallyKey r₂ 0) := by
  unfold alternative at branch
  rw [computed] at branch
  cases branch
  obtain ⟨⟨a,b⟩, ⟨a₁,b₁⟩, ⟨a₂,b₂⟩, _⟩ := witnessed
  have xa := undo ha.1 member_one a
  have xb := undo ha.2 (member_power g_member index) b
  refine ⟨?_, column ht₁ hc₁ a₁ b₁, column ht₂ hc₂ a₂ b₂⟩
  change inv.assignment = ⟨power g r₀, mul (power inv.registryKey r₀) (power g index)⟩
  change inv.assignment.a = mul 1 (power g r₀) at xa
  rw [one_mul (power_lt g r₀)] at xa
  change inv.assignment.b = mul (power g index) (power inv.registryKey r₀) at xb
  rw [mul_comm] at xb
  rw [← xa, ← xb]

end SafeVote.Reconcile.Hidden

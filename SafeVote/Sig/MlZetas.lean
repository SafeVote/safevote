import SafeVote.Sig.MlDsa

/-! FIPS 204 §7.5, Algorithm 43 and Appendix B. The NTT tables used by Algorithms
    41 and 42 contain the powers of a primitive 512th root in bit-reversed order. -/
namespace SafeVote.Sig.MlSpec
open MlDsa (q zetas)

private theorem entries : ∀ i : Fin 255,
    zetas[i.val + 1]! = Nat.powMod 1753 (BitVec.ofNat 8 (i.val + 1)).reverse.toNat q := by
  decide +kernel

theorem zeta_eq (k : Nat) (positive : 0 < k) (bound : k < 256) :
    zetas[k]! = 1753 ^ (BitVec.ofNat 8 k).reverse.toNat % q := by
  obtain ⟨i, rfl⟩ := Nat.exists_eq_succ_of_ne_zero (by omega : k ≠ 0)
  simpa only [Nat.powMod_def] using entries ⟨i, by omega⟩

theorem zetas_size : zetas.size = 256 := by decide +kernel

set_option maxRecDepth 2048 in
private theorem smaller_powers : ∀ i : Fin 511, Nat.powMod 1753 (i.val + 1) q ≠ 1 := by
  decide +kernel

/-- The order is exactly 512: no smaller positive exponent gives the identity. -/
theorem zeta_order : 1753 ^ 512 % q = 1 ∧ ∀ k : Nat, 0 < k → k < 512 → 1753 ^ k % q ≠ 1 := by
  constructor
  · exact (Nat.powMod_def 1753 512 q).symm.trans (by decide +kernel)
  · intro k pos bound
    obtain ⟨i, rfl⟩ := Nat.exists_eq_succ_of_ne_zero (by omega : k ≠ 0)
    simpa only [Nat.powMod_def] using smaller_powers ⟨i, by omega⟩

end SafeVote.Sig.MlSpec

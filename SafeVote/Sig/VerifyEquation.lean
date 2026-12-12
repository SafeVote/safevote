import SafeVote.Sig.InverseProof
import SafeVote.Sig.DerNumber

/-! The ECDSA acceptance equation on decoded public inputs. This separates
    the field and scalar checks from the correctness of the selected digest
    and the projective double-scalar multiplication. -/
namespace SafeVote.Sig.Ecdsa

private theorem inverse_unique {a z x y : Nat} (lx : x < a) (ly : y < a)
    (hx : z * x % a = 1) (hy : z * y % a = 1) : x = y := by
  calc x = x * (z * y % a) % a := by rw [hy, Nat.mul_one, Nat.mod_eq_of_lt lx]
       _ = (z * x % a) * y % a := by
         rw [Nat.mul_mod_mod, Nat.mod_mul_mod, ← Nat.mul_assoc, Nat.mul_comm x z]
       _ = y := by rw [hx, Nat.one_mul, Nat.mod_eq_of_lt ly]

theorem inverse_iff {a z w : Nat} :
    inverse z a = some w ↔ 0 < z ∧ z < a ∧ w < a ∧ z * w % a = 1 := by
  refine ⟨inverse_some, ?_⟩
  rintro ⟨pos,lt,bound,product⟩
  have coprime : Nat.gcd z a = 1 := by
    apply Nat.dvd_one.mp
    rw [← product]
    exact (Nat.dvd_mod_iff (Nat.gcd_dvd_right z a)).mpr
      (Nat.dvd_trans (Nat.gcd_dvd_left z a) (Nat.dvd_mul_right z w))
  obtain ⟨x,hx⟩ := inverse_complete pos lt coprime
  obtain ⟨_,_,lx,h⟩ := inverse_some hx
  rwa [← inverse_unique lx bound h product]

/-- Retain the leftmost order-width bits when a message digest is longer
    than the bit length of the order. Natural subtraction saturates at zero. -/
def digestScalar (order : Nat) (digest : Bytes) : Nat :=
  Profile.num digest / 2 ^ (8 * digest.size - (order.log2 + 1))

/-- FIPS 186-5 §6.4.2 after decoding an affine key. The result of the
    double-scalar operation must be finite. -/
def Equation (c : Curve) (digest : Bytes) (x y r s : Nat) : Prop :=
  x < c.p ∧ y < c.p ∧ y ^ 2 % c.p = (x ^ 3 + c.a * x + c.b) % c.p ∧
  0 < r ∧ r < c.n ∧ 0 < s ∧ s < c.n ∧
  ∃ w u v, w < c.n ∧ s * w % c.n = 1 ∧
    c.combination (digestScalar c.n digest * w % c.n) (r * w % c.n) (.affine x y) =
      .affine u v ∧ r = u % c.n

private theorem digest_eq (order : Nat) (digest : Bytes) :
    (if order.log2 + 1 ≥ 8 * digest.size then toInt digest
     else toInt digest >>> (8 * digest.size - (order.log2 + 1))) =
    digestScalar order digest := by
  rw [digestScalar, Der.toInt_num, Nat.shiftRight_eq_div_pow]
  split
  · rename_i h
    rw [Nat.sub_eq_zero_of_le h, Nat.pow_zero, Nat.div_one]
  · rfl

theorem verify_equation_iff (c : Curve) (hash : Bytes → Bytes) (message : Bytes)
    (x y r s : Nat) :
    c.verify hash (.affine x y) message r s = true ↔ Equation c (hash message) x y r s := by
  simp only [Curve.verify, Id.run, pure, digest_eq]
  unfold Equation
  by_cases key : c.validPublicKey (.affine x y) = true
  · have valid := key
    simp only [Curve.validPublicKey, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at valid
    by_cases range : (1 ≤ r && r < c.n && 1 ≤ s && s < c.n) = true
    · have bounded := range
      simp only [Bool.and_eq_true, decide_eq_true_eq] at bounded
      simp only [key, range, ↓reduceIte]
      simp only [
        valid.1.1, valid.1.2, valid.2, show 0 < r from bounded.1.1.1, bounded.1.1.2,
        show 0 < s from bounded.1.2, bounded.2,
        true_and]
      constructor
      · intro h
        split at h
        · rename_i w iw
          split at h
          · rename_i u v uv
            have info := inverse_some iw
            exact ⟨w,u,v,info.2.2.1,info.2.2.2,uv,beq_iff_eq.mp h⟩
          · contradiction
        · contradiction
      · rintro ⟨w,u,v,lt,prod,eq,rEq⟩
        rw [inverse_iff.mpr ⟨bounded.1.2,bounded.2,lt,prod⟩]
        simpa only [eq, beq_iff_eq] using rEq
    · simp only [key, range, ↓reduceIte]
      simp only [Bool.and_eq_true, decide_eq_true_eq] at range
      simp [and_assoc] at *
      grind
  · simp [key]
    simp only [Curve.validPublicKey, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at key
    grind

end SafeVote.Sig.Ecdsa

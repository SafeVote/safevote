import SafeVote.Format2.Readiness
import SafeVote.Profile.FixedDecode

/-! # Completeness and special soundness of the integer readiness equation

This is an algebraic statement for a supplied nonidentity group element.
Deriving the readiness base, authenticating the ceremony and checking the
guardian's signature are separate obligations. -/
namespace SafeVote.Format2.Readiness
open Profile

private theorem canonical_scalar {n : Nat} (h : n < q) :
    num (scalar n) = n ∧ GuardianProof.validScalar (scalar n) = true := by
  have read : num (scalar n) = n := num_fixed (Nat.lt_of_lt_of_le h q_le_scalar)
  have width : (scalar n).size = 32 := fixed_size _ _
  exact ⟨read, by simp [GuardianProof.validScalar, width, read, h]⟩

/-- For a guardian whose public key is g^x, use factor A^x and challenge
    the honest commitments (g^w, A^w). The encoded response w − cx mod q
    passes the actual verifier for any witness w. -/
theorem honest_accepts (code : Digest) (keys : ElectionContext.Keys) (index : UInt64)
    (A x w : Nat) (baseMember : member A = true) (nontrivial : A ≠ 1)
    (positive : 0 < index.toNat)
    (selected : keys.shareBytes[index.toNat - 1]? = some (point (power g x))) :
    let key := point (power g x)
    let base := point A
    let factor := point (power A x)
    let commits := point (power g w) ++ point (power A w)
    let c := int4096.challenge (input code index key base factor commits)
    let v := (w + q - c*x % q) % q
    ∃ result, verify code keys index base factor (scalar c) (scalar v) = .ok result := by
  intro key base factor commits c v
  have bound := (List.getElem?_eq_some_iff.mp selected).choose
  rw [keys.length] at bound
  have readBase : num base = A :=
    num_fixed (Nat.lt_trans (member_iff.mp baseMember).2.1 p_fits)
  have readKey : num key = power g x := num_fixed (Nat.lt_trans (power_lt g x) p_fits)
  have readFactor : num factor = power A x := num_fixed (Nat.lt_trans (power_lt A x) p_fits)
  obtain ⟨readC, validC⟩ := canonical_scalar (n := c) (int4096_laws.challenge_lt _)
  obtain ⟨readV, validV⟩ := canonical_scalar (n := v) (Nat.mod_lt _ q_pos)
  have honest : int4096.commitments g A (power g x) (power A x) ⟨c,v⟩ = commits :=
    int4096_laws.honest_commitments g_member baseMember x w c
  refine verify_ok (key := key) ⟨positive, by omega⟩ selected
    ⟨point_size _, by rwa [readBase], by rwa [readBase]⟩
    ⟨point_size _, by rw [readFactor]; exact member_power baseMember x⟩
    ⟨validC, validV⟩ ?_
  rw [challenge_eq, readBase, readKey, readFactor, readC, readV, honest]

/-- Two-response special soundness for the selected share key and factor.
    The second response must reconstruct the same commitments for a different
    challenge. It is not a second hash check on the same Fiat–Shamir input.
    A single accepted row does not supply this second response. -/
theorem Checked.extract {code : Digest} {keys : ElectionContext.Keys} {index : UInt64}
    {base factor c v : Bytes} (first : Checked code keys index base factor c v)
    (other : Response) (canonical : int4096.validResponse other = true)
    (different : num c ≠ other.c)
    (same : int4096.commitments g (num base) (num first.key) (num factor) ⟨num c, num v⟩ =
      int4096.commitments g (num base) (num first.key) (num factor) other) :
    let inverse := Nat.powMod ((other.c + q - num c) % q) (q - 2) q
    let x := int4096.witness ⟨num c, num v⟩ other inverse
    num first.key = power g x ∧ num factor = power (num base) x := by
  have keyMember := (keys.valid first.key (List.mem_of_getElem? first.selected)).2
  have valid : int4096.validResponse ⟨num c, num v⟩ = true := by
    have bounds := first.canonical
    simp only [GuardianProof.validScalar, Bool.and_eq_true, decide_eq_true_eq] at bounds
    exact Suite.validResponse_iff.mpr ⟨bounds.1.2, bounds.2.2⟩
  exact int4096_laws.chaum_pedersen_extract g_member first.baseOK.2.1 keyMember first.factorOK.2
    valid canonical (int4096_laws.challenge_inverse valid canonical different) same

end SafeVote.Format2.Readiness

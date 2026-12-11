import SafeVote.Format2.ContestProof
import SafeVote.Format2.ElectionContext
import SafeVote.Format2.GuardianProof

/-! # Integer readiness equation for one guardian (§§3.3, 9.5)

The caller authenticates the election code, ceremony keys and signed row,
and derives the readiness base. Here the base is an explicit candidate.
Membership alone cannot establish its derivation or an unknown logarithm. -/

namespace SafeVote.Format2.Readiness
open Profile Cbor

def fields (code : Digest) (index : UInt64) (key base factor commits : Bytes) : Value :=
  .array [.bytes code.val, .uint index, .bytes key, .bytes base, .bytes factor,
    ContestProof.commitment commits]

def input (code : Digest) (index : UInt64) (key base factor commits : Bytes) : Bytes :=
  "sv2/ready".toUTF8.push 0 ++ Cbor.encode (fields code index key base factor commits)

/-- Before hashing, the transcript fixes all statement fields and both
    reconstructed commitments, in order. -/
theorem input_fixes {code code' : Digest} {i j : UInt64} {y y' a a' f f' u u' : Bytes}
    (size : (Cbor.encode (fields code i y a f u)).size < 2^64)
    (same : input code i y a f u = input code' j y' a' f' u') :
    code = code' ∧ i = j ∧ y = y' ∧ a = a' ∧ f = f' ∧ u = u' := by
  unfold input at same
  have eq := Cbor.encode_injective size ((ByteArray.append_right_inj _).mp same)
  simp only [fields, ContestProof.commitment, ContestProof.pair, Value.array.injEq,
    List.cons.injEq, Value.bytes.injEq, Value.uint.injEq, and_true] at eq
  obtain ⟨pin, index, key, base, factor, left, right⟩ := eq
  have rebuild (x : Bytes) : x.extract 0 512 ++ x.extract 512 x.size = x := by
    rw [ByteArray.extract_append_extract, Nat.zero_min, ByteArray.extract_zero_max_size]
  exact ⟨Subtype.ext pin, index, key, base, factor, by rw [← rebuild u, left, right, rebuild]⟩

def challenge (code : Digest) (index : UInt64) (key base factor c v : Bytes) : Nat :=
  let commits := Profile.PublicProof.commitments g (num base) (num key) (num factor) ⟨num c, num v⟩
  int4096.challenge (input code index key base factor commits)

theorem challenge_eq (code : Digest) (index : UInt64) (key base factor c v : Bytes) :
    challenge code index key base factor c v = int4096.challenge (input code index key base factor
      (int4096.commitments g (num base) (num key) (num factor) ⟨num c, num v⟩)) := rfl

structure Checked (code : Digest) (keys : ElectionContext.Keys) (index : UInt64)
    (base factor c v : Bytes) where
  key : Bytes
  guardian : 1 ≤ index.toNat ∧ index.toNat ≤ keys.count.toNat
  selected : keys.shareBytes[index.toNat - 1]? = some key
  baseOK : base.size = 512 ∧ member (num base) = true ∧ num base ≠ 1
  factorOK : factor.size = 512 ∧ member (num factor) = true
  canonical : GuardianProof.validScalar c ∧ GuardianProof.validScalar v
  equation : num c = challenge code index key base factor c v

/-- A zero share is allowed, so its key and factor may be the identity.
    Only the candidate base must be nonidentity. -/
def verify (code : Digest) (keys : ElectionContext.Keys) (index : UInt64)
    (base factor c v : Bytes) : Check (Checked code keys index base factor c v) :=
  if guardian : 1 ≤ index.toNat ∧ index.toNat ≤ keys.count.toNat then
    match selected : keys.shareBytes[index.toNat - 1]? with
    | none => .error "proof.ready"
    | some key =>
      if canonical : GuardianProof.validScalar c ∧ GuardianProof.validScalar v then
        if baseOK : base.size = 512 ∧ Profile.PublicProof.publicMember (num base) = true ∧ num base ≠ 1 then
          if factorOK : factor.size = 512 ∧ Profile.PublicProof.publicMember (num factor) = true then
            if equation : num c = challenge code index key base factor c v then
              .ok ⟨key, guardian, selected, baseOK, factorOK, canonical, equation⟩
            else .error "proof.ready"
          else .error "suite.element"
        else .error "suite.element"
      else .error "suite.element"
  else .error "proof.ready"

theorem verify_ok {code : Digest} {keys : ElectionContext.Keys} {index : UInt64}
    {key base factor c v : Bytes}
    (guardian : 1 ≤ index.toNat ∧ index.toNat ≤ keys.count.toNat)
    (selected : keys.shareBytes[index.toNat - 1]? = some key)
    (baseOK : base.size = 512 ∧ member (num base) = true ∧ num base ≠ 1)
    (factorOK : factor.size = 512 ∧ member (num factor) = true)
    (canonical : GuardianProof.validScalar c ∧ GuardianProof.validScalar v)
    (equation : num c = challenge code index key base factor c v) :
    ∃ result, verify code keys index base factor c v = .ok result := by
  unfold verify
  rw [dite_eq_left guardian]
  split
  · rename_i absent
    rw [selected] at absent
    contradiction
  · rename_i actual found
    have same := Option.some.inj (found.symm.trans selected)
    subst actual
    rw [dite_eq_left canonical]
    split
    · split
      · exact ⟨_, rfl⟩
      · exact False.elim (by apply ‹¬ _›; exact factorOK)
    · exact False.elim (by apply ‹¬ _›; exact baseOK)

end SafeVote.Format2.Readiness

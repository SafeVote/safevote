import SafeVote.Format2.ContestProof

/-! # Completeness of the integer contest sealer

Start at success of the constructor, before any call to the verifier.
The statement concerns one contest under the original shape, work
budget, ballot digest and key. It requires no assumption about SHA-256
beyond using the same function to compute the reference. -/

namespace SafeVote.Format2.ContestProof
open Profile Cbor

theorem Accepted.inspect {shape : ContestShape} {ballot : Digest} {key : Nat}
    {draws : ContestRandomness.Contest .int4096 shape} {proofs limits : List Value}
    (h : Accepted shape ballot key draws proofs limits)
    (cols : 0 < shape.columns) (bound : 0 < shape.bound)
    (votes : 0 < shape.votesAllowed) (text : shape.textCiphertexts = 0) :
    BallotPart.inspect shape (.array [.text shape.id.val,
      .array (draws.columns.map fun d => ciphertext (int4096.lifted key d.nonce.val d.mark)),
      .array proofs, .array limits, .array []]) = .ok () := by
  simp only [BallotPart.inspect, List.length_map, draws.count, h.length, ne_eq, not_true_eq_false,
    ite_false, decide_eq_true cols, decide_eq_true bound, decide_eq_true votes, beq_self_eq_true,
    Bool.true_and, Bool.and_true]
  apply ite_eq_left
  simp only [Bool.and_eq_true]
  refine ⟨⟨⟨?_, ?_⟩, ?_⟩, beq_iff_eq.mpr text⟩
  · apply List.all_eq_true.mpr
    intro col mem
    obtain ⟨d, _, rfl⟩ := List.mem_map.mp mem
    rfl
  · apply List.all_eq_true.mpr
    intro x hx
    obtain ⟨i, hi, rfl⟩ := List.getElem_of_mem hx
    have aligned : i < draws.columns.length := by rwa [draws.count, ← h.length]
    obtain ⟨rs, atRow, verified⟩ := h.selection (List.getElem?_eq_getElem aligned)
    rw [List.getElem?_eq_getElem hi] at atRow
    rw [Option.some.inj atRow]
    apply Bool.and_eq_true_iff.mpr
    constructor
    · apply beq_iff_eq.mpr
      rw [List.length_map]
      exact (Suite.limitOKWith_iff.mp verified).2.1
    · apply List.all_eq_true.mpr
      intro y hy
      obtain ⟨r, _, rfl⟩ := List.mem_map.mp hy
      rfl
  · have present := h.aggregate
    have needs := draws.presence
    split at present
    · rename_i absent
      subst limits
      rw [absent] at needs
      change (shape.ranked || decide (shape.columns * shape.bound ≤ shape.votesAllowed)) = true
      cases rank : shape.ranked <;> simp [ContestRandomness.needsLimit, rank] at needs ⊢
      exact needs
    · rename_i d some
      obtain ⟨rs, rfl, verified⟩ := present
      rw [some] at needs
      apply Bool.and_eq_true_iff.mpr
      refine ⟨needs.symm, ?_⟩
      apply Bool.and_eq_true_iff.mpr
      constructor
      · apply beq_iff_eq.mpr
        rw [List.length_map]
        exact (Suite.limitOKWith_iff.mp verified).2.1
      · apply List.all_eq_true.mpr
        intro y hy
        obtain ⟨r, _, rfl⟩ := List.mem_map.mp hy
        rfl

/-- The public result for a freshly sealed integer part depends only on
    whether the caller supplies its actual digest. This covers the original
    bytes, including the allocation guard, decoding and shape checks. -/
theorem verify_sealed_digest {shape : ContestShape} {budget : ContestRandomness.Budget}
    {ballot : Digest} {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (sealed : sealPart shape budget ballot key seed marks = .ok raw) (expected : Digest) :
    verify shape budget ballot key expected raw =
      if sha raw = expected.val then .ok () else .error "ballot.part" := by
  rw [verify_sealed sealed]
  obtain ⟨size, cols, bound, votes, text⟩ := sealPart_bounds sealed
  obtain ⟨draws, proofs, limits, _, rfl, accepted⟩ := sealPart_proofs sealed
  rw [BallotPart.bind_encode (accepted.inspect cols bound votes text) size]
  split <;> rfl

theorem sealPart_accepted {shape : ContestShape} {budget : ContestRandomness.Budget}
    {ballot : Digest} {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (sealed : sealPart shape budget ballot key seed marks = .ok raw) :
    verify shape budget ballot key (digest raw) raw = .ok () := by
  simp only [verify_sealed_digest sealed, digest, ↓reduceIte]

theorem sealPart_accepted_portable {shape : ContestShape} {budget : ContestRandomness.Budget}
    {ballot : Digest} {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (sealed : sealPart shape budget ballot key seed marks = .ok raw) :
    verifyPortable shape budget ballot key (digest raw) raw = .ok () := by
  rw [verifyPortable_eq]
  exact sealPart_accepted sealed

end SafeVote.Format2.ContestProof

import SafeVote.Format2.ResponseBinding
import SafeVote.Format2.SealComplete

/-! # Labeled integer responses on the wire

Start with the sealer's own bytes and their actual digest. The two proof
arrays returned by the public part decoder contain the prover's exact
responses, in order, including the optional aggregate. This is a round
trip for these bytes, without any assumption of digest injectivity. -/

namespace SafeVote.Format2.ContestProof
open Profile Cbor

private theorem read_proved {bound : Nat} {scope : Scope} {key : Nat}
    {d : ContestRandomness.Draw .int4096 bound} {rs : List Response}
    (hk : member key = true) (made : prove scope key d = .ok rs) :
    readProof (responses rs) = .ok rs :=
  read_checked (scope := scope) (key := key) (bound := bound)
    (ct := int4096.lifted key d.nonce.val d.mark) (prove_accepted hk made)

/-- Read back the labeled response at every column and limit branch.
    Both traversals are those of the integer contest verifier. -/
theorem sealPart_response_wire {shape : ContestShape} {budget : ContestRandomness.Budget}
    {ballot : Digest} {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (sealed : sealPart shape budget ballot key seed marks = .ok raw) :
    let ctx : Nonce.Context := ⟨seed, ballot, shape.id⟩
    ∃ draws proofs limits rows,
      ContestRandomness.prepare .int4096 ctx shape budget marks = some draws ∧
      let part : Value := .array [.text shape.id.val,
        .array (draws.columns.map fun d => ciphertext (int4096.lifted key d.nonce.val d.mark)),
        .array proofs, .array limits, .array []]
      raw = Cbor.encode part ∧ BallotPart.bind shape (digest raw) raw = .ok part ∧
      proofs.mapM readProof = .ok rows ∧ rows.length = shape.columns ∧ marks.length = shape.columns ∧
      (∀ j mark : Nat, marks[j]? = some mark →
        ∃ rs, proofs[j]? = some (responses rs) ∧ rows[j]? = some rs ∧ j.toUInt64.toNat = j ∧
          ResponseBinding rs shape.bound mark (Nonce.derive .int4096 ctx (.enc j.toUInt64))
            (Nonce.derive .int4096 ctx (.selU j.toUInt64)) (fun i =>
              (Nonce.derive .int4096 ctx (.selC j.toUInt64 i),
               Nonce.derive .int4096 ctx (.selV j.toUInt64 i)))) ∧
      match draws.limit with
      | none => limits = [] ∧ limits.mapM readProof = .ok []
      | some d =>
        d.mark = marks.sum ∧ d.nonce.val = (draws.columns.map fun col => col.nonce.val).sum % q ∧
        ∃ rs, limits = [responses rs] ∧ limits.mapM readProof = .ok [rs] ∧
          ResponseBinding rs shape.votesAllowed marks.sum d.nonce
            (Nonce.derive .int4096 ctx .limU) (fun i =>
              (Nonce.derive .int4096 ctx (.limC i), Nonce.derive .int4096 ctx (.limV i))) := by
  obtain ⟨size, cols, bound, votes, text⟩ := sealPart_bounds sealed
  obtain ⟨draws, proofs, limits, prepared, rfl, sent⟩ := sealPart_emitted sealed
  have accepted := sent.accepted prepared
  obtain ⟨rows, parsed⟩ := accepted.readSelections
  obtain ⟨len, atRow⟩ := traversal parsed
  refine ⟨draws, proofs, limits, rows, prepared, rfl, ?_, parsed, len.trans sent.length, ?_, ?_, ?_⟩
  · rw [BallotPart.bind_encode (accepted.inspect cols bound votes text) size]
    exact ite_eq_left rfl
  · rw [← (ContestRandomness.prepare_fields prepared).1, List.length_map, draws.count]
  · intro j mark atMark
    obtain ⟨d, rs, found, _, index, made, labels⟩ := selection_responses key prepared atMark
    obtain ⟨stored, encoded, generated⟩ := sent.selection found
    have same : stored = rs := Except.ok.inj (generated.symm.trans made)
    subst stored
    obtain ⟨_, here, read⟩ := atRow encoded
    rw [read_proved sent.keyMember made] at read
    cases read
    exact ⟨rs, encoded, here, index, labels⟩
  · have agg := sent.aggregate
    cases found : draws.limit with
    | none =>
      rw [found] at agg
      exact ⟨agg, by rw [show limits = [] from agg]; rfl⟩
    | some d =>
      rw [found] at agg
      obtain ⟨stored, encoded, generated⟩ := agg
      obtain ⟨marked, nonce, rs, made, labels⟩ := limit_responses key prepared found
      have same : stored = rs := Except.ok.inj (generated.symm.trans made)
      subst stored
      refine ⟨marked, nonce, rs, encoded, ?_, labels⟩
      rw [encoded, List.mapM_cons, read_proved sent.keyMember made]
      rfl

end SafeVote.Format2.ContestProof

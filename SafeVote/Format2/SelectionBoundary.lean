import SafeVote.Format2.ContestProof

/-! # The aggregate-proof boundary for signed binary contests

These results compare the same part bytes, signed part digest, ballot binding and
public key. A different signed election definition can change the ballot binding. -/

namespace SafeVote.Format2.SelectionBoundary

open Cbor ContestProof

/-- A structurally accepted part has an empty aggregate slot exactly when the
    ranked rule or the column-wise bound exempts the contest. -/
theorem inspect_empty_iff {s : ContestShape} {name : String} {cols proofs : List Value} {slot text : Value}
    (ok : BallotPart.inspect s (.array [.text name, .array cols, .array proofs, slot, text]) = .ok ()) :
    slot = .array [] ↔ s.ranked = true ∨ s.columns * s.bound ≤ s.votesAllowed := by
  simp only [BallotPart.inspect] at ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  split at ok
  next h =>
    have layout := (Bool.and_eq_true_iff.mp (Bool.and_eq_true_iff.mp h).1).2
    cases slot with
    | array xs =>
      cases xs with
      | nil =>
        change (s.ranked || decide (s.columns * s.bound ≤ s.votesAllowed)) = true at layout
        simp_all
      | cons x xs =>
        cases xs with
        | cons => contradiction
        | nil =>
          have need := (Bool.and_eq_true_iff.mp (Bool.and_eq_true_iff.mp layout).1)
          simp only [Bool.not_eq_true', decide_eq_true_eq] at need
          simp [need.1, Nat.not_le.mpr need.2]
    | _ => contradiction
  · cases ok

/-- The aggregate slot in the exact bytes accepted by the integer verifier has
    the exemption dictated by its authenticated shape. This includes text slots. -/
theorem verify_aggregate_slot {s budget ballot key expected raw}
    (verified : verify s budget ballot key expected raw = .ok ()) :
    ∃ (cols proofs : List Value) (slot text : Value),
      raw = encode (.array [.text s.id.val, .array cols, .array proofs, slot, text]) ∧
      (slot = .array [] ↔ s.ranked = true ∨ s.columns * s.bound ≤ s.votesAllowed) := by
  obtain ⟨_, _, part, bytes, inspected, _⟩ := verify_bound verified
  obtain ⟨cols, proofs, slot, text, rfl, _, _⟩ := BallotPart.inspect_ok inspected
  exact ⟨cols, proofs, slot, text, bytes, inspect_empty_iff inspected⟩

private theorem bind_wide (s : ContestShape) (next : Nat) (expected : Digest) (raw : ByteArray)
    (oldPos : 0 < s.votesAllowed) (newPos : 0 < next)
    (oldWide : s.columns * s.bound ≤ s.votesAllowed) (newWide : s.columns * s.bound ≤ next) :
    BallotPart.bind {s with votesAllowed := next} expected raw = BallotPart.bind s expected raw := by
  have nodes : BallotPart.nodeBudget {s with votesAllowed := next} = BallotPart.nodeBudget s := by
    simp [BallotPart.nodeBudget, Nat.not_lt.mpr oldWide, Nat.not_lt.mpr newWide]
  simp only [BallotPart.bind, nodes,
    BallotPart.inspect_wide_limit s next _ oldPos newPos oldWide newWide]

private theorem check_empty {G : Type} (suite : Profile.Suite G)
    (column : Value → Profile.Check (Profile.Cipher G)) (proof : Value → Profile.Check (List Profile.Response))
    (test : Scope → G → Profile.Cipher G → Nat → List Profile.Response → Bool)
    (s : ContestShape) (next : Nat) (ballot : Digest) (key : G)
    (name text : Value) (cols proofs : List Value) :
    let part := Value.array [name, .array cols, .array proofs, .array [], text]
    checkBoundPart suite column proof test {s with votesAllowed := next} ballot key part =
      checkBoundPart suite column proof test s ballot key part := by
  simp only [checkBoundPart, List.mapM_nil, pure_bind, List.forIn_nil]

/-- The public integer verifier gives the same answer, including the first
    refusal, for any two positive UInt64 limits covering every binary column.
    This is the unranked, no-text case of the signed election matrix. -/
theorem verify_wide_limit (s : ContestShape) (next : Nat) (budget : ContestRandomness.Budget)
    (ballot : Digest) (key : Nat) (expected : Digest) (raw : ByteArray)
    (binary : s.bound = 1) (unranked : s.ranked = false) (noText : s.textCiphertexts = 0)
    (oldPos : 0 < s.votesAllowed) (newPos : 0 < next)
    (oldFits : s.votesAllowed < 2^64) (newFits : next < 2^64)
    (oldWide : s.columns ≤ s.votesAllowed) (newWide : s.columns ≤ next) :
    verify {s with votesAllowed := next} budget ballot key expected raw =
      verify s budget ballot key expected raw := by
  have old : s.columns * s.bound ≤ s.votesAllowed := by simpa [binary] using oldWide
  have new : s.columns * s.bound ≤ next := by simpa [binary] using newWide
  have dims : checkDimensions .int4096 {s with votesAllowed := next} budget =
      checkDimensions .int4096 s budget := by
    simp [checkDimensions, ContestRandomness.cost, ContestRandomness.payloadFloor,
      ContestRandomness.needsLimit, binary, unranked, oldPos, newPos, oldFits, newFits,
      Nat.not_lt.mpr oldWide, Nat.not_lt.mpr newWide]
  unfold verify
  refine congr (congrArg (fun (out : Profile.Check Unit) (f : Unit → Profile.Check Unit) => out >>= f) ?_) ?_
  · change (if s.textCiphertexts = 0 then (checkDimensions _ _ _ >>= _) else _) =
        (if s.textCiphertexts = 0 then (checkDimensions _ _ _ >>= _) else _)
    simp only [ite_eq_left noText, dims]
  · funext u
    cases u
    rw [bind_wide s next expected raw oldPos newPos old new]
    cases h : BallotPart.bind s expected raw with
    | error => simp only [bind, Except.bind]
    | ok part =>
      have checked := (BallotPart.bind_ok h).2.2.2
      obtain ⟨cols, proofs, slot, text, rfl, _, _⟩ := BallotPart.inspect_ok checked
      have empty := (inspect_empty_iff checked).2 (.inr old)
      subst slot
      simp only [bind, Except.bind]
      split
      · rfl
      · exact check_empty _ _ _ _ s next ballot key _ _ cols proofs

end SafeVote.Format2.SelectionBoundary

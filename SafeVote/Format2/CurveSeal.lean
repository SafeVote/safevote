import SafeVote.Format2.CurveParts

/-! # P-384 binary contest sealing for research fixtures (§§6.3–6.6)

Inputs to this variable-time constructor are public test seeds and selections.
The caller supplies the contest shape and ballot digest. The shared preparer
derives selection and aggregate randomness from the single seed. -/
namespace SafeVote.Format2.CurveSeal
open Cbor Profile
open Sig.Ecdsa (Point)
open ContestProof (Scope pair)
open ContestRandomness (Budget Draw Contest)

private abbrev group := P384.suite

def prove {bound : Nat} (scope : Scope) (key : Point) (d : Draw .p384 bound) :=
  group.limitProveWith (CurveParts.challenge scope) key bound
    d.nonce.val d.mark d.witness.val d.sims

/-- The shared prover accepts every prepared draw, including an aggregate draw. -/
theorem proof_exists {bound : Nat} (scope : Scope) (key : Point) (d : Draw .p384 bound) :
    ∃ rs, prove scope key d = .ok rs :=
  d.prover_readyWith group rfl (CurveParts.challenge scope) key

/-- Conditional on the P-384 group laws, the responses verify against the
    lifted encryption of this draw's actual mark and nonce. -/
theorem proof_accepted {bound : Nat} (laws : group.Laws) (scope : Scope)
    {key : Point} (member : group.member key = true) {d : Draw .p384 bound} {rs : List Response}
    (ok : prove scope key d = .ok rs) :
    group.limitOKWith (CurveParts.challenge scope) key (group.lifted key d.nonce.val d.mark)
      bound rs = true :=
  laws.limitProveWith_accepted (fun _ _ _ _ => laws.challenge_lt _) member ok

/-- With the same group-law premise, an honest limit proof verifies against the
    product of the prepared columns, exactly as the public checker evaluates it. -/
theorem limit_accepted (laws : group.Laws) {shape : ContestShape} {ctx : Nonce.Context}
    {budget : Budget} {marks : List Nat} {draws : Contest .p384 shape}
    {d : Draw .p384 shape.votesAllowed} {key : Point} (member : group.member key = true)
    (prepared : ContestRandomness.prepare .p384 ctx shape budget marks = some draws)
    (limit : draws.limit = some d) :
    let scope : Scope := ⟨ctx.ballot, shape.id, .limit⟩
    ∃ rs, prove scope key d = .ok rs ∧ group.limitOKWith (CurveParts.challenge scope) key
      (group.product (draws.columns.map fun col => group.lifted key col.nonce.val col.mark))
      shape.votesAllowed rs = true := by
  let scope : Scope := ⟨ctx.ballot, shape.id, .limit⟩
  obtain ⟨rs, made⟩ := proof_exists scope key d
  refine ⟨rs, made, ?_⟩
  rw [ContestRandomness.prepare_product prepared limit laws rfl member]
  exact proof_accepted laws scope member made

private def proofBytes (rs : List Response) : Value :=
  .array (rs.map fun r => pair (fixed group.scalarBytes r.c) (fixed group.scalarBytes r.v))

private def columns {shape : ContestShape} (key : Point) (draws : Contest .p384 shape) :
    List Value :=
  draws.columns.map fun d =>
    let ct := group.lifted key d.nonce.val d.mark
    pair (group.encode ct.a) (group.encode ct.b)

private def part {shape : ContestShape} (ballot : Digest) (key : Point)
    (draws : Contest .p384 shape) : Check Value := do
  let proofs ← draws.columns.zipIdx.mapM fun (d, j) => do
    return proofBytes (← prove ⟨ballot, shape.id, .selection j.toUInt64⟩ key d)
  let limits ← match draws.limit with
    | none => pure []
    | some d => do pure [proofBytes (← prove ⟨ballot, shape.id, .limit⟩ key d)]
  return .array [.text shape.id.val, .array (columns key draws), .array proofs, .array limits, .array []]

private def inputs (shape : ContestShape) (budget : Budget) (ballot : Digest) (key : Bytes)
    (seed : Nonce.Seed) (marks : List Nat) : Check (Point × Contest .p384 shape) := do
  ContestProof.checkDimensions .p384 shape budget
  require (!shape.ranked && shape.bound == 1) "class.unsupported"
  let some publicKey := P384.decode key | throw "suite.element"
  require (publicKey != group.one) "suite.element"
  let some draws := ContestRandomness.prepare .p384 ⟨seed, ballot, shape.id⟩ shape budget marks
    | throw "invalid-preparation"
  return (publicKey, draws)

private theorem inputs_ok {shape budget ballot key seed marks publicKey draws}
    (derived : inputs shape budget ballot key seed marks = .ok (publicKey, draws)) :
    P384.decode key = some publicKey ∧ (publicKey != group.one) = true ∧
      ContestRandomness.prepare .p384 ⟨seed, ballot, shape.id⟩ shape budget marks = some draws := by
  unfold inputs at derived
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp derived
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  split at ok
  · next publicKey decoded =>
      obtain ⟨_, finite, ok⟩ := Checked.bind_ok.mp ok
      split at ok
      · next draws prepared =>
          cases Checked.pure_ok.mp ok
          exact ⟨decoded, Checked.require_ok.mp finite, prepared⟩
      · cases ok
  · cases ok

/-- Canonical part bytes for the binary, unranked test profile. A failed nonce
    preparation refuses the whole draw. -/
def sealPart (shape : ContestShape) (budget : Budget) (ballot : Digest) (key : Bytes)
    (seed : Nonce.Seed) (marks : List Nat) : Check Bytes := do
  let (publicKey, draws) ← inputs shape budget ballot key seed marks
  let raw := Cbor.encode (← part ballot publicKey draws)
  require (raw.size ≤ BallotPart.maxBytes) "row.oversize"
  return raw

/-- The exact output is the bounded canonical encoding assembled from one set
    of draws for the supplied seed, marks, ballot and contest. -/
theorem sealPart_prepared {shape budget ballot key seed marks raw}
    (ok : sealPart shape budget ballot key seed marks = .ok raw) :
    raw.size ≤ BallotPart.maxBytes ∧ ∃ publicKey draws value,
      P384.decode key = some publicKey ∧ (publicKey != group.one) = true ∧
      ContestRandomness.prepare .p384 ⟨seed, ballot, shape.id⟩ shape budget marks = some draws ∧
      part ballot publicKey draws = .ok value ∧ raw = Cbor.encode value := by
  unfold sealPart at ok
  obtain ⟨⟨publicKey, draws⟩, derived, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨value, encoded, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, size, returned⟩ := Checked.bind_ok.mp ok
  cases Checked.pure_ok.mp returned
  obtain ⟨decoded, finite, prepared⟩ := inputs_ok derived
  exact ⟨of_decide_eq_true (Checked.require_ok.mp size),
    publicKey, draws, value, decoded, finite, prepared, encoded, rfl⟩

/-- After public verification of these exact bytes, check their ordered
    ciphertext columns against the voter's local seed and requested marks.
    Proof verification and its authenticated digest come from the public check. -/
def checkSelections (shape : ContestShape) (budget : Budget) (ballot : Digest) (key : Bytes)
    (seed : Nonce.Seed) (marks : List Nat) (raw : Bytes) : Check Unit := do
  let (publicKey, draws) ← inputs shape budget ballot key seed marks
  let value ← BallotPart.bind shape (ContestProof.digest raw) raw
  let .array [_, .array actual, _, _, _] := value | throw "ballot.shape"
  require (Cbor.encode (.array actual) == Cbor.encode (.array (columns publicKey draws)))
    "selection-mismatch"

/-- Successful review binds the entire ordered ciphertext array in the canonical
    part to encryptions of exactly the input marks under the decoded key. -/
theorem checkSelections_columns {shape budget ballot key seed marks raw}
    (ok : checkSelections shape budget ballot key seed marks raw = .ok ()) :
    ∃ publicKey draws proofs limit text,
      P384.decode key = some publicKey ∧
      ContestRandomness.prepare .p384 ⟨seed, ballot, shape.id⟩ shape budget marks = some draws ∧
      draws.columns.map Draw.mark = marks ∧
      raw = Cbor.encode (.array [.text shape.id.val, .array (columns publicKey draws),
        .array proofs, limit, text]) := by
  unfold checkSelections at ok
  obtain ⟨⟨publicKey, draws⟩, derived, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨decoded, _, prepared⟩ := inputs_ok derived
  obtain ⟨value, bound, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨size, _, bytes, inspected⟩ := BallotPart.bind_ok bound
  obtain ⟨actual, proofs, limit, text, rfl, _, _⟩ := BallotPart.inspect_ok inspected
  have equalBytes := beq_iff_eq.mp (Checked.require_ok.mp ok)
  let items : List Value := [.text shape.id.val, .array actual, .array proofs, limit, text]
  have subsize := Cbor.size_encode_le (v := .array actual) (items := items) (by simp [items])
  have total : (Cbor.encode (.array items)).size ≤ BallotPart.maxBytes := bytes ▸ size
  rw [Cbor.encode_array, ByteArray.size_append] at total
  have small : (Cbor.encode (.array actual)).size < 2^64 :=
    Nat.lt_of_le_of_lt (by omega) (by decide : BallotPart.maxBytes < 2^64)
  have same := Value.array.inj (Cbor.encode_injective small equalBytes)
  exact ⟨publicKey, draws, proofs, limit, text, decoded, prepared,
    (ContestRandomness.prepare_fields prepared).1, same ▸ bytes⟩

/-- Sealing and public verification of the same bytes suffice for successful
    selection review with the original inputs. No group-law premise is needed. -/
theorem checkSelections_of_seal {shape budget ballot key seed marks raw expected}
    (sealed : sealPart shape budget ballot key seed marks = .ok raw)
    (verified : CurveParts.verify shape budget ballot key expected raw = .ok ()) :
    checkSelections shape budget ballot key seed marks raw = .ok () := by
  unfold sealPart at sealed
  obtain ⟨⟨publicKey, draws⟩, derived, sealed⟩ := Checked.bind_ok.mp sealed
  obtain ⟨value, made, sealed⟩ := Checked.bind_ok.mp sealed
  obtain ⟨_, size, returned⟩ := Checked.bind_ok.mp sealed
  have bytes := Checked.pure_ok.mp returned
  have small : (Cbor.encode value).size < 2^64 :=
    Nat.lt_of_le_of_lt (of_decide_eq_true (Checked.require_ok.mp size)) (by decide : BallotPart.maxBytes < 2^64)
  unfold CurveParts.verify at verified
  obtain ⟨_, _, verified⟩ := Checked.bind_ok.mp verified
  obtain ⟨actual, bound, _⟩ := Checked.bind_ok.mp verified
  have same : value = actual :=
    Cbor.encode_injective small (bytes.trans (BallotPart.bind_ok bound).2.2.1)
  cases same
  have digest : ContestProof.digest raw = expected := Subtype.ext (BallotPart.bind_ok bound).2.1
  unfold part at made
  obtain ⟨proofs, _, made⟩ := Checked.bind_ok.mp made
  have form : ∃ limits, value = .array [.text shape.id.val, .array (columns publicKey draws),
      .array proofs, .array limits, .array []] := by
    split at made
    · cases made
      exact ⟨[], rfl⟩
    · obtain ⟨rs, _, made⟩ := Checked.bind_ok.mp made
      cases made
      exact ⟨[proofBytes rs], rfl⟩
  obtain ⟨_, rfl⟩ := form
  simp [checkSelections, derived, digest, bound, require, bind, Except.bind]

end SafeVote.Format2.CurveSeal

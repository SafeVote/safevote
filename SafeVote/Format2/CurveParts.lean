import SafeVote.Format2.ContestProof
import SafeVote.Profile.P384
import SafeVote.Profile.Checked

/-! Public P-384 part verification for Format 2 §§6.3–6.6. Callers supply the
    authenticated shape, ballot digest, joint key and signed part reference.
    No secret inputs or private arithmetic belong on this path. -/
namespace SafeVote.Format2.CurveParts
open Cbor Profile ContestProof
open Sig.Ecdsa (Point)

private def pointOf (raw : Bytes) : Check Point :=
  match P384.decode raw with
  | some a => .ok a
  | none => .error "suite.element"

private def readColumn : Value → Check (Cipher Point)
  | .array [.bytes a, .bytes b] => do
    let alpha ← pointOf a
    let beta ← pointOf b
    require (alpha != P384.suite.one) "ballot.shape"
    return ⟨alpha, beta⟩
  | _ => .error "ballot.shape"

/-- Commit to both compressed points separately in each branch, using the
    same selection and aggregate statement layout as the integer suite. -/
def challenge (scope : Scope) : Profile.Suite.RangeChallenge Point :=
  fun _ ct bound commits =>
    let suite := P384.suite
    let ciphertext := pair (suite.encode ct.a) (suite.encode ct.b)
    let points := commits.map fun b =>
      pair (b.extract 0 suite.eltBytes) (b.extract suite.eltBytes b.size)
    suite.challenge (scope.prefix ++ encode (scope.statement ciphertext bound.toUInt64 points))

private def checkPart := checkBoundPart P384.suite readColumn
  (readProofWith P384.suite.scalarBytes P384.suite.validResponse)
  (fun scope => P384.suite.limitOKWith (challenge scope))

def verify (shape : ContestShape) (budget : ContestRandomness.Budget) (ballot : Digest)
    (key : Bytes) (expected : Digest) (raw : Bytes) : Check Unit := do
  checkDimensions .p384 shape budget
  let part ← BallotPart.bind shape expected raw
  let publicKey ← pointOf key
  require (publicKey != P384.suite.one) "suite.element"
  checkPart shape ballot publicKey part

/-- The accepted bytes are canonical, have the signed digest and expected
    shape, and passed the shared proof traversal under this decoded key. -/
theorem verify_bound {shape budget ballot key expected raw}
    (ok : verify shape budget ballot key expected raw = .ok ()) :
    raw.size ≤ BallotPart.maxBytes ∧ sha raw = expected.val ∧
    ∃ part publicKey, raw = Cbor.encode part ∧ BallotPart.inspect shape part = .ok () ∧
      P384.suite.encode publicKey = key ∧ P384.suite.member publicKey = true ∧
      (publicKey != P384.suite.one) = true ∧ checkPart shape ballot publicKey part = .ok () := by
  unfold verify at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨part, read, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨point, decoded, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, nonzero, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨sz, hash, bytes, inspected⟩ := BallotPart.bind_ok read
  have accepted : P384.decode key = some point := by
    unfold pointOf at decoded
    cases h : P384.decode key <;> simp [h] at decoded
    exact congrArg some decoded
  obtain ⟨encoded, member⟩ := P384.decode_ok accepted
  exact ⟨sz, hash, part, point, bytes, inspected, encoded, member,
    Profile.Checked.require_ok.mp nonzero, ok⟩

end SafeVote.Format2.CurveParts

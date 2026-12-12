import SafeVote.Format2.CurveParts

/-! # Joint scalar multiplication for public P-384 range checks

The paired verifier shares the wire decoder, subgroup checks and transcript with
`CurveParts.verify`. Its scalar bit scan branches on the public proof responses. -/

namespace SafeVote.Format2.CurveJoint
open Profile ContestProof
open Sig.Ecdsa (Point)

/-- Compute [u]left + [v]right using one double-scalar scan. In its existing
    ECDSA implementation the first affine base is supplied by Gx and Gy. -/
def doubleScalar (left : Point) (u : Nat) (right : Point) (v : Nat) : Point :=
  match left with
  | .infinity => P384.suite.power right v
  | .affine x y =>
    let curve := {Sig.Ecdsa.P384 with Gx := x, Gy := y}
    curve.combination u v right

private def branchCommits (key a : Point) : Point → List Response → List Bytes
  | _, [] => []
  | b, s :: rest =>
    let first := doubleScalar P384.suite.g s.v a s.c
    let second := doubleScalar key s.v b s.c
    (P384.suite.encode first ++ P384.suite.encode second) ::
      branchCommits key a (P384.suite.mul b P384.suite.gInv) rest

/-- Public verification retains the baseline response guards before computing the challenge. -/
def check : CurveParts.RangeCheck := fun scope key ct limit rs =>
  P384.suite.checkAnswers limit rs fun _ =>
    CurveParts.challenge scope key ct limit (branchCommits key ct.a ct.b rs)

/-- Entry point for paired verification and measurement. -/
def verify (shape : ContestShape) (budget : ContestRandomness.Budget) (ballot : Digest)
    (key : Bytes) (expected : Digest) (raw : Bytes) : Check Unit :=
  CurveParts.verifyWith check shape budget ballot key expected raw

/-- The arithmetic agreement required on the public bases and response of one coordinate. -/
def Agrees (left right : Point) (r : Response) : Prop :=
  doubleScalar left r.v right r.c = P384.suite.mul (P384.suite.power left r.v) (P384.suite.power right r.c)

private theorem branchCommits_eq (key a b : Point) (rs : List Response)
    (coordinates : ∀ j r, rs[j]? = some r →
      Agrees P384.suite.g a r ∧ Agrees key (P384.suite.lowered b j) r) :
    branchCommits key a b rs = P384.suite.branchCommits key a b rs := by
  induction rs generalizing b with
  | nil => rfl
  | cons r rs ih =>
    obtain ⟨first, second⟩ := coordinates 0 r rfl
    change doubleScalar key r.v b r.c = _ at second
    rw [branchCommits, Suite.branchCommits, Suite.commitments, first, second]
    congr 1
    apply ih
    intro j x found
    exact coordinates (j + 1) x found

/-- If the two reconstructed points agree per branch, the check returns the
    baseline verdict for the entire proof, including its challenge. The point
    equalities are explicit premises pending the projective arithmetic proofs. -/
theorem check_eq_of_coordinates (scope : Scope) (key : Point) (ct : Cipher Point)
    (limit : Nat) (rs : List Response)
    (coordinates : ∀ j r, rs[j]? = some r →
      Agrees P384.suite.g ct.a r ∧ Agrees key (P384.suite.lowered ct.b j) r) :
    check scope key ct limit rs =
      P384.suite.limitOKWith (CurveParts.challenge scope) key ct limit rs := by
  unfold check Suite.limitOKWith
  rw [branchCommits_eq key ct.a ct.b rs coordinates]

end SafeVote.Format2.CurveJoint

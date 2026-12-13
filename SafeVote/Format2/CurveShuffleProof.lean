import SafeVote.Format2.ShuffleProof
import SafeVote.Profile.P384

/-! The canonical nine-field shuffle proof in the P-384 test suite. -/
namespace SafeVote.Format2.ShuffleProof
open Profile

private def curveEncoding : Encoding :=
  ⟨P384.suite.eltBytes, P384.suite.scalarBytes, P384.suite.q, fun x => (P384.decode x).isSome⟩

def readCurve (n w : Nat) (raw : Bytes) : Check Body := readWith curveEncoding n w raw

/-- Each accepted compressed commitment has a unique wire representation and
    decodes to a checked element. Every challenge and response is a reduced scalar. -/
structure CurveValid (n w : Nat) (b : Body) : Prop where
  positive : 0 < n ∧ 0 < w
  counts : b.permutation.length = n ∧ b.chain.length = n ∧ b.columns.length = w ∧
    b.links.length = n ∧ b.permuted.length = n
  points : ∀ xs ∈ [b.permutation,b.chain], ∀ x ∈ xs, x.size = 49 ∧
    ∃ pt, P384.decode x = some pt ∧ P384.suite.encode pt = x ∧ P384.suite.member pt = true
  scalars : ∀ xs ∈ [[b.challenge,b.sum,b.product,b.weighted],b.columns,b.links,b.permuted],
    ∀ x ∈ xs, x.size = 48 ∧ num x < P384.suite.q

theorem readCurve_ok {n w : Nat} {raw : Bytes} {b : Body} (ok : readCurve n w raw = .ok b) :
    raw = encode b ∧ raw.size ≤ headerLimit ∧ CurveValid n w b := by
  obtain ⟨encoded, size, valid⟩ := readWith_ok (e := curveEncoding) ok
  refine ⟨encoded, size, valid.positive, valid.counts, ?_, valid.scalars⟩
  intro xs mem x atX
  obtain ⟨width, accepted⟩ := valid.points xs mem x atX
  have present : (P384.decode x).isSome = true := accepted
  obtain ⟨pt, dec⟩ := Option.isSome_iff_exists.mp present
  exact ⟨width, pt, dec, P384.decode_ok dec⟩

end SafeVote.Format2.ShuffleProof

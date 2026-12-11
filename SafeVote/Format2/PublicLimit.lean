import SafeVote.Profile.Int4096
import SafeVote.Profile.PublicProof

/-! # Public integer range verification on the portable browser target

Only the verifier supplies published responses to the joint exponentiations.
The prover still constructs its simulated branches with the generic suite.
The challenge function, commitment order and scalar checks are unchanged. -/

namespace SafeVote.Format2.PublicLimit
open Profile

/-- Accumulate in reverse so even a long public proof uses constant stack. -/
private def rebuild (key a b : Nat) (acc : List Bytes) : List Response → List Bytes
  | [] => acc.reverse
  | s :: rest =>
    let pair := Profile.PublicProof.commitments g key a b s
    rebuild key a (Profile.PublicProof.reducedMul b int4096.gInv) (pair :: acc) rest

private theorem rebuild_eq (key a b : Nat) (acc : List Bytes) (rs : List Response) :
    rebuild key a b acc rs = acc.reverse ++ int4096.branchCommits key a b rs := by
  induction rs generalizing b acc with
  | nil => simp [rebuild, Suite.branchCommits]
  | cons s rest ih =>
    rw [rebuild, ih, List.reverse_cons, List.append_assoc, List.singleton_append,
      Suite.branchCommits]
    rfl

/-- Keep all three inexpensive guards before commitment reconstruction.
    This check uses the exact transcript supplied by the calling scope. -/
def portable (challenge : Suite.RangeChallenge Nat) (key : Nat) (ct : Cipher)
    (limit : Nat) (rs : List Response) : Bool :=
  limit < q && rs.length == limit + 1 && rs.all int4096.validResponse &&
    (rs.map (·.c)).sum % q == challenge key ct limit (rebuild key ct.a ct.b [] rs)

theorem portable_eq : portable = int4096.limitOKWith := by
  funext challenge key ct limit rs
  unfold portable
  rw [rebuild_eq, List.reverse_nil, List.nil_append]
  rfl

/-- Rewrite only these public calls. Native and GMP builds keep the
    original verifier, and generic suite calls are never rewritten. -/
def check := int4096.limitOKWith

private def selected :=
  if System.Platform.target == "wasm32-wasip1" ||
     System.Platform.target == "wasm32-wasip1-hacl-public" then portable
  else int4096.limitOKWith

@[csimp] private theorem check_eq_selected : check = selected := by
  unfold selected
  split
  · exact portable_eq.symm
  · rfl

end SafeVote.Format2.PublicLimit

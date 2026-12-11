import SafeVote.Profile.Comb
import SafeVote.Format2.PublicLimit

/-! # Prepared public integer range proofs

Only published responses may index these tables. Consecutive branches use
the same generator, election key and first ciphertext component. For the
second component each step multiplies the prepared base by a cached table
for the inverse generator. No shifts are repeated between branches. -/

namespace SafeVote.Format2.CombLimit
open Profile Profile.PublicProof Profile.PublicProof.Comb

/-- Keep the final reversal and avoid preparing an unused next branch. -/
private def rebuild {key a : Nat} (gen : Prepared g) (inv : Prepared int4096.gInv)
    (k : Prepared key) (alpha : Prepared a) {b : Nat} (beta : Prepared b)
    (acc : List Bytes) : List Response → List Bytes
  | [] => acc.reverse
  | s :: rest =>
    let pair := point (evaluate gen alpha s) ++ point (evaluate k beta s)
    match rest with
    | [] => (pair :: acc).reverse
    | _ :: _ => rebuild gen inv k alpha (beta.combine inv) (pair :: acc) rest

private theorem rebuild_eq {key a : Nat} (gen : Prepared g) (inv : Prepared int4096.gInv)
    (k : Prepared key) (alpha : Prepared a) {b : Nat} (beta : Prepared b)
    (acc : List Bytes) (rs : List Response) :
    rebuild gen inv k alpha beta acc rs = acc.reverse ++ int4096.branchCommits key a b rs := by
  induction rs generalizing b acc with
  | nil => simp [rebuild, Suite.branchCommits]
  | cons s rest ih =>
    cases rest with
    | nil =>
      rw [rebuild, evaluate_eq, evaluate_eq, List.reverse_cons, Suite.branchCommits,
        Suite.branchCommits]
      rfl
    | cons t ts =>
      rw [rebuild, ih, evaluate_eq, evaluate_eq, List.reverse_cons, List.append_assoc,
        List.singleton_append, Suite.branchCommits]
      rfl

/-- Check the original guards before using public exponents. The unmodified
    challenge sees the original ciphertext and the original commitment order. -/
def check (challenge : Suite.RangeChallenge Nat) (key : Nat) (k : Prepared key) (ct : Cipher)
    (alpha : Prepared ct.a) (beta : Prepared ct.b) (limit : Nat) (rs : List Response) : Bool :=
  limit < q && rs.length == limit + 1 && rs.all int4096.validResponse &&
    (rs.map (·.c)).sum % q ==
      challenge key ct limit (rebuild (generator ()) (inverseTable ()) k alpha beta [] rs)

theorem check_eq (challenge : Suite.RangeChallenge Nat) (key : Nat) (k : Prepared key) (ct : Cipher)
    (alpha : Prepared ct.a) (beta : Prepared ct.b) (limit : Nat) (rs : List Response) :
    check challenge key k ct alpha beta limit rs = PublicLimit.check challenge key ct limit rs := by
  unfold check
  rw [rebuild_eq, List.reverse_nil, List.nil_append]
  rfl

end SafeVote.Format2.CombLimit

import SafeVote.Shared.Check
import SafeVote.Shared.Aggregate

/-! Uniqueness of a published aggregate for a fixed common quorum of guardian replies. -/
namespace SafeVote.Shared
open Profile.Interpolation

variable {q : Nat} [NeZero q]

/-- Two polynomials matched against different respondent lists have the same
    constant when their authenticated observations agree at enough common points. -/
theorem Matches.constant_unique {p p' : Contest} {a b : Poly q} {k : Nat}
    {f g : Nat → Fin q} (left : Matches p a k f) (right : Matches p' b k g)
    {is : List Nat} {d : Nat → Nat → Fin q}
    (distinct : is.Nodup) (separated : Separated (Fin.ofNat q) d is)
    (quorum : k ≤ is.length) (inLeft : ∀ i ∈ is, i ∈ p.guardians)
    (inRight : ∀ i ∈ is, i ∈ p'.guardians) (same : ∀ i ∈ is, f i = g i) :
    a.c = b.c := by
  let w := fun i => weight (Fin.ofNat q) d i is
  have reconstruct (poly : Poly q) (degree : poly.tail.length < k) :
      total (fun i => w i * poly.eval i) is = poly.c :=
    interpolation (Fin.ofNat q) d distinct separated poly.c poly.tail
      (Nat.lt_of_lt_of_le degree quorum)
  calc
    a.c = total (fun i => w i * a.eval i) is := (reconstruct a left.1).symm
    _ = total (fun i => w i * b.eval i) is := by
      apply total_congr
      intro i hi
      rw [left.2 i (inLeft i hi), right.2 i (inRight i hi), same i hi]
    _ = b.c := reconstruct b right.1

/-- For a fixed counted ballot list and marks, changing the publication or
    the other respondents cannot alter an accepted sum. The common guardians'
    identities, separation and unchanged replies are explicit premises. -/
theorem accepted_totals_unique {p p' : Contest} {r r' : Publication q}
    (left : check p r = true) (right : check p' r' = true)
    (threshold : p.k = p'.k) (_sameBallots : p.ballots = p'.ballots)
    (marks : p.marks = p'.marks)
    (honest : ∃ (is : List Nat) (d : Nat → Nat → Fin q),
      is.Nodup ∧ Separated (Fin.ofNat q) d is ∧ p.k ≤ is.length ∧
      (∀ i ∈ is, i ∈ p.guardians) ∧ (∀ i ∈ is, i ∈ p'.guardians) ∧
      ∀ i ∈ is, ∀ j ∈ p.marks, (r.reply i).sum j = (r'.reply i).sum j) :
    ∀ j ∈ p.marks, (r.sum j).c = (r'.sum j).c := by
  have first := of_decide_eq_true left
  have second := of_decide_eq_true right
  obtain ⟨is, d, distinct, separated, quorum, inLeft, inRight, same⟩ := honest
  intro j hj
  have rightSum := second.2.2 j (marks ▸ hj)
  rw [← threshold] at rightSum
  exact (first.2.2 j hj).constant_unique rightSum distinct separated quorum inLeft inRight
    (fun i hi => same i hi j hj)

end SafeVote.Shared

import SafeVote.Profile.Interpolation

/-! Reconstruction for additive masked shares at an honest quorum of guardians. -/

namespace SafeVote.Shared

open Lean.Grind
open Profile.Interpolation

variable {F : Type} [CommRing F]

/-- Sum the same weighted cells first by guardian or first by ballot.
    Both traversals preserve every occurrence in the supplied index lists. -/
theorem total_swap (f : Nat → Nat → F) (outer inner : List Nat) :
    total (fun i => total (fun j => f i j) inner) outer =
      total (fun j => total (fun i => f i j) outer) inner := by
  induction outer with
  | nil =>
    simp only [total]
    induction inner with
    | nil => rfl
    | cons _ _ ih => simp only [total]; grind
  | cons i rest ih => simp only [total, total_add, ih]

/-- If a quorum checked each masked share and its sum against the public tally polynomial,
    the published constant is the sum of the unmasked constants on the public counted list.
    The statement is an equality in the coefficient ring. -/
theorem aggregate_sound {k : Nat} {ids is : List Nat} {x : Nat → F} {d : Nat → Nat → F}
    {s : Nat → Nat → F} {c m : Nat → F} {cs ms : Nat → List F} {t : F} {ts : List F}
    (distinct : is.Nodup) (separated : Separated x d is) (quorum : k ≤ is.length)
    (degree : ∀ b ∈ ids, (cs b).length < k ∧ (ms b).length < k)
    (bound : ∀ b ∈ ids, ∀ i ∈ is, value (c b :: cs b) (x i) = s b i + value (m b :: ms b) (x i))
    (tallyDegree : ts.length < k)
    (tally : ∀ i ∈ is, value (t :: ts) (x i) = total (fun b => s b i) ids) :
    t = total (fun b => c b - m b) ids := by
  let w := fun i => weight x d i is
  have reconstruct (a : F) (as : List F) (small : as.length < k) :
      total (fun i => w i * value (a :: as) (x i)) is = a :=
    interpolation x d distinct separated a as (Nat.lt_of_lt_of_le small quorum)
  have one (b : Nat) (counted : b ∈ ids) : total (fun i => w i * s b i) is = c b - m b := by
    have add : total (fun i => w i * value (c b :: cs b) (x i)) is =
        total (fun i => w i * s b i) is + total (fun i => w i * value (m b :: ms b) (x i)) is := by
      rw [← total_add]
      apply total_congr
      intro i hi
      rw [bound b counted i hi]
      grind
    rw [reconstruct _ _ (degree b counted).1, reconstruct _ _ (degree b counted).2] at add
    grind
  calc
    t = total (fun i => w i * value (t :: ts) (x i)) is := (reconstruct t ts tallyDegree).symm
    _ = total (fun i => total (fun b => w i * s b i) ids) is := by
      apply total_congr
      intro i hi
      rw [tally i hi, total_mul]
    _ = total (fun b => total (fun i => w i * s b i) is) ids := total_swap _ is ids
    _ = _ := total_congr one

end SafeVote.Shared

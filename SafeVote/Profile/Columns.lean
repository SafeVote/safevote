import SafeVote.Profile.Group

/-! Ciphertext products and column proofs shared by all tally readers. -/
namespace SafeVote.Profile

/-- Ciphertext multiplication commutes. This holds for any modulus. -/
theorem Cipher.times_comm (x y : Cipher) : x.times y = y.times x := by
  simp only [Cipher.times, mul_comm x.a, mul_comm x.b]

/-- Ciphertext multiplication is associative. This holds for any modulus. -/
theorem Cipher.times_assoc (x y z : Cipher) : (x.times y).times z = x.times (y.times z) := by
  simp only [Cipher.times, mul_assoc]

end SafeVote.Profile

namespace SafeVote.Profile.Columns

def product (xs : List Cipher) := xs.foldl Cipher.times ⟨1,1⟩

/-- Column-by-column product of vote vectors, starting from the identity. -/
def combine (width : Nat) (ballots : List (List Cipher)) : List Cipher :=
  ballots.foldl (List.zipWith Cipher.times) (List.replicate width ⟨1, 1⟩)

private theorem zipWith_right_comm (acc x y : List Cipher) :
    List.zipWith Cipher.times (List.zipWith Cipher.times acc x) y =
      List.zipWith Cipher.times (List.zipWith Cipher.times acc y) x := by
  induction acc generalizing x y with
  | nil => simp
  | cons a acc ih =>
    cases x with
    | nil => cases y <;> simp
    | cons b x =>
      cases y with
      | nil => simp
      | cons c y =>
        simp only [List.zipWith_cons_cons, List.cons.injEq]
        exact ⟨by rw [Cipher.times_assoc, Cipher.times_comm b c, ← Cipher.times_assoc], ih x y⟩

/-- The product does not depend on the order of the ballots. -/
theorem combine_perm {width : Nat} {xs ys : List (List Cipher)} (h : xs.Perm ys) :
    combine width xs = combine width ys :=
  h.foldl_eq' (fun x _ y _ acc => zipWith_right_comm acc x y) _

private theorem foldl_column {j : Nat} (vs : List (List Cipher)) (acc : List Cipher) (c : Cipher)
    (hacc : acc[j]? = some c) (hlen : ∀ v ∈ vs, j < v.length) :
    (vs.foldl (List.zipWith Cipher.times) acc)[j]? =
      some ((vs.filterMap (·[j]?)).foldl Cipher.times c) := by
  induction vs generalizing acc c with
  | nil => simpa using hacc
  | cons v vs ih =>
    have hv : j < v.length := hlen v (List.mem_cons_self ..)
    have hvj : v[j]? = some v[j] := List.getElem?_eq_getElem hv
    rw [List.foldl_cons, List.filterMap_cons_some (f := (·[j]?)) hvj, List.foldl_cons]
    apply ih
    · simp [List.getElem?_zipWith, hacc, hvj]
    · exact fun v' hv' => hlen v' (List.mem_cons_of_mem _ hv')

/-- Column `j` of the combined vector is the product of column `j` of every
    ballot, when every ballot has the full width. -/
theorem combine_column {width j : Nat} {vs : List (List Cipher)} (hj : j < width)
    (hlen : ∀ v ∈ vs, v.length = width) :
    (combine width vs)[j]? = some (product (vs.filterMap (·[j]?))) :=
  foldl_column vs _ _ (by simp [hj]) (fun v hv => hlen v hv ▸ hj)

theorem combine_length {width : Nat} {vs : List (List Cipher)}
    (hlen : ∀ v ∈ vs, v.length = width) : (combine width vs).length = width := by
  unfold combine
  suffices h : ∀ acc : List Cipher, acc.length = width →
      (vs.foldl (List.zipWith Cipher.times) acc).length = width from h _ (by simp)
  induction vs with
  | nil => exact fun acc h => h
  | cons v vs ih =>
    intro acc hacc
    rw [List.foldl_cons]
    apply ih (fun v' hv' => hlen v' (List.mem_cons_of_mem _ hv'))
    rw [List.length_zipWith, hacc, hlen v (List.mem_cons_self ..), Nat.min_self]

end SafeVote.Profile.Columns

import SafeVote.Format2.ShuffleExtraction

/-! Extract the representations tested by t1, t2, t3 and each chain link in
the integer shuffle verifier. A fork fixes the public inputs, batch and
commitments, and changes the final challenge. Each row's permuted response
pair supplies the same coefficient in t3, its chain link and each t4 column. -/
namespace SafeVote.Format2.ShuffleRepresentation
open Profile Cbor ShuffleCommitments ShuffleExtraction

structure Fork where
  first : Nat
  second : Nat
  first_lt : first < q
  second_lt : second < q
  distinct : first ≠ second

/-- Construct the challenge fork from the same scalar validity evidence that
    proof decoding returns. The alternative response need not hash to its own
    challenge in the fixed real-world oracle. -/
def Fork.ofBodies {n w : Nat} {a b : ShuffleProof.Body}
    (ha : ShuffleProof.Valid n w a) (hb : ShuffleProof.Valid n w b)
    (different : num a.challenge ≠ num b.challenge) : Fork :=
  ⟨num a.challenge, num b.challenge, (ha.scalars [a.challenge,a.sum,a.product,a.weighted] (by simp) _ (by simp)).2,
    (hb.scalars [b.challenge,b.sum,b.product,b.weighted] (by simp) _ (by simp)).2, different⟩

def Fork.inverse (ch : Fork) :=
  Nat.powMod ((ch.second + q - ch.first) % q) (q - 2) q

/-- Two canonical responses, independent of the base on which they act. -/
structure Answers where
  first : Nat
  second : Nat
  first_lt : first < q
  second_lt : second < q

def Answers.atBase (a : Answers) (b : Nat) (valid : member b = true) : Coordinate :=
  ⟨b, a.first, a.second, valid, a.first_lt, a.second_lt⟩

def Answers.extract (a : Answers) (ch : Fork) := coefficient ch.inverse a.first a.second

private theorem fold_member (xs : List Nat) (acc : Nat) (ok : member acc = true)
    (valid : ∀ x ∈ xs, member x = true) : member (xs.foldl mul acc) = true := by
  induction xs generalizing acc with
  | nil => exact ok
  | cons x xs ih =>
    exact ih _ (member_mul ok (valid x (by simp)))
      (fun y hy => valid y (by simp [hy]))

private theorem weighted_member (xs weights : List Nat) (valid : ∀ x ∈ xs, member x = true) :
    member (weightedProduct xs weights) = true := by
  have fold (entries : List (Nat × Nat)) (acc : Nat) (start : member acc = true)
      (ok : ∀ t ∈ entries, member t.1 = true) :
      member (entries.foldl (fun a t => mul a (power t.1 t.2)) acc) = true := by
    induction entries generalizing acc with
    | nil => exact start
    | cons x tail ih =>
      exact ih _ (member_mul start (member_power (ok x (by simp)) x.2))
        (fun y hy => ok y (by simp [hy]))
  exact fold _ _ int4096_laws.member_one (fun t ht => valid t.1 (List.of_mem_zip ht).1)

private theorem blinding_fork (ch : Fork) (a : Answers) (Y : Nat) (valid : member Y = true)
    (same : blindingElement Y ch.first a.first = blindingElement Y ch.second a.second) :
    Y = power g (a.extract ch) := by
  change Value.bytes (point (mul (power Y ch.first) (power g a.first))) =
    Value.bytes (point (mul (power Y ch.second) (power g a.second))) at same
  have eq := point_injective (mul_lt _ _) (mul_lt _ _) (Value.bytes.inj same)
  let base := a.atBase g g_member
  have fit : ∀ f, product f [base] = power base.base (f base) := by
    intro f
    exact mul_one (power_lt _ _)
  have fork := extract_representation [base] valid ch.first_lt ch.second_lt ch.distinct (by
    rw [fit, fit, mul_comm _ (power Y ch.first), mul_comm _ (power Y ch.second)]; exact eq)
  exact fork.trans (fit _)

/-- The t1 fork opens the quotient of the commitment product by the
    generator product with the extracted sum blinding. -/
theorem sum_fork (ch : Fork) (a : Answers) (cs hs : List Nat)
    (validC : ∀ c ∈ cs, member c = true) (validH : ∀ h ∈ hs, member h = true)
    (same : blindingElement (sumStatement cs hs) ch.first a.first =
      blindingElement (sumStatement cs hs) ch.second a.second) :
    sumStatement cs hs = power g (a.extract ch) :=
  blinding_fork ch a _ (member_mul (fold_member cs 1 int4096_laws.member_one validC)
    (member_power (fold_member hs 1 int4096_laws.member_one validH) _)) same

/-- The t2 fork opens the end of the chain divided by the initial base to
    the batch-product exponent. -/
theorem end_fork (ch : Fork) (a : Answers) {last initial : Nat} (total : Nat)
    (validLast : member last = true) (validInitial : member initial = true)
    (same : blindingElement (endStatement last initial total) ch.first a.first =
      blindingElement (endStatement last initial total) ch.second a.second) :
    endStatement last initial total = power g (a.extract ch) :=
  blinding_fork ch a _ (member_mul validLast (member_power validInitial _)) same

private theorem weighted_coordinates (rows : List Coordinate) (f : Coordinate → Nat) :
    weightedProduct (rows.map Coordinate.base) (rows.map f) = product f rows := by
  have fold (xs : List Coordinate) (acc : Nat) (small : acc < p) :
      (((xs.map Coordinate.base).zip (xs.map f)).foldl
        (fun a t => mul a (power t.1 t.2)) acc) = mul acc (product f xs) := by
    induction xs generalizing acc with
    | nil => exact (mul_one small).symm
    | cons x xs ih =>
      simp only [List.map_cons, List.zip_cons_cons, List.foldl_cons, product]
      rw [ih _ (mul_lt _ _), mul_assoc]
  rw [weightedProduct, fold rows 1 one_lt_p]
  cases rows with
  | nil => exact mul_one one_lt_p
  | cons _ _ => exact one_mul (mul_lt _ _)

/-- From the actual encoded t3: the weighted permutation commitments open
    on g and the derived row generators with the same row coefficients used
    by the column extractor. -/
theorem weighted_fork (ch : Fork) (a : Answers) (cs batch : List Nat) (rows : List Coordinate)
    (validC : ∀ c ∈ cs, member c = true) (count : cs.length = batch.length)
    (size : rows.length = cs.length)
    (same : weightedElement cs batch (rows.map Coordinate.base) (rows.map Coordinate.first)
        ch.first a.first =
      weightedElement cs batch (rows.map Coordinate.base) (rows.map Coordinate.second)
        ch.second a.second) :
    (cs.zip batch).length = rows.length ∧
    weightedProduct cs batch = mul (power g (a.extract ch))
      (product (fun x => coefficient ch.inverse x.first x.second) rows) := by
  refine ⟨by simp [List.length_zip, ← count, size], ?_⟩
  let Y := weightedProduct cs batch
  change Value.bytes (point (mul (mul (power Y ch.first) (power g a.first))
      (weightedProduct (rows.map Coordinate.base) (rows.map Coordinate.first)))) =
    Value.bytes (point (mul (mul (power Y ch.second) (power g a.second))
      (weightedProduct (rows.map Coordinate.base) (rows.map Coordinate.second)))) at same
  have eq := point_injective (mul_lt _ _) (mul_lt _ _) (Value.bytes.inj same)
  rw [weighted_coordinates, weighted_coordinates, mul_assoc, mul_assoc,
    mul_comm (power Y ch.first) _, mul_comm (power Y ch.second) _] at eq
  exact extract_representation (a.atBase g g_member :: rows)
    (weighted_member cs batch validC) ch.first_lt ch.second_lt ch.distinct eq

/-- The two extracted scalars open the chain link. Its exponent on the
    predecessor uses exactly this row's pair of permuted responses. -/
theorem link_fork (ch : Fork) (permuted link : Answers) {here previous : Nat}
    (validHere : member here = true) (validPrevious : member previous = true)
    (same : linkElement here previous ch.first permuted.first link.first =
      linkElement here previous ch.second permuted.second link.second) :
    here = mul (power g (link.extract ch)) (power previous (permuted.extract ch)) := by
  change Value.bytes (point (mul (mul (power here ch.first) (power previous permuted.first))
      (power g link.first))) =
    Value.bytes (point (mul (mul (power here ch.second) (power previous permuted.second))
      (power g link.second))) at same
  have eq := point_injective (mul_lt _ _) (mul_lt _ _) (Value.bytes.inj same)
  rw [mul_assoc, mul_assoc, mul_comm (power here ch.first) _,
    mul_comm (power here ch.second) _] at eq
  let a := permuted.atBase previous validPrevious
  let b := link.atBase g g_member
  have fit (f : Coordinate → Nat) : product f [a,b] =
      mul (power previous (f a)) (power g (f b)) := by
    simp only [product, a, b, Answers.atBase, mul_one (power_lt _ _)]
  have fork := extract_representation [a,b] validHere ch.first_lt ch.second_lt ch.distinct (by
    rw [fit,fit]; exact eq)
  exact fork.trans ((fit _).trans (mul_comm _ _))

end SafeVote.Format2.ShuffleRepresentation

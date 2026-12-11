import SafeVote.Format2.ShuffleCommitments
import SafeVote.Profile.Int4096
import SafeVote.Profile.Suite.Proofs

/-! # Extracting a representation from one fork of the integer shuffle

For a fixed batch challenge the reconstructed commitments in the TW argument
have the form `Y^e × ∏ base_i^response_i`. Two responses to distinct final
challenges with the same commitment recover an explicit representation of
`Y` on those bases. Applying the result to both ciphertext components with
the same response scalars yields the same extracted coefficients. -/
namespace SafeVote.Format2.ShuffleExtraction
open Profile

/-- One base and the canonical scalar responses from the two forks. -/
structure Coordinate where
  base : Nat
  first : Nat
  second : Nat
  member : Profile.member base = true
  first_lt : first < q
  second_lt : second < q

def product (exponent : Coordinate → Nat) : List Coordinate → Nat
  | [] => 1
  | x :: xs => mul (power x.base (exponent x)) (product exponent xs)

private theorem product_lt (f : Coordinate → Nat) (xs : List Coordinate) :
    product f xs < p := by
  cases xs with
  | nil => exact one_lt_p
  | cons _ _ => exact mul_lt _ _

private theorem product_add (f t : Coordinate → Nat) (xs : List Coordinate) :
    mul (product f xs) (product t xs) = product (fun x => f x + t x) xs := by
  induction xs with
  | nil => exact mul_one one_lt_p
  | cons x xs ih => simp only [product, mul_mul_mul_comm (power x.base (f x))
      (product f xs) (power x.base (t x)) (product t xs), power_add, ih]

private theorem product_order (xs : List Coordinate) :
    product (fun x => x.second + (q - x.second)) xs = 1 := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    have hx := x.second_lt
    rw [product, show x.second + (q - x.second) = q by omega,
      (member_iff.mp x.member).2.2, ih, mul_one one_lt_p]

/-- The field coefficient recovered for a response pair, reduced to [0,q). -/
def coefficient (inverse first second : Nat) : Nat :=
  ((first + (q - second)) * inverse) % q

private theorem product_coefficients (xs : List Coordinate) (d : Nat) :
    power (product (fun x => x.first + (q - x.second)) xs) d =
      product (fun x => coefficient d x.first x.second) xs := by
  induction xs with
  | nil => exact one_power d
  | cons x xs ih =>
    rw [product, mul_power, power_power, ih, product, coefficient,
      power_order (member_iff.mp x.member).2.2 ((x.first + (q - x.second)) * d)]

/-- A fork supplies the same group commitment, the same bases and bounded
    responses to two distinct challenges below q. Each coefficient is the
    response difference divided by the challenge difference in the exponent
    field. No generator logarithms or openings are hypotheses. -/
theorem extract_representation (xs : List Coordinate) {Y e e' : Nat}
    (valid : member Y = true) (left : e < q) (right : e' < q) (different : e ≠ e')
    (same : mul (product Coordinate.first xs) (power Y e) =
      mul (product Coordinate.second xs) (power Y e')) :
    let d := Nat.powMod ((e' + q - e) % q) (q - 2) q
    Y = product (fun x => coefficient d x.first x.second) xs := by
  intro d
  have inverse : (e' + q - e) % q * d % q = 1 :=
    int4096_laws.challenge_inverse (s := ⟨e, 0⟩) (s' := ⟨e', 0⟩)
      (Suite.validResponse_iff.mpr ⟨left, q_pos⟩)
      (Suite.validResponse_iff.mpr ⟨right, q_pos⟩) different
  let complement (x : Coordinate) := q - x.second
  have shift := congrArg (fun z => mul z (mul (product complement xs) (power Y (q-e)))) same
  rw [mul_mul_mul_comm, mul_mul_mul_comm (product Coordinate.second xs) (power Y e'),
    product_add, product_add, power_add, power_add, show e + (q - e) = q by omega,
    (member_iff.mp valid).2.2, mul_one (product_lt _ xs),
    show product (fun x => x.second + complement x) xs = 1 from product_order xs,
    one_mul (power_lt _ _)] at shift
  calc
    Y = power Y (((e' + q - e) % q) * d) := (power_unit (member_iff.mp valid).2.2
      (member_iff.mp valid).2.1 inverse).symm
    _ = power (power Y (e' + (q-e))) d := by
      rw [← power_power, ← power_order (member_iff.mp valid).2.2 (e' + q - e),
        show e' + q - e = e' + (q-e) by omega]
    _ = _ := by rw [← shift]; exact product_coefficients xs d

/-- Either ElGamal component of a ciphertext. Both use the same fork challenges
    and the same row-response scalars. -/
inductive Side | first | second

def Side.get (s : Side) (pair : α × α) : α :=
  match s with | .first => pair.1 | .second => pair.2

private theorem addRow_at {acc : List (Nat × Nat)} {row : ShuffleCommitments.Row}
    {j : Nat} {before : Nat × Nat} {cell : Bytes × Bytes} (e : Nat)
    (ha : acc[j]? = some before) (hr : row[j]? = some cell) :
    (ShuffleCommitments.addRow acc (row,e))[j]? =
      some (mul before.1 (power (num cell.1) e), mul before.2 (power (num cell.2) e)) := by
  simp [ShuffleCommitments.addRow, List.getElem?_zipWith, ha, hr]

/-- The verifier folds a complete column of its output matrix for each fork.
    Projecting that actual fold yields the product on the same ordered bases. -/
theorem column_products_at {α : Type} (side : Side) (rows : List α)
    (row : α → ShuffleCommitments.Row) (coord : α → Coordinate) (f : Coordinate → Nat)
    {width j : Nat} (col : j < width)
    (cells : ∀ x ∈ rows, ∃ cell, (row x)[j]? = some cell ∧
      num (side.get cell) = (coord x).base) :
    ((ShuffleCommitments.columnProducts width (rows.map row)
      (rows.map fun x => f (coord x)))[j]?).map side.get =
      some (product f (rows.map coord)) := by
  have fold (ys : List α) (acc : List (Nat × Nat)) (v : Nat × Nat)
      (atIndex : acc[j]? = some v) (small : side.get v < p)
      (present : ∀ x ∈ ys, ∃ cell, (row x)[j]? = some cell ∧
        num (side.get cell) = (coord x).base) :
      ((((ys.map row).zip (ys.map fun x => f (coord x))).foldl
        ShuffleCommitments.addRow acc)[j]?).map side.get =
        some (mul (side.get v) (product f (ys.map coord))) := by
    induction ys generalizing acc v with
    | nil =>
      simp only [List.map_nil, List.zip_nil_left, List.foldl_nil, atIndex,
        Option.map_some, product]
      rw [mul_one small]
    | cons x xs ih =>
      obtain ⟨cell, pos, base⟩ := present x (by simp)
      simp only [List.map_cons, List.zip_cons_cons, List.foldl_cons, product]
      rw [ih _ _ (addRow_at _ atIndex pos) (by cases side <;> exact mul_lt _ _)
        (fun y hy => present y (by simp [hy]))]
      cases side <;> simp_all [Side.get, mul_assoc]
  rw [ShuffleCommitments.columnProducts, fold _ _ (1,1) (by simp [col]) (by cases side <;> exact one_lt_p) cells]
  cases side <;> exact congrArg some (one_mul (product_lt _ _))

/-- On either ciphertext component, two equal encoded t4 commitments with
    distinct challenges recover the column-mask coefficient and every
    permuted-row coefficient. The group element Y is the batch-weighted
    input coordinate. The verifier supplies the two folded output values. -/
theorem column_fork {α : Type} (side : Side) (rows : List α)
    (row : α → ShuffleCommitments.Row) (coord : α → Coordinate)
    {width j : Nat} (col : j < width)
    (cells : ∀ x ∈ rows, ∃ cell, (row x)[j]? = some cell ∧
      num (side.get cell) = (coord x).base)
    (mask : Coordinate) {Y e e' leftOutput rightOutput : Nat}
    (valid : member Y = true) (left : e < q) (right : e' < q) (different : e ≠ e')
    (leftAt : ((ShuffleCommitments.columnProducts width (rows.map row)
      (rows.map fun x => (coord x).first))[j]?).map side.get = some leftOutput)
    (rightAt : ((ShuffleCommitments.columnProducts width (rows.map row)
      (rows.map fun x => (coord x).second))[j]?).map side.get = some rightOutput)
    (same : ShuffleCommitments.columnElement Y e mask.base mask.first leftOutput =
      ShuffleCommitments.columnElement Y e' mask.base mask.second rightOutput) :
    let d := Nat.powMod ((e' + q - e) % q) (q - 2) q
    Y = mul (power mask.base (coefficient d mask.first mask.second))
      (product (fun x => coefficient d x.first x.second) (rows.map coord)) := by
  intro d
  have h₁ := Option.some.inj (leftAt.symm.trans
    (column_products_at side rows row coord Coordinate.first col cells))
  have h₂ := Option.some.inj (rightAt.symm.trans
    (column_products_at side rows row coord Coordinate.second col cells))
  change Cbor.Value.bytes (point (mul (mul (power Y e) (power mask.base mask.first)) leftOutput)) =
    Cbor.Value.bytes (point (mul (mul (power Y e') (power mask.base mask.second)) rightOutput)) at same
  have eq := point_injective (mul_lt _ _) (mul_lt _ _) (Cbor.Value.bytes.inj same)
  rw [h₁, h₂, mul_assoc, mul_assoc, mul_comm (power Y e) _, mul_comm (power Y e') _] at eq
  exact extract_representation (mask :: rows.map coord) valid left right different eq

end SafeVote.Format2.ShuffleExtraction

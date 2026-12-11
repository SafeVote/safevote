import SafeVote.Profile.PublicProof
import SafeVote.Format2.ElectionContext
import SafeVote.Profile.Int4096

/-! # Replay of the integer commitment matrix (§9.2)

The caller supplies guardian rows in authenticated index order, with the
threshold and count from the definition. Row signatures, proofs of knowledge
and the final statements are separate checks. This public calculation only
needs the ordered coefficient commitments, lowest degree first. -/

namespace SafeVote.Format2.CeremonyKeys
open Profile

abbrev Matrix := List (List Bytes)

/-- Multiplication down each column forms the commitments to the sum
    polynomial. Both operands have length k after the shape check. -/
def combine (acc : List Nat) (row : List Bytes) : List Nat :=
  acc.zipWith (fun a b => mul a (num b)) row

def coefficients (k : Nat) (matrix : Matrix) : List Nat :=
  matrix.foldl combine (List.replicate k 1)

/-- Horner evaluation in the exponent. Each power uses the public guardian
    index (at most 64 bits), never a growing natural-number power of it. -/
def evaluate (cs : List Nat) (i : Nat) : Nat :=
  cs.reverse.foldl (fun acc x => mul x (power acc i)) 1

private theorem eval_cons (x i : Nat) (cs : List Nat) :
    evaluate (x :: cs) i = mul x (power (evaluate cs i) i) := by
  simp [evaluate, List.foldl_reverse]

private theorem eval_lt (cs : List Nat) (i : Nat) : evaluate cs i < p := by
  cases cs with
  | nil => exact one_lt_p
  | cons x xs => rw [eval_cons]; exact mul_lt _ _

private theorem shift (cs : List Nat) (i m : Nat) :
    power (evaluate cs i) (i ^ m) = int4096.shareKeyFrom i m cs := by
  induction cs generalizing m with
  | nil => exact one_power _
  | cons x xs ih =>
    rw [eval_cons, mul_power, power_power, ← Nat.pow_succ', ih, Suite.shareKeyFrom]

theorem evaluate_eq (cs : List Nat) (i : Nat) :
    evaluate cs i = int4096.shareKey cs i := by
  have eq := shift cs i 0
  rw [Nat.pow_zero, power_one (eval_lt cs i)] at eq
  exact eq

/-- Joint key in the form of §9.2, as the product of the constants.
    Every accepted row has at least two coefficients. -/
def joint (matrix : Matrix) : Nat :=
  matrix.foldl (fun acc row => mul acc (num (row.headD .empty))) 1

private theorem combine_eval (cs : List Nat) (row : List Bytes) (i : Nat)
    (len : cs.length = row.length) :
    evaluate (combine cs row) i = mul (evaluate cs i) (evaluate (row.map num) i) := by
  induction cs generalizing row with
  | nil =>
    cases row with
    | nil => exact (mul_one one_lt_p).symm
    | cons => simp at len
  | cons x xs ih =>
    cases row with
    | nil => simp at len
    | cons y ys =>
      change evaluate (mul x (num y) :: combine xs ys) i = _
      rw [List.map_cons, eval_cons, ih ys (Nat.succ.inj len), mul_power, mul_mul_mul_comm,
        eval_cons, eval_cons]

private theorem fold_eval (cs : List Nat) (matrix : Matrix) (i : Nat)
    (len : ∀ row ∈ matrix, row.length = cs.length) :
    evaluate (matrix.foldl combine cs) i =
      matrix.foldl (fun acc row => mul acc (int4096.shareKey (row.map num) i)) (evaluate cs i) := by
  induction matrix generalizing cs with
  | nil => rfl
  | cons row rows ih =>
    obtain ⟨head, tail⟩ := List.forall_mem_cons.mp len
    rw [List.foldl_cons, List.foldl_cons, ih, combine_eval cs row i head.symm,
      evaluate_eq (row.map num)]
    intro r hr
    simp [combine, head, tail r hr]

/-- Each output equals the product of all n guardian polynomials evaluated
    at the same index, with exactly k coefficients per guardian. -/
theorem evaluate_product {k : Nat} {matrix : Matrix} (i : Nat)
    (width : ∀ row ∈ matrix, row.length = k) :
    evaluate (coefficients k matrix) i =
      matrix.foldl (fun acc row => mul acc (int4096.shareKey (row.map num) i)) 1 := by
  have ones : evaluate (List.replicate k 1) i = 1 := by
    clear width
    induction k with
    | zero => rfl
    | succ k ih => rw [List.replicate_succ, eval_cons, ih, one_power, mul_one one_lt_p]
  unfold coefficients
  rw [fold_eval, ones]
  simpa using width

private def shares (n k : Nat) (matrix : Matrix) : List Bytes :=
  let cs := coefficients k matrix
  (List.range' 1 n).map fun i => point (evaluate cs i)

private theorem read_ok {n : UInt64} {key : Bytes} {ys : List Bytes} {out : ElectionContext.Keys}
    (ok : ElectionContext.Keys.read n key ys = .ok out) :
    out.count = n ∧ out.jointBytes = key ∧ out.shareBytes = ys := by
  unfold ElectionContext.Keys.read at ok
  repeat' first | split at ok | cases ok
  exact ⟨rfl, rfl, rfl⟩

structure Derived (n k maxCells : UInt64) (matrix : Matrix) where
  keys : ElectionContext.Keys
  threshold : 2 ≤ k ∧ k ≤ n
  budget : n.toNat * k.toNat ≤ maxCells.toNat
  height : matrix.length = n.toNat
  width : ∀ row ∈ matrix, row.length = k.toNat
  valid : ∀ row ∈ matrix, ∀ b ∈ row, b.size = 512 ∧ member (num b) = true
  count : keys.count = n
  jointKey : keys.jointBytes = point (joint matrix)
  shareKeys : keys.shareBytes = shares n.toNat k.toNat matrix

/-- Stop checking a dimension at the first unrequested cell. -/
private def exactly {α} (expected : Nat) (xs : List α) : Bool :=
  (xs.take (expected + 1)).length == expected

private theorem exactly_ok {α} {expected : Nat} {xs : List α} :
    exactly expected xs = true ↔ xs.length = expected := by
  simp only [exactly, beq_iff_eq, List.length_take]
  omega

/-- The cell budget is a caller limit, independent of the definition. All
    dimension arithmetic takes place in Nat, before group operations or
    allocations based on n or k. Aggregation and n evaluations together
    require O(n k) group operations, apart from fixed-width validation. -/
def derive (n k maxCells : UInt64) (matrix : Matrix) :
    Check (Derived n k maxCells matrix) := do
  if threshold : 2 ≤ k ∧ k ≤ n then
    if budget : n.toNat * k.toNat ≤ maxCells.toNat then
      if height : exactly n.toNat matrix then
        if width : matrix.all (exactly k.toNat) then
          if valid : matrix.all (fun row => row.all (fun b => b.size == 512 && Profile.PublicProof.publicMember (num b))) then
            match ok : ElectionContext.Keys.read n (point (joint matrix))
                (shares n.toNat k.toNat matrix) with
            | .error reason => throw reason
            | .ok keys =>
              have bound := read_ok ok
              return ⟨keys, threshold, budget, exactly_ok.mp height,
                by simpa only [List.all_eq_true, exactly_ok] using width,
                by simpa [Profile.PublicProof.publicMember] using valid, bound.1, bound.2.1, bound.2.2⟩
          else throw "suite.element"
        else throw "ceremony.incomplete"
      else throw "ceremony.incomplete"
    else throw "limits.exceeded"
  else throw "definition.invalid"

/-- Replay fixes the exact encoded joint key and every ordered share
    key in the representation consumed by the election-code calculation. -/
theorem Derived.ceremony_complete {n k cap : UInt64} {matrix : Matrix}
    (d : Derived n k cap matrix) :
    d.keys.jointBytes = point (joint matrix) ∧
    d.keys.shareBytes = (List.range' 1 n.toNat).map fun i =>
      point (matrix.foldl (fun acc row => mul acc (int4096.shareKey (row.map num) i)) 1) := by
  refine ⟨d.jointKey, ?_⟩
  rw [d.shareKeys]
  apply List.map_eq_map_iff.mpr
  intro i _
  exact congrArg point (evaluate_product i d.width)

end SafeVote.Format2.CeremonyKeys

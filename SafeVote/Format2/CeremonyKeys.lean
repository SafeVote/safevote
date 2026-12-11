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

private def validRow (row : List Bytes) : Bool :=
  row.all (fun b => b.size == 512 && Profile.PublicProof.publicMember (num b))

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
          if valid : matrix.all validRow then
            match ok : ElectionContext.Keys.read n (point (joint matrix))
                (shares n.toNat k.toNat matrix) with
            | .error reason => throw reason
            | .ok keys =>
              have bound := read_ok ok
              return ⟨keys, threshold, budget, exactly_ok.mp height,
                by simpa only [List.all_eq_true, exactly_ok] using width,
                by simpa [validRow, Profile.PublicProof.publicMember] using valid, bound.1, bound.2.1, bound.2.2⟩
          else throw "suite.element"
        else throw "ceremony.incomplete"
      else throw "ceremony.incomplete"
    else throw "limits.exceeded"
  else throw "definition.invalid"

/-- Only the k column products and the product of the constants survive an
    authenticated row. A malformed shape takes precedence over a bad cell. -/
private inductive Columns where
  | products (constant : Nat) (coeffs : List Nat)
  | badShape
  | badElement

structure Accumulator (n k : UInt64) where
  private mk ::
  private seen : Nat
  private columns : Columns

namespace Accumulator

private def initial (n k : UInt64) : Accumulator n k :=
  ⟨0, .products 1 (List.replicate k.toNat 1)⟩

def start (n k cap : UInt64) : Check (Accumulator n k) :=
  if 2 ≤ k ∧ k ≤ n then
    if n.toNat * k.toNat ≤ cap.toNat then .ok (initial n k)
    else .error "limits.exceeded"
  else .error "definition.invalid"

private def add (s : Accumulator n k) (row : List Bytes) (width : Bool)
    (valid : Unit → Bool) : Accumulator n k :=
  let next := if s.seen < n.toNat && width then
    match s.columns with
    | .products constant cs =>
      if valid () then Columns.products (mul constant (num (row.headD .empty))) (combine cs row)
      else .badElement
    | prior => prior
  else .badShape
  ⟨s.seen + 1, next⟩

def push (s : Accumulator n k) (row : List Bytes) : Accumulator n k :=
  add s row (exactly k.toNat row) (fun _ => validRow row)

/-- The commitment verifier supplies both erased proofs; the public group
    membership test need only run once on its normal path. -/
def pushChecked (s : Accumulator n k) (row : List Bytes) (_width : row.length = k.toNat)
    (_valid : ∀ b ∈ row, b.size = 512 ∧ member (num b) = true) : Accumulator n k :=
  add s row true (fun _ => true)

theorem pushChecked_eq {s : Accumulator n k} {row : List Bytes} (width : row.length = k.toNat)
    (valid : ∀ b ∈ row, b.size = 512 ∧ member (num b) = true) :
    s.pushChecked row width valid = s.push row := by
  have checked : validRow row = true := by
    simpa only [validRow, List.all_eq_true, Bool.and_eq_true, beq_iff_eq,
      Profile.PublicProof.publicMember] using valid
  simp only [pushChecked, push, exactly_ok.mpr width, checked]

def finish (s : Accumulator n k) : Check ElectionContext.Keys :=
  if s.seen = n.toNat then
    match s.columns with
    | .badShape => .error "ceremony.incomplete"
    | .badElement => .error "suite.element"
    | .products constant cs =>
      ElectionContext.Keys.read n (point constant) ((List.range' 1 n.toNat).map fun i => point (evaluate cs i))
  else .error "ceremony.incomplete"

/-- Whole-matrix specification for a prefix, used only in the equivalence proof. -/
private def prefixSpec (n k : UInt64) (rows : Matrix) : Accumulator n k :=
  ⟨rows.length,
    if rows.length ≤ n.toNat ∧ rows.all (exactly k.toNat) = true then
      if rows.all validRow then .products (joint rows) (coefficients k.toNat rows)
      else .badElement
    else .badShape⟩

private theorem prefix_push (n k : UInt64) (rows : Matrix) (r : List Bytes) :
    (prefixSpec n k rows).push r = prefixSpec n k (rows ++ [r]) := by
  by_cases room : rows.length < n.toNat
  · have small : rows.length ≤ n.toNat := Nat.le_of_lt room
    have more : rows.length + 1 ≤ n.toNat := room
    cases ws : rows.all (exactly k.toNat) <;> cases w : exactly k.toNat r <;>
      cases gs : rows.all validRow <;> cases g : validRow r <;>
      simp [prefixSpec, push, add, room, small, more, List.all_append, ws, w, gs, g, joint, coefficients]
  · have tooMany : ¬ rows.length + 1 ≤ n.toNat := room
    simp [prefixSpec, push, add, room, tooMany]

private theorem fold_prefix (n k : UInt64) (rows earlier : Matrix) :
    rows.foldl push (prefixSpec n k earlier) = prefixSpec n k (earlier ++ rows) := by
  induction rows generalizing earlier with
  | nil => simp
  | cons r rest ih => rw [List.foldl_cons, prefix_push, ih]; simp

/-- Exact keys and all refusal codes coincide, including a bad cell before
    a later bad width or missing row. No encoded matrix is retained. -/
theorem finish_eq_derive (n k cap : UInt64) (rows : Matrix) :
    (do let s ← start n k cap; (rows.foldl push s).finish) =
      (derive n k cap rows).map (·.keys) := by
  by_cases threshold : 2 ≤ k ∧ k ≤ n
  · by_cases budget : n.toNat * k.toNat ≤ cap.toNat
    · have zero : initial n k = prefixSpec n k [] := by simp [initial, prefixSpec, joint, coefficients]
      simp only [start, threshold, budget, ite_true]
      change (rows.foldl push (initial n k)).finish = _
      rw [zero, fold_prefix, List.nil_append]
      by_cases h : rows.length = n.toNat
      · have sz := exactly_ok.mpr h
        unfold derive
        simp only [threshold, budget, sz, ↓reduceDIte]
        by_cases w : rows.all (exactly k.toNat) = true
        · by_cases g : rows.all validRow = true
          · simp only [finish, prefixSpec, h, Nat.le_refl, w, g, and_self, ↓reduceIte, ↓reduceDIte]
            split <;> assumption
          · simp only [finish, prefixSpec, h, Nat.le_refl, w, g, and_self, ↓reduceIte, ↓reduceDIte]
            rfl
        · simp only [finish, prefixSpec, h, Nat.le_refl, w, ↓reduceIte]
          rfl
      · have nope : exactly n.toNat rows = false := by
          cases e : exactly n.toNat rows <;> first | rfl | exact (h (exactly_ok.mp e)).elim
        simp only [derive, threshold, budget, nope, Bool.false_eq_true, ↓reduceDIte,
          finish, prefixSpec, h, ite_false]
        rfl
    · simp only [start, derive, threshold, budget, dite_false, ite_false]
      rfl
  · simp only [start, derive, threshold, dite_false, ite_false]
    rfl

end Accumulator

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

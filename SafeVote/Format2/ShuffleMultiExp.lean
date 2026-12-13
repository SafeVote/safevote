import SafeVote.Profile.Group

/-! Windowed bucket multiplication for public integer shuffle weights.
    In each radix-32 window combine bases with the same nonzero digit. A
    downward scan of 31 buckets recovers every digit's power by multiplication.
    The bucket index is public. This routine is unsuitable for secret scalars. -/
namespace SafeVote.Format2.ShuffleMultiExp
open Profile

private abbrev Term := Nat × Nat

private def spec (digit : Nat → Nat) : List Term → Nat
  | [] => 1
  | (x,e) :: rest => mul (power x (digit e)) (spec digit rest)

private theorem spec_lt (digit : Nat → Nat) (xs : List Term) : spec digit xs < p := by
  cases xs with
  | nil => exact one_lt_p
  | cons t _ => exact mul_lt ..

private local instance : Std.Associative mul := ⟨mul_assoc⟩
private local instance : Std.Commutative mul := ⟨mul_comm⟩

private theorem accumulator (xs : List Term) (a : Nat) (ha : a < p) :
    xs.foldl (fun v t => mul v (power t.1 t.2)) a = mul a (spec id xs) := by
  induction xs generalizing a with
  | nil => exact (mul_one ha).symm
  | cons t ts ih => exact (ih _ (mul_lt ..)).trans (mul_assoc ..)

/-- Total product and product weighted by the 1-based bucket index. -/
private def collapse : List Nat → Nat × Nat
  | [] => (1,1)
  | x :: xs =>
    let (above,weighted) := collapse xs
    let all := mul x above
    (all,mul all weighted)

private theorem power_one_mul (x y : Nat) : mul (power x 1) y = mul x y := by
  simp [power, Nat.powMod_def, mul]

private theorem collapse_update (bs : List Nat) (i x : Nat) (hi : i < bs.length) :
    let updated := collapse (bs.modify i (mul x))
    let prior := collapse bs
    updated.1 = mul x prior.1 ∧ updated.2 = mul (power x (i+1)) prior.2 := by
  induction bs generalizing i with
  | nil => simp at hi
  | cons b bs ih =>
    cases i with
    | zero =>
      simp [collapse, List.modify, power_one_mul, mul_assoc]
    | succ i =>
      obtain ⟨sum, weighted⟩ := ih i (by simpa using hi)
      simp only [List.modify_succ_cons, collapse, sum, weighted]
      constructor
      · ac_rfl
      · rw [← power_succ x (i+1)]
        ac_rfl

private def bucket (bs : Array Nat) (t : Term) : Array Nat :=
  let digit := t.2 % 32
  if digit = 0 then bs else bs.modify (digit - 1) (mul t.1)

private theorem bucket_size (bs : Array Nat) (t : Term) : (bucket bs t).size = bs.size := by
  simp only [bucket]
  split <;> simp

private theorem bucket_update (bs : Array Nat) (t : Term) (size : bs.size = 31) :
    (collapse (bucket bs t).toList).2 = mul (power t.1 (t.2 % 32)) (collapse bs.toList).2 := by
  dsimp only [bucket]
  split
  · rename_i zero
    rw [zero, power_zero]
    cases bs.toList with
    | nil => exact (one_mul one_lt_p).symm
    | cons x xs => exact (one_mul (mul_lt ..)).symm
  · rename_i nz
    rw [Array.toList_modify]
    have bound : t.2 % 32 - 1 < bs.toList.length := by simp [size]; omega
    have off : t.2 % 32 - 1 + 1 = t.2 % 32 := by omega
    simpa only [off] using (collapse_update _ _ t.1 bound).2

private def window (terms : List Term) : Nat :=
  (collapse (terms.foldl bucket (Array.replicate 31 1)).toList).2

private theorem window_eq (xs : List Term) : window xs = spec (· % 32) xs := by
  have fold (ts : List Term) (bs : Array Nat) (size : bs.size = 31) :
      (collapse (ts.foldl bucket bs).toList).2 =
        mul (spec (· % 32) ts) (collapse bs.toList).2 := by
    induction ts generalizing bs with
    | nil =>
      simp only [List.foldl_nil, spec]
      cases bs.toList with
      | nil => exact (one_mul one_lt_p).symm
      | cons b tail => exact (one_mul (mul_lt ..)).symm
    | cons t ts ih =>
      rw [List.foldl_cons, ih _ ((bucket_size ..).trans size), bucket_update _ _ size]
      simp only [spec]
      ac_rfl
  rw [window,fold _ _ (by simp)]
  have ones (n : Nat) : collapse (List.replicate n 1) = (1,1) := by
    induction n with
    | zero => rfl
    | succ n ih => simp [List.replicate_succ, collapse, ih, one_mul one_lt_p]
  simp only [Array.toList_replicate, ones, mul_one (spec_lt ..)]

private def upper (t : Term) : Term := (t.1, t.2 / 32)

private theorem split_window (xs : List Term) :
    mul (power (spec id (xs.map upper)) 32) (spec (· % 32) xs) = spec id xs := by
  induction xs with
  | nil => simp [spec, one_power, one_mul one_lt_p]
  | cons t xs ih =>
    simp only [List.map_cons, spec, upper, id_eq, mul_power, power_power]
    rw [mul_mul_mul_comm, ih, power_add, Nat.mul_comm (t.2 / 32), Nat.div_add_mod]

/-- 52 radix-32 windows cover the registered 256-bit public scalars. The
    final fold also gives the defined result for scalars beyond that width. -/
private def windows : Nat → List Term → Nat
  | 0, xs => xs.foldl (fun v t => mul v (power t.1 t.2)) 1
  | n+1, xs =>
    let digit := window xs
    let high := windows n (xs.map upper)
    mul (power high 32) digit

private theorem windows_eq (n : Nat) (xs : List Term) : windows n xs = spec id xs := by
  induction n generalizing xs with
  | zero => exact (accumulator _ _ one_lt_p).trans (one_mul (spec_lt ..))
  | succ n ih => rw [windows,ih,window_eq,split_window]

/-- The verifier pairs bases with exponents in order, stopping at the shorter list. -/
def product (bases exponents : List Nat) : Nat := windows 52 (bases.zip exponents)

theorem product_eq (bases exponents : List Nat) :
    product bases exponents =
      (bases.zip exponents).foldl (fun acc t => mul acc (power t.1 t.2)) 1 := by
  rw [product, windows_eq, accumulator _ _ one_lt_p, one_mul (spec_lt ..)]

end SafeVote.Format2.ShuffleMultiExp

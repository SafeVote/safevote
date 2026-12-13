import SafeVote.Format2.OpenDecrypt

/-! Modular products over the same ordered cells, grouped into lists or
related by an indexed correspondence. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenColumnProduct

theorem product_append {α : Type} (g : α → Nat) (left right : List α) :
    product g (left ++ right) = mul (product g left) (product g right) := by
  induction left with
  | nil =>
    change product g right = mul 1 (product g right)
    apply (one_mul _).symm
    cases right with
    | nil => exact one_lt_p
    | cons => exact mul_lt _ _
  | cons x xs ih =>
    change mul (g x) (product g (xs ++ right)) = mul (mul (g x) (product g xs)) (product g right)
    rw [ih, mul_assoc]

theorem product_flatMap {α β : Type} (xs : List α) (f : α → List β) (g : β → Nat) :
    product g (xs.flatMap f) = product (fun a => product g (f a)) xs := by
  -- Modular multiplication reduces every nonempty product, even for unreduced factors.
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    change product g (f x ++ xs.flatMap f) = mul (product g (f x)) (product _ xs)
    rw [product_append, ih]

theorem product_at {α β : Type} {xs : List α} {ys : List β} (f : α → Nat) (g : β → Nat)
    (len : xs.length = ys.length)
    (eq : ∀ (i : Nat) a b, xs[i]? = some a → ys[i]? = some b → f a = g b) :
    product f xs = product g ys := by
  induction xs generalizing ys with
  | nil =>
    cases ys <;> simp_all [product]
  | cons x xs ih =>
    cases ys with
    | nil => simp at len
    | cons y ys =>
      change mul (f x) (product f xs) = mul (g y) (product g ys)
      rw [eq 0 x y rfl rfl]
      exact congrArg (mul (g y)) (ih (by simpa using len) (fun i a b ha hb =>
        eq (i+1) a b (by simpa using ha) (by simpa using hb)))

/-- Pointwise related option lookups pair exactly the same number of factors. -/
theorem product_rel {α β : Type} {xs : List α} {ys : List β} {R : α → β → Prop}
    (f : α → Nat) (g : β → Nat) (rel : ∀ i : Nat, Option.Rel R xs[i]? ys[i]?)
    (eq : ∀ a ∈ xs, ∀ b ∈ ys, R a b → f a = g b) : product f xs = product g ys := by
  induction xs generalizing ys with
  | nil =>
    cases ys with
    | nil => rfl
    | cons y ys => cases rel 0
  | cons x xs ih =>
    cases ys with
    | nil => cases rel 0
    | cons y ys =>
      have pair : Option.Rel R (some x) (some y) := rel 0
      cases pair with
      | some hxy =>
        change mul (f x) (product f xs) = mul (g y) (product g ys)
        rw [eq x (by simp) y (by simp) hxy]
        exact congrArg (mul (g y)) (ih (fun i => rel (i+1)) (fun a ha b hb =>
          eq a (List.mem_cons_of_mem _ ha) b (List.mem_cons_of_mem _ hb)))

theorem product_ones {α : Type} {xs : List α} {f : α → Nat}
    (h : ∀ a ∈ xs, f a = 1) : product f xs = 1 := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    change mul (f x) (product f xs) = 1
    rw [h x (by simp), ih (fun a ha => h a (List.mem_cons_of_mem _ ha)), one_mul one_lt_p]

theorem atEach_length {α β : Type} {P : Nat → α → β → Prop} {start xs ys}
    (h : AtEach P start xs ys) : xs.length = ys.length := by
  induction h with
  | nil => rfl
  | cons _ _ ih => simp [ih]

theorem atEach_get {α β : Type} {P : Nat → α → β → Prop} {start xs ys}
    (h : AtEach P start xs ys) {i x y} (hx : xs[i]? = some x) (hy : ys[i]? = some y) :
    P (start+i) x y := by
  induction h generalizing i with
  | nil => simp at hx
  | cons here _ ih =>
    cases i with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at hx hy
      exact hx ▸ hy ▸ here
    | succ i =>
      simpa [Nat.add_assoc, Nat.add_comm 1] using ih (i := i) (by simpa using hx) (by simpa using hy)

end SafeVote.Format2.OpenDecrypt

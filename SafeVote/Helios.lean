import Std

namespace SafeVote.Helios

/-- Fixed public parameters from the pinned upstream helios/views.py. -/
def p : Nat := 16328632084933010002384055033805457329601614771185955389739167309086214800406465799038583634953752941675645562182498120750264980492381375579367675648771293800310370964745767014243638518442553823973482995267304044326777047662957480269391322789378384619428596446446984694306187644767462460965622580087564339212631775817895958409016676398975671266179637898557687317076177218843233150695157881061257053019133078545928983562221396313169622475509818442661047018436264806901023966236718367204710755935899013750306107738002364137917426595737403871114187750804346564731250609196846638183903982387884578266136503697493474682071
def q : Nat := 61329566248342901292543872769978950870633559608669337131139375508370458778917

structure Ciphertext where
  alpha : Nat
  beta : Nat
  deriving DecidableEq, Repr

/-- The identity is a valid factor, including for an empty product. -/
def inGroup (n : Nat) : Bool := 0 < n && n < p && Nat.powMod n q p == 1

def multiply (modulus : Nat) (x y : Ciphertext) : Ciphertext :=
  ⟨x.alpha * y.alpha % modulus, x.beta * y.beta % modulus⟩

def product (xs : List Ciphertext) : Ciphertext :=
  xs.foldl (multiply p) ⟨1, 1⟩

/-- Check just the componentwise product for ONE selection in ONE public-key context. -/
def checkProduct (xs : List Ciphertext) (claimed : Ciphertext) : Except String Unit :=
  if xs.length > 1024 then .error "batch-limit"
  else if !(claimed :: xs).all (fun x => inGroup x.alpha && inGroup x.beta) then
    .error "invalid-group-element"
  else if product xs = claimed then .ok ()
  else .error "product-mismatch"

theorem checkProduct_iff (xs : List Ciphertext) (claimed : Ciphertext) :
    checkProduct xs claimed = .ok () ↔ xs.length ≤ 1024 ∧
    (claimed :: xs).all (fun x => inGroup x.alpha && inGroup x.beta) = true ∧
    product xs = claimed := by
  by_cases hn : 1024 < xs.length
  · simp [checkProduct, hn, Nat.not_le.mpr hn]
  · have hlen := Nat.le_of_not_gt hn
    cases hg : (claimed :: xs).all (fun x => inGroup x.alpha && inGroup x.beta) <;>
      by_cases hp : product xs = claimed <;> simp [checkProduct, hn, hlen, hg, hp]

private theorem fold_component (m : Nat) (xs : List Ciphertext) (acc : Ciphertext)
    (f : Ciphertext → Nat) (law : ∀ a b, f (multiply m a b) = f a * f b % m) :
    f (xs.foldl (multiply m) acc) % m = f acc * (xs.map f).prod % m := by
  induction xs generalizing acc with
  | nil => simp
  | cons x xs ih =>
    simp only [List.foldl_cons, List.map_cons, List.prod_cons]
    rw [ih, law, Nat.mod_mul_mod, Nat.mul_assoc]

theorem product_components (xs : List Ciphertext) :
    (product xs).alpha % p = (xs.map Ciphertext.alpha).prod % p ∧
    (product xs).beta % p = (xs.map Ciphertext.beta).prod % p := by
  constructor
  · simpa [product] using fold_component p xs ⟨1, 1⟩ Ciphertext.alpha (fun _ _ => rfl)
  · simpa [product] using fold_component p xs ⟨1, 1⟩ Ciphertext.beta (fun _ _ => rfl)

theorem checked_product_exact {xs : List Ciphertext} {claimed : Ciphertext}
    (h : checkProduct xs claimed = .ok ()) :
    claimed.alpha = (xs.map Ciphertext.alpha).prod % p ∧
    claimed.beta = (xs.map Ciphertext.beta).prod % p := by
  obtain ⟨_, valid, equal⟩ := (checkProduct_iff xs claimed).mp h
  simp only [List.all_cons, Bool.and_eq_true] at valid
  have lt_p {n : Nat} (hn : inGroup n) : n < p := by
    simp only [inGroup, Bool.and_eq_true, decide_eq_true_eq] at hn
    exact hn.1.2
  simpa only [equal, Nat.mod_eq_of_lt (lt_p valid.1.1), Nat.mod_eq_of_lt (lt_p valid.1.2)] using
    product_components xs

/-- The algebra behind tallying exponents. All operands here are public. -/
theorem encoded_sum (g a b modulus : Nat) :
    Nat.powMod g a modulus * Nat.powMod g b modulus % modulus =
      Nat.powMod g (a + b) modulus := by
  simp only [Nat.powMod_def, Nat.pow_add, Nat.mod_mul_mod, Nat.mul_mod_mod]

end SafeVote.Helios

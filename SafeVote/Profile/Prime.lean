/-! # Primality from Lucas's test and Pratt certificates

The number theory behind the order of the group, from Lean's core library
alone.

`Prime` is the usual definition. `Lucas n a` says that `a` passes Lucas's test
for `n`. From it follow that `n` is prime, that every nonzero residue of `n`
is a power of `a`, Fermat's little theorem for `n`, and the inverse it gives.

`Pratt.check` checks a Pratt certificate and Lean's kernel can run it. A
certificate gives each prime a witness and the prime factors of the prime
minus one, and gives each of those factors a line of its own. Every number in
an accepted certificate is prime, by `Pratt.check_sound`.

One section is about an element whose power to a prime exponent is one. Its
modulus is arbitrary. Nothing in this file assumes that a modulus is prime. -/

namespace SafeVote.Profile

/-! ## Primes -/

/-- `n` is prime: at least two, and divisible only by one and by itself. -/
def Prime (n : Nat) : Prop := 2 ≤ n ∧ ∀ d, d ∣ n → d = 1 ∨ d = n

/-- Two is prime. -/
theorem prime_two : Prime 2 := by
  refine ⟨Nat.le_refl 2, fun d hd => ?_⟩
  have hle : d ≤ 2 := Nat.le_of_dvd (by decide) hd
  have h3 : d = 0 ∨ d = 1 ∨ d = 2 := by omega
  rcases h3 with rfl | rfl | rfl
  · simp at hd
  · exact .inl rfl
  · exact .inr rfl

/-- Every number from two up has a prime divisor. -/
theorem exists_prime_factor : ∀ n, 2 ≤ n → ∃ r, Prime r ∧ r ∣ n := by
  intro n
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro hn
    by_cases hp : Prime n
    · exact ⟨n, hp, Nat.dvd_refl n⟩
    · have hex : ∃ d, d ∣ n ∧ d ≠ 1 ∧ d ≠ n := by
        apply Classical.byContradiction
        intro hno
        refine hp ⟨hn, fun d hd => ?_⟩
        apply Classical.byContradiction
        intro h
        exact hno ⟨d, hd, fun h1 => h (.inl h1), fun h2 => h (.inr h2)⟩
      obtain ⟨d, hd, hd1, hdn⟩ := hex
      have hd0 : d ≠ 0 := by
        intro h
        rw [h, Nat.zero_dvd] at hd
        omega
      have hle : d ≤ n := Nat.le_of_dvd (by omega) hd
      obtain ⟨r, hr, hrd⟩ := ih d (by omega) (by omega)
      exact ⟨r, hr, Nat.dvd_trans hrd hd⟩

/-- Euclid's lemma. A prime that divides a product divides one of the factors. -/
theorem Prime.dvd_mul {r a b : Nat} (hr : Prime r) (h : r ∣ a * b) : r ∣ a ∨ r ∣ b := by
  rcases hr.2 (Nat.gcd r a) (Nat.gcd_dvd_left r a) with h1 | h1
  · exact .inr (Nat.Coprime.dvd_of_dvd_mul_left h1 h)
  · have h2 := Nat.gcd_dvd_right r a
    rw [h1] at h2
    exact .inl h2

/-- A prime that divides a power divides the base. -/
theorem Prime.dvd_pow {r a : Nat} (hr : Prime r) : ∀ k, r ∣ a ^ k → r ∣ a
  | 0, h => by
    have h1 : r = 1 := Nat.eq_one_of_dvd_one (by simpa using h)
    have h2 := hr.1
    omega
  | k + 1, h => by
    rw [Nat.pow_succ] at h
    rcases hr.dvd_mul h with h1 | h1
    · exact hr.dvd_pow k h1
    · exact h1

/-- A prime that divides a prime is that prime. -/
theorem Prime.eq_of_dvd {r s : Nat} (hr : Prime r) (hs : Prime s) (h : r ∣ s) : r = s := by
  rcases hs.2 r h with h1 | h1
  · have h2 := hr.1
    omega
  · exact h1

/-! ## Powers modulo `n` -/

/-- If anything is one modulo `n`, then one is. -/
private theorem one_mod_of_mod_eq_one {n x : Nat} (h : x % n = 1) : 1 % n = 1 := by
  by_cases h1 : n = 1
  · rw [h1, Nat.mod_one] at h
    cases h
  · by_cases h0 : n = 0
    · rw [h0]
    · exact Nat.mod_eq_of_lt (by omega)

private theorem pow_add_mod (a x y n : Nat) : a ^ (x + y) % n = a ^ x % n * (a ^ y % n) % n := by
  rw [Nat.pow_add, Nat.mul_mod]

/-- Every multiple of an exponent that gives one gives one. -/
private theorem pow_mul_mod_eq_one {n a d : Nat} (h : a ^ d % n = 1) (t : Nat) :
    a ^ (d * t) % n = 1 := by
  rw [Nat.pow_mul, Nat.pow_mod, h, Nat.one_pow]
  exact one_mod_of_mod_eq_one h

/-- Adding a multiple of an exponent that gives one does not change the power. -/
private theorem pow_add_mul_mod {n a d : Nat} (h : a ^ d % n = 1) (x t : Nat) :
    a ^ (x + d * t) % n = a ^ x % n := by
  rw [pow_add_mod, pow_mul_mod_eq_one h, Nat.mul_one, Nat.mod_mod]

/-- An element whose `d`-th power is one only sees exponents modulo `d`. -/
private theorem pow_mod_exponent {n a d : Nat} (h : a ^ d % n = 1) (x : Nat) :
    a ^ x % n = a ^ (x % d) % n := by
  have hx : x = x % d + d * (x / d) := (Nat.mod_add_div x d).symm
  rw [hx, pow_add_mul_mod h, Nat.add_mul_mod_self_left, Nat.mod_mod]

/-- Equal powers of an element that has a positive power equal to one differ by
    an exponent that gives one. -/
private theorem pow_sub_mod_eq_one {n a d : Nat} (hd : 0 < d) (h : a ^ d % n = 1) {x y : Nat}
    (hxy : x ≤ y) (heq : a ^ x % n = a ^ y % n) : a ^ (y - x) % n = 1 := by
  -- Multiply both sides by `a ^ (x * (d - 1))`, which turns `a ^ x` into `a ^ (d * x)`.
  obtain ⟨c, rfl⟩ : ∃ c, d = c + 1 := ⟨d - 1, by omega⟩
  have hleft : a ^ (x + x * c) % n = 1 := by
    have : x + x * c = (c + 1) * x := by
      rw [Nat.add_mul, Nat.one_mul, Nat.mul_comm c x, Nat.add_comm]
    rw [this]
    exact pow_mul_mod_eq_one h x
  have hright : a ^ (y + x * c) % n = a ^ (y - x) % n := by
    have : y + x * c = (y - x) + (c + 1) * x := by
      rw [Nat.add_mul, Nat.one_mul, Nat.mul_comm c x]
      omega
    rw [this]
    exact pow_add_mul_mod h (y - x) x
  rw [← hright, pow_add_mod, ← heq, ← pow_add_mod]
  exact hleft

/-! ## The order of an element -/

/-- If a positive exponent gives one, there is a least positive exponent that does. -/
private theorem exists_order {n a : Nat} : ∀ k, 0 < k → a ^ k % n = 1 →
    ∃ d, 0 < d ∧ a ^ d % n = 1 ∧ ∀ e, 0 < e → e < d → a ^ e % n ≠ 1 := by
  intro k
  induction k using Nat.strongRecOn with
  | ind k ih =>
    intro hk h
    by_cases hex : ∃ e, 0 < e ∧ e < k ∧ a ^ e % n = 1
    · obtain ⟨e, he0, hek, he⟩ := hex
      exact ih e hek he0 he
    · exact ⟨k, hk, h, fun e he0 hek he => hex ⟨e, he0, hek, he⟩⟩

/-- The least positive exponent that gives one divides every exponent that does. -/
private theorem order_dvd {n a d : Nat} (hd : a ^ d % n = 1)
    (hmin : ∀ e, 0 < e → e < d → a ^ e % n ≠ 1) (hd0 : 0 < d) {k : Nat}
    (hk : a ^ k % n = 1) : d ∣ k := by
  have hrem : a ^ (k % d) % n = 1 := by
    rw [← pow_mod_exponent hd]
    exact hk
  have hlt : k % d < d := Nat.mod_lt k hd0
  have hzero : k % d = 0 := by
    apply Classical.byContradiction
    intro hne
    exact hmin (k % d) (by omega) hlt hrem
  exact Nat.dvd_of_mod_eq_zero hzero

/-! ## Counting -/

/-- A one-to-one map from the numbers below `m` into themselves reaches each of them. -/
theorem onto_of_one_to_one : ∀ (m : Nat) (f : Nat → Nat), (∀ i, i < m → f i < m) →
    (∀ i j, i < m → j < m → f i = f j → i = j) → ∀ y, y < m → ∃ i, i < m ∧ f i = y := by
  intro m
  induction m with
  | zero =>
    intro f _ _ y hy
    omega
  | succ m ih =>
    intro f hf hinj y hy
    by_cases hk : ∃ k, k < m + 1 ∧ f k = m
    · -- Some `k` is sent to `m`. Exchange it with `m` and use the smaller case.
      obtain ⟨k, hk, hfk⟩ := hk
      have hne : ∀ i, i < m + 1 → i ≠ k → f i ≠ m := by
        intro i hi hik h
        exact hik (hinj i k hi hk (h.trans hfk.symm))
      have hg : ∀ i, i < m → (if i = k then f m else f i) < m := by
        intro i hi
        by_cases hik : i = k
        · rw [ite_eq_left hik]
          have h1 := hf m (by omega)
          have h2 := hne m (by omega) (by omega)
          omega
        · rw [ite_eq_right hik]
          have h1 := hf i (by omega)
          have h2 := hne i (by omega) hik
          omega
      have hginj : ∀ i j, i < m → j < m →
          (if i = k then f m else f i) = (if j = k then f m else f j) → i = j := by
        intro i j hi hj h
        by_cases hik : i = k <;> by_cases hjk : j = k
        · omega
        · rw [ite_eq_left hik, ite_eq_right hjk] at h
          have := hinj m j (by omega) (by omega) h
          omega
        · rw [ite_eq_right hik, ite_eq_left hjk] at h
          have := hinj i m (by omega) (by omega) h
          omega
        · rw [ite_eq_right hik, ite_eq_right hjk] at h
          exact hinj i j (by omega) (by omega) h
      by_cases hym : y = m
      · exact ⟨k, hk, hym ▸ hfk⟩
      · obtain ⟨i, hi, hgi⟩ := ih (fun i => if i = k then f m else f i) hg hginj y (by omega)
        by_cases hik : i = k
        · rw [ite_eq_left hik] at hgi
          exact ⟨m, by omega, hgi⟩
        · rw [ite_eq_right hik] at hgi
          exact ⟨i, by omega, hgi⟩
    · -- Nothing is sent to `m`, so `m + 1` numbers fit one-to-one below `m`. They do not.
      have hlt : ∀ i, i < m + 1 → f i < m := by
        intro i hi
        have h1 := hf i hi
        have h2 : f i ≠ m := fun h => hk ⟨i, hi, h⟩
        omega
      obtain ⟨i, hi, hfi⟩ := ih f (fun i hi => hlt i (by omega))
        (fun i j hi hj => hinj i j (by omega) (by omega)) (f m) (hlt m (by omega))
      have := hinj i m (by omega) (by omega) hfi
      omega

/-! ## Lucas's test -/

/-- `a` passes Lucas's test for `n`: its `(n - 1)`-th power is one modulo `n`,
    and for every prime `r` dividing `n - 1` its `((n - 1) / r)`-th power is not. -/
def Lucas (n a : Nat) : Prop :=
  a ^ (n - 1) % n = 1 ∧ ∀ r, Prime r → r ∣ n - 1 → a ^ ((n - 1) / r) % n ≠ 1

/-- A number with a Lucas witness is at least two. -/
theorem Lucas.two_le {n a : Nat} (h : Lucas n a) : 2 ≤ n := by
  apply Classical.byContradiction
  intro hn
  have h01 : n = 0 ∨ n = 1 := by omega
  rcases h01 with rfl | rfl
  · exact h.2 2 prime_two (Nat.dvd_zero 2) (by simp)
  · have := h.1
    simp at this

/-- No positive exponent below `n - 1` gives one: the order of `a` is `n - 1`. -/
theorem Lucas.order {n a : Nat} (h : Lucas n a) :
    ∀ e, 0 < e → e < n - 1 → a ^ e % n ≠ 1 := by
  have hn := h.two_le
  obtain ⟨d, hd0, hd, hmin⟩ := exists_order (n - 1) (by omega) h.1
  obtain ⟨m, hm⟩ := order_dvd hd hmin hd0 h.1
  have hdm : d = n - 1 := by
    apply Classical.byContradiction
    intro hne
    have hm2 : 2 ≤ m := by
      have h0 : m ≠ 0 := by
        intro h0
        rw [h0, Nat.mul_zero] at hm
        omega
      have h1 : m ≠ 1 := by
        intro h1
        rw [h1, Nat.mul_one] at hm
        omega
      omega
    obtain ⟨r, hr, t, ht⟩ := exists_prime_factor m hm2
    have hfac : n - 1 = r * (d * t) := by
      rw [hm, ht, Nat.mul_left_comm]
    have hdiv : (n - 1) / r = d * t := by
      rw [hfac]
      exact Nat.mul_div_cancel_left (d * t) (by have := hr.1; omega)
    refine h.2 r hr ⟨d * t, hfac⟩ ?_
    rw [hdiv]
    exact pow_mul_mod_eq_one hd t
  rw [← hdm]
  exact hmin

/-- The powers of `a` with exponents below `n - 1` are different modulo `n`. -/
theorem Lucas.injective {n a : Nat} (h : Lucas n a) {i j : Nat} (hi : i < n - 1)
    (hj : j < n - 1) (hij : a ^ i % n = a ^ j % n) : i = j := by
  apply Classical.byContradiction
  intro hne
  rcases Nat.lt_or_gt_of_ne hne with hlt | hlt
  · exact h.order (j - i) (by omega) (by omega)
      (pow_sub_mod_eq_one (by omega) h.1 (by omega) hij)
  · exact h.order (i - j) (by omega) (by omega)
      (pow_sub_mod_eq_one (by omega) h.1 (by omega) hij.symm)

/-- No power of `a` up to the `(n - 1)`-th is zero modulo `n`. -/
theorem Lucas.pow_ne_zero {n a : Nat} (h : Lucas n a) {i : Nat} (hi : i ≤ n - 1) :
    a ^ i % n ≠ 0 := by
  intro h0
  have h1 := h.1
  have hsplit : n - 1 = i + (n - 1 - i) := by omega
  rw [hsplit, pow_add_mod, h0, Nat.zero_mul, Nat.zero_mod] at h1
  cases h1

/-- Every nonzero residue of `n` is a power of `a`. -/
theorem Lucas.generates {n a : Nat} (h : Lucas n a) {x : Nat} (h0 : 0 < x) (hx : x < n) :
    ∃ k, k < n - 1 ∧ a ^ k % n = x := by
  have hn := h.two_le
  have hpos : ∀ i, i < n - 1 → 0 < a ^ i % n := fun i hi =>
    Nat.pos_of_ne_zero (h.pow_ne_zero (by omega))
  have hlt : ∀ i, a ^ i % n < n := fun i => Nat.mod_lt _ (by omega)
  obtain ⟨k, hk, hfk⟩ := onto_of_one_to_one (n - 1) (fun i => a ^ i % n - 1)
    (fun i hi => by
      have h1 := hpos i hi
      have h2 := hlt i
      show a ^ i % n - 1 < n - 1
      omega)
    (fun i j hi hj hij => by
      have h1 := hpos i hi
      have h2 := hpos j hj
      have h3 : a ^ i % n - 1 = a ^ j % n - 1 := hij
      exact h.injective hi hj (by omega))
    (x - 1) (by omega)
  have h1 := hpos k hk
  have h2 : a ^ k % n - 1 = x - 1 := hfk
  exact ⟨k, hk, by omega⟩

/-- Lucas's theorem. A number with a witness that passes the test is prime. -/
theorem Lucas.prime {n a : Nat} (h : Lucas n a) : Prime n := by
  have hn := h.two_le
  refine ⟨hn, fun d hd => ?_⟩
  have hd0 : d ≠ 0 := by
    intro h0
    rw [h0, Nat.zero_dvd] at hd
    omega
  have hle : d ≤ n := Nat.le_of_dvd (by omega) hd
  by_cases hdn : d = n
  · exact .inr hdn
  · left
    obtain ⟨k, hk, hak⟩ := h.generates (Nat.pos_of_ne_zero hd0) (by omega)
    -- `d` times a power of `a` is one modulo `n`, so a divisor of both `d` and `n` divides one.
    have hunit : d * a ^ (n - 1 - k) % n = 1 := by
      have h1 := h.1
      have hsplit : n - 1 = k + (n - 1 - k) := by omega
      rw [hsplit, Nat.pow_add, ← Nat.mod_mul_mod, hak] at h1
      exact h1
    have hdiv := Nat.div_add_mod (d * a ^ (n - 1 - k)) n
    rw [hunit] at hdiv
    have h1 : d ∣ n * (d * a ^ (n - 1 - k) / n) := Nat.dvd_trans hd (Nat.dvd_mul_right _ _)
    have h2 : d ∣ n * (d * a ^ (n - 1 - k) / n) + 1 := by
      rw [hdiv]
      exact Nat.dvd_mul_right _ _
    exact Nat.eq_one_of_dvd_one ((Nat.dvd_add_right h1).mp h2)

/-- Fermat's little theorem for a number that has a Lucas witness. -/
theorem Lucas.fermat {n a : Nat} (h : Lucas n a) {x : Nat} (h0 : 0 < x) (hx : x < n) :
    x ^ (n - 1) % n = 1 := by
  obtain ⟨k, _, hak⟩ := h.generates h0 hx
  rw [← hak, ← Nat.pow_mod, ← Nat.pow_mul, Nat.mul_comm]
  exact pow_mul_mod_eq_one h.1 k

/-- The `(n - 2)`-th power inverts every nonzero residue of `n`. -/
theorem Lucas.inverse {n a : Nat} (h : Lucas n a) {x : Nat} (h0 : 0 < x) (hx : x < n) :
    x * (x ^ (n - 2) % n) % n = 1 := by
  have hn := h.two_le
  have hf := h.fermat h0 hx
  have hsplit : n - 1 = n - 2 + 1 := by omega
  rw [hsplit, Nat.pow_succ, Nat.mul_comm] at hf
  rw [Nat.mul_mod_mod]
  exact hf

/-! ## An element of prime order -/

/-- If the `m`-th power of `a` is one modulo `n` for a prime `m`, and `a` itself
    is not one modulo `n`, then the exponents that give one are the multiples
    of `m`. The modulus `n` is arbitrary. -/
theorem pow_eq_one_iff_of_prime_order {n a m : Nat} (hm : Prime m) (ham : a ^ m % n = 1)
    (ha : a % n ≠ 1) (k : Nat) : a ^ k % n = 1 ↔ m ∣ k := by
  constructor
  · intro hk
    obtain ⟨d, hd0, hd, hmin⟩ := exists_order m (by have := hm.1; omega) ham
    rcases hm.2 d (order_dvd hd hmin hd0 ham) with h1 | h1
    · rw [h1, Nat.pow_one] at hd
      exact absurd hd ha
    · rw [← h1]
      exact order_dvd hd hmin hd0 hk
  · rintro ⟨t, rfl⟩
    exact pow_mul_mod_eq_one ham t

/-- Under the same conditions two powers of `a` agree exactly when the
    exponents agree modulo `m`. -/
theorem pow_eq_pow_iff_of_prime_order {n a m : Nat} (hm : Prime m) (ham : a ^ m % n = 1)
    (ha : a % n ≠ 1) (x y : Nat) : a ^ x % n = a ^ y % n ↔ x % m = y % m := by
  constructor
  · intro h
    have key : ∀ x y, x ≤ y → a ^ x % n = a ^ y % n → x % m = y % m := by
      intro x y hxy h
      obtain ⟨t, ht⟩ := (pow_eq_one_iff_of_prime_order hm ham ha (y - x)).mp
        (pow_sub_mod_eq_one (by have := hm.1; omega) ham hxy h)
      have hy : y = x + m * t := by omega
      rw [hy, Nat.add_mul_mod_self_left]
    rcases Nat.le_total x y with hxy | hxy
    · exact key x y hxy h
    · exact (key y x hxy h.symm).symm
  · intro h
    rw [pow_mod_exponent ham x, pow_mod_exponent ham y, h]

/-- Under the same conditions exponents below `m` are determined by the power. -/
theorem pow_injective_of_prime_order {n a m : Nat} (hm : Prime m) (ham : a ^ m % n = 1)
    (ha : a % n ≠ 1) {x y : Nat} (hx : x < m) (hy : y < m) (h : a ^ x % n = a ^ y % n) :
    x = y := by
  have hmod := (pow_eq_pow_iff_of_prime_order hm ham ha x y).mp h
  rwa [Nat.mod_eq_of_lt hx, Nat.mod_eq_of_lt hy] at hmod

/-! ## Pratt certificates -/

namespace Pratt

/-- One line of a Pratt certificate. It claims that `n` is prime, that
    `witness` passes Lucas's test for it, and that `factors` lists the prime
    factors of `n - 1` with their exponents. -/
structure Line where
  n : Nat
  witness : Nat
  factors : List (Nat × Nat)

/-- The product of the listed powers. -/
def product (factors : List (Nat × Nat)) : Nat := factors.foldl (fun m f => m * f.1 ^ f.2) 1

/-- Checks one line against numbers `known` to be prime. Every listed factor is
    known, the listed powers multiply to `n - 1`, the `(n - 1)`-th power of the
    witness is one modulo `n`, and its `((n - 1) / r)`-th power is not one for
    each listed factor `r`. The powers are computed by `Nat.powMod`, the core
    library's square and multiply, which `Nat.powMod_def` proves equal to
    `b ^ e % m`. -/
def Line.ok (known : List Nat) (c : Line) : Bool :=
  c.factors.all (fun f => known.contains f.1) &&
    product c.factors == c.n - 1 &&
    Nat.powMod c.witness (c.n - 1) c.n == 1 &&
    c.factors.all (fun f => Nat.powMod c.witness ((c.n - 1) / f.1) c.n != 1)

/-- Checks a certificate. The primes a line may use are two and the numbers of
    the lines after it. -/
def check : List Line → Bool
  | [] => true
  | c :: rest => check rest && c.ok (2 :: rest.map (·.n))

private theorem dvd_foldl {r : Nat} (hr : Prime r) :
    ∀ (fs : List (Nat × Nat)) (m : Nat), r ∣ fs.foldl (fun m f => m * f.1 ^ f.2) m →
      r ∣ m ∨ ∃ f ∈ fs, r ∣ f.1
  | [], _, h => .inl h
  | f :: fs, m, h => by
    rw [List.foldl_cons] at h
    rcases dvd_foldl hr fs _ h with h1 | ⟨f', hf', h1⟩
    · rcases hr.dvd_mul h1 with h2 | h2
      · exact .inl h2
      · exact .inr ⟨f, List.mem_cons_self .., hr.dvd_pow _ h2⟩
    · exact .inr ⟨f', List.mem_cons_of_mem _ hf', h1⟩

/-- A line that passes the check against primes has a witness that passes
    Lucas's test: every prime dividing `n - 1` is one of the listed factors. -/
theorem Line.ok_sound {known : List Nat} {c : Line} (hknown : ∀ r ∈ known, Prime r)
    (h : c.ok known = true) : Lucas c.n c.witness := by
  simp only [Line.ok, Bool.and_eq_true, List.all_eq_true, List.contains_iff_mem, beq_iff_eq,
    bne_iff_ne, ne_eq, Nat.powMod_def] at h
  obtain ⟨⟨⟨hprime, hprod⟩, hone⟩, hnot⟩ := h
  refine ⟨hone, fun r hr hdvd => ?_⟩
  rw [← hprod] at hdvd
  rcases dvd_foldl hr c.factors 1 hdvd with h1 | ⟨f, hf, h1⟩
  · have h2 := Nat.eq_one_of_dvd_one h1
    have h3 := hr.1
    omega
  · rw [hr.eq_of_dvd (hknown _ (hprime f hf)) h1]
    exact hnot f hf

/-- Soundness of the checker. Every line of an accepted certificate names a
    number with a witness that passes Lucas's test. -/
theorem check_sound : ∀ {cs : List Line}, check cs = true → ∀ c ∈ cs, Lucas c.n c.witness
  | [], _, _, hc => nomatch hc
  | c :: rest, h, c', hc' => by
    simp only [check, Bool.and_eq_true] at h
    have ih := check_sound h.1
    rcases List.mem_cons.mp hc' with rfl | hmem
    · refine Line.ok_sound (fun r hr => ?_) h.2
      rcases List.mem_cons.mp hr with rfl | hr
      · exact prime_two
      · obtain ⟨d, hd, rfl⟩ := List.mem_map.mp hr
        exact (ih d hd).prime
    · exact ih c' hmem

/-- Every number in an accepted certificate is prime. -/
theorem check_prime {cs : List Line} (h : check cs = true) {c : Line} (hc : c ∈ cs) :
    Prime c.n :=
  (check_sound h c hc).prime

end Pratt

end SafeVote.Profile

/-! # Interpolation at zero

A quorum of guardians recombines a shared secret with Lagrange weights. This
file proves the identity behind that, once.

The first part is about any commutative ring. Take points `x i` for a list of
indices and, for every two different indices, an inverse `d i j` of the
difference `x j - x i`. The weight of an index is the product of
`x j * d i j` over the other indices `j`. Then the weighted sum of the values
of a polynomial with fewer coefficients than there are points is its constant
coefficient (`interpolation`).

The second part is the same statement for natural numbers modulo `q`, in the
form a verifier computes it. `lagrange q quorum i` is the weight of the index
`i` among the indices `quorum`. If `Nat.powMod x (q - 2) q` inverts every
nonzero residue of `q`, which holds when `q` is prime, and the indices are
different numbers below `q`, the weighted sum of the values of a polynomial is
its constant coefficient modulo `q` (`lagrange_interpolation`). The proof
reads the natural numbers in `Fin q`, the ring of residues of `q`. -/

namespace SafeVote.Profile
open Lean.Grind

namespace Interpolation

/-! ## In a commutative ring -/

section Ring
variable {F : Type} [CommRing F]

/-- The sum of `f` over a list of indices. -/
def total (f : Nat → F) : List Nat → F
  | [] => 0
  | i :: is => f i + total f is

theorem total_congr {f g : Nat → F} {is : List Nat} (h : ∀ i ∈ is, f i = g i) :
    total f is = total g is := by
  induction is with
  | nil => rfl
  | cons i is ih =>
    simp only [total]
    rw [h i (List.mem_cons_self ..), ih (fun j hj => h j (List.mem_cons_of_mem _ hj))]

theorem total_add (f g : Nat → F) (is : List Nat) :
    total (fun i => f i + g i) is = total f is + total g is := by
  induction is with
  | nil => simp only [total]; grind
  | cons i is ih => simp only [total, ih]; grind

theorem total_mul (c : F) (f : Nat → F) (is : List Nat) :
    total (fun i => c * f i) is = c * total f is := by
  induction is with
  | nil => simp only [total]; grind
  | cons i is ih => simp only [total, ih]; grind

/-- The weight of the index `i` among the indices `is`: the product of
    `x j * d i j` over the other indices `j`. With `d i j` the inverse of
    `x j - x i` this is the Lagrange coefficient of `x i` at zero. -/
def weight (x : Nat → F) (d : Nat → Nat → F) (i : Nat) : List Nat → F
  | [] => 1
  | j :: js => if j = i then weight x d i js else x j * d i j * weight x d i js

/-- The weighted sum of the `t`-th powers of the points. -/
def moment (x : Nat → F) (d : Nat → Nat → F) (t : Nat) (is : List Nat) : F :=
  total (fun i => weight x d i is * x i ^ t) is

/-- Every difference of two of the points has the inverse that `d` names. -/
def Separated (x : Nat → F) (d : Nat → Nat → F) (is : List Nat) : Prop :=
  ∀ i ∈ is, ∀ j ∈ is, i ≠ j → d i j * (x j - x i) = 1

theorem Separated.tail {x : Nat → F} {d : Nat → Nat → F} {a : Nat} {is : List Nat}
    (h : Separated x d (a :: is)) : Separated x d is :=
  fun i hi j hj => h i (List.mem_cons_of_mem _ hi) j (List.mem_cons_of_mem _ hj)

/-- A moment of a list with a new first index, split into the term of that
    index and the terms of the others. -/
theorem moment_cons (x : Nat → F) (d : Nat → Nat → F) {a : Nat} {is : List Nat} (ha : a ∉ is)
    (t : Nat) :
    moment x d t (a :: is) =
      weight x d a is * x a ^ t +
        total (fun i => x a * d i a * (weight x d i is * x i ^ t)) is := by
  unfold moment
  simp only [total, weight, ↓reduceIte]
  congr 1
  apply total_congr
  intro i hi
  have hne : a ≠ i := fun h => ha (h ▸ hi)
  simp only [hne, ↓reduceIte]
  grind

/-- Adding a point `a` relates the moments of the longer list to those of the
    shorter one. -/
theorem moment_succ (x : Nat → F) (d : Nat → Nat → F) {a : Nat} {is : List Nat} (ha : a ∉ is)
    (hd : ∀ i ∈ is, d i a * (x a - x i) = 1) (s : Nat) :
    moment x d (s + 1) (a :: is) = x a * (moment x d s (a :: is) - moment x d s is) := by
  have hterm : ∀ i ∈ is,
      x a * d i a * (weight x d i is * x i ^ (s + 1)) + x a * (weight x d i is * x i ^ s) =
        x a * (x a * d i a * (weight x d i is * x i ^ s)) := by
    intro i hi
    have := hd i hi
    rw [Semiring.pow_succ]
    grind
  have hsum := total_congr hterm
  rw [total_add, total_mul, total_mul] at hsum
  rw [moment_cons x d ha, moment_cons x d ha, Semiring.pow_succ]
  unfold moment
  grind

theorem weight_swap (x : Nat → F) (d : Nat → Nat → F) (i a b : Nat) (is : List Nat) :
    weight x d i (a :: b :: is) = weight x d i (b :: a :: is) := by
  simp only [weight]
  split <;> split <;> grind

/-- A moment does not depend on the order of the first two indices. -/
theorem moment_swap (x : Nat → F) (d : Nat → Nat → F) (t a b : Nat) (is : List Nat) :
    moment x d t (a :: b :: is) = moment x d t (b :: a :: is) := by
  unfold moment
  have h : (fun i => weight x d i (a :: b :: is) * x i ^ t) =
      (fun i => weight x d i (b :: a :: is) * x i ^ t) :=
    funext fun i => by rw [weight_swap]
  rw [h]
  simp only [total]
  grind

/-- The weights of different points with invertible differences sum to one,
    and weighted by a power of the points below their number they sum to zero.

    The proof is by induction on the number of points. Removing either of the
    first two points gives two expressions for the first moment, by
    `moment_succ`. Their difference is `(x a - x b) * (moment 0 - 1)`, and
    `x a - x b` has an inverse. The higher moments follow from `moment_succ`
    one at a time. -/
theorem moments (x : Nat → F) (d : Nat → Nat → F) : ∀ (n : Nat) (is : List Nat),
    is.length = n → is.Nodup → Separated x d is →
      (0 < n → moment x d 0 is = 1) ∧ ∀ t, 0 < t → t < n → moment x d t is = 0
  | 0, _, _, _, _ =>
    ⟨fun h => absurd h (Nat.lt_irrefl 0), fun t _ h => absurd h (Nat.not_lt_zero t)⟩
  | n + 1, [], hlen, _, _ => by simp at hlen
  | n + 1, [a], hlen, _, _ => by
    refine ⟨fun _ => ?_, fun t ht hlt => ?_⟩
    · simp only [moment, total, weight, ↓reduceIte]
      grind
    · simp only [List.length_cons, List.length_nil] at hlen
      omega
  | n + 1, a :: b :: is, hlen, hnodup, hsep => by
    have hlen' : (b :: is).length = n := by simpa using hlen
    obtain ⟨ha, hnodup'⟩ := List.nodup_cons.mp hnodup
    obtain ⟨hb, hnodup''⟩ := List.nodup_cons.mp hnodup'
    have hab : a ≠ b := fun h => ha (h ▸ List.mem_cons_self ..)
    have ha' : a ∉ is := fun h => ha (List.mem_cons_of_mem _ h)
    have hb' : b ∉ a :: is := fun h => by
      rcases List.mem_cons.mp h with h | h
      · exact hab h.symm
      · exact hb h
    have hmem : ∀ i ∈ a :: is, i ∈ a :: b :: is := fun i hi => by
      rcases List.mem_cons.mp hi with rfl | hi
      · exact List.mem_cons_self ..
      · exact List.mem_cons_of_mem _ (List.mem_cons_of_mem _ hi)
    have hsepa : Separated x d (a :: is) := fun i hi j hj => hsep i (hmem i hi) j (hmem j hj)
    obtain ⟨hb0, hbt⟩ := moments x d n (b :: is) hlen' hnodup' hsep.tail
    obtain ⟨ha0, -⟩ := moments x d n (a :: is) (by simpa using hlen)
      (List.nodup_cons.mpr ⟨ha', hnodup''⟩) hsepa
    have hn : 0 < n := by rw [← hlen']; exact Nat.succ_pos _
    have step := moment_succ x d ha fun i hi =>
      hsep i (List.mem_cons_of_mem _ hi) a (List.mem_cons_self ..) (fun h => ha (h ▸ hi))
    have r1 := step 0
    have r2 := moment_succ x d hb' (fun i hi =>
      hsep i (hmem i hi) b (List.mem_cons_of_mem _ (List.mem_cons_self ..))
        (fun h => hb' (h ▸ hi))) 0
    rw [moment_swap x d _ b a, moment_swap x d _ b a, ha0 hn] at r2
    rw [hb0 hn] at r1
    have hinv := hsep b (List.mem_cons_of_mem _ (List.mem_cons_self ..)) a (List.mem_cons_self ..)
      (fun h => hab h.symm)
    have hone : moment x d 0 (a :: b :: is) = 1 := by grind
    refine ⟨fun _ => hone, ?_⟩
    intro t
    induction t with
    | zero => intro h; exact absurd h (Nat.lt_irrefl 0)
    | succ s ih =>
      intro _ hlt
      rw [step s]
      rcases Nat.eq_zero_or_pos s with rfl | hs
      · rw [hone, hb0 hn]
        grind
      · rw [ih hs (by omega), hbt s hs (by omega)]
        grind

/-- The value at `y` of the polynomial with the coefficients `cs`, lowest
    first. -/
def value (cs : List F) (y : F) : F :=
  match cs with
  | [] => 0
  | c :: cs => c + y * value cs y

/-- The terms of a polynomial above the constant one do not contribute. -/
theorem higher_terms (x : Nat → F) (d : Nat → Nat → F) {is : List Nat} (hnodup : is.Nodup)
    (hsep : Separated x d is) : ∀ (cs : List F) (s : Nat), 0 < s → s + cs.length ≤ is.length →
      total (fun i => weight x d i is * (x i ^ s * value cs (x i))) is = 0
  | [], s, _, _ => by
    have hterm : ∀ i ∈ is, weight x d i is * (x i ^ s * value [] (x i)) = 0 * weight x d i is := by
      intro i _
      simp only [value]
      grind
    rw [total_congr hterm, total_mul]
    grind
  | c :: cs, s, hs, hlen => by
    have hterm : ∀ i ∈ is, weight x d i is * (x i ^ s * value (c :: cs) (x i)) =
        c * (weight x d i is * x i ^ s) + weight x d i is * (x i ^ (s + 1) * value cs (x i)) := by
      intro i _
      simp only [value]
      rw [Semiring.pow_succ]
      grind
    have hlen' : s + 1 + cs.length ≤ is.length := by
      simp only [List.length_cons] at hlen
      omega
    have hm : moment x d s is = 0 := (moments x d _ is rfl hnodup hsep).2 s hs (by omega)
    unfold moment at hm
    rw [total_congr hterm, total_add, total_mul, hm,
      higher_terms x d hnodup hsep cs (s + 1) (Nat.succ_pos s) hlen']
    grind

/-- Interpolation at zero. For different points with invertible differences,
    the weighted sum of the values of a polynomial with at most as many
    coefficients as there are points is its constant coefficient. -/
theorem interpolation (x : Nat → F) (d : Nat → Nat → F) {is : List Nat} (hnodup : is.Nodup)
    (hsep : Separated x d is) (c : F) (cs : List F) (hlen : cs.length < is.length) :
    total (fun i => weight x d i is * value (c :: cs) (x i)) is = c := by
  have hterm : ∀ i ∈ is, weight x d i is * value (c :: cs) (x i) =
      c * (weight x d i is * x i ^ 0) + weight x d i is * (x i ^ 1 * value cs (x i)) := by
    intro i _
    simp only [value]
    rw [Semiring.pow_succ, Semiring.pow_zero]
    grind
  have h0 : moment x d 0 is = 1 := (moments x d _ is rfl hnodup hsep).1 (by omega)
  unfold moment at h0
  rw [total_congr hterm, total_add, total_mul, h0,
    higher_terms x d hnodup hsep cs 1 Nat.one_pos (by omega)]
  grind

end Ring

end Interpolation

/-! ## Modulo `q` -/

/-- `j / (j - i)` modulo `q`: the factor that the index `j` contributes to the
    weight of the index `i`. The division is a multiplication by
    `Nat.powMod _ (q - 2) q`. -/
def ratio (q i j : Nat) : Nat := j * Nat.powMod ((j + q - i) % q) (q - 2) q % q

/-- The Lagrange coefficient at zero of the index `i` among the indices
    `quorum`, modulo `q`: the product of `j / (j - i)` over the other indices
    `j`. -/
def lagrange (q : Nat) (quorum : List Nat) (i : Nat) : Nat :=
  match quorum with
  | [] => 1 % q
  | j :: js => if j = i then lagrange q js i else ratio q i j * lagrange q js i % q

/-- The value at `x` of the polynomial with the coefficients `coeffs`, lowest
    first. -/
def polynomial (coeffs : List Nat) (x : Nat) : Nat :=
  match coeffs with
  | [] => 0
  | c :: cs => c + x * polynomial cs x

/-- The weights of a quorum of two are the two ratios. -/
theorem lagrange_pair (q : Nat) {i j : Nat} (hij : i ≠ j) :
    lagrange q [i, j] i = ratio q i j ∧ lagrange q [i, j] j = ratio q j i := by
  have hmod : ∀ x, x % q * (1 % q) % q = x % q := fun x => by rw [← Nat.mul_mod, Nat.mul_one]
  constructor
  · simp only [lagrange, ↓reduceIte, hij.symm]
    exact hmod _
  · simp only [lagrange, ↓reduceIte, hij]
    exact hmod _

/-- For different numbers below `q`, the difference modulo `q` is not zero. -/
theorem difference_pos {q : Nat} (hq : 0 < q) {c c' : Nat} (hc : c < q) (hc' : c' < q)
    (hne : c ≠ c') : 0 < (c' + q - c) % q ∧ (c' + q - c) % q < q := by
  refine ⟨?_, Nat.mod_lt _ hq⟩
  rcases Nat.lt_or_gt_of_ne hne with h | h
  · rw [show c' + q - c = (c' - c) + q by omega, Nat.add_mod_right, Nat.mod_eq_of_lt (by omega)]
    omega
  · rw [Nat.mod_eq_of_lt (by omega)]
    omega

namespace Interpolation

section Residues
variable {F : Type} [CommRing F] {q : Nat} [IsCharP F q]

attribute [local instance] Semiring.natCast

/-- The index `i` read in `F`. -/
private def residue (i : Nat) : F := (i : F)

/-- The inverse of the difference of two points, as `ratio` computes it. -/
private def gapInverse (q : Nat) (i j : Nat) : F :=
  ((Nat.powMod ((j + q - i) % q) (q - 2) q : Nat) : F)

private theorem cast_sum (f : Nat → Nat) (is : List Nat) :
    (((is.map f).sum : Nat) : F) = total (fun i => (f i : F)) is := by
  induction is with
  | nil => exact Semiring.natCast_zero
  | cons i is ih =>
    simp only [List.map_cons, List.sum_cons, total]
    rw [Semiring.natCast_add, ih]

private theorem cast_lagrange (is : List Nat) (i : Nat) :
    ((lagrange q is i : Nat) : F) = weight residue (gapInverse q) i is := by
  induction is with
  | nil =>
    simp only [lagrange, weight]
    rw [IsCharP.natCast_emod q, Semiring.natCast_one]
  | cons j js ih =>
    simp only [lagrange, weight]
    split
    · exact ih
    · rw [IsCharP.natCast_emod q, Semiring.natCast_mul, ih, ratio, IsCharP.natCast_emod q,
        Semiring.natCast_mul]
      rfl

private theorem cast_polynomial (cs : List Nat) (i : Nat) :
    ((polynomial cs i : Nat) : F) = value (cs.map fun c : Nat => (c : F)) (residue i) := by
  induction cs with
  | nil => exact Semiring.natCast_zero
  | cons c cs ih =>
    simp only [polynomial, List.map_cons, value]
    rw [Semiring.natCast_add, Semiring.natCast_mul, ih]
    rfl

private theorem separated (hq : 0 < q)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1) {is : List Nat}
    (hlt : ∀ i ∈ is, i < q) : Separated (F := F) residue (gapInverse q) is := by
  intro i hi j hj hne
  obtain ⟨hpos, hltq⟩ := difference_pos hq (hlt i hi) (hlt j hj) hne
  have hcast := congrArg (fun n : Nat => (n : F)) (hinv _ hpos hltq)
  rw [IsCharP.natCast_emod q, Semiring.natCast_mul, IsCharP.natCast_emod q,
    Semiring.natCast_one] at hcast
  have hsub : ((j + q - i : Nat) : F) + (i : F) = (j : F) := by
    have hle := hlt i hi
    rw [← Semiring.natCast_add, show j + q - i + i = j + q by omega, Semiring.natCast_add,
      (IsCharP.natCast_eq_zero_iff q q).mpr (Nat.mod_self q)]
    grind
  show ((Nat.powMod ((j + q - i) % q) (q - 2) q : Nat) : F) * ((j : F) - (i : F)) = 1
  grind

/-- The sums of the weights and of the weighted powers, read in `F`. -/
private theorem sums_in (F : Type) [CommRing F] [IsCharP F q] (hq : 1 < q)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1) {quorum : List Nat}
    (hlt : ∀ i ∈ quorum, i < q) (hnodup : quorum.Nodup) {t : Nat} (ht : t < quorum.length) :
    (quorum.map fun i => lagrange q quorum i * i ^ t).sum % q = if t = 0 then 1 else 0 := by
  have hsep : Separated (F := F) residue (gapInverse q) quorum := separated (by omega) hinv hlt
  have hm := moments (F := F) residue (gapInverse q) _ quorum rfl hnodup hsep
  have hcast : (((quorum.map fun i => lagrange q quorum i * i ^ t).sum : Nat) : F) =
      moment residue (gapInverse q) t quorum := by
    rw [cast_sum]
    unfold moment
    apply total_congr
    intro i _
    rw [Semiring.natCast_mul, cast_lagrange, Semiring.natCast_pow]
    rfl
  split
  next h0 =>
    subst h0
    rw [hm.1 (by omega), ← Semiring.natCast_one, IsCharP.natCast_ext_iff q] at hcast
    rw [hcast, Nat.mod_eq_of_lt hq]
  next h0 =>
    rw [hm.2 t (by omega) ht, ← Semiring.natCast_zero, IsCharP.natCast_ext_iff q] at hcast
    rw [hcast, Nat.zero_mod]

private theorem interpolation_in (F : Type) [CommRing F] [IsCharP F q] (hq : 1 < q)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1) {quorum : List Nat}
    (hlt : ∀ i ∈ quorum, i < q) (hnodup : quorum.Nodup) (c : Nat) {cs : List Nat}
    (hlen : cs.length < quorum.length) :
    (quorum.map fun i => lagrange q quorum i * polynomial (c :: cs) i).sum % q = c % q := by
  have hsep : Separated (F := F) residue (gapInverse q) quorum := separated (by omega) hinv hlt
  have hcast :
      (((quorum.map fun i => lagrange q quorum i * polynomial (c :: cs) i).sum : Nat) : F) =
        total (fun i => weight residue (gapInverse q) i quorum *
          value ((c :: cs).map fun c : Nat => (c : F)) (residue i)) quorum := by
    rw [cast_sum]
    apply total_congr
    intro i _
    rw [Semiring.natCast_mul, cast_lagrange, cast_polynomial]
  have hsize : (cs.map fun c : Nat => (c : F)).length < quorum.length := by
    rw [List.length_map]
    exact hlen
  rw [List.map_cons, interpolation residue (gapInverse q) hnodup hsep _ _ hsize,
    IsCharP.natCast_ext_iff q] at hcast
  exact hcast

end Residues

end Interpolation

/-- The weights of different indices below `q` sum to one modulo `q`. Weighted
    by a power of the indices that is positive and below their number, they
    sum to zero. `hinv` holds when `q` is prime. -/
theorem lagrange_sums {q : Nat} (hq : 1 < q)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1) {quorum : List Nat}
    (hlt : ∀ i ∈ quorum, i < q) (hnodup : quorum.Nodup) {t : Nat} (ht : t < quorum.length) :
    (quorum.map fun i => lagrange q quorum i * i ^ t).sum % q = if t = 0 then 1 else 0 :=
  haveI : NeZero q := ⟨by omega⟩
  Interpolation.sums_in (Fin q) hq hinv hlt hnodup ht

/-- Interpolation at zero modulo `q`. For different indices below `q`, the
    values of a polynomial with at most as many coefficients as there are
    indices, multiplied by the weights of the indices, sum to its constant
    coefficient modulo `q`. `hinv` holds when `q` is prime. -/
theorem lagrange_interpolation {q : Nat} (hq : 1 < q)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1) {quorum : List Nat}
    (hlt : ∀ i ∈ quorum, i < q) (hnodup : quorum.Nodup) (c : Nat) {cs : List Nat}
    (hlen : cs.length < quorum.length) :
    (quorum.map fun i => lagrange q quorum i * polynomial (c :: cs) i).sum % q = c % q :=
  haveI : NeZero q := ⟨by omega⟩
  Interpolation.interpolation_in (Fin q) hq hinv hlt hnodup c hlen

/-! ## A quorum of two -/

theorem pair_below {q i j : Nat} (hi : i < q) (hj : j < q) : ∀ n ∈ [i, j], n < q := by
  intro n hn
  simp only [List.mem_cons, List.not_mem_nil, or_false] at hn
  rcases hn with rfl | rfl
  · exact hi
  · exact hj

theorem pair_nodup {i j : Nat} (hij : i ≠ j) : [i, j].Nodup := by
  simp only [List.nodup_cons, List.mem_cons, List.not_mem_nil, or_false, not_false_eq_true,
    List.nodup_nil, and_true]
  exact hij

/-- Interpolation for a quorum of two. Take a line with value `s` at zero and
    slope `c`. Its values at two different points `i` and `j` below `q`,
    multiplied by the two ratios, sum to `s` modulo `q`. -/
theorem ratio_line {q : Nat} (hq : 1 < q)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1) {i j : Nat} (hi : i < q)
    (hj : j < q) (hij : i ≠ j) (s c : Nat) :
    (ratio q i j * (s + c * i) + ratio q j i * (s + c * j)) % q = s % q := by
  obtain ⟨h1, h2⟩ := lagrange_pair q hij
  have h := lagrange_interpolation hq hinv (pair_below hi hj) (pair_nodup hij) s (cs := [c])
    (Nat.lt_succ_self 1)
  simp only [List.map_cons, List.map_nil, List.sum_cons, List.sum_nil, polynomial, h1, h2,
    Nat.mul_zero, Nat.add_zero] at h
  rw [Nat.mul_comm c i, Nat.mul_comm c j]
  exact h

end SafeVote.Profile

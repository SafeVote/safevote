import SafeVote.Profile.Parameters

/-! # Fixed-width little-endian words in the arithmetic benchmark

This is a mathematical model of the indices, shifts and integer casts in
`wasm/benchmark-hacl.c`. It does not link the C implementation, runtime
representation, compiler, HACL* arithmetic or execution time to this proof. -/

namespace SafeVote.Profile.FixedWords

/-- Word zero contains the least significant 32 bits. -/
def words (x count : Nat) : List UInt32 :=
  (List.range count).map fun i => (x >>> (32 * i)).toUInt32

/-- Start at the highest index and accumulate down to index zero. -/
def assemble (xs : List UInt32) : Nat :=
  xs.reverse.foldl (fun hi lo => (hi <<< 32) + lo.toNat) 0

theorem length_words (x count : Nat) : (words x count).length = count := by
  simp [words]

theorem word_at (x count i : Nat) (hi : i < count) :
    ((words x count)[i]'(by rwa [length_words])).toNat =
      x / 2 ^ (32 * i) % 2 ^ 32 := by
  simp [words, Nat.shiftRight_eq_div_pow, Nat.toUInt32_eq, UInt32.toNat_ofNat']

theorem word_bound (xs : List UInt32) (i : Nat) (hi : i < xs.length) :
    xs[i].toNat < 2 ^ 32 :=
  UInt32.toNat_lt _

private theorem words_succ (x n : Nat) :
    words x (n + 1) = x.toUInt32 :: words (x / 2 ^ 32) n := by
  have step (i : Nat) : 2 ^ (32 * (i + 1)) = 2 ^ 32 * 2 ^ (32 * i) := by
    rw [Nat.mul_succ, Nat.pow_add, Nat.mul_comm]
  simp only [words, List.range_succ_eq_map, List.map_cons, List.map_map, Function.comp_def,
    Nat.mul_zero, Nat.pow_zero, Nat.div_one, Nat.shiftRight_eq_div_pow, Nat.div_div_eq_div_mul,
    step]

private theorem assemble_cons (lo : UInt32) (xs : List UInt32) :
    assemble (lo :: xs) = lo.toNat + 2 ^ 32 * assemble xs := by
  simp only [assemble, List.foldl_reverse, List.foldr_cons, Nat.shiftLeft_eq]
  rw [Nat.add_comm, Nat.mul_comm]

/-- Outside the input range the model discards precisely the higher words. -/
theorem assemble_words (x count : Nat) :
    assemble (words x count) = x % 2 ^ (32 * count) := by
  induction count generalizing x with
  | zero => simp [assemble, words, Nat.mod_one]
  | succ n ih =>
    rw [words_succ, assemble_cons, ih, Nat.toUInt32_eq, UInt32.toNat_ofNat',
        Nat.mul_succ, Nat.add_comm (32 * n), Nat.pow_add, Nat.mod_mul]

theorem roundtrip_iff (x count : Nat) :
    assemble (words x count) = x ↔ x < 2 ^ (32 * count) := by
  rw [assemble_words]
  exact Nat.mod_eq_iff_lt (Nat.ne_of_gt (Nat.pow_pos (by decide)))

/-- Every fixed-width limb list is canonical at its own width, including
    any leading zero words at the high end of the buffer. -/
theorem words_assemble (xs : List UInt32) :
    words (assemble xs) xs.length = xs := by
  induction xs with
  | nil => rfl
  | cons lo tail ih =>
    rw [List.length_cons, words_succ, assemble_cons, Nat.add_mul_div_left _ _ (by decide),
      Nat.div_eq_of_lt lo.toNat_lt, Nat.zero_add, ih]
    congr 1
    apply UInt32.toNat_inj.mp
    rw [Nat.toUInt32_eq, UInt32.toNat_ofNat', Nat.add_mul_mod_self_left,
      Nat.mod_eq_of_lt lo.toNat_lt]

theorem assemble_bound (xs : List UInt32) : assemble xs < 2 ^ (32 * xs.length) :=
  (roundtrip_iff _ _).mp (congrArg assemble (words_assemble xs))

/-- The numerical guard conditions used for a 4096-bit modulus, reduced
    base, and at most 256-bit exponent suffice, including exponent zero. -/
theorem guarded_inputs {m a e : Nat}
    (width : m.log2 = 4095) (base : a < m) (exponent : e.log2 < 256) :
    assemble (words m 128) = m ∧ assemble (words a 128) = a ∧ assemble (words e 8) = e := by
  have fits := (Nat.log2_lt (k := 32 * 128) (Nat.ne_of_gt (Nat.zero_lt_of_lt base))).mp
    (by rw [width]; decide)
  refine ⟨(roundtrip_iff m 128).mpr fits, (roundtrip_iff a 128).mpr (Nat.lt_trans base fits),
    (roundtrip_iff e 8).mpr ?_⟩
  by_cases zero : e = 0
  · rw [zero]; exact Nat.pow_pos (by decide)
  · exact (Nat.log2_lt zero).mp exponent

private def GoodModulus (n : Nat) : Prop := 2 ^ 4095 ≤ n ∧ n % 2 = 1

set_option exponentiation.threshold 4096 in
private theorem modulus_bits : GoodModulus p := by
  unfold p ElectionGuard.standardGroup
  dsimp only
  change GoodModulus (num (limbBytes _))
  rewrite [num_limbBytes]
  unfold GoodModulus
  decide +kernel

set_option exponentiation.threshold 4096 in
/-- The fixed group modulus passes the two numerical context guards
    (bit length and low bit) used in the benchmark. -/
theorem context_guards : p.log2 = 4095 ∧ p.toUInt32 &&& 1 = 1 := by
  have bits : 2 ^ 4095 ≤ p ∧ p % 2 = 1 := modulus_bits
  have upper := p_fits
  rw [show (256 : Nat) = 2 ^ 8 by decide, ← Nat.pow_mul] at upper
  have pos := Nat.ne_of_gt p_pos
  refine ⟨Nat.le_antisymm (Nat.le_of_lt_succ ((Nat.log2_lt pos).mpr upper))
    ((Nat.le_log2 pos).mpr bits.1), ?_⟩
  apply UInt32.toNat_inj.mp
  rw [UInt32.toNat_and, UInt32.toNat_one, Nat.and_one_is_mod, Nat.toUInt32_eq,
    UInt32.toNat_ofNat', Nat.mod_mod_of_dvd _ (by decide : 2 ∣ 2 ^ 32)]
  exact bits.2

/-- This includes zero, every scalar below q, and q itself in the public
    subgroup membership check. The base must already be reduced. -/
theorem power_guards {a e : Nat} (base : a < p) (exponent : e ≤ q) :
    p.log2 = 4095 ∧ p.toUInt32 &&& 1 = 1 ∧ a < p ∧ e.log2 < 256 := by
  refine ⟨context_guards.1, context_guards.2, base, ?_⟩
  by_cases zero : e = 0
  · rw [zero]; decide
  · exact (Nat.log2_lt zero).mpr (Nat.lt_of_le_of_lt exponent q_fits)

/-- The modulus represents the value in the Montgomery context. Live,
    separate buffers and a valid context remain obligations of the foreign
    implementation and its caller. -/
private def exponentContract (count : Nat)
    (run : List UInt32 → List UInt32 → List UInt32 → List UInt32) : Prop :=
  ∀ m a e, m.length = 128 → a.length = 128 → e.length = count →
    1 < assemble m → assemble m % 2 = 1 → assemble a < assemble m →
    assemble e < 2 ^ (32 * count) →
    (run m a e).length = 128 ∧ assemble (run m a e) = assemble a ^ assemble e % assemble m

/-- Numerical contract for the scalar path with eight 32-bit exponent words. -/
def PowerContract (run : List UInt32 → List UInt32 → List UInt32 → List UInt32) : Prop :=
  exponentContract 8 run

/-- Separate contract for the call with a 4096-bit exponent buffer. The
    adapter only uses this call for the public readiness cofactor. -/
def WideExponentContract (run : List UInt32 → List UInt32 → List UInt32 → List UInt32) : Prop :=
  exponentContract 128 run

set_option exponentiation.threshold 4096 in
private theorem modulus_fits : p < 2 ^ 4096 := by
  have h := p_fits
  rw [show (256 : Nat) = 2 ^ 8 by decide, ← Nat.pow_mul] at h
  exact h

set_option exponentiation.threshold 4096 in
private theorem power_eq_at {run : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    {count : Nat} (spec : exponentContract count run) {a e : Nat} (base : a < p)
    (exponent : e < 2 ^ (32 * count)) :
    run (words p 128) (words a 128) (words e count) = words (power a e) 128 := by
  have hm := (roundtrip_iff p 128).mpr modulus_fits
  have ha := (roundtrip_iff a 128).mpr (Nat.lt_trans base modulus_fits)
  have he := (roundtrip_iff e count).mpr exponent
  have h := spec (words p 128) (words a 128) (words e count)
    (length_words ..) (length_words ..) (length_words ..)
  rw [hm, ha, he] at h
  obtain ⟨len, eq⟩ := h one_lt_p modulus_bits.2 base exponent
  have out := words_assemble (run (words p 128) (words a 128) (words e count))
  rw [eq, len] at out
  rw [power, Nat.powMod_def]
  exact out.symm

/-- Any implementation satisfying the numerical contract computes the
    same group power as Lean after these two conversions. This is a
    conditional theorem. It introduces no axiom about a particular library. -/
theorem power_eq {run : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    (spec : PowerContract run) {a e : Nat} (base : a < p) (exponent : e < 2 ^ 256) :
    run (words p 128) (words a 128) (words e 8) = words (power a e) 128 :=
  power_eq_at (count := 8) spec base exponent

set_option exponentiation.threshold 4096 in
/-- Exact reconstruction under the numerical backend contract. This does
    not assert that a particular C implementation satisfies that contract. -/
theorem assemble_power {run : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    (spec : PowerContract run) {a e : Nat} (base : a < p) (exponent : e ≤ q) :
    assemble (run (words p 128) (words a 128) (words e 8)) = power a e := by
  obtain ⟨width, _, _, fits⟩ := power_guards base exponent
  have modulus := (guarded_inputs width base fits).1
  have reduced : power a e < p := by
    rw [power, Nat.powMod_def]
    exact Nat.mod_lt _ p_pos
  rw [power_eq spec base (Nat.lt_of_le_of_lt exponent q_fits)]
  exact (roundtrip_iff _ _).mpr (Nat.lt_trans reduced ((roundtrip_iff _ _).mp modulus))

/-! ## Public hash-to-group exponent used by ReadyBase.candidate -/

set_option exponentiation.threshold 4096 in
theorem cofactor_fits : (p - 1) / q < 2 ^ 4096 :=
  Nat.lt_of_le_of_lt (Nat.le_trans (Nat.div_le_self _ _) (Nat.sub_le _ _)) modulus_fits

set_option exponentiation.threshold 4096 in
/-- This exponent takes the wide branch of the adapter. -/
theorem cofactor_wide : 256 ≤ ((p - 1) / q).log2 := by
  have lower : 2 ^ 256 ≤ (p - 1) / q := by
    apply (Nat.le_div_iff_mul_le q_pos).mpr
    apply Nat.le_sub_one_of_lt
    calc
      2 ^ 256 * q ≤ 2 ^ 256 * 2 ^ 256 := Nat.mul_le_mul_left _ (Nat.le_of_lt q_fits)
      _ = 2 ^ (256 + 256) := (Nat.pow_add ..).symm
      _ < 2 ^ 4095 := Nat.pow_lt_pow_right (by decide) (by decide)
      _ ≤ p := modulus_bits.1
  exact (Nat.le_log2 (Nat.ne_of_gt (Nat.lt_of_lt_of_le (Nat.pow_pos (by decide)) lower))).mpr lower

set_option exponentiation.threshold 4096 in
/-- Only the public cofactor is admitted here, with any reduced base. -/
theorem cofactor_power_eq {run : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    (spec : WideExponentContract run) {a : Nat} (base : a < p) :
    run (words p 128) (words a 128) (words ((p - 1) / q) 128) =
      words (power a ((p - 1) / q)) 128 :=
  power_eq_at (count := 128) spec base cofactor_fits

set_option exponentiation.threshold 4096 in
theorem assemble_cofactor_power {run : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    (spec : WideExponentContract run) {a : Nat} (base : a < p) :
    assemble (run (words p 128) (words a 128) (words ((p - 1) / q) 128)) =
      power a ((p - 1) / q) := by
  rw [cofactor_power_eq spec base, roundtrip_iff, power, Nat.powMod_def]
  exact Nat.lt_trans (Nat.mod_lt _ p_pos) modulus_fits

end SafeVote.Profile.FixedWords

namespace SafeVote.Profile.FixedWords.Wide

/-- The native benchmark takes 64-bit limbs, least significant first. -/
def words (x count : Nat) : List UInt64 :=
  (List.range count).map fun i => (x >>> (64 * i)).toUInt64

def assemble (xs : List UInt64) : Nat :=
  xs.reverse.foldl (fun hi lo => (hi <<< 64) + lo.toNat) 0

/-- Every wide conversion has exactly the effect of twice as many 32-bit words,
    including truncation for values outside the buffer. -/
theorem bridge (x count : Nat) :
    assemble (words x count) = FixedWords.assemble (FixedWords.words x (2 * count)) := by
  rw [FixedWords.assemble_words, ← Nat.mul_assoc]
  change assemble (words x count) = x % 2 ^ (64 * count)
  induction count generalizing x with
  | zero => simp [assemble, words, Nat.mod_one]
  | succ n ih =>
    have step (i : Nat) : 2 ^ (64 * (i + 1)) = 2 ^ 64 * 2 ^ (64 * i) := by
      rw [Nat.mul_succ, Nat.pow_add, Nat.mul_comm]
    have split : words x (n + 1) = x.toUInt64 :: words (x / 2 ^ 64) n := by
      simp only [words, List.range_succ_eq_map, List.map_cons, List.map_map, Function.comp_def,
        Nat.mul_zero, Nat.pow_zero, Nat.div_one, Nat.shiftRight_eq_div_pow, Nat.div_div_eq_div_mul,
        step]
    have cons (lo : UInt64) (xs : List UInt64) :
        assemble (lo :: xs) = lo.toNat + 2 ^ 64 * assemble xs := by
      simp only [assemble, List.foldl_reverse, List.foldr_cons, Nat.shiftLeft_eq]
      rw [Nat.add_comm, Nat.mul_comm]
    rw [split, cons, ih, Nat.toUInt64_eq, UInt64.toNat_ofNat', step, Nat.mod_mul]

theorem roundtrip_iff (x count : Nat) :
    assemble (words x count) = x ↔ x < 2 ^ (64 * count) := by
  rw [bridge, FixedWords.roundtrip_iff, ← Nat.mul_assoc]

/-- Only the numerical contract of the native 64-bit benchmark. -/
def PowerContract (run : List UInt64 → List UInt64 → List UInt64 → List UInt64) : Prop :=
  ∀ m a e, m.length = 64 → a.length = 64 → e.length = 4 →
    1 < assemble m → assemble m % 2 = 1 → assemble a < assemble m →
    assemble e < 2 ^ 256 →
    (run m a e).length = 64 ∧ assemble (run m a e) = assemble a ^ assemble e % assemble m

theorem assemble_power {run : List UInt64 → List UInt64 → List UInt64 → List UInt64}
    (spec : PowerContract run) {a e : Nat} (base : a < p) (exponent : e ≤ q) :
    assemble (run (words p 64) (words a 64) (words e 4)) = power a e := by
  obtain ⟨width, bit, _, fits⟩ := power_guards base exponent
  obtain ⟨hm, ha, he⟩ := guarded_inputs width base fits
  have odd := congrArg UInt32.toNat bit
  rw [UInt32.toNat_and, UInt32.toNat_one, Nat.and_one_is_mod, Nat.toUInt32_eq,
    UInt32.toNat_ofNat', Nat.mod_mod_of_dvd _ (by decide : 2 ∣ 2 ^ 32)] at odd
  have h := spec (words p 64) (words a 64) (words e 4)
    (by simp [words]) (by simp [words]) (by simp [words])
  rw [bridge, bridge, bridge, show 2 * 64 = 128 by rfl, show 2 * 4 = 8 by rfl, hm, ha, he] at h
  rw [power, Nat.powMod_def]
  exact (h one_lt_p odd base (Nat.lt_of_le_of_lt exponent q_fits)).2

end SafeVote.Profile.FixedWords.Wide

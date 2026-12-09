import SafeVote.Profile.Suite

/-! # Lifted ElGamal over a suite

A ciphertext is a pair of group elements. This file defines the encryption of
a number in the exponent of the generator and proves what the tally relies on:
ciphertexts under one key multiply to the encryption of the sum, and a
ciphertext determines the number it encrypts, below the order.

Every theorem takes a suite and its laws. The key must pass the membership
test. Nothing says that a ciphertext hides its number. -/

namespace SafeVote.Profile.Suite
variable {G : Type}

/-! ## Ciphertexts -/

/-- Ciphertexts multiply component by component. -/
def times (S : Suite G) (x y : Cipher G) : Cipher G := ⟨S.mul x.a y.a, S.mul x.b y.b⟩

/-- The product of a list of ciphertexts, starting from the pair of ones. -/
def product (S : Suite G) (xs : List (Cipher G)) : Cipher G := xs.foldl S.times ⟨S.one, S.one⟩

/-- The bytes of a ciphertext: both components in the fixed-width encoding. -/
def cipherBytes (S : Suite G) (ct : Cipher G) : Bytes := S.encode ct.a ++ S.encode ct.b

/-- Both components pass the membership test. -/
def InGroup (S : Suite G) (ct : Cipher G) : Prop := S.member ct.a = true ∧ S.member ct.b = true

/-- The check a verifier runs on a ciphertext it reads. Both components are
    members and the first is not one. -/
def validCipher [BEq G] (S : Suite G) (ct : Cipher G) : Bool :=
  ct.a != S.one && S.member ct.a && S.member ct.b

/-- A lifted ElGamal encryption of the number `m` under `key` with nonce `r`. -/
def lifted (S : Suite G) (key : G) (r m : Nat) : Cipher G :=
  ⟨S.power S.g r, S.mul (S.power key r) (S.power S.g m)⟩

/-- `ct` is a lifted encryption of the number `m` under `key`, for some nonce. -/
def Encrypts (S : Suite G) (key : G) (ct : Cipher G) (m : Nat) : Prop := ∃ r, ct = S.lifted key r m

/-- `ct` is a lifted encryption of zero or of one under `key`. -/
def EncryptsBit (S : Suite G) (key : G) (ct : Cipher G) : Prop :=
  S.Encrypts key ct 0 ∨ S.Encrypts key ct 1

open Classical in
/-- The number of ciphertexts in the list that encrypt one under `key`. -/
noncomputable def ones (S : Suite G) (key : G) (cts : List (Cipher G)) : Nat :=
  cts.countP fun ct => decide (S.Encrypts key ct 1)

/-- `validCipher` checks that both components are members. It also checks that
    the first is not one, which soundness does not use. -/
theorem valid_inGroup [BEq G] {S : Suite G} {ct : Cipher G} (h : S.validCipher ct = true) :
    S.InGroup ct := by
  simp only [validCipher, Bool.and_eq_true] at h
  exact ⟨h.1.2, h.2⟩

/-- Ciphertexts that each encrypt zero or one are lifted encryptions of
    numbers that are at most one. -/
theorem bits_parts {S : Suite G} {key : G} {cts : List (Cipher G)}
    (h : ∀ ct ∈ cts, S.EncryptsBit key ct) :
    ∃ parts : List (Nat × Nat), cts = parts.map (fun x => S.lifted key x.1 x.2) ∧
      ∀ x ∈ parts, x.2 ≤ 1 := by
  induction cts with
  | nil => exact ⟨[], rfl, fun _ hx => absurd hx List.not_mem_nil⟩
  | cons ct cts ih =>
    obtain ⟨parts, hparts, hbits⟩ := ih (fun c hc => h c (List.mem_cons_of_mem _ hc))
    have hcons : ∀ (r m : Nat), m ≤ 1 → ct = S.lifted key r m →
        ∃ parts : List (Nat × Nat), ct :: cts = parts.map (fun x => S.lifted key x.1 x.2) ∧
          ∀ x ∈ parts, x.2 ≤ 1 := by
      intro r m hm hct
      refine ⟨(r, m) :: parts, by rw [List.map_cons, ← hparts, hct], ?_⟩
      intro x hx
      rcases List.mem_cons.mp hx with rfl | hmem
      · exact hm
      · exact hbits x hmem
    rcases h ct (List.mem_cons_self ..) with ⟨r, hr⟩ | ⟨r, hr⟩
    · exact hcons r 0 (Nat.zero_le 1) hr
    · exact hcons r 1 (Nat.le_refl 1) hr

/-- Numbers that are each at most one sum to at most their count. -/
theorem sum_le_length {parts : List (Nat × Nat)} (h : ∀ x ∈ parts, x.2 ≤ 1) :
    (parts.map (·.2)).sum ≤ parts.length := by
  induction parts with
  | nil => exact Nat.le_refl 0
  | cons x xs ih =>
    have hx := h x (List.mem_cons_self ..)
    have hxs := ih (fun y hy => h y (List.mem_cons_of_mem _ hy))
    simp only [List.map_cons, List.sum_cons, List.length_cons]
    omega

namespace Laws
variable {S : Suite G}

/-! ## Membership -/

theorem times_inGroup (L : S.Laws) {x y : Cipher G} (hx : S.InGroup x) (hy : S.InGroup y) :
    S.InGroup (S.times x y) :=
  ⟨L.member_mul hx.1 hy.1, L.member_mul hx.2 hy.2⟩

theorem one_inGroup (L : S.Laws) : S.InGroup ⟨S.one, S.one⟩ := ⟨L.member_one, L.member_one⟩

/-- The product of ciphertexts in the group is in the group. -/
theorem product_inGroup (L : S.Laws) {cts : List (Cipher G)} (h : ∀ ct ∈ cts, S.InGroup ct) :
    S.InGroup (S.product cts) := by
  unfold product
  suffices hall : ∀ acc : Cipher G, S.InGroup acc → S.InGroup (cts.foldl S.times acc) from
    hall _ L.one_inGroup
  induction cts with
  | nil => exact fun acc hacc => hacc
  | cons ct cts ih =>
    intro acc hacc
    exact ih (fun c hc => h c (List.mem_cons_of_mem _ hc)) _
      (L.times_inGroup hacc (h ct (List.mem_cons_self ..)))

theorem lifted_inGroup (L : S.Laws) {key : G} (hkey : S.member key = true) (r m : Nat) :
    S.InGroup (S.lifted key r m) :=
  ⟨by member_of L, by member_of L⟩

theorem encrypts_inGroup (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G}
    {m : Nat} (h : S.Encrypts key ct m) : S.InGroup ct := by
  obtain ⟨r, rfl⟩ := h
  exact L.lifted_inGroup hkey r m

/-! ## Encryptions multiply -/

/-- The product law. Two lifted encryptions under one key multiply to the
    lifted encryption of the sum, with the sum of the nonces. -/
theorem lifted_times (L : S.Laws) {key : G} (hkey : S.member key = true) (r₁ m₁ r₂ m₂ : Nat) :
    S.times (S.lifted key r₁ m₁) (S.lifted key r₂ m₂) = S.lifted key (r₁ + r₂) (m₁ + m₂) := by
  simp only [times, lifted]
  rw [L.mul_mul_mul_comm (by member_of L) (by member_of L) (by member_of L) (by member_of L),
    L.power_add L.member_g, L.power_add hkey, L.power_add L.member_g]

theorem lifted_zero_zero (L : S.Laws) {key : G} (hkey : S.member key = true) :
    S.lifted key 0 0 = ⟨S.one, S.one⟩ := by
  simp only [lifted]
  rw [L.power_zero L.member_g, L.power_zero hkey, L.mul_one L.member_one]

private theorem fold_lifted (L : S.Laws) {key : G} (hkey : S.member key = true)
    (parts : List (Nat × Nat)) (r m : Nat) :
    (parts.map fun x => S.lifted key x.1 x.2).foldl S.times (S.lifted key r m) =
      S.lifted key (r + (parts.map (·.1)).sum) (m + (parts.map (·.2)).sum) := by
  induction parts generalizing r m with
  | nil => rfl
  | cons x xs ih =>
    simp only [List.map_cons, List.foldl_cons, List.sum_cons]
    rw [L.lifted_times hkey, ih, Nat.add_assoc, Nat.add_assoc]

/-- The product of lifted encryptions under one key is the lifted encryption
    of the sum, with the sum of the nonces. -/
theorem product_lifted (L : S.Laws) {key : G} (hkey : S.member key = true)
    (parts : List (Nat × Nat)) :
    S.product (parts.map fun x => S.lifted key x.1 x.2) =
      S.lifted key (parts.map (·.1)).sum (parts.map (·.2)).sum := by
  rw [product, ← L.lifted_zero_zero hkey, L.fold_lifted hkey, Nat.zero_add, Nat.zero_add]

/-! ## A ciphertext determines its number -/

/-- Two lifted encryptions under one key that are the same ciphertext encrypt
    the same number, for numbers below `q`. -/
theorem lifted_number (L : S.Laws) {key : G} (hkey : S.member key = true) {r r' m m' : Nat}
    (hm : m < S.q) (hm' : m' < S.q) (h : S.lifted key r m = S.lifted key r' m') : m = m' := by
  have ha : S.power S.g r = S.power S.g r' := congrArg Cipher.a h
  have hb : S.mul (S.power key r) (S.power S.g m) = S.mul (S.power key r') (S.power S.g m') :=
    congrArg Cipher.b h
  have hr : r % S.q = r' % S.q := (L.power_eq_power_iff L.member_g L.g_ne_one r r').mp ha
  rw [L.power_congr hkey hr] at hb
  exact L.g_log hm hm' (L.mul_left_cancel (by member_of L) (by member_of L) (by member_of L) hb)

/-- A ciphertext encrypts at most one number below `q`. -/
theorem encrypts_unique (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G}
    {m m' : Nat} (hm : m < S.q) (hm' : m' < S.q) (h : S.Encrypts key ct m)
    (h' : S.Encrypts key ct m') : m = m' := by
  obtain ⟨r, rfl⟩ := h
  obtain ⟨r', h'⟩ := h'
  exact L.lifted_number hkey hm hm' h'

/-- No ciphertext encrypts both zero and one. -/
theorem not_both (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G}
    (h0 : S.Encrypts key ct 0) (h1 : S.Encrypts key ct 1) : False :=
  absurd (L.encrypts_unique hkey L.q_pos L.one_lt_q h0 h1) (by decide)

/-! ## Counting the ciphertexts that encrypt one -/

/-- For lifted encryptions of numbers that are at most one, the sum of the
    numbers is the number of ciphertexts that encrypt one. -/
theorem ones_parts (L : S.Laws) {key : G} (hkey : S.member key = true)
    {parts : List (Nat × Nat)} (h : ∀ x ∈ parts, x.2 ≤ 1) :
    S.ones key (parts.map fun x => S.lifted key x.1 x.2) = (parts.map (·.2)).sum := by
  induction parts with
  | nil => rfl
  | cons x xs ih =>
    have hx := h x (List.mem_cons_self ..)
    have hxs := ih (fun y hy => h y (List.mem_cons_of_mem _ hy))
    unfold ones at hxs ⊢
    simp only [List.map_cons, List.sum_cons, List.countP_cons, hxs]
    obtain ⟨r, m⟩ := x
    have hm : m = 0 ∨ m = 1 := by
      have : m ≤ 1 := hx
      omega
    rcases hm with rfl | rfl
    · have hno : ¬ S.Encrypts key (S.lifted key r 0) 1 := fun h1 => L.not_both hkey ⟨r, rfl⟩ h1
      simp [hno]
    · have hyes : S.Encrypts key (S.lifted key r 1) 1 := ⟨r, rfl⟩
      simp [hyes, Nat.add_comm]

end Laws
end SafeVote.Profile.Suite

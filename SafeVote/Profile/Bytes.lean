import SafeVote.Profile.Crypto

/-! # Byte strings with fixed-width fields

Every proof hashes a byte string made of fields. A field of fixed width can be
cut off again, from either end. This file proves that, and that the
fixed-width encoding `fixed` of a number that fits its width determines the
number. A list of fields of one width, joined, determines the fields. Nothing
here is about a group. -/

namespace SafeVote.Profile

/-- Two concatenations that agree and are cut at the same place agree part by part. -/
theorem append_inj {a₁ a₂ b₁ b₂ : Bytes} (h : a₁ ++ b₁ = a₂ ++ b₂) (hsize : a₁.size = a₂.size) :
    a₁ = a₂ ∧ b₁ = b₂ := by
  have hdata : a₁.data.toList ++ b₁.data.toList = a₂.data.toList ++ b₂.data.toList := by
    rw [← Array.toList_append, ← Array.toList_append, ← ByteArray.data_append,
      ← ByteArray.data_append, h]
  have hlen : a₁.data.toList.length = a₂.data.toList.length := by
    rw [Array.length_toList, Array.length_toList, ByteArray.size_data, ByteArray.size_data, hsize]
  obtain ⟨ha, hb⟩ := List.append_inj hdata hlen
  exact ⟨ByteArray.ext (Array.toList_inj.mp ha), ByteArray.ext (Array.toList_inj.mp hb)⟩

/-- The same when the second parts have the same size. -/
theorem append_inj_right {a₁ a₂ b₁ b₂ : Bytes} (h : a₁ ++ b₁ = a₂ ++ b₂)
    (hsize : b₁.size = b₂.size) : a₁ = a₂ ∧ b₁ = b₂ := by
  have hs := congrArg ByteArray.size h
  simp only [ByteArray.size_append] at hs
  exact append_inj h (by omega)

/-! ## Joined fields -/

private theorem foldl_append (acc : Bytes) (chunks : List Bytes) :
    chunks.foldl (· ++ ·) acc = acc ++ join chunks := by
  unfold join
  induction chunks generalizing acc with
  | nil => exact ByteArray.append_empty.symm
  | cons c cs ih =>
    rw [List.foldl_cons, List.foldl_cons, ih, ih (ByteArray.empty ++ c),
      ByteArray.empty_append, ByteArray.append_assoc]

theorem join_cons (c : Bytes) (cs : List Bytes) : join (c :: cs) = c ++ join cs := by
  rw [join, List.foldl_cons, foldl_append, ByteArray.empty_append]

theorem join_append (xs ys : List Bytes) : join (xs ++ ys) = join xs ++ join ys := by
  induction xs with
  | nil => exact ByteArray.empty_append.symm
  | cons x xs ih => rw [List.cons_append, join_cons, join_cons, ih, ByteArray.append_assoc]

/-- Joined fields of one width take that width times their number. -/
theorem join_size {width : Nat} : ∀ {xs : List Bytes}, (∀ x ∈ xs, x.size = width) →
    (join xs).size = width * xs.length
  | [], _ => rfl
  | x :: xs, h => by
    rw [join_cons, ByteArray.size_append, h x (List.mem_cons_self ..),
      join_size fun y hy => h y (List.mem_cons_of_mem _ hy), List.length_cons, Nat.mul_succ,
      Nat.add_comm]

/-- Two lists of equally many fields of one width that join to the same bytes
    are the same list. -/
theorem join_injective {width : Nat} : ∀ {xs ys : List Bytes}, xs.length = ys.length →
    (∀ x ∈ xs, x.size = width) → (∀ y ∈ ys, y.size = width) → join xs = join ys → xs = ys
  | [], [], _, _, _, _ => rfl
  | [], _ :: _, h, _, _, _ => by simp at h
  | _ :: _, [], h, _, _, _ => by simp at h
  | x :: xs, y :: ys, hlen, hx, hy, h => by
    rw [join_cons, join_cons] at h
    obtain ⟨h1, h2⟩ := append_inj h
      ((hx x (List.mem_cons_self ..)).trans (hy y (List.mem_cons_self ..)).symm)
    rw [h1, join_injective (by simpa using hlen) (fun z hz => hx z (List.mem_cons_of_mem _ hz))
      (fun z hz => hy z (List.mem_cons_of_mem _ hz)) h2]

/-! ## Numbers of fixed width -/

theorem fixed_size (width n : Nat) : (fixed width n).size = width := by
  simp [fixed, ByteArray.size]

private theorem fixed_byte {width x y : Nat} (h : fixed width x = fixed width y) (k : Nat)
    (hk : k < width) : x >>> (8 * k) % 256 = y >>> (8 * k) % 256 := by
  have hdata := congrArg ByteArray.data h
  simp only [fixed] at hdata
  have hbyte := Array.map_inj_left.mp hdata (width - 1 - k) (Array.mem_range.mpr (by omega))
  rw [show width - 1 - (width - 1 - k) = k by omega] at hbyte
  have hnat := congrArg UInt8.toNat hbyte
  simpa only [Nat.toUInt8_eq, UInt8.toNat_ofNat', Nat.reducePow] using hnat

private theorem low_bytes {x y : Nat} : ∀ width : Nat,
    (∀ k, k < width → x >>> (8 * k) % 256 = y >>> (8 * k) % 256) →
      x % 256 ^ width = y % 256 ^ width
  | 0, _ => by simp only [Nat.pow_zero, Nat.mod_one]
  | width + 1, h => by
    have ih := low_bytes width (fun k hk => h k (Nat.lt_succ_of_lt hk))
    have hw := h width (Nat.lt_succ_self width)
    rw [Nat.shiftRight_eq_div_pow, Nat.shiftRight_eq_div_pow, Nat.pow_mul] at hw
    rw [Nat.pow_succ, Nat.mod_mul, Nat.mod_mul, ih]
    exact congrArg (fun t => y % 256 ^ width + 256 ^ width * t) hw

/-- Below `256 ^ width` the fixed-width encoding determines the number. -/
theorem fixed_injective {width x y : Nat} (hx : x < 256 ^ width) (hy : y < 256 ^ width)
    (h : fixed width x = fixed width y) : x = y := by
  have hlow := low_bytes width (fixed_byte h)
  rwa [Nat.mod_eq_of_lt hx, Nat.mod_eq_of_lt hy] at hlow

end SafeVote.Profile

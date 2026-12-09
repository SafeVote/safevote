import SafeVote.Cbor.Bytes

/-! # The head of an item

A head is one byte with the major type and the additional information, then
zero, one, two, four or eight bytes of argument. This file shows that `argument`
reads exactly the heads that `writeHead` writes. -/

namespace SafeVote.Cbor

/-! ## Numbers of a fixed width -/

/-- `n` in `count` bytes, most significant first. -/
def digits (count n : Nat) : ByteArray := writeNumber .empty count n

theorem writeNumber_eq (acc : ByteArray) (count n : Nat) :
    writeNumber acc count n = acc ++ digits count n := by
  induction count generalizing acc with
  | zero => exact ByteArray.append_empty.symm
  | succ k ih =>
    have hempty : digits (k + 1) n =
        ByteArray.empty.push (UInt8.ofNat (n / 256 ^ k)) ++ digits k n := by
      unfold digits
      rw [writeNumber, ih]
      rfl
    rw [writeNumber, ih, hempty, push_eq_append acc, ByteArray.append_assoc]

theorem digits_succ (k n : Nat) :
    digits (k + 1) n = ByteArray.empty.push (UInt8.ofNat (n / 256 ^ k)) ++ digits k n := by
  unfold digits
  rw [writeNumber, writeNumber_eq]
  rfl

theorem size_digits (k n : Nat) : (digits k n).size = k := by
  induction k with
  | zero => rfl
  | succ k ih => rw [digits_succ, ByteArray.size_append, size_one, ih, Nat.add_comm]

private theorem ofNat_add_mul (a x : Nat) : UInt8.ofNat (a * 256 + x) = UInt8.ofNat x := by
  rw [UInt8.ofNat_eq_iff_mod_eq_toNat, UInt8.toNat_ofNat']
  omega

/-- Only the low `k` bytes of a number reach its `k` digits. -/
theorem digits_mod (k a m : Nat) : digits k (a * 256 ^ k + m) = digits k m := by
  induction k generalizing a with
  | zero => rfl
  | succ k ih =>
    have hpow : a * 256 ^ (k + 1) + m = a * 256 * 256 ^ k + m := by
      rw [Nat.pow_succ, Nat.mul_assoc, Nat.mul_comm (256 ^ k) 256]
    rw [digits_succ, digits_succ, hpow, ih (a * 256), Nat.mul_comm (a * 256) (256 ^ k),
      Nat.mul_add_div (Nat.pow_pos (by decide)), ofNat_add_mul]

theorem number_acc (bs : ByteArray) (k pos acc : Nat) :
    number bs k pos acc = acc * 256 ^ k + number bs k pos 0 := by
  induction k generalizing pos acc with
  | zero => simp [number]
  | succ k ih =>
    rw [number, ih, number, ih (pos + 1) (0 * 256 + _), Nat.pow_succ, Nat.zero_mul, Nat.zero_add,
      Nat.add_mul, Nat.mul_assoc, Nat.mul_comm 256 (256 ^ k), Nat.add_assoc]

theorem number_succ (bs : ByteArray) (k pos : Nat) :
    number bs (k + 1) pos 0 = (byte bs pos).toNat * 256 ^ k + number bs k (pos + 1) 0 := by
  rw [number, number_acc, Nat.zero_mul, Nat.zero_add]

/-- The digits of what `number` reads are the bytes it read. -/
theorem digits_number {bs : ByteArray} (k pos : Nat) (h : pos + k ≤ bs.size) :
    digits k (number bs k pos 0) = bs.extract pos (pos + k) ∧ number bs k pos 0 < 256 ^ k := by
  induction k generalizing pos with
  | zero => exact ⟨by rw [Nat.add_zero, ByteArray.extract_same]; rfl, by simp [number]⟩
  | succ k ih =>
    obtain ⟨hdigits, hlt⟩ := ih (pos + 1) (by omega)
    have hbyte := UInt8.toNat_lt (byte bs pos)
    have hpos : 0 < 256 ^ k := Nat.pow_pos (by decide)
    refine ⟨?_, ?_⟩
    · rw [number_succ, digits_succ, digits_mod, hdigits, Nat.mul_comm, Nat.mul_add_div hpos,
        Nat.div_eq_of_lt hlt, Nat.add_zero, UInt8.ofNat_toNat, ← extract_one (by omega),
        ← extract_split (by omega) (by omega)]
      congr 1
      omega
    · rw [number_succ, Nat.pow_succ]
      calc (byte bs pos).toNat * 256 ^ k + number bs k (pos + 1) 0
          < (byte bs pos).toNat * 256 ^ k + 256 ^ k := Nat.add_lt_add_left hlt _
        _ = ((byte bs pos).toNat + 1) * 256 ^ k := by rw [Nat.add_mul, Nat.one_mul]
        _ ≤ 256 * 256 ^ k := Nat.mul_le_mul_right _ (by omega)
        _ = 256 ^ k * 256 := Nat.mul_comm _ _

/-- `number` reads back what `digits` wrote. -/
theorem number_digits {bs : ByteArray} (k pos n : Nat) (hn : n < 256 ^ k) (h : pos + k ≤ bs.size)
    (hbytes : bs.extract pos (pos + k) = digits k n) : number bs k pos 0 = n := by
  induction k generalizing pos n with
  | zero =>
    have : n = 0 := by simpa using hn
    simp [number, this]
  | succ k ih =>
    have hpos : 0 < 256 ^ k := Nat.pow_pos (by decide)
    rw [digits_succ] at hbytes
    obtain ⟨hfirst, hrest⟩ := extract_eq_append (by omega) h hbytes
    rw [size_one] at hfirst hrest
    rw [extract_one (by omega)] at hfirst
    have hhigh : n / 256 ^ k < 256 := by
      apply Nat.div_lt_of_lt_mul
      rw [Nat.pow_succ] at hn
      exact hn
    have hsplit : n = n / 256 ^ k * 256 ^ k + n % 256 ^ k := (Nat.div_add_mod' n (256 ^ k)).symm
    have hlow := ih (pos + 1) (n % 256 ^ k) (Nat.mod_lt _ hpos) (by omega)
      (by rw [hsplit, digits_mod] at hrest; rw [← hrest]; congr 1; omega)
    rw [number_succ, hlow, one_inj hfirst, UInt8.toNat_ofNat', Nat.mod_eq_of_lt hhigh]
    exact hsplit.symm

/-! ## Heads -/

/-- The head of an item with this major type and argument. -/
def head (major n : Nat) : ByteArray := writeHead .empty major n

/-- The additional information that announces the argument `n`. -/
def infoOf (n : Nat) : Nat :=
  if n < 24 then n else if n < 256 then 24 else if n < 65536 then 25
  else if n < 4294967296 then 26 else 27

/-- The bytes of the argument `n` after the first byte of its head. -/
def tailOf (n : Nat) : ByteArray :=
  if n < 24 then .empty else digits (width (infoOf n)) n

theorem infoOf_lt (n : Nat) : infoOf n < 28 := by
  unfold infoOf
  repeat' split
  all_goals omega

theorem head_eq (major n : Nat) :
    head major n = ByteArray.empty.push (UInt8.ofNat (major * 32 + infoOf n)) ++ tailOf n := by
  unfold head writeHead tailOf infoOf width
  split
  · exact ByteArray.append_empty.symm
  · split
    · rw [writeNumber_eq]; rfl
    · split
      · rw [writeNumber_eq]; rfl
      · split
        · rw [writeNumber_eq]; rfl
        · rw [writeNumber_eq]; rfl

theorem writeHead_eq (acc : ByteArray) (major n : Nat) :
    writeHead acc major n = acc ++ head major n := by
  unfold head writeHead
  split
  · exact push_eq_append _ _
  · split
    · rw [writeNumber_eq, writeNumber_eq (ByteArray.empty.push _), push_eq_append acc,
        ByteArray.append_assoc]
    · split
      · rw [writeNumber_eq, writeNumber_eq (ByteArray.empty.push _), push_eq_append acc,
          ByteArray.append_assoc]
      · split
        · rw [writeNumber_eq, writeNumber_eq (ByteArray.empty.push _), push_eq_append acc,
            ByteArray.append_assoc]
        · rw [writeNumber_eq, writeNumber_eq (ByteArray.empty.push _), push_eq_append acc,
            ByteArray.append_assoc]

theorem size_head (major n : Nat) : (head major n).size = 1 + (tailOf n).size := by
  rw [head_eq, ByteArray.size_append, size_one]

/-- A number in the range of one of the four longer forms is announced by that form. -/
theorem infoOf_eq {n info : Nat} (hlow : 24 ≤ info) (hhigh : info < 28)
    (hleast : least info ≤ n) (hlt : n < 256 ^ width info) :
    infoOf n = info ∧ ¬n < 24 ∧ n < 2 ^ 64 := by
  have hcases : info = 24 ∨ info = 25 ∨ info = 26 ∨ info = 27 := by omega
  unfold infoOf
  rcases hcases with rfl | rfl | rfl | rfl
  all_goals
    simp only [width, least, Nat.reduceEqDiff, ↓reduceIte, Nat.reducePow, Nat.pow_one]
      at hleast hlt
    repeat' split
    all_goals omega

/-- The range of the form that announces `n`, for `n` of 24 or more. -/
theorem infoOf_range {n : Nat} (hsmall : ¬n < 24) (hn : n < 2 ^ 64) :
    ¬infoOf n < 24 ∧ least (infoOf n) ≤ n ∧ n < 256 ^ width (infoOf n) := by
  unfold infoOf
  repeat' split
  all_goals simp only [width, least, Nat.reduceEqDiff, ↓reduceIte, Nat.reducePow, Nat.pow_one]
  all_goals omega

/-- What an accepted argument was read from: the bytes after the first byte are
    the tail of its own head, so the head is the shortest one for that number. -/
theorem argument_ok {bs : ByteArray} {stop : Nat} {short : Refusal} {info pos n next : Nat}
    (hstop : stop ≤ bs.size) (hpos : pos ≤ stop) (hinfo : info < 28)
    (h : argument bs stop short info pos = .ok (n, next)) :
    info = infoOf n ∧ n < 2 ^ 64 ∧ next = pos + (tailOf n).size ∧ next ≤ stop ∧
      bs.extract pos next = tailOf n := by
  unfold argument at h
  split at h
  · rename_i hsmall
    cases h
    have hinfoOf : infoOf info = info := by simp only [infoOf, hsmall, ↓reduceIte]
    have htail : tailOf info = ByteArray.empty := by simp only [tailOf, hsmall, ↓reduceIte]
    refine ⟨hinfoOf.symm, by omega, ?_, hpos, ?_⟩
    · rw [htail]; rfl
    · rw [htail, ByteArray.extract_same]
  · rename_i hlarge
    split at h
    · cases h
    · rename_i hfit
      obtain ⟨hdigits, hlt⟩ := digits_number (bs := bs) (width info) pos (by omega)
      dsimp only at h
      generalize number bs (width info) pos 0 = m at h hdigits hlt
      split at h
      · cases h
      · rename_i hleast
        cases h
        obtain ⟨hinfoOf, hn, hbound⟩ := infoOf_eq (by omega) hinfo (by omega) hlt
        have htail : tailOf n = digits (width info) n := by
          simp only [tailOf, hn, ↓reduceIte, hinfoOf]
        refine ⟨hinfoOf.symm, hbound, ?_, by omega, ?_⟩
        · rw [htail, size_digits]
        · rw [htail, hdigits]

/-- `argument` reads the tail of a head back: given the additional information
    of `n` and the bytes of its tail, it answers `n`. -/
theorem argument_tail {bs : ByteArray} {stop : Nat} {short : Refusal} {pos n : Nat}
    (hstop : stop ≤ bs.size) (hn : n < 2 ^ 64) (hfit : pos + (tailOf n).size ≤ stop)
    (hbytes : bs.extract pos (pos + (tailOf n).size) = tailOf n) :
    argument bs stop short (infoOf n) pos = .ok (n, pos + (tailOf n).size) := by
  unfold argument
  by_cases hsmall : n < 24
  · have hinfoOf : infoOf n = n := by simp only [infoOf, hsmall, ↓reduceIte]
    have htail : tailOf n = ByteArray.empty := by simp only [tailOf, hsmall, ↓reduceIte]
    simp only [hinfoOf, hsmall, ↓reduceIte, htail]
    rfl
  · have htail : tailOf n = digits (width (infoOf n)) n := by
      simp only [tailOf, hsmall, ↓reduceIte]
    rw [htail, size_digits] at hfit hbytes
    rw [htail, size_digits]
    obtain ⟨hinfo, hleast, hlt⟩ := infoOf_range hsmall hn
    have hread := number_digits (width (infoOf n)) pos n hlt (by omega) hbytes
    have hstop' : ¬stop < pos + width (infoOf n) := by omega
    have hleast' : ¬n < least (infoOf n) := by omega
    simp only [hinfo, ↓reduceIte, hstop', hread, hleast']

end SafeVote.Cbor

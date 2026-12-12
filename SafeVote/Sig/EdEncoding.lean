import SafeVote.Sig.Ed25519

/-! RFC 8032 §5.1.2. The first octet is the least significant digit in
    radix 256. These lemmas apply to any byte count, including zero. -/
namespace SafeVote.Sig.Ed25519

def littleEndian : List UInt8 → Nat
  | [] => 0
  | b :: bs => b.toNat + 256 * littleEndian bs

private theorem readSuffix (raw : Bytes) (i n acc : Nat) (full : i + n = raw.size) :
    (forIn (m := Id) (List.range' i n) acc (fun j a =>
      pure (.yield (a + raw[j]!.toNat <<< (8 * j))))) =
    acc + 256 ^ i * littleEndian (raw.data.toList.drop i) := by
  induction n generalizing i acc with
  | zero =>
    have endAt : raw.data.toList.length ≤ i := by simp; omega
    simp [List.drop_eq_nil_iff.mpr endAt, littleEndian]
    rfl
  | succ n ih =>
    have inside : i < raw.data.toList.length := by simp; omega
    have rest : (i+1)+n = raw.size := by omega
    rw [List.range'_succ,List.forIn_cons]
    change (forIn (m := Id) (List.range' (i+1) n)
      (acc + raw[i]!.toNat <<< (8*i)) _) = _
    rw [ih (i+1) _ rest,List.drop_eq_getElem_cons inside]
    simp only [littleEndian, Array.getElem_toList, getElem!_pos raw i (by omega),
      ByteArray.getElem_eq_getElem_data, Nat.shiftLeft_eq, Nat.pow_mul, Nat.pow_succ, Nat.mul_add]
    change acc + raw.data[i].toNat * (256 ^ i) + (256 ^ i * 256) * _ =
      acc + (256 ^ i * raw.data[i].toNat + 256 ^ i * (256 * _))
    ac_rfl

theorem toInt_eq_littleEndian (raw : Bytes) : toInt raw = littleEndian raw.data.toList := by
  simp only [toInt, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero,Nat.add_sub_cancel,Nat.div_one]
  simpa [Id.run] using congrArg Id.run (readSuffix raw 0 raw.size 0 (by simp))

private theorem littleEndian_lt (bytes : List UInt8) : littleEndian bytes < 256 ^ bytes.length := by
  induction bytes with
  | nil => decide
  | cons b bs ih =>
    have digit : b.toNat < 256 := b.toNat_lt
    simp only [littleEndian,List.length_cons,Nat.pow_succ]
    omega

/-- A width-w octet string fits in 8w bits. -/
theorem toInt_lt (raw : Bytes) : toInt raw < 256 ^ raw.size := by
  rw [toInt_eq_littleEndian]
  simpa using littleEndian_lt raw.data.toList

private theorem digits_injective {xs ys : List UInt8} (size : xs.length = ys.length)
    (same : littleEndian xs = littleEndian ys) : xs = ys := by
  induction xs generalizing ys with
  | nil => simpa using size.symm
  | cons a as ih =>
    cases ys with
    | nil => simp at size
    | cons b bs =>
      simp only [littleEndian] at same
      have aBound : a.toNat < 256 := a.toNat_lt
      have bBound : b.toNat < 256 := b.toNat_lt
      have head : a.toNat = b.toNat := by
        have h := congrArg (· % 256) same
        simpa only [Nat.add_mul_mod_self_left,Nat.mod_eq_of_lt aBound,Nat.mod_eq_of_lt bBound] using h
      have tail : littleEndian as = littleEndian bs := by omega
      rw [UInt8.toNat_inj.mp head, ih (by simpa using size) tail]

/-- A fixed width excludes alternate representations with extra high zero bytes. -/
theorem toInt_injective_of_size {x y : Bytes} (size : x.size = y.size) (same : toInt x = toInt y) :
    x = y := by
  rw [toInt_eq_littleEndian,toInt_eq_littleEndian] at same
  exact ByteArray.ext (Array.toList_inj.mp (digits_injective (by simpa using size) same))

end SafeVote.Sig.Ed25519

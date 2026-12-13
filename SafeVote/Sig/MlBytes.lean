import SafeVote.Sig.MlDsa

/-! FIPS 204 Algorithm 13 numbers the bits of each byte least significant first. -/
namespace SafeVote.Sig.MlSpec

private def prefixBits (v : ByteArray) (n : Nat) : Array Nat :=
  Array.ofFn fun i : Fin n => v[i.val / 8]!.toNat / 2^(i.val % 8) % 2

def bits (v : ByteArray) : Array Nat := prefixBits v (8 * v.size)

theorem bits_size (v : ByteArray) : (bits v).size = 8 * v.size := by simp [bits,prefixBits]

theorem bits_get (v : ByteArray) (i : Nat) (h : i < (bits v).size) :
    (bits v)[i] = v[i/8]!.toNat / 2^(i%8) % 2 := by simp [bits,prefixBits]

private theorem prefix_succ (v : ByteArray) (n : Nat) :
    prefixBits v (n+1) = (prefixBits v n).push (v[n/8]!.toNat / 2^(n%8) % 2) := by
  apply Array.ofFn_succ

private def step (acc : Array Nat × Nat) (_ : Nat) : Array Nat × Nat :=
  (acc.1.push (acc.2 % 2), acc.2 / 2)

private theorem byte_prefix (v : ByteArray) (i j : Nat) (bound : j ≤ 8) :
    (List.range j).foldl step (prefixBits v (8*i), v[i]!.toNat) =
      (prefixBits v (8*i+j), v[i]!.toNat / 2^j) := by
  induction j with
  | zero => simp
  | succ j ih =>
    rw [List.range_succ, List.foldl_append, ih (by omega)]
    simp only [List.foldl_cons,List.foldl_nil,step, Nat.add_succ, prefix_succ, Nat.div_div_eq_div_mul,
      Nat.pow_succ]
    rw [show (8*i+j)/8 = i by omega, show (8*i+j)%8 = j by omega]

private def readByte (v : ByteArray) (out : Array Nat) (i : Nat) : Array Nat :=
  ((List.range 8).foldl step (out,v[i]!.toNat)).1

private theorem outer (v : ByteArray) (n : Nat) :
    (List.range n).foldl (readByte v) #[] = prefixBits v (8*n) := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [List.range_succ,List.foldl_append,ih]
    simp only [List.foldl_cons,List.foldl_nil,readByte, byte_prefix v n 8 (by decide),Nat.mul_succ]

theorem bits_eq (v : ByteArray) : MlDsa.BytesToBits v = bits v := by
  calc
    _ = (List.range v.size).foldl (readByte v) #[] := by
      simp [MlDsa.BytesToBits, Std.Legacy.Range.forIn_eq_forIn_range',
        Std.Legacy.Range.size, List.range_eq_range']
      rfl
    _ = _ := outer v _

end SafeVote.Sig.MlSpec

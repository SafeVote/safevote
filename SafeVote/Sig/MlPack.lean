import SafeVote.Sig.MlPackBytes
import SafeVote.Sig.MlDispatch

/-! FIPS 204 Algorithms 9, 16 and 28. Each coefficient occupies a fixed
number of low bits, least significant bit first. Polynomials follow row order. -/
namespace SafeVote.Sig.MlSpec
open MlDsa

def lowBits (x width : Nat) : Array Nat :=
  Array.ofFn (fun j : Fin width => x / 2^j.val % 2)

private theorem shiftPrefix (x n : Nat) :
    (List.range n).foldl (fun (a : Nat × Array Nat) _ => (a.1 / 2, a.2.push (a.1 % 2)))
      (x, #[]) = (x / 2^n, lowBits x n) := by
  induction n with
  | zero => simp [lowBits]
  | succ n ih =>
    rw [List.range_succ, List.foldl_append, ih]
    simp only [List.foldl_cons, List.foldl_nil, Nat.div_div_eq_div_mul, Nat.pow_succ]
    exact congrArg (Prod.mk _) ((Array.ofFn_succ (f := fun j : Fin (n+1) => x / 2^j.val % 2)).symm)

theorem integerToBits_eq (x width : Nat) : IntegerToBits x width = lowBits x width := by
  simp only [IntegerToBits, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one, ← List.range_eq_range', List.forIn_pure_yield_eq_foldl]
  exact congrArg Prod.snd (shiftPrefix x width)

/-- Concatenate the low bits of all 256 coefficients and pack them into bytes. -/
def packedPoly (w : Poly) (width : Nat) : ByteArray :=
  packBytes ((Array.range 256).flatMap fun i => lowBits w[i]! width)

theorem simpleBitPack_eq (w : Poly) (b : Nat) : SimpleBitPack w b = packedPoly w (bitlen b) := by
  simp only [SimpleBitPack, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one, ← List.range_eq_range', List.forIn_pure_yield_eq_foldl,
    integerToBits_eq, bitsToBytes_eq]
  unfold packedPoly
  apply congrArg packBytes
  rw [Array.flatMap_eq_foldl, ← Array.foldl_toList, Array.toList_range]
  rfl

/-- FIPS 204 Table 1 fixes six bits per high part for ML-DSA-44 and four for
ML-DSA-65 and -87. -/
def highWidth : MlDispatch.Instance → Nat
  | .m44 => 6
  | .m65 | .m87 => 4

theorem highWidth_eq (i : MlDispatch.Instance) :
    bitlen ((q - 1) / (2 * i.params.γ2) - 1) = highWidth i := by cases i <;> decide

def highBytes (i : MlDispatch.Instance) (w : Array Poly) : ByteArray :=
  ((List.range i.params.k).map fun j => packedPoly w[j]! (highWidth i)).foldl (· ++ ·) ByteArray.empty

theorem w1Encode_eq (i : MlDispatch.Instance) (w : Array Poly) :
    w1Encode i.params w = highBytes i w := by
  simp only [w1Encode, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one, ← List.range_eq_range', List.forIn_pure_yield_eq_foldl,
    simpleBitPack_eq, highWidth_eq, highBytes, List.foldl_map]
  rfl

end SafeVote.Sig.MlSpec

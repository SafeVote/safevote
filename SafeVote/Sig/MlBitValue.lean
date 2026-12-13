import SafeVote.Sig.MlDsa

/-! FIPS 204 Algorithm 10 reads the least significant bit at index zero. -/
namespace SafeVote.Sig.MlSpec

def bitValue (bits : Array Nat) (width : Nat) : Nat :=
  ((List.range width).map (fun j => bits[j]! * 2^j)).sum

private theorem bitValue_succ (bits : Array Nat) (n : Nat) :
    bitValue bits (n + 1) = bitValue bits n + bits[n]! * 2^n := by
  simp [bitValue, List.range_succ, List.sum_append]

private theorem remaining (bits : Array Nat) (width n start acc : Nat)
    (first : 1 ≤ start) (finish : start + n = width + 1) :
    (forIn (m := Id) (List.range' start n) acc
      (fun i x => pure (.yield (2*x + bits[width-i]!)))).run =
        acc * 2^n + bitValue bits n := by
  induction n generalizing start acc with
  | zero => simp [bitValue]
  | succ n ih =>
    rw [List.range'_succ, List.forIn_cons]
    change (forIn (m := Id) (List.range' (start+1) n) (2*acc + bits[width-start]!) _).run = _
    rw [ih _ _ (by omega) (by omega), show width-start = n by omega,
      bitValue_succ, Nat.add_mul, Nat.pow_succ]
    ac_rfl

theorem bitsToInteger_eq (bits : Array Nat) (width : Nat) :
    MlDsa.BitsToInteger bits width = bitValue bits width := by
  simp only [MlDsa.BitsToInteger, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size]
  simpa using remaining bits width width 1 0 (by decide) (by omega)

end SafeVote.Sig.MlSpec

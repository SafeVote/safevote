import SafeVote.Sig.Keccak

/-! The FIPS 202 §3.2.5 register is indexed in string order. Unrolling its
eight taps gives a direct specification of each bit used in the iota step. -/
namespace SafeVote.Sig.KeccakSpec

private structure Register where
  b0 : Bool
  b1 : Bool
  b2 : Bool
  b3 : Bool
  b4 : Bool
  b5 : Bool
  b6 : Bool
  b7 : Bool

private def Register.step (r : Register) : Register :=
  ⟨r.b7, r.b0, r.b1, r.b2, r.b3 ^^ r.b7, r.b4 ^^ r.b7, r.b5 ^^ r.b7, r.b6⟩

private def Register.array (r : Register) : Array Bool :=
  #[r.b0, r.b1, r.b2, r.b3, r.b4, r.b5, r.b6, r.b7]

private def initial : Register := ⟨true, false, false, false, false, false, false, false⟩

private def advance : Nat → Register → Register
  | 0, r => r
  | n + 1, r => advance n r.step

private def bit (t : Nat) : Bool := (advance (t % 255) initial).b0

private def tap (r : Array Bool) (n : Nat) : Array Bool := r.set! n (r[n]! ^^ r[8]!)

private def update (a : Array Bool) : Array Bool :=
  let r := tap (#[false] ++ a) 0
  let r := tap r 4
  let r := tap r 5
  (tap r 6).extract 0 8

private theorem prepend (r : Register) : #[false] ++ r.array =
    #[false,r.b0,r.b1,r.b2,r.b3,r.b4,r.b5,r.b6,r.b7] := rfl

private theorem tap0 (a b c d e f g h i : Bool) : tap #[a,b,c,d,e,f,g,h,i] 0 =
    #[a ^^ i,b,c,d,e,f,g,h,i] := rfl

private theorem tap4 (a b c d e f g h i : Bool) : tap #[a,b,c,d,e,f,g,h,i] 4 =
    #[a,b,c,d,e ^^ i,f,g,h,i] := rfl

private theorem tap5 (a b c d e f g h i : Bool) : tap #[a,b,c,d,e,f,g,h,i] 5 =
    #[a,b,c,d,e,f ^^ i,g,h,i] := rfl

private theorem tap6 (a b c d e f g h i : Bool) : tap #[a,b,c,d,e,f,g,h,i] 6 =
    #[a,b,c,d,e,f,g ^^ i,h,i] := rfl

private theorem update_array (r : Register) : update r.array = r.step.array := by
  simp only [update, prepend, tap0, tap4, tap5, tap6]
  rw [Bool.false_xor]
  rfl

private theorem iterate (n start : Nat) (r : Register) :
    (forIn (m := Id) (List.range' start n) r.array
      (fun _ a => pure (.yield (update a)))).run = (advance n r).array := by
  induction n generalizing start r with
  | zero => rfl
  | succ n ih =>
    rw [List.range'_succ, List.forIn_cons]
    change (forIn (m := Id) (List.range' (start + 1) n) (update r.array) _).run = _
    rw [update_array]
    exact ih _ _

private theorem rc_eq (t : Nat) : Keccak.rc t = bit t := by
  by_cases h : t % 255 = 0
  · simp [Keccak.rc, bit, h, advance, initial]
  · simp only [Keccak.rc, beq_iff_eq, h, ↓reduceIte, Std.Legacy.Range.forIn_eq_forIn_range',
      Std.Legacy.Range.size, Nat.sub_zero, Nat.add_one_sub_one, Nat.div_one]
    change ((forIn (m := Id) (List.range' 0 (t % 255)) initial.array
      (fun _ a => pure (.yield (update a)))).run)[0]! = _
    rw [iterate]
    rfl

/-- Algorithm 6 assigns register outputs to lane positions 0, 1, 3, 7, 15, 31 and 63. -/
def roundK (i : Nat) : BitVec 64 := Id.run do
  let mut word : UInt64 := 0
  for j in [0:7] do
    if bit (j + 7 * i) then word := word ||| ((1 : UInt64) <<< (2 ^ j - 1).toUInt64)
  return word.toBitVec

theorem roundK_eq (i : Nat) (h : i < 24) : (Keccak.roundConstants[i]!).toBitVec = roundK i := by
  have hi : i < Keccak.roundConstants.size := by simpa [Keccak.roundConstants] using h
  rw [getElem!_pos Keccak.roundConstants i hi]
  change (((Array.range 24).map Keccak.RC)[i]'(by simpa using h)).toBitVec = _
  rw [Array.getElem_map, Array.getElem_range]
  unfold Keccak.RC roundK
  rw [show Keccak.rc = bit from funext rc_eq]
  rfl

end SafeVote.Sig.KeccakSpec

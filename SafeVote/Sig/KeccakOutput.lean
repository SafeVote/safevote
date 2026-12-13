import SafeVote.Sig.KeccakRound
import SafeVote.Sig.KeccakLane
import SafeVote.Sig.KeccakSqueeze

/-! The output of SHAKE is a stream. Byte n comes from the first r bytes
of the state after n / r further permutations (FIPS 202, Algorithm 8).
The cursor in the executable delays the permutation until the next read. -/
namespace SafeVote.Sig.KeccakSpec

def stateAt (A : Grid) : Nat → Grid
  | 0 => A
  | k+1 => permute (stateAt A k)

def byteAt (A : Grid) (p : Nat) : UInt8 :=
  digit (A ⟨p / 8 % 5, by omega⟩ ⟨p / 40 % 5, by omega⟩) (p % 8)

def streamByte (A : Grid) (r n : Nat) : UInt8 :=
  byteAt (stateAt A (n / r)) (n % r)

def output (A : Grid) (r off len : Nat) : ByteArray :=
  ((List.range len).map fun j => streamByte A r (off + j)).toByteArray

def Cursor (A : Grid) (r n : Nat) (s : Keccak.Sponge) : Prop :=
  s.r = r ∧ s.pos ≤ r ∧ ∃ k, n = r*k + s.pos ∧ view s.S = stateAt A k

private theorem read_eq (S : Keccak.State) (p : Nat) (hp : p < 200) :
    (S.lane (p / 8 % 5) (p / 40) >>> (8 * (p % 8)).toUInt64).toUInt8 = byteAt (view S) p := by
  rw [digit_eq _ _ (by omega)]
  simp only [byteAt, view, Nat.mod_eq_of_lt (show p/40 < 5 by omega)]

private theorem in_block {A : Grid} {r n k p : Nat} {S : Keccak.State}
    (hr : r ≤ 200) (hp : p < r) (hn : n = r*k + p) (hs : view S = stateAt A k) :
    (S.lane (p / 8 % 5) (p / 40) >>> (8 * (p % 8)).toUInt64).toUInt8 = streamByte A r n ∧
    Cursor A r (n+1) ⟨S, r, p+1⟩ := by
  constructor
  · rw [read_eq _ _ (by omega), hs, streamByte, hn, Nat.mul_add_mod, Nat.mod_eq_of_lt hp,
      Nat.mul_add_div (by omega), Nat.div_eq_of_lt hp, Nat.add_zero]
  · exact ⟨rfl, hp, k, by dsimp; omega, hs⟩

theorem next_eq {A : Grid} {r n : Nat} {s : Keccak.Sponge}
    (hr : 0 < r) (bound : r ≤ 200) (h : Cursor A r n s) :
    (next s).1 = streamByte A r n ∧ Cursor A r (n+1) (next s).2 := by
  obtain ⟨rate, pos, k, hn, hs⟩ := h
  by_cases last : s.pos = r
  · simp only [next, rate, last, beq_self_eq_true, ↓reduceIte]
    exact in_block (k := k+1) (S := Keccak.keccakP s.S) bound hr
      (by rw [Nat.mul_succ]; omega) (by rw [permute_eq, hs, stateAt])
  · simp only [next, rate, beq_iff_eq, last, ↓reduceIte]
    exact in_block bound (show s.pos < r by omega) hn hs

private theorem output_succ (A : Grid) (r n d : Nat) :
    output A r n (d+1) = (output A r n d).push (streamByte A r (n+d)) := by
  apply ByteArray.ext
  simp [output, List.range_succ]

theorem squeeze_view {A : Grid} {r n : Nat} {s : Keccak.Sponge}
    (hr : 0 < r) (bound : r ≤ 200) (h : Cursor A r n s) (d : Nat) :
    (s.squeeze d).1 = output A r n d ∧ Cursor A r (n+d) (s.squeeze d).2 := by
  rw [squeeze_eq]
  induction d with
  | zero => exact ⟨rfl, h⟩
  | succ d ih =>
    obtain ⟨bytes, cursor⟩ := ih
    obtain ⟨b, t⟩ := next_eq hr bound cursor
    simp only [pull, bytes, b, output_succ]
    exact ⟨trivial, t⟩

end SafeVote.Sig.KeccakSpec

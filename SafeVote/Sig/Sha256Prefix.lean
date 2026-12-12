import Hash.Sha256.Api

/-! SHA-256 of messages sharing a complete first block, for the SHA2 instantiations in FIPS 205 §11. -/

namespace SafeVote.Sig.Sha256Prefix

open Hash.Sha256

inductive Prepared where
  | block (state : Fast.St)
  | other (leading : ByteArray)

/-- Compress a full first block once. Other prefix lengths use ordinary SHA-256. -/
@[noinline] def prepare (leading : ByteArray) : Prepared :=
  if leading.size = 64 then .block (Fast.compress Fast.H0 (Fast.wordsAt leading 0))
  else .other leading

/-- Final padding records the length of the complete message, including the saved block. -/
def finish (cached : Prepared) (suffix : ByteArray) : ByteArray :=
  match cached with
  | .block state =>
    let tail := suffix ++ Fast.padSuffix (64 + suffix.size)
    Fast.squeeze (Fast.hashFrom tail state (tail.size / 64) 0)
  | .other leading => (sha256 (leading ++ suffix)).bytes

/-- Partially apply this outside a batch of hashes so the closure holds the prepared state. -/
@[macro_inline] def prefixed (leading : ByteArray) : ByteArray → ByteArray :=
  finish (prepare leading)

private theorem byteAt_left (a b : ByteArray) {i : Nat} (h : i < a.size) :
    Fast.byteAt (a ++ b) i = Fast.byteAt a i := by
  rw [Fast.byteAt, Fast.byteAt, dite_eq_left (by simp [ByteArray.size_append]; omega), dite_eq_left h]
  exact ByteArray.getElem_append_left h

private theorem byteAt_right (a b : ByteArray) (i : Nat) :
    Fast.byteAt (a ++ b) (a.size+i) = Fast.byteAt b i := by
  by_cases h : i < b.size
  · rw [Fast.byteAt, Fast.byteAt, dite_eq_left (by simp [ByteArray.size_append, h]), dite_eq_left h,
      ByteArray.getElem_append_right (by omega)]
    simp
  · simp [Fast.byteAt, ByteArray.size_append, h]

private theorem first_words (a b : ByteArray) (width : a.size = 64) :
    Fast.wordsAt (a ++ b) 0 = Fast.wordsAt a 0 := by
  apply Vector.ext
  intro i hi
  simp only [Fast.wordsAt, Vec.getElem_ofFn, Fast.wordAt, Nat.zero_add]
  repeat rw [byteAt_left _ _ (by omega)]

private theorem later_words (a b : ByteArray) (off : Nat) :
    Fast.wordsAt (a ++ b) (a.size + off) = Fast.wordsAt b off := by
  apply Vector.ext
  intro i hi
  simp only [Fast.wordsAt, Vec.getElem_ofFn, Fast.wordAt, Nat.add_assoc, byteAt_right]

private theorem later_blocks (a b : ByteArray) (count : Nat) (state : Fast.St) (off : Nat) :
    Fast.hashFrom (a ++ b) state count (a.size + off) = Fast.hashFrom b state count off := by
  induction count generalizing state off with
  | zero => rfl
  | succ n ih => rw [Fast.hashFrom, Fast.hashFrom, later_words, Nat.add_assoc, ih]

theorem finish_prepare (leading suffix : ByteArray) :
    finish (prepare leading) suffix = (sha256 (leading ++ suffix)).bytes := by
  unfold prepare
  split
  · next width =>
      let tail := suffix ++ Fast.padSuffix (64 + suffix.size)
      have padding : Fast.padBytes (leading ++ suffix) = leading ++ tail := by
        simp only [Fast.padBytes, ByteArray.size_append, width, ByteArray.append_assoc, tail]
      change Fast.squeeze (Fast.hashFrom tail _ (tail.size / 64) 0) =
        Fast.squeeze (Fast.hashAll (Fast.padBytes (leading ++ suffix)))
      rw [padding, Fast.hashAll, ByteArray.size_append (a := leading) (b := tail),
        show (leading.size + tail.size) / 64 = tail.size / 64 + 1 by omega,
        Fast.hashFrom, first_words leading tail width,
        show 0 + 64 = leading.size + 0 by omega, later_blocks]
  · rfl

theorem prefixed_eq (leading suffix : ByteArray) :
    prefixed leading suffix = (sha256 (leading ++ suffix)).bytes :=
  finish_prepare leading suffix

end SafeVote.Sig.Sha256Prefix

import Hash.Sha256.Api

/-! SHA-256 with shared prefixes for the SHA2 instantiations in FIPS 205 §11 and shuffle challenges. -/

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

private theorem whole_words (a b : ByteArray) (off : Nat) (room : off + 64 ≤ a.size) :
    Fast.wordsAt (a ++ b) off = Fast.wordsAt a off := by
  apply Vector.ext
  intro i hi
  simp only [Fast.wordsAt, Vec.getElem_ofFn, Fast.wordAt]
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
        Fast.hashFrom, whole_words leading tail 0 (by omega),
        show 0 + 64 = leading.size + 0 by omega, later_blocks]
  · rfl

theorem prefixed_eq (leading suffix : ByteArray) :
    prefixed leading suffix = (sha256 (leading ++ suffix)).bytes :=
  finish_prepare leading suffix

/-- SHA-256 state after all whole prefix blocks, plus its last 0–63 bytes.
The byte count is retained so final padding covers the complete message. -/
structure Blocks where
  state : Fast.St
  tailBytes : ByteArray
  length : Nat

@[noinline] def prepareMany (leading : ByteArray) : Blocks :=
  let blocks := leading.size / 64
  ⟨Fast.hashFrom leading Fast.H0 blocks 0, leading.extract (blocks * 64) leading.size,
   leading.size⟩

def finishMany (saved : Blocks) (suffix : ByteArray) : ByteArray :=
  let tail := saved.tailBytes ++ suffix ++ Fast.padSuffix (saved.length + suffix.size)
  Fast.squeeze (Fast.hashFrom tail saved.state (tail.size / 64) 0)

private theorem whole_blocks (a b : ByteArray) (count : Nat) (state : Fast.St) (off : Nat)
    (room : off + count * 64 ≤ a.size) :
    Fast.hashFrom (a ++ b) state count off = Fast.hashFrom a state count off := by
  induction count generalizing state off with
  | zero => rfl
  | succ m ih =>
    rw [Fast.hashFrom, Fast.hashFrom, whole_words _ _ _ (by omega), ih _ _ (by omega)]

private theorem hash_split (a : ByteArray) (m n : Nat) (state : Fast.St) (off : Nat) :
    Fast.hashFrom a state (m+n) off =
      Fast.hashFrom a (Fast.hashFrom a state m off) n (off + m*64) := by
  induction m generalizing state off with
  | zero => simp [Fast.hashFrom]
  | succ m ih =>
    rw [Nat.succ_add, Fast.hashFrom, Fast.hashFrom, ih]
    congr 1
    omega

/-- Every suffix resumed from the saved prefix yields the ordinary unfragmented SHA-256 digest. -/
theorem finishMany_prepareMany (leading suffix : ByteArray) :
    finishMany (prepareMany leading) suffix = (sha256 (leading ++ suffix)).bytes := by
  let m := leading.size / 64
  let whole := leading.extract 0 (m*64)
  let rest := leading.extract (m*64) leading.size
  let tail := rest ++ suffix ++ Fast.padSuffix (leading.size + suffix.size)
  have bound : m * 64 ≤ leading.size := by dsimp [m]; omega
  have splitAt : whole ++ rest = leading := by
    simp [whole, rest, Nat.max_eq_right bound]
  have length : whole.size = m * 64 := by simp [whole, Nat.min_eq_left bound]
  have padding : Fast.padBytes (leading ++ suffix) = whole ++ tail := by
    simp only [Fast.padBytes, ByteArray.size_append, tail]
    rw [← ByteArray.append_assoc, ← ByteArray.append_assoc, splitAt]
  have saved : Fast.hashFrom leading Fast.H0 m 0 = Fast.hashFrom whole Fast.H0 m 0 := by
    rw [← splitAt, whole_blocks _ _ _ _ _ (by omega)]
  change Fast.squeeze (Fast.hashFrom tail (Fast.hashFrom leading Fast.H0 m 0) (tail.size / 64) 0) =
    Fast.squeeze (Fast.hashAll (Fast.padBytes (leading ++ suffix)))
  rw [padding, Fast.hashAll, ByteArray.size_append (a := whole) (b := tail), length,
    show (m*64 + tail.size)/64 = m + tail.size/64 by omega,
    hash_split (whole ++ tail) m (tail.size / 64), whole_blocks whole tail m Fast.H0 0 (by omega), saved,
    show 0 + m*64 = whole.size + 0 by omega, later_blocks]

/-- Absorb another chunk, retaining the compressed blocks and at most 63 tail bytes. -/
def Blocks.feed (saved : Blocks) (chunk : ByteArray) : Blocks :=
  let pending := saved.tailBytes ++ chunk
  let blocks := pending.size / 64
  ⟨Fast.hashFrom pending saved.state blocks 0, pending.extract (blocks * 64) pending.size,
   saved.length + chunk.size⟩

/-- Splitting at an arbitrary byte offset yields the same state as a single feed. -/
theorem feed_prepareMany (leading chunk : ByteArray) :
    (prepareMany leading).feed chunk = prepareMany (leading ++ chunk) := by
  let m := leading.size / 64
  let whole := leading.extract 0 (m * 64)
  let rest := leading.extract (m * 64) leading.size
  let pending := rest ++ chunk
  let n := pending.size / 64
  have bound : m * 64 ≤ leading.size := by dsimp [m]; omega
  have splitAt : whole ++ rest = leading := by
    simp [whole, rest, Nat.max_eq_right bound]
  have length : whole.size = m * 64 := by simp [whole, Nat.min_eq_left bound]
  have joined : leading ++ chunk = whole ++ pending := by
    rw [← splitAt, ByteArray.append_assoc]
  have total : (leading ++ chunk).size = whole.size + pending.size := by
    rw [joined, ByteArray.size_append]
  have blocks : (leading ++ chunk).size / 64 = m + n := by
    rw [total, length]; dsimp [n]; omega
  have saved : Fast.hashFrom leading Fast.H0 m 0 = Fast.hashFrom whole Fast.H0 m 0 := by
    rw [← splitAt, whole_blocks _ _ _ _ _ (by omega)]
  change Blocks.mk (Fast.hashFrom pending (Fast.hashFrom leading Fast.H0 m 0) n 0)
    (pending.extract (n*64) pending.size) (leading.size + chunk.size) =
    Blocks.mk (Fast.hashFrom (leading ++ chunk) Fast.H0 _ 0)
      ((leading ++ chunk).extract _ _) (leading ++ chunk).size
  rw [blocks, joined, hash_split (whole ++ pending) m n,
    whole_blocks whole pending m Fast.H0 0 (by omega), saved,
    show 0 + m*64 = whole.size + 0 by omega, later_blocks,
    show (m+n)*64 = whole.size + n*64 by omega, ByteArray.size_append (a := whole) (b := pending),
    ByteArray.extract_append_size_add]
  rw [← total, ByteArray.size_append (a := leading) (b := chunk)]

/-- Any chunking, including empty chunks, gives the digest of the same ordered bytes. -/
theorem finishMany_feed_fold (leading : ByteArray) (chunks : List ByteArray) (suffix : ByteArray) :
    finishMany (chunks.foldl Blocks.feed (prepareMany leading)) suffix =
      (sha256 (chunks.foldl (· ++ ·) leading ++ suffix)).bytes := by
  induction chunks generalizing leading with
  | nil => exact finishMany_prepareMany leading suffix
  | cons chunk rest ih => simp only [List.foldl_cons, feed_prepareMany, ih]

theorem feed_tail_lt_block (s : Blocks) (chunk : ByteArray) :
    (s.feed chunk).tailBytes.size < 64 := by
  simp only [Blocks.feed, ByteArray.size_extract, Nat.min_self]
  omega

end SafeVote.Sig.Sha256Prefix

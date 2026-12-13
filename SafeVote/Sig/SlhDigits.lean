import SafeVote.Sig.SlhIndex

/-! FIPS 205 Algorithm 4. Field i ends at bit (i+1)*b, counting from the
most significant end of the byte string. -/
namespace SafeVote.Sig.SlhSpec
open SlhDsa

private def byteCount (endBit : Nat) := (endBit + 7) / 8

/-- The low b bits of the enclosing prefix after discarding unused bits of its last byte. -/
def digit (X : Bytes) (b i : Nat) : Nat :=
  let endBit := (i+1)*b
  let n := byteCount endBit
  (indexWord X 0 n / 2^(8*n - endBit)) % 2^b

def digits (X : Bytes) (b out_len : Nat) : Array Nat :=
  Array.ofFn (fun i : Fin out_len => digit X b i.val)

private abbrev Buffer := Nat × Nat × Nat

private def buffer (X : Bytes) (used n : Nat) : Buffer := (n, 8*n-used, indexWord X 0 n)

private def feed (X : Bytes) (b : Nat) (_ : Nat) (a : Buffer) : Id (ForInStep Buffer) :=
  if a.2.1 < b then pure (.yield (a.1+1, a.2.1+8, (a.2.2 <<< 8) + X[a.1]!.toNat))
  else pure (.yield a)

private theorem feed_more (X : Bytes) (b used n : Nat) (lo : used ≤ 8*n)
    (more : n < byteCount (used + b)) :
    feed X b 0 (buffer X used n) = pure (.yield (buffer X used (n+1))) := by
  unfold byteCount at more
  have borrow : 8*n-used < b := by omega
  have remaining : 8*n-used+8 = 8*(n+1)-used := by omega
  simp [feed, buffer, borrow, remaining, indexWord, List.range_succ, List.foldl_append,
    Nat.shiftLeft_eq, Nat.mul_comm _ 256]

private theorem fill (X : Bytes) (b used n start fuel : Nat)
    (lo : used ≤ 8*n) (le : n ≤ byteCount (used+b)) (budget : byteCount (used+b) ≤ n+fuel) :
    (forIn (m := Id) (List.range' start fuel) (buffer X used n) (feed X b)).run =
      buffer X used (byteCount (used+b)) := by
  induction fuel generalizing start n with
  | zero =>
    rw [show n = byteCount (used+b) by omega]
    rfl
  | succ k ih =>
    rw [List.range'_succ, List.forIn_cons]
    by_cases more : n < byteCount (used+b)
    · have take := feed_more X b used n lo more
      change (feed X b start (buffer X used n)) = _ at take
      rw [take]
      exact ih _ _ (by omega) (by omega) (by omega)
    · have full : 8*n-used ≥ b := by unfold byteCount at le more; omega
      have skip : feed X b start (buffer X used n) = pure (.yield (buffer X used n)) := by
        simp [feed, buffer, Nat.not_lt.mpr full]
      rw [skip]
      exact ih _ _ lo le (by omega)

private abbrev Acc := Nat × Nat × Nat × Array Nat

private def output (X : Bytes) (b : Nat) (a : Acc) : Acc := Id.run do
  let q ← forIn [:(b+7)/8] (a.1,a.2.1,a.2.2.1) (feed X b)
  let left := q.2.1 - b
  return (q.1, left, q.2.2, a.2.2.2.push ((q.2.2 >>> left) % 2^b))

private def emitted (X : Bytes) (b count : Nat) : Acc :=
  let used := count*b
  let n := byteCount used
  (n, 8*n-used, indexWord X 0 n, digits X b count)

private theorem output_eq (X : Bytes) (b count : Nat) :
    output X b (emitted X b count) = emitted X b (count+1) := by
  let used := count*b
  let n := byteCount used
  let stop := byteCount (used+b)
  have start : used ≤ 8*n := by dsimp [n,byteCount]; omega
  have le : n ≤ stop := by dsimp [stop,n,byteCount]; omega
  have budget : stop ≤ n+(b+7)/8 := by dsimp [stop,n,byteCount]; omega
  have fetched := fill X b used n 0 ((b+7)/8) start le budget
  have loop : (forIn (m := Id) [:(b+7)/8] (buffer X used n) (feed X b)).run =
      buffer X used stop := by
    rw [Std.Legacy.Range.forIn_eq_forIn_range']
    simpa [Std.Legacy.Range.size] using fetched
  unfold output
  change ((let q := (forIn (m := Id) [:(b+7)/8] (buffer X used n) (feed X b)).run
           let left := q.2.1 - b
           (q.1, left, q.2.2, (digits X b count).push ((q.2.2 >>> left) % 2^b))) : Acc) = _
  rw [loop]
  have ds : digits X b (count+1) = (digits X b count).push (digit X b count) := Array.ofFn_succ
  simp only [buffer, emitted, ds, digit, Nat.succ_mul, Nat.sub_sub, Nat.shiftRight_eq_div_pow]
  rfl

private theorem visited (X : Bytes) (b n : Nat) :
    (List.range n).foldl (fun a _ => output X b a) (emitted X b 0) = emitted X b n := by
  induction n with
  | zero => rfl
  | succ k ih => rw [List.range_succ, List.foldl_append, ih]; exact output_eq X b k

/-- The standard supplies enough input bytes for the requested fields. This
equality also uses identical byte lookup semantics on undersized arrays. -/
theorem base_2b_eq (X : Bytes) (b out_len : Nat) :
    base_2b X b out_len = digits X b out_len := by
  let init : Acc := (0,0,0,#[])
  have hinit : emitted X b 0 = init := by simp [emitted, byteCount, digits, indexWord, init]
  change ((forIn (m := Id) [:out_len] init
    (fun _ a => pure (.yield (output X b a)))).run).2.2.2 = _
  rw [Std.Legacy.Range.forIn_eq_forIn_range', List.forIn_pure_yield_eq_foldl]
  have h := congrArg (fun a : Acc => a.2.2.2) (visited X b out_len)
  change _ = digits X b out_len at h
  simpa [Std.Legacy.Range.size, ← List.range_eq_range', ← hinit] using h

end SafeVote.Sig.SlhSpec

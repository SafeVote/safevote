import SafeVote.Sig.SlhDsa

/-! FIPS 205 Algorithm 3 emits the low n base-256 digits of x, most
significant digit first. -/
namespace SafeVote.Sig.SlhSpec

private def digit (x k : Nat) : UInt8 :=
  ((x >>> (8*k)) % 256).toUInt8

def octets (x n : Nat) : ByteArray :=
  ⟨(Array.range n).map fun j => digit x (n-1-j)⟩

private def put (n i : Nat) (state : Nat × ByteArray) : Nat × ByteArray :=
  (state.1 >>> 8, state.2.set! (n-1-i) (state.1 % 256).toUInt8)

private def Suffix (x n i : Nat) (state : Nat × ByteArray) : Prop :=
  state.1 = x >>> (8*i) ∧ state.2.size = n ∧
  ∀ j, j < n → n-1-j < i → state.2[j]! = digit x (n-1-j)

private theorem put_suffix {x n i : Nat} {state : Nat × ByteArray}
    (h : Suffix x n i state) (hi : i < n) : Suffix x n (i+1) (put n i state) := by
  obtain ⟨total, size, suffix⟩ := h
  refine ⟨?_, ?_, ?_⟩
  · simp [put, total, Nat.mul_add, Nat.shiftRight_add]
  · simpa [put] using size
  · intro j hj reached
    change (state.2.set! (n-1-i) _)[j]! = _
    by_cases same : n-1-i = j
    · subst j
      rw [ByteArray.getElem!_set!_self _ _ _ (by omega)]
      simp [digit, total, show n-1-(n-1-i) = i by omega]
    · rw [ByteArray.getElem!_set!_ne _ _ _ _ same]
      exact suffix _ hj (by omega)

private theorem visit (x n start count : Nat) (state : Nat × ByteArray)
    (h : Suffix x n start state) (finish : start+count=n) :
    Suffix x n n ((forIn (m := Id) (List.range' start count) state
      (fun i s => pure (.yield (put n i s)))).run) := by
  induction count generalizing start state with
  | zero => simpa using finish ▸ h
  | succ count ih =>
    rw [List.range'_succ, List.forIn_cons]
    exact ih (start+1) _ (put_suffix h (by omega)) (by omega)

theorem toByte_eq (x n : Nat) : SlhDsa.toByte x n = octets x n := by
  let state : Nat × ByteArray := (x, ⟨Array.replicate n 0⟩)
  have start : Suffix x n 0 state := by
    refine ⟨by simp [state], ?_, fun _ _ h => False.elim (Nat.not_lt_zero _ h)⟩
    exact Array.size_replicate ..
  obtain ⟨_, size, bytes⟩ := visit x n 0 n state start (by omega)
  simp only [SlhDsa.toByte, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_one_sub_one, Nat.div_one]
  apply ByteArray.ext_getElem
  · exact size.trans (by simp [octets, ByteArray.size])
  · intro j hj hj'
    have bound : j < n := by simpa [octets, ByteArray.size] using hj'
    have b := bytes j bound (by omega)
    change ((forIn (m := Id) (List.range' 0 n) state
      (fun i s => pure (.yield (put n i s)))).run.2)[j]'_ = _
    rw [← getElem!_pos ((forIn (m := Id) (List.range' 0 n) state
      (fun i s => pure (.yield (put n i s)))).run.2) j hj, b]
    change _ = ((Array.range n).map (fun k => digit x (n-1-k)))[j]'(by simpa using bound)
    simp

theorem octets_zero (n : Nat) : octets 0 n = ⟨Array.replicate n 0⟩ := by
  apply ByteArray.ext
  apply Array.ext
  · simp [octets]
  · intro i hi hi'
    simp [octets, digit]

end SafeVote.Sig.SlhSpec

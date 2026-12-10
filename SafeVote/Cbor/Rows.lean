import SafeVote.Cbor.Theorems

/-! # Consecutive deterministic CBOR items

A sequence has no enclosing array and no separators. Each item gets a fresh
size and depth budget. The caller bounds the whole input. This layer checks
encoding only, without interpreting the rows against a schema. -/

namespace SafeVote.Cbor

private def scanRows (limits : Limits) (bs : ByteArray) (pos : Nat) (acc : Array Value) :
    Except Refusal (Array Value) :=
  if pos < bs.size then
    match _h : decodeFrom limits bs pos with
    | .error e => .error e
    | .ok (v, next) => scanRows limits bs next (acc.push v)
  else .ok acc
termination_by bs.size - pos
decreasing_by
  have := (decodeFrom_ok _h).1
  have := size_encode_pos v
  omega

/-- Read to EOF, returning the first refusal instead of a partial sequence. -/
def decodeRows (limits : Limits) (bs : ByteArray) : Except Refusal (Array Value) :=
  scanRows limits bs 0 #[]

private theorem scanRows_ok {limits : Limits} {bs : ByteArray} {pos : Nat} {acc rows : Array Value}
    (hle : pos ≤ bs.size) (h : scanRows limits bs pos acc = .ok rows) :
    ∃ xs, rows.toList = acc.toList ++ xs ∧ bs.extract pos bs.size = encodeAll xs ∧
      ∀ v ∈ xs, v.depth ≤ limits.depth ∧ (encode v).size ≤ limits.size := by
  induction pos, acc using scanRows.induct limits bs with
  | case1 pos acc hpos e hd =>
    rw [scanRows, ite_eq_left hpos] at h
    split at h <;> grind
  | case2 pos acc hpos v next hd ih =>
    rw [scanRows, ite_eq_left hpos] at h
    have hscan : scanRows limits bs next (acc.push v) = .ok rows := by
      split at h <;> grind
    obtain ⟨hoff, hnext, hbytes, hv⟩ := decodeFrom_ok hd
    obtain ⟨xs, hrows, hrest, hall⟩ := ih hnext hscan
    refine ⟨v :: xs, ?_, ?_, ?_⟩
    · simpa using hrows
    · rw [extract_split (show pos ≤ next by omega) hnext, hbytes, hrest, encodeAll_cons]
    · simp only [List.forall_mem_cons]
      exact ⟨hv, hall⟩
  | case3 pos acc hend =>
    rw [scanRows, ite_eq_right hend] at h
    cases h
    obtain rfl : pos = bs.size := by omega
    exact ⟨[], by simp, by rw [ByteArray.extract_same, encodeAll_nil], by simp⟩

/-- No skipped, duplicated or partial rows. This direction needs no hypothesis
    on the limits. -/
theorem decodeRows_ok {limits : Limits} {bs : ByteArray} {rows : Array Value}
    (h : decodeRows limits bs = .ok rows) :
    bs = encodeAll rows.toList ∧
      ∀ v ∈ rows.toList, v.depth ≤ limits.depth ∧ (encode v).size ≤ limits.size := by
  obtain ⟨xs, hrows, hbytes, hall⟩ := scanRows_ok (Nat.zero_le _) h
  simp only [List.nil_append] at hrows
  rw [ByteArray.extract_zero_size] at hbytes
  rw [hrows]
  exact ⟨hbytes, hall⟩

private theorem scanRows_complete {limits : Limits} (hlimit : limits.size < 2 ^ 64)
    {bs : ByteArray} {pos : Nat} (acc : Array Value) {xs : List Value}
    (hle : pos ≤ bs.size) (hbytes : bs.extract pos bs.size = encodeAll xs)
    (hall : ∀ v ∈ xs, v.depth ≤ limits.depth ∧ (encode v).size ≤ limits.size) :
    scanRows limits bs pos acc = .ok (acc.toList ++ xs).toArray := by
  induction xs generalizing pos acc with
  | nil =>
    have := congrArg ByteArray.size hbytes
    rw [size_extract_of_le (Nat.le_refl _), encodeAll_nil, ByteArray.size_empty] at this
    rw [scanRows, ite_eq_right (by omega)]
    simp
  | cons v xs ih =>
    rw [encodeAll_cons] at hbytes
    obtain ⟨hfirst, hrest⟩ := extract_eq_append hle (Nat.le_refl _) hbytes
    have hsize := congrArg ByteArray.size hbytes
    rw [size_extract_of_le (Nat.le_refl _), ByteArray.size_append] at hsize
    have := size_encode_pos v
    have hnext : pos + (encode v).size ≤ bs.size := by omega
    rw [List.forall_mem_cons] at hall
    have hd : decodeFrom limits bs pos = .ok (v, pos + (encode v).size) :=
      (decodeFrom_iff hlimit).mpr ⟨rfl, hnext, hfirst, hall.1⟩
    rw [scanRows, ite_eq_left (show pos < bs.size by omega)]
    have hscan := ih (acc.push v) hnext hrest hall.2
    simp only [Array.toList_push, List.append_assoc, List.singleton_append] at hscan
    split <;> grind

/-- Success is equivalent to the entire input being the concatenation of the
    returned rows, with each row within both limits. -/
theorem decodeRows_iff {limits : Limits} (hlimit : limits.size < 2 ^ 64)
    {bs : ByteArray} {rows : Array Value} :
    decodeRows limits bs = .ok rows ↔ bs = encodeAll rows.toList ∧
      ∀ v ∈ rows.toList, v.depth ≤ limits.depth ∧ (encode v).size ≤ limits.size := by
  refine ⟨decodeRows_ok, ?_⟩
  rintro ⟨hbytes, hall⟩
  have h := scanRows_complete hlimit #[] (Nat.zero_le bs.size)
    (by rw [ByteArray.extract_zero_size, hbytes]) hall
  simpa [decodeRows] using h

/-- Two readers accepting the same input under different budgets agree on the
    values and their boundaries. -/
theorem decodeRows_agree {first second : Limits} {bs : ByteArray} (hsize : bs.size < 2 ^ 64)
    {xs ys : Array Value} (hx : decodeRows first bs = .ok xs)
    (hy : decodeRows second bs = .ok ys) : xs = ys := by
  have h := (decodeRows_ok hx).1
  rw [h] at hsize
  exact Array.toList_inj.mp (encodeAll_injective hsize (h.symm.trans (decodeRows_ok hy).1))

end SafeVote.Cbor

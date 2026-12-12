import SafeVote.Cbor.Theorems

/-! # Exact refusals for deterministic CBOR

The conditions below use the bytes of the big-endian argument and the size
of the encoder's canonical head. They do not assume that the decoder's
minimum-value table describes precisely the non-preferred encodings. -/

namespace SafeVote.Cbor

/-- Number of following bytes announced by an extended unsigned integer. -/
def UIntWidth (first k : Nat) : Prop :=
  (first = 24 ∧ k = 1) ∨ (first = 25 ∧ k = 2) ∨
  (first = 26 ∧ k = 4) ∨ (first = 27 ∧ k = 8)

private theorem uintWidth_iff {first : Nat} (lo : 24 ≤ first) (hi : first < 28) (k : Nat) :
    UIntWidth first k ↔ k = width first := by
  have cases : first = 24 ∨ first = 25 ∨ first = 26 ∨ first = 27 := by omega
  rcases cases with rfl | rfl | rfl | rfl <;> simp [UIntWidth, width]

private theorem shorter_iff {first : Nat} (lo : 24 ≤ first) (hi : first < 28) (n : Nat) :
    (head 0 n).size < 1 + width first ↔ n < least first := by
  rw [size_head]
  have cases : first = 24 ∨ first = 25 ∨ first = 26 ∨ first = 27 := by omega
  unfold tailOf infoOf
  repeat' split
  all_goals rcases cases with rfl | rfl | rfl | rfl
  all_goals simp only [size_digits, ByteArray.size_empty, width, least, Nat.reduceEqDiff, ↓reduceIte]
  all_goals omega

/-- Inside the input, a fixed-width big-endian field has exactly one value
    below the bound. In particular a missing byte cannot stand for zero. -/
private theorem digits_iff {bs : ByteArray} {k : Nat} (fits : 1 + k ≤ bs.size) (n : Nat) :
    (n < 256 ^ k ∧ bs.extract 1 (1 + k) = digits k n) ↔ n = number bs k 1 0 := by
  constructor
  · rintro ⟨bound, bytes⟩
    exact (number_digits k 1 n bound fits bytes).symm
  · rintro rfl
    have h := digits_number k 1 fits
    exact ⟨h.2, h.1.symm⟩

/-- For a whole unsigned item, classify *every* reported error and its
    priority. An empty input is included because `byte` is zero past EOF.
    Any suffix counts toward the size limit. Once the complete argument fits,
    a non-minimal head takes priority over trailing bytes. -/
theorem decode_uint_refusal_iff (limits : Limits) (bs : ByteArray) (code : String)
    (uint : (byte bs 0).toNat < 32) :
    (decode limits bs).mapError Refusal.code = .error code ↔
      let first := (byte bs 0).toNat
      if limits.size < bs.size then "encoding.size" = code
      else if bs.size = 0 then "encoding.truncated" = code
      else if first < 24 then 1 < bs.size ∧ "encoding.trailing" = code
      else if 28 ≤ first then
        (if first = 31 then "encoding.indefinite" else "encoding.reserved") = code
      else ∃ k, UIntWidth first k ∧
        if bs.size < 1 + k then "encoding.truncated" = code
        else ∃ n, (n < 256 ^ k ∧ bs.extract 1 (1 + k) = digits k n) ∧
          if (head 0 n).size < 1 + k then "encoding.not-shortest" = code
          else 1 + k < bs.size ∧ "encoding.trailing" = code := by
  simp only [decode]
  split
  · simp [Except.mapError, Refusal.code]
  · rename_i fit
    have enough : bs.size ≤ limits.size := by omega
    simp only [decodeFrom, Nat.zero_add, Nat.min_eq_left enough, ite_eq_right fit, item.eq_1,
      Nat.div_eq_of_lt uint, Nat.mod_eq_of_lt uint, Nat.le_zero, Nat.reduceEqDiff,
      or_self, ↓reduceIte]
    by_cases empty : bs.size = 0
    · simp [empty, Except.mapError, Refusal.code]
    simp only [ite_eq_right empty]
    by_cases small : (byte bs 0).toNat < 24
    · have h : ¬28 ≤ (byte bs 0).toNat := by omega
      simp only [ite_eq_right h, ite_eq_left small, argument]
      by_cases extra : 1 < bs.size <;> simp [extra, Except.mapError, Refusal.code]
    simp only [ite_eq_right small]
    by_cases high : 28 ≤ (byte bs 0).toNat
    · simp only [ite_eq_left high]
      by_cases last : (byte bs 0).toNat = 31 <;> simp [last, Except.mapError, Refusal.code]
    have lo := Nat.le_of_not_gt small
    have hi := Nat.lt_of_not_ge high
    simp only [ite_eq_right high, uintWidth_iff lo hi, exists_eq_left, argument, ite_eq_right small]
    by_cases cut : bs.size < 1 + width (byte bs 0).toNat
    · simp [cut, Except.mapError, Refusal.code]
    simp only [ite_eq_right cut, digits_iff (Nat.le_of_not_gt cut), exists_eq_left, shorter_iff lo hi]
    by_cases short : number bs (width (byte bs 0).toNat) 1 0 < least (byte bs 0).toNat
    · simp [short, Except.mapError, Refusal.code]
    by_cases extra : 1 + width (byte bs 0).toNat < bs.size <;>
      simp [short, extra, Except.mapError, Refusal.code]

/-! ## Header precedence at any position -/

theorem item_end {bs : ByteArray} {pos stop depth : Nat} {short : Refusal} (ended : stop ≤ pos) :
    item bs stop short depth pos = .error short := by
  rw [item.eq_1, ite_eq_left ended]

theorem item_major {bs : ByteArray} {pos stop depth : Nat} {short : Refusal} (inside : pos < stop)
    (bad : (byte bs pos).toNat / 32 = 1 ∨ 5 ≤ (byte bs pos).toNat / 32) :
    item bs stop short depth pos = .error .majorType := by
  simp [item.eq_1, Nat.not_le_of_lt inside, bad]

theorem item_additional {bs : ByteArray} {pos stop depth : Nat} {short : Refusal} (inside : pos < stop)
    (major : ¬ ((byte bs pos).toNat / 32 = 1 ∨ 5 ≤ (byte bs pos).toNat / 32))
    (bad : 28 ≤ (byte bs pos).toNat % 32) : item bs stop short depth pos =
      .error (if (byte bs pos).toNat % 32 = 31 then .indefinite else .reserved) := by
  simp [item.eq_1, Nat.not_le_of_lt inside, major, bad]

/-- At every supported major type, a missing length byte precedes a shortest-form
    check. A complete argument with a shorter canonical head precedes depth,
    UTF-8 validation and the availability of the payload. -/
theorem item_extended_head {bs : ByteArray} {pos stop depth : Nat} {short : Refusal}
    (inside : pos < stop) (major : ¬ ((byte bs pos).toNat / 32 = 1 ∨ 5 ≤ (byte bs pos).toNat / 32))
    (lo : 24 ≤ (byte bs pos).toNat % 32) (hi : (byte bs pos).toNat % 32 < 28) :
    let info := (byte bs pos).toNat % 32
    let endPos := pos + 1 + width info
    let val := number bs (width info) (pos + 1) 0
    (stop < endPos → item bs stop short depth pos = .error short) ∧
    (endPos ≤ stop → (head 0 val).size < 1 + width info →
      item bs stop short depth pos = .error .notShortest) := by
  dsimp only
  rw [item.eq_1]
  simp only [Nat.not_le_of_lt inside, major, Nat.not_le_of_lt hi, argument, Nat.not_lt_of_ge lo,
    ↓reduceIte, shorter_iff lo hi]
  constructor
  · intro missing; simp [missing]
  · intro enough shortHead; simp [Nat.not_lt_of_ge enough, shortHead]

/-! ## Canonical length heads and their payloads -/

/-- The entire length head occurs in the readable bytes, including all of
    its extended argument. The length is a wire uint64. -/
structure HeadAt (bs : ByteArray) (pos stop major len : Nat) : Prop where
  width : len < 2^64
  fits : pos + (head major len).size ≤ stop
  bytes : bs.extract pos (pos + (head major len).size) = head major len

/-- A byte string has no content refusal once its bytes fit. A text string
    is tested for UTF-8 validity only after its entire declared payload fits. -/
theorem item_string_refusal_iff {bs : ByteArray} {pos stop major len depth : Nat} {short e : Refusal}
    (within : stop ≤ bs.size) (kind : major = 2 ∨ major = 3) (h : HeadAt bs pos stop major len) :
    let start := pos + (head major len).size
    item bs stop short depth pos = .error e ↔
      if stop < start + len then short = e
      else major = 3 ∧ ¬ (bs.extract start (start + len)).IsValidUTF8 ∧ e = .badUtf8 := by
  dsimp only
  obtain ⟨inside,m,i,a⟩ := argument_of_head (short := short) within
    (show major < 8 by omega) h.width h.fits h.bytes
  rw [item.eq_1]
  simp only [Nat.not_le_of_lt inside, m, i, Nat.not_le_of_lt (infoOf_lt len), a, ↓reduceIte]
  rcases kind with rfl | rfl
  · by_cases cut : stop < pos + (head 2 len).size + len <;> simp [cut]
  · simp only [Nat.reduceEqDiff, Nat.reduceLeDiff, or_self, ↓reduceIte, true_and]
    split
    · simp
    · split <;> rename_i u
      · simp [ByteArray.validateUTF8_eq_true_iff.mp u]
      · have bad := fun h => u (ByteArray.validateUTF8_eq_true_iff.mpr h)
        simp [eq_comm]
        exact fun _ => bad

/-- The correctly encoded siblings before the first bad child. The count
    decreases at each sibling. The byte and depth bounds describe that
    sibling independently using the encoder. -/
def FirstBad (bs : ByteArray) (stop depth : Nat) (short e : Refusal) : Nat → Nat → Prop
  | 0, _ => False
  | n+1, pos => item bs stop short depth pos = .error e ∨ ∃ v : Value,
      let next := pos + (encode v).size
      next ≤ stop ∧ bs.extract pos next = encode v ∧ v.depth ≤ depth ∧
        FirstBad bs stop depth short e n next

private theorem items_error_iff {bs : ByteArray} {stop depth : Nat} {short e : Refusal}
    (within : stop ≤ bs.size) (n pos : Nat) (acc : Array Value) (bounded : stop < pos + 2^64) :
    items (item bs stop short depth) n pos acc = .error e ↔ FirstBad bs stop depth short e n pos := by
  induction n generalizing pos acc with
  | zero => simp [items, FirstBad]
  | succ n ih =>
    rw [items, FirstBad]
    cases read : item bs stop short depth pos with
    | error r =>
      simp only [Except.error.injEq]
      refine ⟨Or.inl, ?_⟩
      rintro (same | ⟨v, fits, bytes, shallow, _⟩)
      · exact same
      · have good := item_complete (short := short) within depth v pos shallow (by omega) fits bytes
        rw [read] at good
        contradiction
    | ok val =>
      obtain ⟨v,next⟩ := val
      obtain ⟨adv, fits, bytes, shallow⟩ := item_sound within _ _ _ _ read
      have size := congrArg ByteArray.size bytes
      rw [ByteArray.size_extract, Nat.min_eq_left (Nat.le_trans fits within)] at size
      have nextEq : next = pos + (encode v).size := by omega
      simp only [reduceCtorEq, false_or, ih next (acc.push v) (by omega)]
      constructor
      · intro later
        exact ⟨v,nextEq ▸ fits,nextEq ▸ bytes,shallow,nextEq ▸ later⟩
      · rintro ⟨w, fits', bytes', shallow', later⟩
        have good := item_complete (short := short) within depth w pos shallow' (by omega) fits' bytes'
        rw [read] at good
        cases good
        exact later

/-- Once the array count is complete and canonical, exhausted depth wins
    even for an empty array or a missing child. With depth available, the
    first failing child decides, irrespective of all later children. -/
theorem item_array_refusal_iff {bs : ByteArray} {pos stop len depth : Nat} {short e : Refusal}
    (within : stop ≤ bs.size) (bounded : stop < pos + 2^64) (h : HeadAt bs pos stop 4 len) :
    item bs stop short depth pos = .error e ↔ match depth with
      | 0 => .depthLimit = e
      | d+1 => FirstBad bs stop d short e len (pos + (head 4 len).size) := by
  obtain ⟨inside,m,i,a⟩ := argument_of_head (short := short) within
    (show 4 < 8 by decide) h.width h.fits h.bytes
  rw [item.eq_1]
  simp only [Nat.not_le_of_lt inside, m, i, Nat.not_le_of_lt (infoOf_lt len), a, Nat.reduceEqDiff,
    Nat.reduceLeDiff, or_self, ↓reduceIte]
  cases depth with
  | zero => simp
  | succ d =>
    dsimp only
    rw [← items_error_iff within _ _ #[] (by omega)]
    cases items (item bs stop short d) len (pos + (head 4 len).size) #[] <;> simp

/-! ## Whole item versus prefix -/

theorem decodePrefix_refusal_iff (limits : Limits) (bs : ByteArray) (e : Refusal) :
    decodePrefix limits bs = .error e ↔
    item bs (min bs.size limits.size) (if limits.size < bs.size then .sizeLimit else .truncated)
      limits.depth 0 = .error e := by
  simp only [decodePrefix, decodeFrom, Nat.zero_add]
  cases item .. <;> simp

/-- A capped prefix ending inside the payload reports size if input bytes
    remain outside the window and truncation at physical EOF. Invalid UTF-8
    and unrelated suffixes matter only after the declared text fits. -/
theorem decodePrefix_string_refusal_iff (limits : Limits) (bs : ByteArray) (e : Refusal)
    {major len : Nat} (kind : major = 2 ∨ major = 3)
    (h : HeadAt bs 0 (min bs.size limits.size) major len) :
    decodePrefix limits bs = .error e ↔
      if min bs.size limits.size < (head major len).size + len then
        (if limits.size < bs.size then Refusal.sizeLimit else Refusal.truncated) = e
      else major = 3 ∧ ¬ (bs.extract (head major len).size
        ((head major len).size + len)).IsValidUTF8 ∧ e = .badUtf8 := by
  rw [decodePrefix_refusal_iff]
  simpa only [Nat.zero_add] using item_string_refusal_iff (short := if limits.size < bs.size
    then .sizeLimit else .truncated) (e := e) (depth := limits.depth) (Nat.min_le_left ..) kind h

theorem decode_refusal_iff (limits : Limits) (bs : ByteArray) (e : Refusal) :
    decode limits bs = .error e ↔
      if limits.size < bs.size then e = .sizeLimit
      else decodePrefix limits bs = .error e ∨
        (e = .trailing ∧ ∃ v next, decodeFrom limits bs 0 = .ok (v,next) ∧ next < bs.size) := by
  simp only [decode, decodePrefix]
  split
  · simp [eq_comm]
  · cases h : decodeFrom limits bs 0 with
    | error r => simp
    | ok v =>
      obtain ⟨v,next⟩ := v
      by_cases extra : next < bs.size <;> simp [extra, eq_comm] <;> grind

private theorem items_not_size {read : Nat → Except Refusal (Value × Nat)}
    (safe : ∀ i, read i ≠ .error .sizeLimit) (n pos : Nat) (acc : Array Value) :
    items read n pos acc ≠ .error .sizeLimit := by
  induction n generalizing pos acc with
  | zero => simp [items]
  | succ n ih =>
    rw [items]
    cases h : read pos with
    | error e => cases e <;> simp_all
    | ok pair => exact ih _ _

private theorem item_not_size (bs : ByteArray) (stop depth pos : Nat) :
    item bs stop .truncated depth pos ≠ .error .sizeLimit := by
  have argSafe (x y : Nat) :
      argument bs stop .truncated x y ≠ .error .sizeLimit := by
    unfold argument
    grind
  induction depth generalizing pos with
  | zero =>
    intro h
    rw [item] at h
    repeat' split at h
    all_goals grind
  | succ depth ih =>
    have inner := items_not_size ih
    intro h
    rw [item] at h
    repeat' split at h
    all_goals grind

/-- The whole-item reader returns the byte-budget refusal exactly when the
    supplied bytes exceed that budget, even for malformed or nested input. -/
theorem decode_size_iff (limits : Limits) (bs : ByteArray) :
    decode limits bs = .error .sizeLimit ↔ limits.size < bs.size := by
  by_cases over : limits.size < bs.size
  · simp [decode, over]
  · have safe := item_not_size bs (min bs.size limits.size) limits.depth 0
    simp only [decode, decodeFrom, Nat.zero_add, ite_eq_right over]
    cases h : item bs (min bs.size limits.size) .truncated limits.depth 0 with
    | error r => cases r <;> simp_all
    | ok pair => simp [over]; split <;> simp

end SafeVote.Cbor

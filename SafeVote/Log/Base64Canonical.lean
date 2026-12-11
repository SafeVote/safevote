import SafeVote.Log.Text

/-! # Canonical spelling of accepted padded RFC 4648 text

A successful decoder iteration contributes one to three bytes. Only the last
quartet can be short. The printer consumes these same chunks and emits the
four original characters at every position, including mandatory padding.
The two loop arguments use the original readers and printers from Log.Text. -/
namespace SafeVote.Log
open Profile (Bytes)

/-- Decode one quartet into the accumulated output. Padding is allowed only
    in the last quartet, and all unused bits must be zero. -/
private def readQuartet (out : Bytes) (last : Bool) (a b c d : UInt8) : Option Bytes := do
  let v0 ← base64Digit a
  let v1 ← base64Digit b
  let out := out.push (v0 * 4 + v1 / 16).toUInt8
  if c == 0x3d then
    guard (last && d == 0x3d && v1 % 16 == 0)
    return out
  let v2 ← base64Digit c
  let out := out.push (v1 % 16 * 16 + v2 / 4).toUInt8
  if d == 0x3d then
    guard (last && v2 % 4 == 0)
    return out
  let v3 ← base64Digit d
  return out.push (v2 % 4 * 64 + v3).toUInt8

/-- Append the quartet for one to three input bytes; absent bytes have value zero. -/
private def writeQuartet (out : Bytes) (x y z : Nat) (hasY hasZ : Bool) : Bytes :=
  let out := (out.push (base64Char (x / 4))).push (base64Char (x % 4 * 16 + y / 16))
  let out := out.push (if hasY then base64Char (y % 16 * 4 + z / 64) else 0x3d)
  out.push (if hasZ then base64Char (z % 64) else 0x3d)

private theorem inverseDigit {c : UInt8} {n : Nat} (h : base64Digit c = some n) :
    n < 64 ∧ base64Char n = c := by
  have all : ∀ (b : UInt8), (base64Digit b).all (fun v => v < 64 && base64Char v == b) := by decide
  simpa [h] using all c

private abbrev octet (n : Nat) := n.toUInt8

private theorem quartetMath (i j k l : Nat) (hi : i < 64) (hj : j < 64)
    (hk : k < 64) (hl : l < 64) :
    let x := (octet (i*4 + j/16)).toNat
    let y := (octet (j%16*16 + k/4)).toNat
    let z := (octet (k%4*64 + l)).toNat
    x/4 = i ∧ x%4*16 + y/16 = j ∧ y%16*4 + z/64 = k ∧ z%64 = l := by
  have widen (n : Nat) : (octet n).toNat = n % 256 := rfl
  simp only [widen]
  omega

private inductive Chunk where
  | one (x : UInt8) | two (x y : UInt8) | three (x y z : UInt8)

private def Chunk.bytes : Chunk → List UInt8
  | .one x => [x] | .two x y => [x,y] | .three x y z => [x,y,z]
private def Chunk.write (g : Chunk) (out : Bytes) : Bytes :=
  match g with
  | .one x => writeQuartet out x.toNat 0 0 false false
  | .two x y => writeQuartet out x.toNat y.toNat 0 true false
  | .three x y z => writeQuartet out x.toNat y.toNat z.toNat true true

private theorem quartet_read {out next : Bytes} {last : Bool} {a b c d : UInt8}
    (h : readQuartet out last a b c d = some next) :
    ∃ q : Chunk, next.data.toList = out.data.toList ++ q.bytes ∧
      (q.bytes.length = 3 ∨ last = true) ∧
      (∀ acc, (q.write acc).data.toList = acc.data.toList ++ [a,b,c,d]) := by
  unfold readQuartet at h
  simp only [Bind.bind, Option.bind_eq_some_iff] at h
  obtain ⟨i, ei, j, ej, h⟩ := h
  obtain ⟨hi, ri⟩ := inverseDigit ei
  obtain ⟨hj, rj⟩ := inverseDigit ej
  try dsimp only at h
  split at h
  · rename_i pad
    have hc : c = 61 := beq_iff_eq.mp pad
    subst c
    by_cases good : last && d == 61 && j % 16 == 0
    · simp only [good, guard, ite_true, pure, Option.bind_some, Option.some.injEq] at h
      cases h
      simp only [Bool.and_eq_true, beq_iff_eq] at good
      obtain ⟨⟨hlast, rfl⟩, modj⟩ := good
      refine ⟨.one (octet (i*4+j/16)), by simp [octet, Chunk.bytes], Or.inr hlast, ?_⟩
      intro acc
      obtain ⟨a0,a1,_,_⟩ := quartetMath i j 0 0 hi hj (by decide) (by decide)
      simp only [modj,Nat.zero_mul,Nat.zero_div,Nat.add_zero,show (octet 0).toNat = 0 from rfl] at a1
      simp only [Chunk.write, writeQuartet, Bool.false_eq_true, ite_false, Nat.zero_div, Nat.add_zero,
        a0,a1,ri,rj, ByteArray.data_push, Array.toList_push, List.append_assoc]
      rfl
    · simp only [guard, good, failure] at h
      contradiction
  · simp only [Option.bind_eq_some_iff] at h
    obtain ⟨k, ek, h⟩ := h
    obtain ⟨hk, rk⟩ := inverseDigit ek
    split at h
    · rename_i pad
      have hd : d = 61 := beq_iff_eq.mp pad
      subst d
      by_cases good : last && k % 4 == 0
      · simp only [good, guard, ite_true, pure, Option.bind_some, Option.some.injEq] at h
        cases h
        simp only [Bool.and_eq_true, beq_iff_eq] at good
        obtain ⟨hlast, modk⟩ := good
        refine ⟨.two (octet (i*4+j/16)) (octet (j%16*16+k/4)), by simp [octet, Chunk.bytes], Or.inr hlast, ?_⟩
        intro acc
        obtain ⟨a0,a1,a2,_⟩ := quartetMath i j k 0 hi hj hk (by decide)
        simp only [modk,Nat.zero_mul,Nat.add_zero,show (octet 0).toNat = 0 from rfl,Nat.zero_div] at a2
        simp only [Chunk.write, writeQuartet, ite_true, Bool.false_eq_true, ite_false, Nat.zero_div,
          Nat.add_zero,a0,a1,a2,ri,rj,rk, ByteArray.data_push, Array.toList_push, List.append_assoc]
        rfl
      · simp only [guard, good, failure] at h
        contradiction
    · simp only [Option.bind_eq_some_iff] at h
      obtain ⟨l, el, h⟩ := h
      obtain ⟨hl, rl⟩ := inverseDigit el
      cases h
      refine ⟨.three (octet (i*4+j/16)) (octet (j%16*16+k/4)) (octet (k%4*64+l)), by simp [octet, Chunk.bytes], Or.inl rfl, ?_⟩
      intro acc
      obtain ⟨a0,a1,a2,a3⟩ := quartetMath i j k l hi hj hk hl
      simp only [Chunk.write, writeQuartet, ite_true, a0,a1,a2,a3,ri,rj,rk,rl,ByteArray.data_push,
        Array.toList_push, List.append_assoc]
      rfl

private def chars (b : Bytes) (g : Nat) : List UInt8 :=
  [b[4*g]!, b[4*g+1]!, b[4*g+2]!, b[4*g+3]!]

/-- Successful groups in input order, with the printer spelling for each group. -/
private inductive Blocks (raw : Bytes) : Nat → Nat → List UInt8 → Prop where
  | nil (g) : Blocks raw g 0 []
  | cons {g m xs} (q : Chunk) (full : q.bytes.length = 3 ∨ m = 0)
      (chars_eq : ∀ acc, (q.write acc).data.toList = acc.data.toList ++ chars raw g)
      (rest : Blocks raw (g+1) m xs) : Blocks raw g (m+1) (q.bytes ++ xs)

private abbrev ReadState := Option (Option Bytes) × Bytes

private abbrev Reader := Nat → ReadState → Id (ForInStep ReadState)

private def Steps (b : Bytes) (f : Reader) : Prop := ∀ g out,
  (∃ discarded, f g (none,out) = .done (some none,discarded)) ∨
  ∃ next, f g (none,out) = .yield (none,next) ∧
    readQuartet out (g+1 == b.size/4) b[4*g]! b[4*g+1]! b[4*g+2]! b[4*g+3]! = some next

private def finishRead (s : ReadState) : Option Bytes := s.1.getD (some s.2)

private theorem read_blocks {raw out v : Bytes} {f : Reader} (step : Steps raw f)
    {g m : Nat} (bound : g+m = raw.size/4)
    (h : finishRead (forIn (List.range' g m) (none,out) f).run = some v) :
    ∃ xs, v.data.toList = out.data.toList ++ xs ∧ Blocks raw g m xs := by
  induction m generalizing g out with
  | zero =>
    change some out = some v at h
    cases h
    exact ⟨[], by simp, .nil _⟩
  | succ m ih =>
    rw [List.range'_succ, List.forIn_cons] at h
    rcases step g out with ⟨discarded,done⟩ | ⟨next,success,e⟩
    · rw [done] at h; contradiction
    · rw [success] at h
      obtain ⟨tail, finish, chain⟩ := ih (out := next) (g := g+1) (by omega) h
      obtain ⟨q, start, pad, spelling⟩ := quartet_read e
      refine ⟨q.bytes ++ tail, by simp [finish, start, List.append_assoc], .cons q ?_ spelling chain⟩
      rcases pad with h | h
      · exact .inl h
      · simp only [beq_iff_eq] at h
        exact .inr (by omega)

private theorem blocks_size {raw : Bytes} {g m xs} (ok : Blocks raw g m xs) :
    xs.length ≤ m*3 ∧ m*3 < xs.length+3 := by
  induction ok with
  | nil => simp
  | @cons g m xs q full _ rest ih =>
    have size : 1 ≤ q.bytes.length ∧ q.bytes.length ≤ 3 := by cases q <;> simp [Chunk.bytes]
    simp only [List.length_append]
    omega

/-- Every accepting path through the early-return loop yields these groups. -/
private theorem decoded {raw v : Bytes} (ok : readBase64 raw = some v) :
    raw.size % 4 = 0 ∧ Blocks raw 0 (raw.size / 4) v.data.toList := by
  unfold readBase64 at ok
  split at ok
  · contradiction
  rename_i multiple
  simp at multiple
  simp only [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
      Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one] at ok
  simp only [Id.run, Bind.bind, pure] at ok
  generalize hstep : (forIn (List.range' 0 (raw.size/4)) (none, ByteArray.empty) _ : Id ReadState) = st at ok
  have finish : finishRead st = some v := by
    cases e : st.1 <;> simpa [finishRead,e] using ok
  rw [← hstep] at finish
  obtain ⟨xs,h,blocks⟩ := read_blocks (raw := raw) (m := raw.size/4) (g := 0) (out := .empty)
    (by
      intro g out
      simp only [readQuartet, Bind.bind, pure]
      repeat' split
      all_goals simp_all only [Option.bind_some, guard, ite_true, pure, failure]
      all_goals first | exact .inl ⟨_,rfl⟩ | exact .inr ⟨_,rfl,rfl⟩) (by simp) finish
  change v.data.toList = xs at h
  exact ⟨multiple, h.symm ▸ blocks⟩

private theorem nextByte (b : Bytes) (i : Nat) (inside : i < b.size) :
    b.data.toList.drop i = b[i]! :: b.data.toList.drop (i+1) := by
  rw [List.drop_eq_getElem_cons (by exact inside), getElem!_pos b i inside]
  rfl

private theorem consume {b : Bytes} {i : Nat} {x : UInt8} {xs : List UInt8}
    (cut : b.data.toList.drop i = x :: xs) :
    i < b.size ∧ b[i]! = x ∧ b.data.toList.drop (i+1) = xs := by
  have len := congrArg List.length cut
  simp only [List.length_drop, Array.length_toList, ByteArray.size_data, List.length_cons] at len
  have inside : i < b.size := by omega
  rw [nextByte b i inside, List.cons.injEq] at cut
  exact ⟨inside,cut⟩

private theorem four (b : Bytes) (g : Nat) (bound : 4*g+4 ≤ b.size) :
    b.data.toList.drop (4*g) = chars b g ++ b.data.toList.drop (4*(g+1)) := by
  rw [nextByte b (4*g) (by omega), nextByte b (4*g+1) (by omega),
    nextByte b (4*g+2) (by omega), nextByte b (4*g+3) (by omega)]
  simp [chars,Nat.mul_add]

private def emit (b : Bytes) (g : Nat) (out : Bytes) : Bytes :=
  let i := 3*g
  writeQuartet out b[i]!.toNat (if i+1 < b.size then b[i+1]!.toNat else 0)
    (if i+2 < b.size then b[i+2]!.toNat else 0) (i+1 < b.size) (i+2 < b.size)

private theorem emit_chunk {b : Bytes} {g : Nat} (q : Chunk) (xs : List UInt8)
    (full : q.bytes.length = 3 ∨ xs = [])
    (cut : b.data.toList.drop (3*g) = q.bytes ++ xs) (acc : Bytes) :
    emit b g acc = q.write acc ∧ b.data.toList.drop (3*(g+1)) = xs := by
  have len := congrArg List.length cut
  simp only [List.length_drop, Array.length_toList, ByteArray.size_data, List.length_append] at len
  cases q with
  | one x =>
    simp [Chunk.bytes] at full
    subst xs
    obtain ⟨i0,e0,_⟩ := consume cut
    simp [Chunk.bytes] at len
    have hy : ¬ 3*g+1 < b.size := by omega
    have hz : ¬ 3*g+2 < b.size := by omega
    simp [emit, Chunk.write,e0,hy,hz,List.drop_eq_nil_iff,show b.size ≤ 3*(g+1) by omega]
  | two x y =>
    simp [Chunk.bytes] at full
    subst xs
    obtain ⟨i0,e0,more⟩ := consume cut
    obtain ⟨i1,e1,_⟩ := consume more
    simp [Chunk.bytes] at len
    have hz : ¬ 3*g+2 < b.size := by omega
    simp [-getElem!_pos,emit,Chunk.write,e0,e1,i1,hz,List.drop_eq_nil_iff,show b.size ≤ 3*(g+1) by omega]
  | three x y z =>
    obtain ⟨i0,e0,more⟩ := consume cut
    obtain ⟨i1,e1,more⟩ := consume more
    obtain ⟨i2,e2,more⟩ := consume more
    exact ⟨by simp [-getElem!_pos,emit,Chunk.write,e0,e1,e2,i1,i2], by simpa [Nat.mul_add] using more⟩

private def writeRest (b : Bytes) (g m : Nat) (acc : Bytes) : Bytes :=
  (forIn (List.range' g m) acc (fun i a => (pure (.yield (emit b i a)) : Id _))).run

private theorem write_blocks {raw v : Bytes} {g m xs} (h : Blocks raw g m xs)
    (size : raw.size = 4*(g+m)) (cut : v.data.toList.drop (3*g) = xs) (acc : Bytes) :
    (writeRest v g m acc).data.toList = acc.data.toList ++ raw.data.toList.drop (4*g) := by
  induction h generalizing acc with
  | nil g =>
    change acc.data.toList = _
    simp [List.drop_eq_nil_iff, show raw.size ≤ 4*g by omega]
  | @cons g m xs q full eq rest ih =>
    have last : q.bytes.length = 3 ∨ xs = [] := by
      rcases full with r|r
      · exact .inl r
      · subst m
        cases rest
        exact .inr rfl
    obtain ⟨written, remaining⟩ := emit_chunk q xs last cut acc
    unfold writeRest
    rw [List.range'_succ, List.forIn_cons]
    change (writeRest v (g+1) m (emit v g acc)).data.toList = _
    rw [ih (by omega) remaining, written, eq, four raw g (by omega), List.append_assoc]

/-- Every accepted byte sequence, including its padding and unused bits, is
    precisely the printer's encoding of its decoded bytes. -/
theorem readBase64_canonical {b v : Bytes} (ok : readBase64 b = some v) : base64 v = b := by
  obtain ⟨multiple, chain⟩ := decoded ok
  obtain ⟨lo,hi⟩ := blocks_size chain
  change v.size ≤ b.size / 4 * 3 at lo
  change b.size / 4 * 3 < v.size + 3 at hi
  have groups : (v.size + 2) / 3 = b.size / 4 := by omega
  have h := write_blocks (v := v) chain (by omega) (by simp) .empty
  apply ByteArray.ext
  apply Array.toList_inj.mp
  simp only [base64, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one, groups]
  simpa only [writeRest, emit, writeQuartet, Id.run, bind, pure, decide_eq_true_eq,
    ByteArray.data_empty, Array.toList_empty, List.nil_append, Nat.mul_zero, List.drop_zero] using h

end SafeVote.Log

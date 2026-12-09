import SafeVote.Cbor.Encoding

/-! # What the decoder does not refuse

Wherever the encoding of a value stands in the input, `item` reads it back,
provided the value is no deeper than the depth limit, its encoding ends within
the readable input and is shorter than 2^64 bytes. No longer string has a head. -/

namespace SafeVote.Cbor

/-- The first byte and the argument of a head, read where the head stands. -/
theorem argument_of_head {bs : ByteArray} {stop : Nat} {short : Refusal} {pos major n : Nat}
    (hstop : stop ≤ bs.size) (hmajor : major < 8) (hn : n < 2 ^ 64)
    (hfit : pos + (head major n).size ≤ stop)
    (hbytes : bs.extract pos (pos + (head major n).size) = head major n) :
    pos < stop ∧ (byte bs pos).toNat / 32 = major ∧ (byte bs pos).toNat % 32 = infoOf n ∧
      argument bs stop short (infoOf n) (pos + 1) = .ok (n, pos + (head major n).size) := by
  rw [size_head] at hfit hbytes
  rw [size_head]
  rw [head_eq] at hbytes
  obtain ⟨hfirst, hrest⟩ := extract_eq_append (by omega) (by omega) hbytes
  rw [size_one] at hfirst hrest
  rw [extract_one (by omega)] at hfirst
  have hinfo := infoOf_lt n
  have hbyte : (byte bs pos).toNat = major * 32 + infoOf n := by
    rw [one_inj hfirst, UInt8.toNat_ofNat']
    omega
  have hread := argument_tail (bs := bs) (stop := stop) (short := short) (pos := pos + 1) hstop hn
    (by omega)
    (by rw [show pos + 1 + (tailOf n).size = pos + (1 + (tailOf n).size) by omega]; exact hrest)
  refine ⟨by omega, by omega, by omega, ?_⟩
  rw [hread]
  congr 2
  omega

/-- `items` reads a sequence of encodings back when `f` reads each of them. -/
theorem items_complete {bs : ByteArray} {stop : Nat} {f : Nat → Except Refusal (Value × Nat)}
    (hstop : stop ≤ bs.size) (xs : List Value)
    (hf : ∀ v ∈ xs, ∀ pos, pos + (encode v).size ≤ stop →
      bs.extract pos (pos + (encode v).size) = encode v → f pos = .ok (v, pos + (encode v).size))
    (pos : Nat) (acc : Array Value) (hfit : pos + (encodeAll xs).size ≤ stop)
    (hbytes : bs.extract pos (pos + (encodeAll xs).size) = encodeAll xs) :
    items f xs.length pos acc = .ok (acc ++ xs.toArray, pos + (encodeAll xs).size) := by
  induction xs generalizing pos acc with
  | nil =>
    rw [List.length_nil, items, encodeAll_nil]
    simp
  | cons x xs ih =>
    rw [encodeAll_cons, ByteArray.size_append] at hfit hbytes
    obtain ⟨hx, hxs⟩ := extract_eq_append (by omega) (by omega) hbytes
    have hread := hf x (List.mem_cons_self) pos (by omega) hx
    have hrest := ih (fun v hv => hf v (List.mem_cons_of_mem x hv)) (pos + (encode x).size)
      (acc.push x) (by omega)
      (by rw [Nat.add_assoc]; exact hxs)
    rw [List.length_cons, items, hread]
    dsimp only
    rw [hrest, encodeAll_cons, ByteArray.size_append]
    congr 2
    · simp
    · omega

/-- The decoder is complete: it reads the encoding of every value within the limits. -/
theorem item_complete {bs : ByteArray} {stop : Nat} {short : Refusal} (hstop : stop ≤ bs.size)
    (depth : Nat) (v : Value) (pos : Nat) (hdepth : v.depth ≤ depth)
    (hsize : (encode v).size < 2 ^ 64) (hfit : pos + (encode v).size ≤ stop)
    (hbytes : bs.extract pos (pos + (encode v).size) = encode v) :
    item bs stop short depth pos = .ok (v, pos + (encode v).size) := by
  induction depth using Nat.strongRecOn generalizing v pos with
  | ind depth ih =>
    rw [item.eq_1]
    cases v with
    | uint n =>
      rw [encode_uint] at hsize hfit hbytes ⊢
      obtain ⟨hpos, hmajor, hinfo, harg⟩ :=
        argument_of_head (short := short) hstop (by decide) (UInt64.toNat_lt n) hfit hbytes
      have hlt : ¬28 ≤ infoOf n.toNat := Nat.not_le_of_lt (infoOf_lt n.toNat)
      have hstop' : ¬stop ≤ pos := by omega
      simp [hstop', hmajor, hinfo, hlt, harg]
    | bytes b =>
      rw [encode_bytes, ByteArray.size_append] at hsize hfit hbytes
      rw [encode_bytes, ByteArray.size_append]
      obtain ⟨hhead, hcontent⟩ := extract_eq_append (by omega) (by omega) hbytes
      obtain ⟨hpos, hmajor, hinfo, harg⟩ :=
        argument_of_head (short := short) hstop (by decide) (by omega) (by omega) hhead
      have hlt : ¬28 ≤ infoOf b.size := Nat.not_le_of_lt (infoOf_lt b.size)
      have hstop' : ¬stop ≤ pos := by omega
      have hfit' : ¬stop < pos + ((head 2 b.size).size + b.size) := by omega
      simp [hstop', hmajor, hinfo, hlt, harg, hfit', hcontent, Nat.add_assoc]
    | text s =>
      rw [encode_text, ByteArray.size_append] at hsize hfit hbytes
      rw [encode_text, ByteArray.size_append]
      obtain ⟨hhead, hcontent⟩ := extract_eq_append (by omega) (by omega) hbytes
      have hlength : s.toUTF8.size = s.utf8ByteSize := String.size_toByteArray
      rw [hlength] at hsize hfit hcontent
      obtain ⟨hpos, hmajor, hinfo, harg⟩ :=
        argument_of_head (short := short) hstop (by decide) (by omega) (by omega) hhead
      have hlt : ¬28 ≤ infoOf s.utf8ByteSize := Nat.not_le_of_lt (infoOf_lt s.utf8ByteSize)
      have hstop' : ¬stop ≤ pos := by omega
      have hfit' : ¬stop < pos + (head 3 s.utf8ByteSize).size + s.utf8ByteSize := by omega
      rw [← Nat.add_assoc] at hcontent
      simp only [hstop', ↓reduceIte, hmajor, hinfo, hlt, harg, hfit', hcontent, hlength]
      simp only [Nat.reduceEqDiff, Nat.reduceLeDiff, or_self, ↓reduceIte, Nat.add_assoc]
      split
      · rfl
      · rename_i hinvalid
        exact absurd (ByteArray.validateUTF8_eq_true_iff.mpr s.isValidUTF8) hinvalid
    | array xs =>
      rw [encode_array, ByteArray.size_append] at hsize hfit hbytes
      rw [encode_array, ByteArray.size_append]
      obtain ⟨hhead, hcontent⟩ := extract_eq_append (by omega) (by omega) hbytes
      have hlength : xs.length < 2 ^ 64 := Nat.lt_of_le_of_lt (length_le_size xs) (by omega)
      obtain ⟨hpos, hmajor, hinfo, harg⟩ :=
        argument_of_head (short := short) hstop (by decide) hlength (by omega) hhead
      have hlt : ¬28 ≤ infoOf xs.length := Nat.not_le_of_lt (infoOf_lt xs.length)
      have hstop' : ¬stop ≤ pos := by omega
      rw [depth_array] at hdepth
      cases depth with
      | zero => omega
      | succ d =>
        have hitems := items_complete (f := item bs stop short d) hstop xs
          (fun v hv p hp hb => ih d (Nat.lt_succ_self d) v p
            (Nat.le_trans (depth_le_depths hv) (by omega))
            (Nat.lt_of_le_of_lt (size_encode_le hv) (by omega)) hp hb)
          (pos + (head 4 xs.length).size) #[] (by omega) (by rw [Nat.add_assoc]; exact hcontent)
        simp [hstop', hmajor, hinfo, hlt, harg, hitems, Nat.add_assoc]

end SafeVote.Cbor

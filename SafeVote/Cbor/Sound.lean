import SafeVote.Cbor.Encoding

/-! # What the decoder accepts

Whatever `item` accepts, the bytes it read are the encoding of the value it
returned. The proof follows the decoder: the first byte, the argument, then the
content. -/

namespace SafeVote.Cbor

theorem eq_ofNat_of_toNat {b : UInt8} {n : Nat} (h : b.toNat = n) : b = UInt8.ofNat n := by
  rw [← h, UInt8.ofNat_toNat]

/-- An accepted argument, with the byte before it, is the head that `writeHead`
    writes for the same major type and number. -/
theorem head_of_argument {bs : ByteArray} {stop : Nat} {short : Refusal} {pos n next : Nat}
    (hstop : stop ≤ bs.size) (hpos : pos < stop) (hinfo : (byte bs pos).toNat % 32 < 28)
    (h : argument bs stop short ((byte bs pos).toNat % 32) (pos + 1) = .ok (n, next)) :
    pos < next ∧ next ≤ stop ∧ bs.extract pos next = head ((byte bs pos).toNat / 32) n ∧
      n < 2 ^ 64 := by
  obtain ⟨hinfoOf, hn, hnext, hle, hbytes⟩ := argument_ok hstop (by omega) hinfo h
  refine ⟨by omega, hle, ?_, hn⟩
  rw [extract_split (Nat.le_succ pos) (by omega), extract_one (by omega), hbytes, head_eq,
    ← hinfoOf, ← eq_ofNat_of_toNat (Nat.div_add_mod' _ 32).symm]

/-- `items` returns what it was given and then `count` more items, and the
    bytes it walked over are their encodings one after another. -/
theorem items_sound {bs : ByteArray} {stop d : Nat} {f : Nat → Except Refusal (Value × Nat)}
    (hf : ∀ pos v next, f pos = .ok (v, next) →
      pos < next ∧ next ≤ stop ∧ bs.extract pos next = encode v ∧ v.depth ≤ d)
    (count pos : Nat) (acc found : Array Value) (after : Nat) (hpos : pos ≤ stop)
    (h : items f count pos acc = .ok (found, after)) :
    ∃ xs : List Value, found.toList = acc.toList ++ xs ∧ xs.length = count ∧ pos ≤ after ∧
      after ≤ stop ∧ bs.extract pos after = encodeAll xs ∧ depths xs ≤ d := by
  induction count generalizing pos acc with
  | zero =>
    rw [items] at h
    cases h
    exact ⟨[], (List.append_nil _).symm, rfl, Nat.le_refl _, hpos,
      by rw [ByteArray.extract_same, encodeAll_nil], by rw [depths_nil]; exact Nat.zero_le _⟩
  | succ count ih =>
    rw [items] at h
    split at h
    · cases h
    · rename_i v next hv
      obtain ⟨hlt, hle, hbytes, hdepth⟩ := hf pos v next hv
      obtain ⟨xs, hfound, hlen, hafter, hstop, hrest, hdepths⟩ := ih next (acc.push v) hle h
      refine ⟨v :: xs, ?_, ?_, by omega, hstop, ?_, ?_⟩
      · rw [hfound, Array.toList_push, List.append_assoc]
        rfl
      · rw [List.length_cons, hlen]
      · rw [extract_split (Nat.le_of_lt hlt) hafter, hbytes, hrest, encodeAll_cons]
      · rw [depths_cons]
        exact Nat.max_le.mpr ⟨hdepth, hdepths⟩

/-- The decoder is sound: an accepted item took at least one byte, ended within
    the readable input, and the bytes it took are the encoding of the value. -/
theorem item_sound {bs : ByteArray} {stop : Nat} {short : Refusal} (hstop : stop ≤ bs.size)
    (depth pos : Nat) (v : Value) (next : Nat)
    (h : item bs stop short depth pos = .ok (v, next)) :
    pos < next ∧ next ≤ stop ∧ bs.extract pos next = encode v ∧ v.depth ≤ depth := by
  induction depth using Nat.strongRecOn generalizing pos v next with
  | ind depth ih =>
    rw [item.eq_1] at h
    split at h
    · cases h
    · rename_i hpos
      have hpos : pos < stop := by omega
      dsimp only at h
      split at h
      · cases h
      · rename_i hmajor
        split at h
        · cases h
        · rename_i hinfo
          split at h
          · cases h
          · rename_i n after harg
            obtain ⟨hlt, hle, hhead, hn⟩ := head_of_argument hstop hpos (by omega) harg
            split at h
            · rename_i h0
              cases h
              refine ⟨hlt, hle, ?_, Nat.zero_le _⟩
              rw [hhead, encode_uint, h0, UInt64.toNat_ofNat', Nat.mod_eq_of_lt hn]
            · split at h
              · rename_i h0 h4
                split at h
                · cases h
                · rename_i d
                  split at h
                  · cases h
                  · rename_i found last hitems
                    obtain ⟨xs, hfound, hlen, hafter, hlast, hbytes, hdepths⟩ :=
                      items_sound (ih d (Nat.lt_succ_self d)) n after #[] found last hle hitems
                    rw [show (#[] : Array Value).toList = [] from rfl, List.nil_append] at hfound
                    cases h
                    refine ⟨by omega, hlast, ?_, ?_⟩
                    · rw [extract_split (Nat.le_of_lt hlt) hafter, hhead, hbytes, hfound,
                        encode_array, hlen, h4]
                    · rw [hfound, depth_array]
                      omega
              · rename_i h0 h4
                split at h
                · cases h
                · rename_i hfit
                  have hsize : (bs.extract after (after + n)).size = n := by
                    rw [size_extract_of_le (by omega)]
                    omega
                  split at h
                  · rename_i h2
                    cases h
                    refine ⟨by omega, by omega, ?_, Nat.zero_le _⟩
                    rw [extract_split (Nat.le_of_lt hlt) (Nat.le_add_right after n), hhead,
                      encode_bytes, hsize, h2]
                  · rename_i h2
                    have h3 : (byte bs pos).toNat / 32 = 3 := by omega
                    split at h
                    · cases h
                      refine ⟨by omega, by omega, ?_, Nat.zero_le _⟩
                      rw [extract_split (Nat.le_of_lt hlt) (Nat.le_add_right after n), hhead,
                        encode_text, h3]
                      show _ = head 3 (bs.extract after (after + n)).size ++ _
                      rw [hsize]
                      rfl
                    · cases h

end SafeVote.Cbor

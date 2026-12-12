import SafeVote.Sig
import SafeVote.Sig.DerNumber
import SafeVote.Cbor.Bytes

/-! Fixed-width ECDSA signature and public-key encodings at the signature dispatcher. -/

namespace SafeVote.Sig.Ecdsa

open SafeVote.Profile (fixed fixed_size)

/-- Each number must fit its field, including any leading zero padding. -/
def PaddedPair (width x y : Nat) (raw : Bytes) : Prop :=
  x < 256 ^ width ∧ y < 256 ^ width ∧ raw = fixed width x ++ fixed width y

private theorem padded_fields {raw : Bytes} {start width x y : Nat}
    (fits : start + width + width ≤ raw.size) :
    (toInt (raw.extract start (start + width)) = x ∧
      toInt (raw.extract (start + width) (start + width + width)) = y) ↔
    PaddedPair width x y (raw.extract start (start + width + width)) := by
  have left := Cbor.size_extract_of_le (bs := raw) (i := start) (k := start + width) (by omega)
  have right := Cbor.size_extract_of_le (bs := raw) (i := start + width) fits
  simp only [Nat.add_sub_cancel_left] at left right
  constructor
  · rintro ⟨rfl, rfl⟩
    have bound (b : Bytes) : toInt b < 256 ^ b.size := by
      simpa [Der.toInt_num, Profile.Reduce256.num_value] using Profile.Reduce256.value_lt b.data.toList
    refine ⟨by simpa [left] using bound (raw.extract start (start + width)),
      by simpa [right] using bound (raw.extract (start + width) (start + width + width)), ?_⟩
    have recover (b : Bytes) (sz : b.size = width) : fixed width (toInt b) = b := by
      simpa only [sz, Der.toInt_num] using Profile.fixed_num b
    rw [recover _ left, recover _ right]
    exact Cbor.extract_split (by omega) (by omega)
  · rintro ⟨hx, hy, joined⟩
    have parts := Cbor.extract_eq_append (by omega) fits joined
    simp only [fixed_size] at parts
    rw [parts.1, parts.2, Der.toInt_num, Der.toInt_num, Profile.num_fixed hx, Profile.num_fixed hy]
    exact ⟨rfl, rfl⟩

/-- Fixed-width signatures contain the padded scalars in the order r, s. -/
theorem decodeFixed_iff {c : Curve} {raw : Bytes} {r s : Nat} :
    c.decodeFixed raw = some (r, s) ↔ PaddedPair ((c.n.log2 + 8) / 8) r s raw := by
  let w := (c.n.log2 + 8) / 8
  change (if raw.size == 2 * w then some (toInt (raw.extract 0 w), toInt (raw.extract w (2*w)))
    else none) = some (r,s) ↔ PaddedPair w r s raw
  by_cases size : raw.size = 2 * w
  · have h := padded_fields (raw := raw) (start := 0) (width := w) (x := r) (y := s) (by omega)
    simp only [Nat.zero_add, ← Nat.two_mul] at h
    rw [show raw.extract 0 (2*w) = raw from size ▸ ByteArray.extract_zero_size] at h
    simpa only [size, beq_self_eq_true, ↓reduceIte, Option.some.injEq, Prod.mk.injEq] using h
  · simp [size]
    rintro ⟨_, _, eq⟩
    exact size (by simp [eq, fixed_size]; omega)

/-- The uncompressed point tag is followed by two padded field coordinates in x, y order. -/
theorem decodePoint_iff {c : Curve} {raw : Bytes} {q : Point} :
    c.decodePoint raw = some q ↔ ∃ x y bytes, q = .affine x y ∧
      PaddedPair ((c.p.log2 + 8) / 8) x y bytes ∧ raw = ByteArray.empty.push 0x04 ++ bytes := by
  let w := (c.p.log2 + 8) / 8
  change (if raw.size == 2 * w + 1 && raw[0]! == 4 then
    some (.affine (toInt (raw.extract 1 (w+1))) (toInt (raw.extract (w+1) (2*w+1))))
    else none) = some q ↔ ∃ x y bytes, q = .affine x y ∧
      PaddedPair w x y bytes ∧ raw = ByteArray.empty.push 4 ++ bytes
  constructor
  · intro ok
    split at ok <;> try contradiction
    next guard =>
      simp only [Bool.and_eq_true, beq_iff_eq] at guard
      obtain ⟨size, tag⟩ := guard
      cases ok
      refine ⟨_, _, raw.extract 1 raw.size, rfl, ?_, ?_⟩
      · rw [show raw.size = 1+w+w by omega, show w+1 = 1+w by omega, show 2*w+1 = 1+w+w by omega]
        exact (padded_fields (by omega)).mp ⟨rfl, rfl⟩
      · have head := ByteArray.extract_add_one (a := raw) (i := 0) (by omega)
        rw [getElem!_pos raw 0 (by omega)] at tag
        rw [tag] at head
        calc
          raw = raw.extract 0 raw.size := ByteArray.extract_zero_size.symm
          _ = raw.extract 0 1 ++ raw.extract 1 raw.size := Cbor.extract_split (by omega) (by omega)
          _ = _ := by rw [head]; rfl
  · rintro ⟨x, y, bytes, rfl, padded, rfl⟩
    have sz : bytes.size = w + w := by simp [padded.2.2, fixed_size]
    let tag := ByteArray.empty.push (4 : UInt8)
    have size : (tag ++ bytes).size = 2*w+1 := by simp [tag, sz]; omega
    have first : (tag ++ bytes)[0]! = 4 := by
      rw [getElem!_pos _ _ (by rw [size]; omega)]
      exact (ByteArray.getElem_append_left (by decide : 0 < tag.size)).trans rfl
    have pair := padded_fields (raw := tag ++ bytes) (start := 1) (width := w) (x := x) (y := y) (by omega)
    have tail : (tag ++ bytes).extract 1 (1+w+w) = bytes :=
      ByteArray.extract_append_eq_right rfl (by simp [tag, sz]; omega)
    rw [tail] at pair
    obtain ⟨hx, hy⟩ := pair.mpr padded
    change (if (tag ++ bytes).size == 2*w+1 && (tag ++ bytes)[0]! == 4 then _ else _) = _
    rw [size, first]
    simp only [beq_self_eq_true, Bool.and_self, ↓reduceIte, Option.some.injEq, Point.affine.injEq]
    simpa only [Nat.add_comm 1 w, show w+1+w = 2*w+1 by omega] using And.intro hx hy

/-- The fixed-width dispatcher checks the original message under exactly the encoded coordinates
    and scalars. The curve verification result is a separate premise. -/
theorem ecdsaFixed_iff (a : Algorithm) (pk message signature ctx : Bytes) :
    Sig.verify (.ecdsa a) pk message signature ctx = true ↔
      ctx = ByteArray.empty ∧ ∃ x y coordinates r s,
        PaddedPair ((a.curve.p.log2 + 8) / 8) x y coordinates ∧
        pk = ByteArray.empty.push 0x04 ++ coordinates ∧
        PaddedPair ((a.curve.n.log2 + 8) / 8) r s signature ∧
        a.curve.verify a.Hash (.affine x y) message r s = true := by
  simp only [Sig.verify, Bool.and_eq_true, ByteArray.isEmpty, beq_iff_eq,
    ByteArray.size_eq_zero_iff]
  apply and_congr_right
  intro _
  constructor
  · intro ok
    obtain ⟨q, r, s, kd, sd, verified⟩ := verify_of_verifyBytes ok
    obtain ⟨x, y, coordinates, rfl, fields, tag⟩ := decodePoint_iff.mp kd
    exact ⟨x, y, coordinates, r, s, fields, tag, decodeFixed_iff.mp sd, verified⟩
  · rintro ⟨x, y, coordinates, r, s, fields, tag, pair, verified⟩
    have kd := decodePoint_iff.mpr ⟨x, y, coordinates, rfl, fields, tag⟩
    simpa only [verifyBytes, kd, decodeFixed_iff.mpr pair] using verified

end SafeVote.Sig.Ecdsa

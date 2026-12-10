import SafeVote.Cbor.Nodes
import SafeVote.Cbor.Theorems

/-! # Completeness of the allocation guard for canonical CBOR

Count every array and leaf once. Byte and text payloads do not contribute
extra nodes. This proof gives a sufficient budget for the existing guard.
It makes no claim that a successful guard implies a valid encoding. -/

namespace SafeVote.Cbor

mutual
def nodes : Value → Nat
  | .array xs => 1 + nodesAll xs
  | _ => 1

def nodesAll : List Value → Nat
  | [] => 0
  | v :: vs => nodes v + nodesAll vs
end

private theorem nodesAll_append (xs ys : List Value) :
    nodesAll (xs ++ ys) = nodesAll xs + nodesAll ys := by
  induction xs with
  | nil => simp [nodesAll]
  | cons x xs ih => simp only [List.cons_append, nodesAll, ih, Nat.add_assoc]

private theorem length_le_nodesAll (xs : List Value) : xs.length ≤ nodesAll xs := by
  induction xs with
  | nil => simp [nodesAll]
  | cons x xs ih =>
    have pos : 0 < nodes x := by cases x <;> simp only [nodes] <;> omega
    rw [List.length_cons, nodesAll]
    omega

private theorem withinNodes_head {raw : ByteArray} {pos major n pending fuel : Nat}
    {rest : ByteArray} (allowed : major ≠ 1 ∧ major < 5) (hn : n < 2 ^ 64)
    (hpos : pos ≤ raw.size)
    (bytes : raw.extract pos raw.size = head major n ++ rest)
    (budget : (if major = 4 then pending + n else pending) ≤ fuel) :
    withinNodes raw (fuel + 1) (pending + 1) pos =
      withinNodes raw fuel (if major = 4 then pending + n else pending)
        (if major = 2 ∨ major = 3 then pos + (head major n).size + n
         else pos + (head major n).size) := by
  have size := congrArg ByteArray.size bytes
  rw [size_extract_of_le (Nat.le_refl _), ByteArray.size_append] at size
  have hhead := (extract_eq_append hpos (Nat.le_refl _) bytes).1
  obtain ⟨hlt, hmajor, hinfo, harg⟩ := argument_of_head (short := .truncated)
    (Nat.le_refl _) (by omega) hn (by omega) hhead
  have small := infoOf_lt n
  rw [withinNodes]
  simp only [show ¬pos ≥ raw.size by omega, ↓reduceIte, hmajor, hinfo,
    allowed.1, Nat.not_le_of_lt allowed.2, Nat.not_le_of_lt small, or_self,
    harg, gt_iff_lt, Nat.not_lt_of_ge budget]

/-- The pending count is the length of the remaining sequence. Opening an
    array replaces it by its children, spending exactly one node. -/
private theorem withinNodes_all {raw : ByteArray} (small : raw.size < 2 ^ 64)
    (fuel : Nat) (xs : List Value) (pos : Nat) (hpos : pos ≤ raw.size)
    (bytes : raw.extract pos raw.size = encodeAll xs) (budget : nodesAll xs ≤ fuel) :
    withinNodes raw fuel xs.length pos = true := by
  induction fuel generalizing xs pos with
  | zero =>
    have empty : xs.length = 0 := Nat.eq_zero_of_le_zero (Nat.le_trans (length_le_nodesAll xs) budget)
    rw [empty, withinNodes]
  | succ fuel ih =>
    cases xs with
    | nil => rw [List.length_nil, withinNodes]
    | cons x xs =>
      rw [List.length_cons]
      rw [encodeAll_cons] at bytes
      rw [nodesAll] at budget
      have len := length_le_nodesAll xs
      have size := congrArg ByteArray.size bytes
      rw [size_extract_of_le (Nat.le_refl _), ByteArray.size_append] at size
      have tail := (extract_eq_append hpos (Nat.le_refl _) bytes).2
      cases x with
      | uint n =>
        simp only [nodes] at budget
        rw [encode_uint] at bytes tail size
        rw [withinNodes_head (by decide) n.toNat_lt hpos bytes (by simp; omega)]
        exact ih xs _ (by simp; omega) tail (by omega)
      | bytes b =>
        simp only [nodes] at budget
        rw [encode_bytes, ByteArray.append_assoc] at bytes
        rw [encode_bytes, ByteArray.size_append] at size tail
        rw [withinNodes_head (by decide) (by omega) hpos bytes (by simp; omega)]
        rw [← Nat.add_assoc] at tail
        exact ih xs _ (by simp; omega) tail (by omega)
      | text s =>
        simp only [nodes] at budget
        rw [encode_text, ByteArray.append_assoc] at bytes
        have utf : s.toUTF8.size = s.utf8ByteSize := String.size_toByteArray
        rw [encode_text, ByteArray.size_append, utf] at size tail
        rw [withinNodes_head (by decide) (by omega) hpos bytes (by simp; omega)]
        rw [← Nat.add_assoc] at tail
        exact ih xs _ (by simp; omega) tail (by omega)
      | array children =>
        simp only [nodes] at budget
        rw [encode_array, ByteArray.append_assoc, ← encodeAll_append] at bytes
        rw [encode_array, ByteArray.size_append] at size
        have count := length_le_size children
        have enough := length_le_nodesAll children
        rw [withinNodes_head (by decide) (by omega) hpos bytes (by simp; omega)]
        have rest := (extract_eq_append hpos (Nat.le_refl _) bytes).2
        have next := ih (children ++ xs) _ (by omega) rest (by rw [nodesAll_append]; omega)
        rw [List.length_append, Nat.add_comm children.length] at next
        exact next

/-- Canonical input within the node budget passes the allocation guard. -/
theorem withinNodes_encode {v : Value} {fuel : Nat} (small : (encode v).size < 2^64)
    (budget : nodes v ≤ fuel) : withinNodes (encode v) fuel 1 0 = true := by
  apply withinNodes_all small fuel [v] 0 (Nat.zero_le _)
  · rw [ByteArray.extract_zero_size, encodeAll_cons, encodeAll_nil, ByteArray.append_empty]
  · simpa only [nodesAll, Nat.add_zero] using budget

end SafeVote.Cbor

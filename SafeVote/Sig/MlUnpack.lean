import SafeVote.Sig.MlBitValue
import SafeVote.Sig.MlBytes
import SafeVote.Sig.MlDispatch
import SafeVote.Sig.MlHint

/-! FIPS 204 Algorithms 18, 19, 23 and 27. Decode each contiguous coefficient
field by its index in the little-endian bit string. -/
namespace SafeVote.Sig.MlSpec
open MlDsa

/-- The unsigned value of the i-th width-bit coefficient field. -/
def coefficientAt (v : ByteArray) (width i : Nat) : Nat :=
  bitValue ((bits v).extract (i * width) (i * width + width)) width

def unsignedPoly (v : ByteArray) (b : Nat) : Poly :=
  (Array.range 256).map (coefficientAt v (bitlen b))

def signedPoly (v : ByteArray) (a b : Nat) : IntPoly :=
  (Array.range 256).map fun i => (b : Int) - coefficientAt v (bitlen (a+b)) i

private theorem collect (f : Nat → α) (n : Nat) :
    (forIn (m := Id) [:n] (#[] : Array α) (fun i a => pure (.yield (a.push (f i))))).run =
      (Array.range n).map f := by
  simp only [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size, Nat.sub_zero,
    Nat.add_sub_cancel, Nat.div_one, List.forIn_pure_yield_eq_foldl]
  change (List.range' 0 n).foldl (fun a i => a.push (f i)) #[] = _
  rw [← List.range_eq_range', ← Array.toList_range, Array.foldl_toList,
    Array.foldl_push_eq_append rfl, Array.empty_append]

theorem simpleBitUnpack_eq (v : ByteArray) (b : Nat) :
    SimpleBitUnpack v b = unsignedPoly v b := by
  simp only [SimpleBitUnpack, bits_eq, bitsToInteger_eq]
  apply collect

theorem bitUnpack_eq (v : ByteArray) (a b : Nat) :
    BitUnpack v a b = signedPoly v a b := by
  simp only [BitUnpack, bits_eq, bitsToInteger_eq]
  apply collect

/-- The public key seed and k polynomials of 256 ten-bit coefficients. -/
def publicKey (p : Params) (key : ByteArray) : ByteArray × Array Poly :=
  (key.extract 0 32, (Array.range p.k).map fun i =>
    unsignedPoly (key.extract (32 + 320*i) (32 + 320*(i+1))) 1023)

theorem pkDecode_eq (p : Params) (key : ByteArray) : pkDecode p key = publicKey p key := by
  simp only [MlDispatch.decode_key_eq, MlDispatch.keyFields, simpleBitUnpack_eq, publicKey]

/-- Challenge bytes, signed response polynomials and the separately decoded hint. -/
def signature (p : Params) (s : ByteArray) : ByteArray × Array IntPoly × Option (Array Poly) :=
  let start := p.lambda / 4
  let width := 32 * (1 + bitlen (p.γ1 - 1))
  let hints := start + width * p.ℓ
  (s.extract 0 start, (Array.range p.ℓ).map fun i =>
    signedPoly (s.extract (start + width*i) (start + width*(i+1))) (p.γ1 - 1) p.γ1,
    hint p (s.extract hints (hints + p.ω + p.k)))

theorem sigDecode_eq (p : Params) (s : ByteArray) : sigDecode p s = signature p s := by
  simp only [MlDispatch.decode_signature_eq, MlDispatch.signatureFields, bitUnpack_eq, signature, hint_eq]

/-- The dispatcher's length check leaves exactly the full position budget
and the k cumulative row endpoints for Algorithm 21. -/
theorem hint_width (i : MlDispatch.Instance) (s : ByteArray)
    (hs : s.size = signatureLength i.params) :
    let p := i.params
    let offset := p.lambda / 4 + 32 * (1 + bitlen (p.γ1 - 1)) * p.ℓ
    (s.extract offset (offset + p.ω + p.k)).size = p.ω + p.k := by
  dsimp only
  rw [ByteArray.size_extract, hs]
  cases i <;> decide

theorem response_size (p : Params) (s : ByteArray) :
    (signature p s).2.1.size = p.ℓ ∧ ∀ v ∈ (signature p s).2.1, v.size = 256 := by
  constructor
  · simp [signature]
  · intro v hv
    obtain ⟨_, _, rfl⟩ := Array.mem_map.mp hv
    simp [signedPoly]

theorem public_size (p : Params) (key : ByteArray) :
    (publicKey p key).2.size = p.k ∧ ∀ v ∈ (publicKey p key).2, v.size = 256 := by
  constructor
  · simp [publicKey]
  · intro v hv
    obtain ⟨_, _, rfl⟩ := Array.mem_map.mp hv
    simp [unsignedPoly]

end SafeVote.Sig.MlSpec

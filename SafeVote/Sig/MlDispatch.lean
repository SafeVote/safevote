import SafeVote.Sig
import Init.Data.ByteArray.Lex

/-! Pure ML-DSA dispatch for the three parameter sets in FIPS 204, Tables 1–2
and Algorithms 3 and 8. The equations below use the project's SHAKE, sampling,
unpacking and polynomial operations. Their correspondence to the standard is a
separate obligation. [FIPS 204](https://doi.org/10.6028/NIST.FIPS.204) -/

namespace SafeVote.Sig.MlDispatch

open MlDsa

inductive Instance where
  | m44 | m65 | m87

def Instance.params : Instance → Params
  | .m44 => mlDsa44
  | .m65 => mlDsa65
  | .m87 => mlDsa87

/-- Table 1, ordered as τ, λ, γ₁, γ₂, k, ℓ, β, ω, followed by the two
    Table 2 widths in bytes. -/
def Instance.table : Instance → List Nat
  | .m44 => [39, 128, 131072, 95232, 4, 4, 78, 80, 1312, 2420]
  | .m65 => [49, 192, 524288, 261888, 6, 5, 196, 55, 1952, 3309]
  | .m87 => [60, 256, 524288, 261888, 8, 7, 120, 75, 2592, 4627]

theorem parameter_table (i : Instance) :
    let p := i.params
    [p.τ, p.lambda, p.γ1, p.γ2, p.k, p.ℓ, p.β, p.ω, publicKeyLength p, signatureLength p]
      = i.table ∧ q = 8380417 ∧ d = 13 := by
  cases i <;> decide

/-- Algorithm 3's pure-mode prefix and one-octet context length. -/
def formatted (ctx msg : Bytes) : Bytes :=
  (⟨#[0]⟩ : ByteArray) ++ (⟨#[ctx.size.toUInt8]⟩ : ByteArray) ++ ctx ++ msg

private theorem one_octet (n : Nat) :
    IntegerToBytes n 1 = (⟨#[(n % 256).toUInt8]⟩ : ByteArray) := by
  simp only [IntegerToBytes, Std.Legacy.Range.forIn_eq_forIn_range',
    show List.range' ([:1] : Std.Legacy.Range).start [:1].size [:1].step = [0] by decide,
    List.forIn_cons, List.forIn_nil, Id.run, bind, pure]
  rfl

private theorem format_eq (ctx msg : Bytes) (short : ctx.size ≤ 255) :
    IntegerToBytes 0 1 ++ IntegerToBytes ctx.size 1 ++ ctx ++ msg = formatted ctx msg := by
  have h : ctx.size % 256 = ctx.size := Nat.mod_eq_of_lt (by omega)
  rw [one_octet, one_octet, h]
  rfl

/-- Algorithm 8 lines 9–12. Hash the reconstructed high bits for the exact
    decoded signature, key, formatted message and sampling results. -/
def challenge (p : Params) (key msg : Bytes) (t₁ : Array Poly) (z : Array IntPoly)
    (h : Array Poly) (c : IntPoly) (matrix : Array (Array Poly)) : Bytes :=
  let az := MatrixVectorNTT matrix (z.map fun v => NTT (modQ v))
  let scaled := ScalarVectorNTT (NTT (modQ c))
    (t₁.map fun v => NTT (v.map (· * 2 ^ d % q)))
  let approx := (Array.range p.k).map fun i => NTT_inverse (SubtractNTT az[i]! scaled[i]!)
  let high := (Array.range p.k).map fun i =>
    (Array.range 256).map fun j => UseHint p h[i]![j]! approx[i]![j]!
  H (H (H key 64 ++ msg) 64 ++ w1Encode p high) (p.lambda / 4)

private theorem collectList {α : Type} (xs : List Nat) (acc : Array α) (f : Nat → α) :
    (forIn xs acc (fun i a => pure (.yield <| a.push (f i))) : Id (Array α)).run =
      acc ++ (xs.map f).toArray := by
  induction xs generalizing acc with
  | nil => simp
  | cons n ns ih =>
    simp only [List.forIn_cons, List.map_cons, bind, pure, Id.run]
    calc _ = (acc.push (f n)) ++ (ns.map f).toArray := ih _
         _ = _ := by apply Array.toList_inj.mp; simp

private theorem collectRange {α : Type} (n : Nat) (f : Nat → α) :
    (forIn [:n] (#[] : Array α) (fun i a => pure (.yield <| a.push (f i))) : Id (Array α)).run =
      (Array.range n).map f := by
  rw [Std.Legacy.Range.forIn_eq_forIn_range', collectList]
  apply Array.toList_inj.mp
  simp [Std.Legacy.Range.size, List.range_eq_range']

/-- Algorithm 23: 32 seed octets and k consecutive 320-byte blocks of
    ten-bit coefficients. -/
def keyFields (p : Params) (key : Bytes) : Bytes × Array Poly :=
  (key.extract 0 32, (Array.range p.k).map fun i =>
    SimpleBitUnpack (key.extract (32 + 320 * i) (32 + 320 * (i + 1))) 1023)

theorem decode_key_eq (p : Params) (key : Bytes) : pkDecode p key = keyFields p key := by
  apply Prod.ext
  · rfl
  · apply collectRange

/-- Algorithm 27: challenge seed, ℓ adjacent packed polynomials, and the
    final ω+k hint octets. -/
def signatureFields (p : Params) (s : Bytes) : Bytes × Array IntPoly × Option (Array Poly) :=
  let challengeBytes := p.lambda / 4
  let width := 32 * (1 + bitlen (p.γ1 - 1))
  let hints := challengeBytes + width * p.ℓ
  (s.extract 0 challengeBytes, (Array.range p.ℓ).map fun i =>
    BitUnpack (s.extract (challengeBytes + width * i) (challengeBytes + width * (i + 1))) (p.γ1 - 1) p.γ1,
    HintBitUnpack p (s.extract hints (hints + p.ω + p.k)))

theorem decode_signature_eq (p : Params) (s : Bytes) :
    sigDecode p s = signatureFields p s := by
  apply Prod.ext
  · rfl
  · apply Prod.ext
    · apply collectRange
    · rfl

/-- All witnesses come from decoding and bounded sampling of the supplied bytes.
    Every coefficient in every decoded response polynomial satisfies the strict
    bound. The challenge comparison is equality of the complete byte strings. -/
def Conditions (p : Params) (key msg signature ctx : Bytes) : Prop :=
  ctx.size ≤ 255 ∧ key.size = publicKeyLength p ∧ signature.size = signatureLength p ∧
  let (rho, t₁) := keyFields p key
  let (ct, z, hint) := signatureFields p signature
  ∃ h matrix c, hint = some h ∧ ExpandA p rho = some matrix ∧ SampleInBall p ct = some c ∧
    (∀ i (hi : i < z.size) j (hj : j < z[i].size), infinityNorm z[i][j] < p.γ1 - p.β) ∧
    ct = challenge p key (formatted ctx msg) t₁ z h c matrix

theorem verify_iff (i : Instance) (key msg signature ctx : Bytes) :
    Sig.verify (.mlDsa i.params) key msg signature ctx = true ↔
      Conditions i.params key msg signature ctx := by
  let p := i.params
  change Verify p key msg signature ctx = true ↔ Conditions p key msg signature ctx
  by_cases hc : ctx.size ≤ 255
  · simp only [Verify, Nat.not_lt.mpr hc, ↓reduceIte, format_eq ctx msg hc, Conditions, ← decode_key_eq, ← decode_signature_eq, hc,
      true_and]
    by_cases hk : key.size = publicKeyLength p
    · by_cases hs : signature.size = signatureLength p
      · obtain ⟨rho, t₁, keyDecoded⟩ : ∃ rho t₁, pkDecode p key = (rho, t₁) := by
          exact ⟨_, _, rfl⟩
        obtain ⟨ct, z, hint, sigDecoded⟩ : ∃ ct z hint, sigDecode p signature = (ct, z, hint) := by
          exact ⟨_, _, _, rfl⟩
        cases hint
        all_goals simp only [Verify_internal, hk, hs, beq_self_eq_true, Bool.and_self,
          ↓reduceIte, keyDecoded, sigDecoded, true_and, Id.run, pure, Pure.pure]
        · simp
        · cases ExpandA p rho <;> cases SampleInBall p ct <;> simp [challenge]
      · simp [Verify_internal, hk, hs]
    · simp [Verify_internal, hk]
  · simp [Verify, Conditions, hc, Nat.lt_of_not_ge hc]

theorem refuse_iff (i : Instance) (key msg signature ctx : Bytes) :
    Sig.verify (.mlDsa i.params) key msg signature ctx = false ↔
      ¬ Conditions i.params key msg signature ctx := by
  rw [Bool.eq_false_iff]
  exact not_congr (verify_iff i key msg signature ctx)

end SafeVote.Sig.MlDispatch

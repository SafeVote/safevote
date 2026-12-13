import SafeVote.Sig.MlBall
import SafeVote.Sig.MlDecompose
import SafeVote.Sig.MlMatrix
import SafeVote.Sig.MlPack
import SafeVote.Sig.MlUnpack
import SafeVote.Sig.MlZetas

/-! ML-DSA verification against the independently indexed streams, packed
fields and sampler limits. The remaining executable operations in this
description include hint decoding and polynomial arithmetic. -/
namespace SafeVote.Sig.MlSpec
open MlDsa
open MlDispatch (Instance formatted)

/-- Distance from zero on the residue circle. -/
def norm (w : Int) : Nat :=
  let r := w % 8380417
  min r.toNat (8380417 - r).toNat

theorem norm_eq (w : Int) : infinityNorm w = norm w := by
  unfold infinityNorm modPm q norm
  have bound := Int.emod_lt_of_pos w (by decide : (0 : Int) < 8380417)
  have pos := Int.emod_nonneg w (by decide : (8380417 : Int) ≠ 0)
  change (if w % 8380417 > (8380417 : Int) / 2 then w % 8380417 - 8380417
    else w % 8380417).natAbs = _
  dsimp only
  rw [Nat.min_def]
  split <;> split <;> omega

private theorem high_eq (i : Instance) (h r : Nat) :
    UseHint i.params h r = useHint i (h == 1) r := by
  rw [← useHint_eq]
  by_cases bit : h = 1
  · subst h; rfl
  · simp [UseHint, bit]

def challenge (i : Instance) (key msg : Bytes) (t₁ : Array Poly) (z : Array IntPoly)
    (h : Array Poly) (c : IntPoly) (matrix : Array (Array Poly)) : Bytes :=
  let az := MatrixVectorNTT matrix (z.map fun v => NTT (modQ v))
  let scaled := ScalarVectorNTT (NTT (modQ c))
    (t₁.map fun v => NTT (v.map (· * 2 ^ d % q)))
  let approx := (Array.range i.params.k).map fun j => NTT_inverse (SubtractNTT az[j]! scaled[j]!)
  let high := (Array.range i.params.k).map fun j =>
    (Array.range 256).map fun k => useHint i (h[j]![k]! == 1) approx[j]![k]!
  let tr := KeccakSpec.shake256 key 64
  let mu := KeccakSpec.shake256 (tr ++ msg) 64
  KeccakSpec.shake256 (mu ++ highBytes i high) (i.params.lambda / 4)

def Accepts (i : Instance) (key msg sig ctx : Bytes) : Prop :=
  let p := i.params
  ctx.size ≤ 255 ∧ key.size = publicKeyLength p ∧ sig.size = signatureLength p ∧
  let (rho, t₁) := publicKey p key
  let (ct, z, hint) := signature p sig
  ∃ h matrix c, hint = some h ∧ expand p rho = some matrix ∧ ball p ct = some c ∧
    (∀ a (ha : a < z.size) b (hb : b < z[a].size), norm z[a][b] < p.γ1 - p.β) ∧
    ct = challenge i key (formatted ctx msg) t₁ z h c matrix

theorem conditions_iff (i : Instance) (key msg sig ctx : Bytes) :
    MlDispatch.Conditions i.params key msg sig ctx ↔ Accepts i key msg sig ctx := by
  simp only [MlDispatch.Conditions, Accepts, ← MlDispatch.decode_key_eq,
    ← MlDispatch.decode_signature_eq, pkDecode_eq, sigDecode_eq, expand_eq, ball_eq, norm_eq,
    MlDispatch.challenge, challenge, MlShake.H_eq, high_eq, w1Encode_eq]

theorem verify_iff (i : Instance) (key msg sig ctx : Bytes) :
    Sig.verify (.mlDsa i.params) key msg sig ctx = true ↔ Accepts i key msg sig ctx :=
  (MlDispatch.verify_iff i ..).trans (conditions_iff i ..)

theorem refuse_iff (i : Instance) (key msg sig ctx : Bytes) :
    Sig.verify (.mlDsa i.params) key msg sig ctx = false ↔ ¬ Accepts i key msg sig ctx :=
  (MlDispatch.refuse_iff i ..).trans (not_congr (conditions_iff i ..))

end SafeVote.Sig.MlSpec

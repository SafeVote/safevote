import SafeVote.Sig.MlBall
import SafeVote.Sig.MlDecompose
import SafeVote.Sig.MlMatrix
import SafeVote.Sig.MlPack
import SafeVote.Sig.MlUnpack
import SafeVote.Sig.MlForward
import SafeVote.Sig.MlInverse
import SafeVote.Sig.MlProduct

/-! ML-DSA verification against the independently indexed streams, packed
fields, sparse hints, bounded samplers and polynomial transformations of
FIPS 204 Algorithms 3 and 8. -/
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

/-- Signed response and challenge coefficients as least nonnegative residues. -/
def residues (v : IntPoly) : Poly := v.map fun x => (x % 8380417).toNat

/-- Recover the high part of the public vector at its original scale, d = 13. -/
def restore (v : Poly) : Poly := v.map fun x => x * 8192 % 8380417

/-- Each coefficient returned by the inverse transform has a canonical input
because subtraction reduces the signed difference before the first stage. -/
private theorem difference (a c : Poly) (v : Array Poly) (j : Nat) :
    NTT_inverse (SubtractNTT a (ScalarVectorNTT c v)[j]!) =
      inverse (subtract a (scalarProduct c v)[j]!) := by
  rw [inverse_eq _ (subtract_size _ _) (fun _ h => subtract_lt _ _ h),
    subtract_eq _ _ (fun _ h => scalarProduct_column_lt c v j h), scalarProduct_eq]

def challenge (i : Instance) (key msg : Bytes) (t₁ : Array Poly) (z : Array IntPoly)
    (h : Array Poly) (c : IntPoly) (matrix : Array (Array Poly)) : Bytes :=
  let az := matrixProduct matrix (z.map fun v => forward (residues v))
  let scaled := scalarProduct (forward (residues c))
    (t₁.map fun v => forward (restore v))
  let approx := (Array.range i.params.k).map fun j => inverse (subtract az[j]! scaled[j]!)
  let high := (Array.range i.params.k).map fun j =>
    (Array.range 256).map fun k => useHint i (h[j]![k]! == 1) approx[j]![k]!
  let tr := KeccakSpec.shake256 key 64
  let mu := KeccakSpec.shake256 (tr ++ msg) 64
  KeccakSpec.shake256 (mu ++ highBytes i high) (i.params.lambda / 4)

theorem challenge_eq (i : Instance) (key msg : Bytes) (t₁ : Array Poly) (z : Array IntPoly)
    (h : Array Poly) (c : IntPoly) (matrix : Array (Array Poly))
    (ht : ∀ v ∈ t₁, v.size = 256) (hz : ∀ v ∈ z, v.size = 256) (hc : c.size = 256) :
    MlDispatch.challenge i.params key msg t₁ z h c matrix =
      challenge i key msg t₁ z h c matrix := by
  have resp : (z.map fun v => NTT (modQ v)) = z.map fun v => forward (residues v) := by
    apply Array.map_congr_left
    intro v hv
    exact forward_eq _ (by simp [modQ, hz v hv])
  have pub : (t₁.map fun v => NTT (v.map (· * 2 ^ d % q))) =
      t₁.map fun v => forward (restore v) := by
    apply Array.map_congr_left
    intro v hv
    exact forward_eq _ (by simp [ht v hv])
  have sample : NTT (modQ c) = forward (residues c) :=
    forward_eq _ (by simp [modQ, hc])
  simp only [MlDispatch.challenge, challenge, MlShake.H_eq, high_eq, w1Encode_eq,
    difference, matrixProduct_eq, resp, pub, sample]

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
    ← MlDispatch.decode_signature_eq, pkDecode_eq, sigDecode_eq, expand_eq, ball_eq, norm_eq]
  refine and_congr_right fun _ => and_congr_right fun _ => and_congr_right fun _ => ?_
  refine exists_congr fun h => exists_congr fun matrix => exists_congr fun c => ?_
  refine and_congr_right fun _ => and_congr_right fun _ => and_congr_right fun hc => ?_
  rw [challenge_eq i _ _ _ _ h c matrix (public_size _ _).2 (response_size _ _).2
    (ball_size _ _ _ hc)]

theorem verify_iff (i : Instance) (key msg sig ctx : Bytes) :
    Sig.verify (.mlDsa i.params) key msg sig ctx = true ↔ Accepts i key msg sig ctx :=
  (MlDispatch.verify_iff i ..).trans (conditions_iff i ..)

theorem refuse_iff (i : Instance) (key msg sig ctx : Bytes) :
    Sig.verify (.mlDsa i.params) key msg sig ctx = false ↔ ¬ Accepts i key msg sig ctx :=
  (MlDispatch.refuse_iff i ..).trans (not_congr (conditions_iff i ..))

end SafeVote.Sig.MlSpec

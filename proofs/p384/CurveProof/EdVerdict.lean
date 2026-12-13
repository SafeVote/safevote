import CurveProof.EdBase
import CurveProof.EdDecode
import CurveProof.EdEquality
import CurveProof.EdGroup
import CurveProof.EdScalar
import Mathlib.GroupTheory.OrderOfElement
import SafeVote.Sig.EdDispatch
import SafeVote.Sig.Sha512Spec
import SafeVote.Sig.NamedEcdsa

/-! The pure Ed25519 verdict on arbitrary bytes. The challenge uses the
bit-vector specification of SHA-512. All point operations in the specification are affine. -/
namespace CurveProof.Ed
open SafeVote.Sig.Ed25519
open SafeVote.Sig.Ecdsa.Named (Verdict)

def base : Affine := ⟨_, _, base_on⟩

def Rep (P : Point) (a : Affine) : Prop := Represents P a.x a.y

theorem sum_rep {P Q : Point} {a b : Affine} (h : Rep P a) (k : Rep Q b) :
    Rep (point_add P Q) (a + b) := add_rep a.valid b.valid h k

theorem scalar_rep {P : Point} {a : Affine} (s : Nat) (h : Rep P a) :
    Rep (point_mul s P) (s • a) :=
  mul_rep Rep neutral_rep (fun u v => sum_rep u v) s P a h

theorem equal_iff {P Q : Point} {a b : Affine} (h : Rep P a) (k : Rep Q b) :
    point_equal P Q = true ↔ a = b :=
  (point_equal_iff h k).trans (coords a b).symm

theorem large_iff {P : Point} {a : Affine} (h : Rep P a) :
    smallOrder P = false ↔ (8 : Nat) • a ≠ 0 := by
  rw [smallOrder, Bool.eq_false_iff]
  exact not_congr (equal_iff (scalar_rep 8 h) (show Rep neutral 0 from neutral_rep))

theorem base_rep : Rep B base := by
  exact lift_rep base.x base.y

theorem base_order : addOrderOf base = L := by
  let _ : Fact L.Prime := ⟨L_prime⟩
  apply addOrderOf_eq_prime
  · exact (equal_iff (scalar_rep L base_rep) (show Rep neutral 0 from neutral_rep)).mp base_period
  · intro h
    exact base_not_zero (congrArg Affine.x h)

def Accepts (key msg signature ctx : Bytes) : Prop :=
  ctx.isEmpty = true ∧ key.size = 32 ∧
  ∃ (rb sb : Bytes) (a r : Affine),
    signature = rb ++ sb ∧ rb.size = 32 ∧ sb.size = 32 ∧
    Encodes key a.x a.y ∧ Encodes rb r.x r.y ∧
    (8 : Nat) • a ≠ 0 ∧ (8 : Nat) • r ≠ 0 ∧ littleEndian sb.data.toList < L ∧
    littleEndian sb.data.toList • base =
      r + (littleEndian (SafeVote.Sig.Sha512Spec.digest512 (rb ++ key ++ msg)).data.toList % L) • a

private theorem equation {A R : Point} {a r : Affine} (ha : Rep A a) (hr : Rep R r)
    (s k : Nat) :
    point_equal (point_mul s B) (point_add R (point_mul k A)) = true ↔
    s • base = r + k • a :=
  equal_iff (scalar_rep s base_rep) (sum_rep hr (scalar_rep k ha))

private theorem lifted (a : Affine) : Rep (lift a.x a.y) a := lift_rep _ _

theorem accepts_iff (key msg signature ctx : Bytes) :
    SafeVote.Sig.verify .ed25519 key msg signature ctx = true ↔
    Accepts key msg signature ctx := by
  rw [dispatch_iff]
  simp only [SHA512, SafeVote.Sig.Sha512Spec.sha512_eq]
  constructor
  · rintro ⟨hc, hk, rb, sb, A, R, split, lr, ls, ka, rr, na, nr, bound, eq⟩
    obtain ⟨x, y, ha, ea, rfl⟩ := decode_sound ka
    obtain ⟨u, v, hr, er, rfl⟩ := decode_sound rr
    let a : Affine := ⟨x, y, ha⟩
    let r : Affine := ⟨u, v, hr⟩
    exact ⟨hc, hk, rb, sb, a, r, split, lr, ls, ea, er, (large_iff (lifted a)).mp na,
      (large_iff (lifted r)).mp nr, bound, (equation (lifted a) (lifted r) _ _).mp eq⟩
  · rintro ⟨hc, hk, rb, sb, a, r, split, lr, ls, ea, er, na, nr, bound, eq⟩
    exact ⟨hc, hk, rb, sb, _, _, split, lr, ls, decode_complete a.valid ea,
      decode_complete r.valid er, (large_iff (lifted a)).mpr na, (large_iff (lifted r)).mpr nr,
      bound, (equation (lifted a) (lifted r) _ _).mpr eq⟩

theorem verdict (key msg signature ctx : Bytes) :
    Verdict (SafeVote.Sig.verify .ed25519 key msg signature ctx) (Accepts key msg signature ctx) := by
  have yes := accepts_iff key msg signature ctx
  exact ⟨yes, by rw [Bool.eq_false_iff]; exact not_congr yes⟩

end CurveProof.Ed

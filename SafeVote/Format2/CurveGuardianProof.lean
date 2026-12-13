import SafeVote.Format2.GuardianProof
import SafeVote.Profile.P384

/-! P-384 coefficient proof for a §9.2 guardian commitment. The signed row
reader supplies its authenticated definition context, roster and guardian index. -/
namespace SafeVote.Format2.CurveGuardianProof
open Profile
open Sig.Ecdsa (Point)

def validScalar (v : Bytes) : Bool :=
  v.size == P384.suite.scalarBytes && num v < P384.suite.q

/-- The public response and common challenge reconstruct one Schnorr commitment. -/
def reconstruct (c : Nat) (point : Point) (v : Bytes) : Bytes :=
  P384.suite.encode (P384.suite.mul (P384.suite.power P384.suite.g (num v))
    (P384.suite.power point c))

def rebuild (points : List Point) (c : Bytes) (vs : List Bytes) : List Bytes :=
  points.zipWith (reconstruct (num c)) vs

structure Checked (hd : Digest) (n k index : UInt64) (cs : List Bytes)
    (transport c : Bytes) (vs : List Bytes) where
  threshold : 2 ≤ k ∧ k ≤ n
  guardian : 1 ≤ index ∧ index ≤ n
  width : transport.size = 1665
  count : cs.length = k.toNat ∧ vs.length = k.toNat
  challenge : c.size = P384.suite.scalarBytes ∧ num c < P384.suite.q
  responses : ∀ v ∈ vs, v.size = P384.suite.scalarBytes ∧ num v < P384.suite.q
  points : List Point
  decoded : cs.mapM P384.decode = some points
  equation : num c = P384.suite.challenge (GuardianProof.input hd index cs transport
    (rebuild points c vs))

/-- Match the integer row's structural checks and refusal order. Each point
is decoded once, including the canonical identity for a zero coefficient. -/
def verify (hd : Digest) (n k index : UInt64) (cs : List Bytes) (transport c : Bytes)
    (vs : List Bytes) : Check (Checked hd n k index cs transport c vs) := do
  if threshold : 2 ≤ k ∧ k ≤ n then
    if guardian : 1 ≤ index ∧ index ≤ n then
      if width : transport.size = 1665 then
        if count : cs.length = k.toNat ∧ vs.length = k.toNat then
          if scalars : validScalar c && vs.all validScalar then
            match read : cs.mapM P384.decode with
            | none => throw "suite.element"
            | some points =>
              if eq : num c = P384.suite.challenge (GuardianProof.input hd index cs transport
                    (rebuild points c vs)) then
                return ⟨threshold,guardian,width,count,
                  by simpa only [validScalar,Bool.and_eq_true,beq_iff_eq,decide_eq_true_eq]
                    using (Bool.and_eq_true _ _).mp scalars |>.1,
                  by simpa only [validScalar,List.all_eq_true,Bool.and_eq_true,beq_iff_eq,decide_eq_true_eq]
                    using (Bool.and_eq_true _ _).mp scalars |>.2,points,read,eq⟩
              else throw "proof.guardian"
          else throw "suite.element"
        else throw "proof.guardian"
      else throw "encoding.shape"
    else throw "ceremony.incomplete"
  else throw "definition.invalid"

private theorem decode_points {cs : List Bytes} {points : List Point}
    (ok : cs.mapM P384.decode = some points) :
    points.map P384.suite.encode = cs ∧ ∀ p ∈ points, P384.suite.member p = true := by
  induction cs generalizing points with
  | nil =>
    change some [] = some points at ok
    cases ok
    simp
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    cases h : P384.decode x with
    | none => simp [h] at ok
    | some p =>
      cases tail : xs.mapM P384.decode with
      | none => simp [h,tail] at ok
      | some ps =>
        simp [h,tail] at ok
        subst points
        obtain ⟨encoded,member⟩ := P384.decode_ok h
        obtain ⟨rest,valid⟩ := ih tail
        exact ⟨by simp [encoded,rest],List.forall_mem_cons.mpr ⟨member,valid⟩⟩

/-- Every original coefficient is represented by its canonical group encoding.
The verifier's challenge covers exactly k reconstructed commitments. -/
theorem Checked.accepted {hd n k i cs t c vs} (ok : Checked hd n k i cs t c vs) :
    ok.points.map P384.suite.encode = cs ∧
    (∀ p ∈ ok.points, P384.suite.member p = true) ∧
    (rebuild ok.points c vs).length = k.toNat ∧
    num c = P384.suite.challenge (GuardianProof.input hd i cs t (rebuild ok.points c vs)) := by
  obtain ⟨encoded,member⟩ := decode_points ok.decoded
  have len : ok.points.length = k.toNat := by
    simpa only [List.length_map] using (congrArg List.length encoded).trans ok.count.1
  exact ⟨encoded,member,by simp [rebuild,len,ok.count.2],ok.equation⟩

end SafeVote.Format2.CurveGuardianProof

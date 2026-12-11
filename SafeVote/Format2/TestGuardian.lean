import SafeVote.Format2.SumShares
import SafeVote.Format2.CountRow

/-! # Public test guardians for the synthetic two-of-two ceremony

The fixture polynomials (3 + i) and (4 + 2i) give the public test exponent
7 + 3i. Anyone can open these examples. The witnesses are deterministic,
may repeat and provide no secrecy. This variable-time arithmetic takes no
guardian secrets and must never be used for a real election. -/

namespace SafeVote.Format2.TestGuardian
open Profile

private def exponent (i : UInt64) := 7 + 3 * i.toNat

private def key (i : UInt64) := point (power g (exponent i))

private def factor (s : SumShares.Scope) (ct : Cipher) (w : Nat) : CountRow.Factor :=
  let x := exponent s.guardian
  let d := point (power ct.a x)
  let commits := point (power g w) ++ point (power ct.a w)
  let c := int4096.challenge (s.input (key s.guardian) ct d commits)
  (d, scalar c, scalar ((w + q - c * x % q) % q))

/-- Even before replay, the encoded response reconstructs the two honest
    commitments used to compute the challenge for this exact scope. -/
private theorem factor_challenge (s : SumShares.Scope) (ct : Cipher) (w : Nat)
    (ha : member ct.a = true) :
    (SumShares.response (factor s ct w)).c =
      s.challenge (key s.guardian) ct (factor s ct w) := by
  let x := exponent s.guardian
  let commits := point (power g w) ++ point (power ct.a w)
  let c := int4096.challenge (s.input (key s.guardian) ct (point (power ct.a x)) commits)
  let v := (w + q - c * x % q) % q
  have rc : num (scalar c) = c := num_fixed (Nat.lt_of_lt_of_le (Nat.mod_lt _ q_pos) q_le_scalar)
  have rv : num (scalar v) = v := num_fixed (Nat.lt_of_lt_of_le (Nat.mod_lt _ q_pos) q_le_scalar)
  have read : SumShares.response (factor s ct w) = ⟨c,v⟩ := by
    change Response.mk (num (scalar c)) (num (scalar v)) = _
    rw [rc, rv]
  have pk : num (key s.guardian) = power g x :=
    num_fixed (Nat.lt_trans (power_lt g x) p_fits)
  have fd : num (factor s ct w).1 = power ct.a x :=
    num_fixed (Nat.lt_trans (power_lt ct.a x) p_fits)
  have honest : int4096.commitments g ct.a (power g x) (power ct.a x) ⟨c,v⟩ = commits :=
    int4096_laws.honest_commitments g_member ha x w c
  rw [SumShares.Scope.challenge_eq, read, pk, fd, honest]
  rfl

private def issue (code root : Digest) (shape : ContestShape) (group : Nat)
    (columns : List Cipher) (base : Nat) (i : UInt64) : CountRow.Share :=
  (i, columns.zipIdx.map fun (ct, j) =>
    factor ⟨code, root, shape.id, group.toUInt64, j.toUInt64, i⟩ ct (base + 2 * i.toNat + j))

private def accepted (code root : Digest) (shape : ContestShape) (group : Nat)
    (keys : ElectionContext.Keys) (columns : List Cipher) (shares : List CountRow.Share) : Bool :=
  shares.all fun s => s.2.length == columns.length && s.2.all SumShares.valid &&
    SumShares.proofs code root shape.id group.toUInt64 keys columns s

private def preflight (shape : ContestShape) (group : Nat) (keys : ElectionContext.Keys)
    (columns : List Cipher) (nonceBase : Nat) : Check Unit := do
  require (keys.jointBytes == point (power g 7) && keys.shareBytes == [key 1, key 2])
    "ceremony.incomplete"
  require (group < 2^64 && 0 < shape.columns && shape.columns ≤ 2048 &&
    columns.length == shape.columns) "tally.group"
  require (nonceBase + 4 + shape.columns ≤ q) "invalid-randomness"
  require (columns.all fun ct =>
    Profile.PublicProof.publicMember ct.a && Profile.PublicProof.publicMember ct.b) "suite.element"

/-- Generate only the two known fixture shares. The caller supplies the
    authenticated canvass root and reconstructed aggregate. Group membership,
    totals and count-row authorization are checked separately in the tally. -/
def produce (code root : Digest) (shape : ContestShape) (group : Nat)
    (keys : ElectionContext.Keys) (columns : List Cipher) (nonceBase : Nat := 100) :
    Check (List CountRow.Share) :=
  match preflight shape group keys columns nonceBase with
  | .error e => .error e
  | .ok () =>
    let shares := [1, 2].map (issue code root shape group columns nonceBase)
    if accepted code root shape group keys columns shares then .ok shares else .error "proof.share"

theorem produce_ok {code root : Digest} {shape : ContestShape} {group : Nat}
    {keys : ElectionContext.Keys} {columns : List Cipher} {nonceBase : Nat}
    {shares : List CountRow.Share}
    (ok : produce code root shape group keys columns nonceBase = .ok shares) :
    shares.map Prod.fst = [1, 2] ∧ ∀ s ∈ shares, s.2.length = columns.length ∧
      (∀ f ∈ s.2, SumShares.valid f = true) ∧
      SumShares.proofs code root shape.id group.toUInt64 keys columns s = true := by
  unfold produce at ok
  split at ok
  · contradiction
  · dsimp only at ok
    split at ok
    · rename_i good
      cases ok
      refine ⟨rfl, ?_⟩
      simpa only [accepted, List.all_eq_true, Bool.and_eq_true, beq_iff_eq, and_assoc] using good
    · contradiction

end SafeVote.Format2.TestGuardian

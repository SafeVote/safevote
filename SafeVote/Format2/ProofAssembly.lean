import SafeVote.Format2.SimulationScan
import SafeVote.Profile.Int4096
import SafeVote.Profile.ScalarAdd
import SafeVote.Profile.ScalarMul
import SafeVote.Profile.ScalarPower
import SafeVote.Profile.ScalarSub
import SafeVote.Profile.Suite.Limit

/-! # Fixed-schedule integer proof assembly

An honest branch with temporary response (0, witness) has the desired
commitment and contributes zero to the challenge sum. Use the same
products and the same lowering step at every position. Natural-number
responses are needed only after the final masked replacement. -/

namespace SafeVote.Format2.ContestProof
open Profile
open SimulationScan (Pair)

def reveal (r : Pair) : Response := ⟨r.1.val, r.2.val⟩

private def encodeBranch (key a b : Nat) (r : Pair) : Bytes :=
  point (Scalar256.powerProduct g r.2 a r.1) ++
  point (Scalar256.powerProduct key r.2 b r.1)

private theorem encodeBranch_eq (key a b : Nat) (r : Pair) :
    encodeBranch key a b r = int4096.commitments int4096.g key a b (reveal r) := by
  rw [encodeBranch, Scalar256.powerProduct_eq, Scalar256.powerProduct_eq]
  rfl

private theorem placeholder_eq (key a b : Nat) (witness : Scalar256) :
    int4096.commitments int4096.g key a b (reveal (Scalar256.zero, witness)) =
      point (power g witness.val) ++ point (power key witness.val) := by
  change point (mul (power g witness.val) (power a Scalar256.zero.val)) ++
    point (mul (power key witness.val) (power b Scalar256.zero.val)) = _
  rw [Scalar256.zero_val, power_zero, power_zero, mul_one (power_lt ..), mul_one (power_lt ..)]

private def emit (key a : Nat) : Nat → List Pair → List Bytes → List Bytes
  | _, [], acc => acc.reverse
  | b, r :: rs, acc =>
    emit key a (mul b int4096.gInv) rs (encodeBranch key a b r :: acc)

private theorem emit_eq (key a b : Nat) (rs : List Pair) (acc : List Bytes) :
    emit key a b rs acc = acc.reverse ++ int4096.branchCommits key a b (rs.map reveal) := by
  induction rs generalizing b acc with
  | nil => simp [emit, Suite.branchCommits]
  | cons r rs ih =>
    rw [emit, ih, List.reverse_cons, List.append_assoc, List.singleton_append,
      encodeBranch_eq, List.map_cons, Suite.branchCommits]

private theorem commits_eq (key : Nat) (ct : Cipher) (mark : Nat) (witness : Scalar256)
    (sims : List Pair) (valid : mark ≤ sims.length) :
    emit key ct.a ct.b (sims.take mark ++ (Scalar256.zero, witness) :: sims.drop mark) [] =
      int4096.proverCommits key ct mark witness.val (sims.map reveal) := by
  rw [emit_eq, List.reverse_nil, List.nil_append, List.map_append, List.map_cons,
    List.map_take, List.map_drop, Suite.branchCommits_append, List.length_take,
    List.length_map, Nat.min_eq_left valid, Suite.branchCommits, ← Suite.lowered_succ]
  rw [placeholder_eq]
  rfl

private def sumC (rs : List Pair) : Scalar256 :=
  rs.foldl (fun acc r => acc.add r.1) Scalar256.zero

private theorem foldC_eq (rs : List Pair) (acc : Scalar256) :
    (rs.foldl (fun a r => a.add r.1) acc).val =
      (acc.val + (rs.map (fun r => r.1.val)).sum) % q := by
  induction rs generalizing acc with
  | nil =>
    rw [List.foldl_nil, List.map_nil, List.sum_nil, Nat.add_zero]
    exact (Nat.mod_eq_of_lt acc.lt).symm
  | cons x xs ih =>
    rw [List.foldl_cons, ih, Scalar256.add_val, Nat.mod_add_mod, List.map_cons,
      List.sum_cons, Nat.add_assoc]

private theorem sumC_eq (sims : List Pair) (mark : Nat) (witness : Scalar256) :
    (sumC (sims.take mark ++ (Scalar256.zero, witness) :: sims.drop mark)).val =
      ((sims.map reveal).map Response.c).sum % q := by
  rw [sumC, foldC_eq, Scalar256.zero_val, Nat.zero_add, List.map_append,
    List.map_cons, List.sum_append_nat, List.sum_cons, Scalar256.zero_val, Nat.zero_add,
    ← List.sum_append_nat, ← List.map_append, List.take_append_drop, List.map_map]
  rfl

/-- Both passes visit the complete public candidate list. The first pass
    masks in the witness for commitments only. The second replaces it with
    the released response, using the original candidate list again. -/
def proveFixed (challenge : Cipher → Nat → List Bytes → Scalar256) (key : Nat)
    (ct : Cipher) (bound mark : Nat) (nonce witness : Scalar256) (raw : List Pair) :
    Check (List Response) :=
  let staged := SimulationScan.scan raw mark (Scalar256.zero, witness)
  let commits := emit key ct.a ct.b staged []
  let c := (challenge ct bound commits).sub (sumC staged)
  let v := witness.sub (c.mul nonce)
  .ok ((SimulationScan.scan raw mark (c, v)).map reveal)

private theorem response_eq (nonce witness total sum : Scalar256) :
    reveal (total.sub sum, witness.sub ((total.sub sum).mul nonce)) =
      ⟨(total.val + q - sum.val) % q,
        (witness.val + q - ((total.val + q - sum.val) % q) * nonce.val % q) % q⟩ := by
  simp only [reveal, Scalar256.sub_val, Scalar256.mul_val]

/-- Exact ordered responses, including a singleton proof when bound = 0. -/
theorem proveFixed_eq_reference (challenge : Cipher → Nat → List Bytes → Scalar256)
    (reference : Profile.Suite.RangeChallenge Nat) (key : Nat) (ct : Cipher)
    (bound mark : Nat) (nonce witness : Scalar256) (raw : List Pair)
    (hct : ct = int4096.lifted key nonce.val mark)
    (hash : ∀ commits, (challenge ct bound commits).val = reference key ct bound commits)
    (fits : bound < 2^64) (valid : mark ≤ bound) (positive : 0 < witness.val)
    (count : raw.length = bound + 1) :
    proveFixed challenge key ct bound mark nonce witness raw =
      int4096.limitProveWith reference key bound nonce.val mark witness.val
        ((SimulationScan.simulated raw mark).map reveal) := by
  subst ct
  have enough : raw.length ≤ 2^64 := by omega
  have within : mark < raw.length := by omega
  have len : (SimulationScan.simulated raw mark).length = bound := by
    simp only [SimulationScan.simulated, List.length_append, List.length_take, List.length_drop]
    omega
  have ok : mark ≤ (SimulationScan.simulated raw mark).length := by omega
  have all : ((SimulationScan.simulated raw mark).map reveal).all int4096.validResponse = true := by
    apply List.all_eq_true.mpr
    intro r hr
    obtain ⟨x, _, rfl⟩ := List.mem_map.mp hr
    exact Profile.Suite.validResponse_iff.mpr ⟨x.1.lt, x.2.lt⟩
  have small : bound < int4096.q := by
    change bound < q
    rw [q_value]
    omega
  have hw : witness.val < int4096.q := witness.lt
  have replace (x : Pair) := SimulationScan.scan_sims raw mark x enough within
  simp only [proveFixed, Profile.Suite.limitProveWith, small, valid, List.length_map,
    len, positive, hw, all, decide_true, beq_self_eq_true, Bool.and_true, ↓reduceIte]
  simp only [replace, commits_eq key _ mark witness _ ok, List.map_append,
    List.map_cons, List.map_take, List.map_drop]
  rw [response_eq, sumC_eq, hash]

end SafeVote.Format2.ContestProof

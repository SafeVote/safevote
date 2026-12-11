import SafeVote.Format2.ContestProof
import SafeVote.Format2.ElectionContext
import SafeVote.Profile.PublicProof

/-! # Integer sum-group openings (§§3.3 and 10.1)

The caller supplies authenticated ceremony keys and threshold, the root
*inside* the canvass close, and the position, group size and encrypted
columns derived from the counted set. Group coverage, count-row signatures
and resource budgets belong to the bounded record reader. -/

namespace SafeVote.Format2.SumShares
open Profile Cbor

abbrev Factor := Bytes × (Bytes × Bytes)
abbrev Share := UInt64 × List Factor

def indices (shares : List Share) : List Nat := shares.map fun s => s.1.toNat

def factors (shares : List Share) : List (List Nat) :=
  shares.map fun s => s.2.map fun f => num f.1

def response (f : Factor) : Response := ⟨num f.2.1, num f.2.2⟩

def valid (f : Factor) : Bool :=
  f.1.size == 512 && f.2.1.size == 32 && f.2.2.size == 32 &&
    (response f).valid && Profile.PublicProof.publicMember (num f.1)

/-- Both position indices start at zero. Guardian indices start at one. -/
structure Scope where
  code : Digest
  root : Digest
  contest : Token
  group : UInt64
  column : UInt64
  guardian : UInt64

def Scope.fields (s : Scope) (key : Bytes) (ct : Cipher) (factor commits : Bytes) : Value :=
  .array [.bytes s.code.val, .bytes s.root.val,
    .array [.text "sum", .text s.contest.val, .uint s.group, .uint s.column],
    .uint s.guardian, .bytes key, ContestProof.ciphertext ct, .bytes factor,
    ContestProof.commitment commits]

def Scope.input (s : Scope) (key : Bytes) (ct : Cipher) (factor commits : Bytes) : Bytes :=
  "sv2/share".toUTF8.push 0 ++ Cbor.encode (s.fields key ct factor commits)

/-- Before hashing, the input fixes the election, close, position, guardian,
    share key, both aggregate coordinates, factor and commitment bytes. -/
theorem Scope.input_fixes {s t : Scope} {key key' f f' u u' : Bytes} {ct ct' : Cipher}
    (h : int4096.InGroup ct) (h' : int4096.InGroup ct')
    (size : (Cbor.encode (s.fields key ct f u)).size < 2^64)
    (same : s.input key ct f u = t.input key' ct' f' u') :
    s = t ∧ key = key' ∧ ct = ct' ∧ f = f' ∧ u = u' := by
  unfold input at same
  have eq := Cbor.encode_injective size ((ByteArray.append_right_inj _).mp same)
  simp only [fields, ContestProof.ciphertext, ContestProof.commitment, ContestProof.pair,
    Value.array.injEq, List.cons.injEq, Value.bytes.injEq, Value.text.injEq,
    Value.uint.injEq, true_and, and_true] at eq
  obtain ⟨code, root, ⟨name, group, column⟩, guardian, k, ⟨a,b⟩, factor, left, right⟩ := eq
  have rebuild (x : Bytes) : x.extract 0 512 ++ x.extract 512 x.size = x := by
    rw [ByteArray.extract_append_extract, Nat.zero_min, ByteArray.extract_zero_max_size]
  refine ⟨?_, k, int4096_laws.cipherBytes_injective h h' (by
    change point ct.a ++ point ct.b = point ct'.a ++ point ct'.b
    rw [a,b]),
    factor, ?_⟩
  · cases s; cases t
    simp only [Scope.mk.injEq]
    exact ⟨Subtype.ext code, Subtype.ext root, Subtype.ext name, group, column, guardian⟩
  · rw [← rebuild u, left, right, rebuild]

def Scope.challenge (s : Scope) (key : Bytes) (ct : Cipher) (f : Factor) : Nat :=
  let commits := Profile.PublicProof.commitments g ct.a (num key) (num f.1) (response f)
  int4096.challenge (s.input key ct f.1 commits)

/-- Public joint powers reconstruct the same two points in the same order
    as the suite operation used by the forced-challenge theorem. -/
theorem Scope.challenge_eq (s : Scope) (key : Bytes) (ct : Cipher) (f : Factor) :
    s.challenge key ct f = int4096.challenge (s.input key ct f.1
      (int4096.commitments g ct.a (num key) (num f.1) (response f))) := rfl

def proofs (code root : Digest) (contest : Token) (group : UInt64) (keys : ElectionContext.Keys)
    (columns : List Cipher) (share : Share) : Bool :=
  match keys.shareBytes[share.1.toNat - 1]? with
  | none => false
  | some key =>
    (columns.zip share.2).zipIdx.all fun ((ct, f), j) =>
      let s : Scope := ⟨code, root, contest, group, j.toUInt64, share.1⟩
      (response f).c == s.challenge key ct f

structure Checked (code canvassRoot : Digest) (shape : ContestShape) (groupIndex : Nat)
    (keys : ElectionContext.Keys) (threshold ballots : Nat) (columns : List Cipher)
    (totals : List Nat) (shares : List Share) : Type where
  position : groupIndex < 2^64 ∧ shape.columns < 2^64
  group : 0 < ballots ∧ 0 < shape.columns ∧ columns.length = shape.columns
  quorum : 2 ≤ threshold ∧ threshold ≤ keys.count.toNat ∧ shares.length = threshold
  ordered : (indices shares).Pairwise (· < ·)
  guardians : ∀ s ∈ shares, 1 ≤ s.1.toNat ∧ s.1.toNat ≤ keys.count.toNat ∧
    s.2.length = shape.columns
  width : totals.length = shape.columns
  bounded : ∀ n ∈ totals, n < 2^64 ∧ n ≤ ballots * shape.bound
  limit : ContestRandomness.needsLimit shape = true → totals.sum ≤ ballots * shape.votesAllowed
  members : ∀ ct ∈ columns, int4096.InGroup ct
  elements : ∀ s ∈ shares, ∀ f ∈ s.2, valid f = true
  checked : ∀ s ∈ shares, proofs code canvassRoot shape.id groupIndex.toUInt64 keys columns s = true
  combined : int4096.columnsOK (ballots * shape.bound) (int4096.weights (indices shares))
    columns (factors shares) totals = true

private def ensure (p : Prop) [Decidable p] (code : String) : Check (PLift p) :=
  if h : p then .ok ⟨h⟩ else .error code

private structure Layout (shape : ContestShape) (groupIndex : Nat) (keys : ElectionContext.Keys)
    (threshold ballots : Nat) (columns : List Cipher) (shares : List Share) : Prop where
  position : groupIndex < 2^64 ∧ shape.columns < 2^64
  group : 0 < ballots ∧ 0 < shape.columns ∧ columns.length = shape.columns
  quorum : 2 ≤ threshold ∧ threshold ≤ keys.count.toNat ∧ shares.length = threshold
  ordered : (indices shares).Pairwise (· < ·)
  guardians : ∀ s ∈ shares, 1 ≤ s.1.toNat ∧ s.1.toNat ≤ keys.count.toNat ∧
    s.2.length = shape.columns

private def layout (shape : ContestShape) (groupIndex : Nat) (keys : ElectionContext.Keys)
    (threshold ballots : Nat) (columns : List Cipher) (shares : List Share) :
    Check (PLift (Layout shape groupIndex keys threshold ballots columns shares)) := do
  let position ← ensure (groupIndex < 2^64 ∧ shape.columns < 2^64) "encoding.shape"
  let group ← ensure (0 < ballots ∧ 0 < shape.columns ∧ columns.length = shape.columns) "tally.group"
  let quorum ← ensure (2 ≤ threshold ∧ threshold ≤ keys.count.toNat ∧ shares.length = threshold)
    "tally.quorum"
  let ordered ← ensure ((indices shares).Pairwise (· < ·)) "tally.quorum"
  let guardians ← ensure (∀ s ∈ shares, 1 ≤ s.1.toNat ∧ s.1.toNat ≤ keys.count.toNat ∧
    s.2.length = shape.columns) "tally.quorum"
  return ⟨position.down, group.down, quorum.down, ordered.down, guardians.down⟩

private structure Ranges (shape : ContestShape) (ballots : Nat) (totals : List Nat) : Prop where
  width : totals.length = shape.columns
  bounded : ∀ n ∈ totals, n < 2^64 ∧ n ≤ ballots * shape.bound
  limit : ContestRandomness.needsLimit shape = true → totals.sum ≤ ballots * shape.votesAllowed

private def ranges (shape : ContestShape) (ballots : Nat) (totals : List Nat) :
    Check (PLift (Ranges shape ballots totals)) := do
  let width ← ensure (totals.length = shape.columns) "tally.combine"
  let bounded ← ensure (∀ n ∈ totals, n < 2^64 ∧ n ≤ ballots * shape.bound) "tally.range"
  let limit ← ensure (ContestRandomness.needsLimit shape = true →
    totals.sum ≤ ballots * shape.votesAllowed) "tally.range"
  return ⟨width.down, bounded.down, limit.down⟩

private structure Openings (code canvassRoot : Digest) (shape : ContestShape) (groupIndex : Nat)
    (keys : ElectionContext.Keys) (columns : List Cipher) (shares : List Share) : Prop where
  members : ∀ ct ∈ columns, int4096.InGroup ct
  elements : ∀ s ∈ shares, ∀ f ∈ s.2, valid f = true
  checked : ∀ s ∈ shares, proofs code canvassRoot shape.id groupIndex.toUInt64 keys columns s = true

private def openings (code canvassRoot : Digest) (shape : ContestShape) (groupIndex : Nat)
    (keys : ElectionContext.Keys) (columns : List Cipher) (shares : List Share) :
    Check (PLift (Openings code canvassRoot shape groupIndex keys columns shares)) := do
  let members ← ensure (∀ ct ∈ columns,
    Profile.PublicProof.publicMember ct.a = true ∧ Profile.PublicProof.publicMember ct.b = true)
    "suite.element"
  let elements ← ensure (∀ s ∈ shares, ∀ f ∈ s.2, valid f = true) "suite.element"
  let checked ← ensure (∀ s ∈ shares,
    proofs code canvassRoot shape.id groupIndex.toUInt64 keys columns s = true) "proof.share"
  return ⟨members.down, elements.down, checked.down⟩

private def combine {code canvassRoot : Digest} {shape : ContestShape} {groupIndex : Nat}
    {keys : ElectionContext.Keys} {threshold ballots : Nat} {columns : List Cipher}
    {totals : List Nat} {shares : List Share}
    (l : Layout shape groupIndex keys threshold ballots columns shares)
    (r : Ranges shape ballots totals)
    (o : Openings code canvassRoot shape groupIndex keys columns shares) :
    Check (Checked code canvassRoot shape groupIndex keys threshold ballots columns totals shares) := do
  let combined ← ensure (int4096.columnsOK (ballots * shape.bound) (int4096.weights (indices shares))
    columns (factors shares) totals = true) "tally.combine"
  return ⟨l.position, l.group, l.quorum, l.ordered, l.guardians, r.width,
    r.bounded, r.limit, o.members, o.elements, o.checked, combined.down⟩

/-- Check widths, indices and bounds before any group work. A product
    may be the identity even though an individual ballot's alpha may not. -/
def verify (code canvassRoot : Digest) (shape : ContestShape) (groupIndex : Nat)
    (keys : ElectionContext.Keys) (threshold ballots : Nat) (columns : List Cipher)
    (totals : List Nat) (shares : List Share) :
    Check (Checked code canvassRoot shape groupIndex keys threshold ballots columns totals shares) := do
  let l ← layout shape groupIndex keys threshold ballots columns shares
  let r ← ranges shape ballots totals
  let o ← openings code canvassRoot shape groupIndex keys columns shares
  combine l.down r.down o.down

/-- Totals are obtained from the openings, with a certificate for the
    original verifier on precisely those inputs. -/
structure Recovered (code canvassRoot : Digest) (shape : ContestShape) (groupIndex : Nat)
    (keys : ElectionContext.Keys) (threshold ballots : Nat) (columns : List Cipher)
    (shares : List Share) where
  totals : List Nat
  checked : Checked code canvassRoot shape groupIndex keys threshold ballots columns totals shares
  accepted : verify code canvassRoot shape groupIndex keys threshold ballots columns totals shares =
    .ok checked

/-- Compare B directly with D, D·g, …, D·g^bound, where D is the product
    of the weighted factors. The search is public and variable-time. -/
private def searchColumn (bound mask target : Nat) : Check Nat := do
  let mut candidate := mask
  for n in [:bound + 1] do
    if candidate == target then return n
    if n < bound then candidate := mul candidate g
  throw "tally.combine"

private def search (bound : Nat) (weights : List Nat) (columns : List Cipher)
    (sets : List (List Nat)) : Check (List Nat) := do
  let mut remaining := sets
  let mut totals := #[]
  for ct in columns do
    let mask := int4096.recombine weights (remaining.filterMap List.head?)
    totals := totals.push (← searchColumn bound mask ct.b)
    remaining := remaining.map List.tail
  return totals.toList

/-- Operator path for a single authenticated group. The caller pins the
    ceremony, the closed aggregate and group membership as for `verify`.
    Check each share before searching. The separate search cap of 524,288
    candidates covers 64 registrations and 2,048 binary columns.
    The ordinary verifier has no such search cap and takes no search step. -/
def recover (code canvassRoot : Digest) (shape : ContestShape) (groupIndex : Nat)
    (keys : ElectionContext.Keys) (threshold ballots : Nat) (columns : List Cipher)
    (shares : List Share) :
    Check (Recovered code canvassRoot shape groupIndex keys threshold ballots columns shares) := do
  match hl : layout shape groupIndex keys threshold ballots columns shares with
  | .error e => throw e
  | .ok l =>
    let bound := ballots * shape.bound
    unless shape.columns * (bound + 1) ≤ 524288 do throw "limits.exceeded"
    match ho : openings code canvassRoot shape groupIndex keys columns shares with
    | .error e => throw e
    | .ok o =>
      let totals ← search bound (int4096.weights (indices shares)) columns (factors shares)
      match hr : ranges shape ballots totals with
      | .error e => throw e
      | .ok r =>
        match hc : combine l.down r.down o.down with
        | .error e => throw e
        | .ok checked =>
          return ⟨totals, checked, by
            simp only [verify, hl, hr, ho, bind, Except.bind]
            exact hc⟩

variable {code root : Digest} {shape : ContestShape} {group : Nat} {keys : ElectionContext.Keys}
  {k ballots : Nat} {columns : List Cipher} {totals : List Nat} {shares : List Share}

/-- At every actual column the paired factor is present and the proof was
    checked against the declared guardian's key, with the exact position. -/
theorem Checked.proof (v : Checked code root shape group keys k ballots columns totals shares)
    {s : Share} (hs : s ∈ shares) {j : Nat} {ct : Cipher} (atColumn : columns[j]? = some ct) :
    ∃ key f, keys.shareBytes[s.1.toNat - 1]? = some key ∧ s.2[j]? = some f ∧
      valid f = true ∧ (response f).c =
        Scope.challenge ⟨code, root, shape.id, group.toUInt64, j.toUInt64, s.1⟩ key ct f := by
  have proof := v.checked s hs
  unfold proofs at proof
  split at proof
  · contradiction
  next key found =>
    have hj := (List.getElem?_eq_some_iff.mp atColumn).choose
    rw [v.group.2.2, ← (v.guardians s hs).2.2] at hj
    have entry := List.getElem?_eq_getElem hj
    refine ⟨key, _, found, entry, v.elements _ hs _ (List.getElem_mem hj), ?_⟩
    have paired : ((ct, s.2[j]), j) ∈ (columns.zip s.2).zipIdx := by
      rw [List.mem_zipIdx_iff_getElem?, List.zip_eq_zipWith, List.getElem?_zipWith]
      simp only [atColumn, entry]
    exact eq_of_beq (List.all_eq_true.mp proof _ paired)

/-- One accepted column uses exactly the factors at that column, in the
    order of the quorum. No missing factor can be truncated by a zip. -/
theorem Checked.column (v : Checked code root shape group keys k ballots columns totals shares)
    {j n : Nat} {ct : Cipher} (hc : columns[j]? = some ct) (hn : totals[j]? = some n) :
    ∃ ds, (factors shares).map (fun fs => fs[j]?) = ds.map some ∧ ds.length = k ∧
      mul (int4096.recombine (int4096.weights (indices shares)) ds) (power g n) = ct.b := by
  obtain ⟨ds, matched, ok⟩ := Suite.columnsOK_column v.combined hc hn
  obtain ⟨_, len, eq⟩ := Suite.columnOK_iff.mp ok
  exact ⟨ds, matched, by simpa [Suite.weights, indices, v.quorum.2.2] using len, eq⟩

private theorem below_order {n : Nat} (h : n < 2^64) : n < q :=
  Nat.lt_trans h (by rw [q_value]; decide)

/-- The accepted wire indices are distinct representatives of nonzero residues.
    The roster guard supplies positivity; the UInt64 field is strictly below
    this suite's order without any reduction modulo q. -/
theorem Checked.quorum_indices (v : Checked code root shape group keys k ballots columns totals shares) :
    (indices shares).Nodup ∧ ∀ i ∈ indices shares, 0 < i ∧ i < q := by
  refine ⟨List.nodup_iff_pairwise_ne.mpr (v.ordered.imp Nat.ne_of_lt), ?_⟩
  intro i hi
  obtain ⟨s, hs, rfl⟩ := List.mem_map.mp hi
  exact ⟨(v.guardians s hs).1, below_order s.1.toNat_lt⟩

/-- Conditional soundness of the reported number, including non-bit marks.
    The lifted opening and the honest factors for the actual sharing
    polynomial are hypotheses. A single Fiat–Shamir check is not a proof
    of these hypotheses in the standard model. -/
theorem Checked.honest_total (v : Checked code root shape group keys k ballots columns totals shares)
    {j n r m : Nat} {rest ds : List Nat}
    (hc : columns[j]? = some (int4096.lifted keys.joint r m)) (hn : totals[j]? = some n)
    (small : m < q) (degree : rest.length < k) (members : ∀ x ∈ rest, member x = true)
    (atFactors : (factors shares).map (fun fs => fs[j]?) = ds.map some)
    (honest : ∀ p ∈ (indices shares).zip ds,
      int4096.HonestShare (keys.joint :: rest) p.1 (int4096.lifted keys.joint r m) p.2) :
    n = m := by
  obtain ⟨actual, matched, count, equation⟩ := v.column hc hn
  have eq : actual = ds := (List.map_inj_right (fun _ _ h => Option.some.inj h)).mp
    (matched.symm.trans atFactors)
  subst actual
  have length : (indices shares).length = k := by simp [indices, v.quorum.2.2]
  obtain ⟨distinct, bounds⟩ := v.quorum_indices
  exact int4096_laws.honest_column keys.member members (fun i hi => (bounds i hi).2) distinct (by omega)
    (count.trans length.symm) honest small
    (below_order (v.bounded n (List.mem_of_getElem? hn)).1) equation

/-- A false equal-log statement has only one possible challenge for its
    commitment bytes. This algebraic fact gives no hash probability bound. -/
theorem Scope.forced (s : Scope) {key : Bytes} {ct : Cipher} {f : Factor}
    (hk : member (num key) = true) (ha : member ct.a = true) (hf : valid f = true)
    (accepted : (response f).c = s.challenge key ct f)
    (falseStatement : ¬ int4096.SameLog g ct.a (num key) (num f.1)) :
    s.challenge key ct f = int4096.forcedChallenge g ct.a (num key) (num f.1)
      (int4096.commitments g ct.a (num key) (num f.1) (response f)) := by
  simp only [valid, Bool.and_eq_true] at hf
  exact accepted.symm.trans
    (int4096_laws.chaum_pedersen_forced g_member ha hk hf.2 hf.1.2 falseStatement)

end SafeVote.Format2.SumShares

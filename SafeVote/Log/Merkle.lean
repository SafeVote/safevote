import SafeVote.Profile.Crypto

/-! # The Merkle tree of RFC 6962

The tree hash, inclusion proofs and consistency proofs of RFC 6962 §2.1, as
restated in RFC 9162 §2.1, over SHA-256. Each proof has a generator and a
verifier, and all of them are total functions that the executable runs.

The definitions follow the recursion of the RFC: a tree of `n ≥ 2` leaves
splits at `k`, the largest power of two smaller than `n`. The verifiers follow
the same recursion from the root down, which is what the proofs in
`SafeVote.Log.Sound` reason about. A tree is taken over its leaf hashes, so the
same functions serve a list of entries and the hashes read from tiles. -/

namespace SafeVote.Log
open SafeVote.Profile (Bytes sha)

/-! ## Hashes -/

/-- The bytes SHA-256 is given for a leaf: a zero byte and the entry. -/
def leafInput (entry : Bytes) : Bytes := ByteArray.empty.push 0 ++ entry

/-- The bytes SHA-256 is given for an interior node: a one byte and the two children. -/
def nodeInput (left right : Bytes) : Bytes := ByteArray.empty.push 1 ++ left ++ right

/-- The hash of a leaf (RFC 9162 §2.1.1). -/
def leafHash (entry : Bytes) : Bytes := sha (leafInput entry)

/-- The hash of an interior node (RFC 9162 §2.1.1). -/
def nodeHash (left right : Bytes) : Bytes := sha (nodeInput left right)

/-- The hash of the tree with no leaves: SHA-256 of the empty string. -/
def emptyHash : Bytes := sha ByteArray.empty

/-! ## Where a tree splits -/

/-- `k` of RFC 9162 §2.1.1: the largest power of two smaller than `n`, for `n ≥ 2`. -/
def split (n : Nat) : Nat := 2 ^ (n - 1).log2

theorem split_pos (n : Nat) : 0 < split n := Nat.pow_pos (by decide)

theorem split_lt {n : Nat} (h : 2 ≤ n) : split n < n := by
  have := Nat.log2_self_le (n := n - 1) (by omega)
  unfold split
  omega

theorem le_two_split (n : Nat) : n ≤ 2 * split n := by
  have := Nat.lt_log2_self (n := n - 1)
  rw [Nat.pow_succ] at this
  unfold split
  omega

/-- A prefix that reaches past the split point of a tree splits at the same point. -/
theorem split_eq {n m : Nat} (hk : split n < m) (hm : m ≤ n) : split m = split n := by
  have hpos := split_pos n
  have hlt := Nat.lt_log2_self (n := n - 1)
  unfold split at *
  congr 1
  rw [Nat.log2_eq_iff (by omega)]
  constructor <;> omega

/-! ## The tree hash -/

/-- The Merkle tree hash of a list of leaf hashes: `MTH` of RFC 9162 §2.1.1 with
    the leaves already hashed. -/
def root (hs : List Bytes) : Bytes :=
  if _ : hs.length ≤ 1 then hs.headD emptyHash
  else nodeHash (root (hs.take (split hs.length))) (root (hs.drop (split hs.length)))
termination_by hs.length
decreasing_by
  · have := split_lt (n := hs.length) (by omega)
    simp only [List.length_take]
    omega
  · have := split_pos hs.length
    simp only [List.length_drop]
    omega

/-- `MTH(D)` of RFC 9162 §2.1.1: the Merkle tree hash of a list of entries. -/
def mth (entries : List Bytes) : Bytes := root (entries.map leafHash)

/-! ## Inclusion proofs -/

/-- `PATH(i, D)` of RFC 9162 §2.1.3.1 over leaf hashes: the siblings met on the
    way from leaf `i` to the root, lowest first. -/
def inclusionProof (i : Nat) (hs : List Bytes) : List Bytes :=
  if _ : hs.length ≤ 1 then []
  else if i < split hs.length then
    inclusionProof i (hs.take (split hs.length)) ++ [root (hs.drop (split hs.length))]
  else
    inclusionProof (i - split hs.length) (hs.drop (split hs.length)) ++
      [root (hs.take (split hs.length))]
termination_by hs.length
decreasing_by
  · have := split_lt (n := hs.length) (by omega)
    simp only [List.length_take]
    omega
  · have := split_pos hs.length
    simp only [List.length_drop]
    omega

/-- The root that a path leads to from leaf `i` of a tree of `n` leaves. The
    path is taken from the root's side, highest sibling first, and must have
    exactly the length the shape of the tree requires. -/
def climb (i n : Nat) (leaf : Bytes) (path : List Bytes) : Option Bytes :=
  if _ : n ≤ 1 then
    if n = 1 ∧ i = 0 ∧ path = [] then some leaf else none
  else
    match path with
    | [] => none
    | sibling :: rest =>
      if i < split n then (climb i (split n) leaf rest).map (nodeHash · sibling)
      else (climb (i - split n) (n - split n) leaf rest).map (nodeHash sibling ·)
termination_by n
decreasing_by
  · exact split_lt (by omega)
  · have := split_pos n
    omega

/-- The root an inclusion proof leads to, if the leaf hash and every sibling are
    32 bytes and the proof has the length the tree requires. -/
def inclusionRoot (i n : Nat) (leaf : Bytes) (path : List Bytes) : Option Bytes :=
  if leaf.size == 32 && path.all (·.size == 32) then climb i n leaf path.reverse else none

/-- Whether `path` proves that the leaf with hash `leaf` is leaf `i` of the tree
    of `n` leaves with root `r` (RFC 9162 §2.1.3.2). -/
def verifyInclusion (i n : Nat) (leaf : Bytes) (path : List Bytes) (r : Bytes) : Bool :=
  inclusionRoot i n leaf path == some r

/-! ## Consistency proofs -/

/-- `SUBPROOF(m, D, b)` of RFC 9162 §2.1.4.1 over leaf hashes. -/
def subproof (m : Nat) (b : Bool) (hs : List Bytes) : List Bytes :=
  if _ : hs.length ≤ m ∨ m = 0 then (if b then [] else [root hs])
  else if m ≤ split hs.length then
    subproof m b (hs.take (split hs.length)) ++ [root (hs.drop (split hs.length))]
  else
    subproof (m - split hs.length) false (hs.drop (split hs.length)) ++
      [root (hs.take (split hs.length))]
termination_by hs.length
decreasing_by
  · have := split_lt (n := hs.length) (by omega)
    simp only [List.length_take]
    omega
  · have := split_pos hs.length
    simp only [List.length_drop]
    omega

/-- `PROOF(m, D)` of RFC 9162 §2.1.4.1 over leaf hashes: the proof that the tree
    of the first `m` leaves is a prefix of this one. It is empty when `m` is
    zero or is the whole tree. -/
def consistencyProof (m : Nat) (hs : List Bytes) : List Bytes := subproof m true hs

/-- The two roots a consistency proof leads to: that of the first `m` leaves and
    that of all `n`. `b` and `old` are the flag of `SUBPROOF` and the first root,
    which the proof leaves out when the first tree is a complete subtree of the
    second. The proof is taken from the root's side and must have exactly the
    length the shape of the tree requires. -/
def descend (m n : Nat) (b : Bool) (old : Bytes) (proof : List Bytes) : Option (Bytes × Bytes) :=
  if _ : n ≤ m ∨ m = 0 then
    if n = m ∧ m ≠ 0 then
      if b then (if proof = [] then some (old, old) else none)
      else match proof with
        | [x] => some (x, x)
        | _ => none
    else none
  else
    match proof with
    | [] => none
    | sibling :: rest =>
      if m ≤ split n then
        (descend m (split n) b old rest).map fun p => (p.1, nodeHash p.2 sibling)
      else
        (descend (m - split n) (n - split n) false old rest).map fun p =>
          (nodeHash sibling p.1, nodeHash sibling p.2)
termination_by n
decreasing_by
  · exact split_lt (by omega)
  · have := split_pos n
    omega

/-- The two roots a consistency proof between sizes `0 < m ≤ n` leads to, if the
    first root and every proof element are 32 bytes and the proof has the length
    the tree requires. -/
def consistencyRoots (m n : Nat) (r₁ : Bytes) (proof : List Bytes) : Option (Bytes × Bytes) :=
  if r₁.size == 32 && proof.all (·.size == 32) then descend m n true r₁ proof.reverse else none

/-- Whether `proof` shows that the tree of `m` leaves with root `r₁` is a prefix
    of the tree of `n` leaves with root `r₂` (RFC 9162 §2.1.4.2). The empty tree
    is a prefix of every tree and needs no proof, and a tree is a prefix of
    itself with no proof when the roots are equal. -/
def verifyConsistency (m n : Nat) (r₁ r₂ : Bytes) (proof : List Bytes) : Bool :=
  if m = 0 then
    proof.isEmpty && r₁ == emptyHash && r₂.size == 32 && (n != 0 || r₂ == emptyHash)
  else consistencyRoots m n r₁ proof == some (r₁, r₂)

end SafeVote.Log

import SafeVote.Format2.BallotHeader
import SafeVote.Cbor.Nodes
import SafeVote.Profile.PublicProof

/-! Canonical nine-field Terelius–Wikström proof for the integer test profile.
    The caller supplies the number of rows and the number of ciphertexts per row. -/
namespace SafeVote.Format2.ShuffleProof
open Profile Cbor

structure Body where
  permutation : List Bytes
  chain : List Bytes
  challenge : Bytes
  sum : Bytes
  product : Bytes
  weighted : Bytes
  columns : List Bytes
  links : List Bytes
  permuted : List Bytes

private def vector (xs : List Bytes) : Value := .array (xs.map Value.bytes)

def encode (b : Body) : Bytes :=
  Cbor.encode (.array [vector b.permutation, vector b.chain, .bytes b.challenge, .bytes b.sum,
    .bytes b.product, .bytes b.weighted, vector b.columns, vector b.links, vector b.permuted])

private abbrev Cell (width : Nat) := {b : Bytes // b.size = width}
private abbrev Cells (count width : Nat) :=
  {xs : List (Cell width) // count ≤ xs.length ∧ xs.length ≤ count}

private structure Wire (n w : Nat) where
  permutation : Cells n 512
  chain : Cells n 512
  challenge : Cell 32
  sum : Cell 32
  product : Cell 32
  weighted : Cell 32
  columns : Cells w 32
  links : Cells n 32
  permuted : Cells n 32

private def codec (n w : Nat) : Codec (Wire n w) :=
  let points := Codec.list (Codec.bytes 512) n n
  let scalar := Codec.bytes 32
  let rows := Codec.list scalar n n
  let cols := Codec.list scalar w w
  (Codec.record (.field points (.field points (.field scalar (.field scalar (.field scalar
    (.field scalar (.field cols (.field rows (.field rows .nil)))))))))).iso
    (fun (p,c,e,s,t,h,v,l,u,()) => ⟨p,c,e,s,t,h,v,l,u⟩)
    (fun b => (b.permutation,b.chain,b.challenge,b.sum,b.product,b.weighted,b.columns,b.links,b.permuted,()))

private def cells {count width : Nat} (xs : Cells count width) : List Bytes := xs.val.map Subtype.val

private def unpack (s : Wire n w) : Body :=
  ⟨cells s.permutation, cells s.chain, s.challenge.val, s.sum.val, s.product.val, s.weighted.val,
    cells s.columns, cells s.links, cells s.permuted⟩

private theorem canonical (s : Wire n w) : (codec n w).encode s = encode (unpack s) := by
  simp only [encode, unpack, vector, cells, List.map_map]
  rfl

/-- The four individual responses and the three scalar vectors are checked
    before either vector of subgroup commitments. -/
private def scalarLists (s : Wire n w) : List (List (Cell 32)) :=
  [[s.challenge, s.sum, s.product, s.weighted], s.columns.val, s.links.val, s.permuted.val]

/-- For n rows and width w the proof has exactly 10 + 4n + w CBOR nodes:
    one outer array, five vectors, four single scalars and their vector items. -/
def nodeBudget (n w : Nat) := 10 + 4*n + w

def read (n w : Nat) (raw : Bytes) : Check Body := do
  require (raw.size ≤ headerLimit) "limits.exceeded"
  -- Check the minimum payload before using the declared dimensions as a node budget.
  require (0 < n && 0 < w && 2*n*512 + (4 + 2*n + w)*32 ≤ raw.size) "proof.shuffle"
  require (withinNodes raw (nodeBudget n w) 1 0) "limits.exceeded"
  let s ← ((codec n w).decode ⟨2,headerLimit⟩ raw).mapError (fun _ => "proof.shuffle")
  require ((scalarLists s).all (fun xs => xs.all (fun b => num b.val < q))) "proof.shuffle"
  require ([s.permutation.val,s.chain.val].all (fun xs =>
    xs.all (fun b => PublicProof.publicMember (num b.val)))) "proof.shuffle"
  return unpack s

/-- Shape and arithmetic properties of the submitted bytes, including the
    response scalars that enter challenge reconstruction. -/
structure Valid (n w : Nat) (b : Body) : Prop where
  positive : 0 < n ∧ 0 < w
  counts : b.permutation.length = n ∧ b.chain.length = n ∧ b.columns.length = w ∧
    b.links.length = n ∧ b.permuted.length = n
  points : ∀ xs ∈ [b.permutation,b.chain], ∀ x ∈ xs, x.size = 512 ∧ member (num x) = true
  scalars : ∀ xs ∈ [[b.challenge,b.sum,b.product,b.weighted],b.columns,b.links,b.permuted],
    ∀ x ∈ xs, x.size = 32 ∧ num x < q

end SafeVote.Format2.ShuffleProof

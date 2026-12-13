import SafeVote.Format2.BallotHeader
import SafeVote.Cbor.Nodes
import SafeVote.Profile.PublicProof
import SafeVote.Profile.Checked

/-! Canonical nine-field Terelius–Wikström proof. A registered suite fixes the widths,
    scalar order and point membership check. The caller supplies the matrix dimensions. -/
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

structure Encoding where
  pointBytes : Nat
  scalarBytes : Nat
  order : Nat
  validPoint : Bytes → Bool

private structure Wire (e : Encoding) (n w : Nat) where
  permutation : Cells n e.pointBytes
  chain : Cells n e.pointBytes
  challenge : Cell e.scalarBytes
  sum : Cell e.scalarBytes
  product : Cell e.scalarBytes
  weighted : Cell e.scalarBytes
  columns : Cells w e.scalarBytes
  links : Cells n e.scalarBytes
  permuted : Cells n e.scalarBytes

private def codec (e : Encoding) (n w : Nat) : Codec (Wire e n w) :=
  let points := Codec.list (Codec.bytes e.pointBytes) n n
  let scalar := Codec.bytes e.scalarBytes
  let rows := Codec.list scalar n n
  let cols := Codec.list scalar w w
  (Codec.record (.field points (.field points (.field scalar (.field scalar (.field scalar
    (.field scalar (.field cols (.field rows (.field rows .nil)))))))))).iso
    (fun (p,c,e,s,t,h,v,l,u,()) => ⟨p,c,e,s,t,h,v,l,u⟩)
    (fun b => (b.permutation,b.chain,b.challenge,b.sum,b.product,b.weighted,b.columns,b.links,b.permuted,()))

private def cells {count width : Nat} (xs : Cells count width) : List Bytes := xs.val.map Subtype.val

private def unpack (s : Wire e n w) : Body :=
  ⟨cells s.permutation, cells s.chain, s.challenge.val, s.sum.val, s.product.val, s.weighted.val,
    cells s.columns, cells s.links, cells s.permuted⟩

private theorem canonical (s : Wire e n w) : (codec e n w).encode s = encode (unpack s) := by
  simp only [encode, unpack, vector, cells, List.map_map]
  rfl

/-- The four individual responses and the three scalar vectors are checked
    before either vector of subgroup commitments. -/
private def scalarLists (s : Wire e n w) : List (List (Cell e.scalarBytes)) :=
  [[s.challenge, s.sum, s.product, s.weighted], s.columns.val, s.links.val, s.permuted.val]

/-- For n rows and width w the proof has exactly 10 + 4n + w CBOR nodes:
    one outer array, five vectors, four single scalars and their vector items. -/
def nodeBudget (n w : Nat) := 10 + 4*n + w

def readWith (e : Encoding) (n w : Nat) (raw : Bytes) : Check Body := do
  require (raw.size ≤ headerLimit) "limits.exceeded"
  -- Check the minimum payload before using the declared dimensions as a node budget.
  require (0 < n && 0 < w && 2*n*e.pointBytes + (4 + 2*n + w)*e.scalarBytes ≤ raw.size) "proof.shuffle"
  require (withinNodes raw (nodeBudget n w) 1 0) "limits.exceeded"
  let s ← ((codec e n w).decode ⟨2,headerLimit⟩ raw).mapError (fun _ => "proof.shuffle")
  require ((scalarLists s).all (fun xs => xs.all (fun b => num b.val < e.order))) "proof.shuffle"
  require ([s.permutation.val,s.chain.val].all (fun xs =>
    xs.all (fun b => e.validPoint b.val))) "proof.shuffle"
  return unpack s

/-- Shape and arithmetic properties of the submitted bytes, including the
    response scalars that enter challenge reconstruction. -/
structure ValidWith (e : Encoding) (n w : Nat) (b : Body) : Prop where
  positive : 0 < n ∧ 0 < w
  counts : b.permutation.length = n ∧ b.chain.length = n ∧ b.columns.length = w ∧
    b.links.length = n ∧ b.permuted.length = n
  points : ∀ xs ∈ [b.permutation,b.chain], ∀ x ∈ xs, x.size = e.pointBytes ∧ e.validPoint x = true
  scalars : ∀ xs ∈ [[b.challenge,b.sum,b.product,b.weighted],b.columns,b.links,b.permuted],
    ∀ x ∈ xs, x.size = e.scalarBytes ∧ num x < e.order

private theorem all_cells {width : Nat} (vs : List (List (Cell width))) (test : Bytes → Bool)
    (ok : vs.all (fun xs => xs.all (fun b => test b.val)) = true) :
    ∀ xs ∈ vs.map (List.map Subtype.val), ∀ x ∈ xs, x.size = width ∧ test x = true := by
  rintro _ member _ present
  obtain ⟨group,inGroup,rfl⟩ := List.mem_map.mp member
  obtain ⟨field,atField,rfl⟩ := List.mem_map.mp present
  exact ⟨field.property,List.all_eq_true.mp (List.all_eq_true.mp ok group inGroup) field atField⟩

/-- Accepted bytes re-encode identically and satisfy the exact dimensions,
    scalar and subgroup checks required by transcript reconstruction. -/
theorem readWith_ok {e : Encoding} {n w : Nat} {raw : Bytes} {b : Body} (ok : readWith e n w raw = .ok b) :
    raw = encode b ∧ raw.size ≤ headerLimit ∧ ValidWith e n w b := by
  unfold readWith at ok
  obtain ⟨_,size,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,dimensions,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨s,decoded,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,scalars,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,points,ok⟩ := Checked.bind_ok.mp ok
  obtain rfl := Checked.pure_ok.mp ok
  have wire : (codec e n w).decode ⟨2,headerLimit⟩ raw = .ok s := by
    cases h : (codec e n w).decode ⟨2,headerLimit⟩ raw <;> simp_all [Except.mapError]
  have sizes {k width : Nat} (xs : Cells k width) : (cells xs).length = k := by
    simpa only [cells,List.length_map] using Nat.le_antisymm xs.property.2 xs.property.1
  have pos := Checked.require_ok.mp dimensions
  simp only [Bool.and_eq_true,decide_eq_true_eq] at pos
  refine ⟨((codec e n w).encode_of_decode wire).trans (canonical s),
    of_decide_eq_true (Checked.require_ok.mp size),
    ⟨pos.1, ⟨sizes _,sizes _,sizes _,sizes _,sizes _⟩, ?_, ?_⟩⟩
  · have p := all_cells [s.permutation.val,s.chain.val] e.validPoint
      (Checked.require_ok.mp points)
    simpa only [unpack,cells,List.map_cons,List.map_nil] using p
  · have sc := all_cells (scalarLists s) (fun x => decide (num x < e.order)) (Checked.require_ok.mp scalars)
    simpa only [scalarLists,unpack,cells,List.map_cons,List.map_nil,decide_eq_true_eq] using sc

private def integer : Encoding := ⟨512, 32, q, fun x => PublicProof.publicMember (num x)⟩

def read (n w : Nat) (raw : Bytes) : Check Body := readWith integer n w raw

/-- Shape and arithmetic properties of the submitted bytes, including the
    response scalars that enter challenge reconstruction. -/
structure Valid (n w : Nat) (b : Body) : Prop where
  positive : 0 < n ∧ 0 < w
  counts : b.permutation.length = n ∧ b.chain.length = n ∧ b.columns.length = w ∧
    b.links.length = n ∧ b.permuted.length = n
  points : ∀ xs ∈ [b.permutation,b.chain], ∀ x ∈ xs, x.size = 512 ∧ member (num x) = true
  scalars : ∀ xs ∈ [[b.challenge,b.sum,b.product,b.weighted],b.columns,b.links,b.permuted],
    ∀ x ∈ xs, x.size = 32 ∧ num x < q

theorem read_ok {n w : Nat} {raw : Bytes} {b : Body} (ok : read n w raw = .ok b) :
    raw = encode b ∧ raw.size ≤ headerLimit ∧ Valid n w b := by
  obtain ⟨encoded, size, valid⟩ := readWith_ok (e := integer) ok
  exact ⟨encoded, size, valid.positive, valid.counts, valid.points, valid.scalars⟩

end SafeVote.Format2.ShuffleProof

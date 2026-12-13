import SafeVote.Sig.SlhFields
import SafeVote.Sig.SlhXmss

/-! FIPS 205 Algorithm 13. Each XMSS public key authenticates the root
from the previous layer. Layer and tree fields are built from their indices. -/
namespace SafeVote.Sig.SlhSpec
open SlhDsa

/-- Number of the tree at layer j, with layer zero at the bottom. -/
def treeNumber (p : Params) (tree j : Nat) := tree / 2^(j*p.h')

private def layerLeaf (p : Params) (tree leaf : Nat) : Nat → Nat
  | 0 => leaf
  | j+1 => treeNumber p tree j % 2^p.h'

private def layerAddress (j tree : Nat) : Address :=
  octets j 4 ++ octets tree 12 ++ octets 0 16

private def layerSig (p : Params) (sig : Bytes) (j : Nat) : Bytes :=
  let width := (p.h' + p.len) * p.n
  sig.extract (j*width) ((j+1)*width)

/-- Reconstruct the public key of layer j from the signature slice at that layer. -/
def layerRoot (p : Params) (M sig seed : Bytes) (tree leaf : Nat) : Nat → Bytes
  | 0 => xmss p leaf (layerSig p sig 0) M seed (layerAddress 0 (treeNumber p tree 0))
  | j+1 => xmss p (layerLeaf p tree leaf (j+1)) (layerSig p sig (j+1))
      (layerRoot p M sig seed tree leaf j) seed (layerAddress (j+1) (treeNumber p tree (j+1)))

private theorem treeNumber_succ (p : Params) (tree j : Nat) :
    treeNumber p tree j >>> p.h' = treeNumber p tree (j+1) := by
  simp [treeNumber, Nat.shiftRight_eq_div_pow, Nat.div_div_eq_div_mul, Nat.succ_mul, Nat.pow_add]

private theorem addr_init (tree : Nat) : SetTreeAddress (octets 0 32) tree = layerAddress 0 tree := by
  unfold SetTreeAddress layerAddress
  rw [show (octets 0 32).extract 0 4 = octets 0 4 by
    apply ByteArray.ext; simp [octets_zero, ByteArray.data_extract],
    show (octets 0 32).extract 16 32 = octets 0 16 by
      apply ByteArray.ext; simp [octets_zero, ByteArray.data_extract]]

private theorem wordSize (n w : Nat) : (octets n w).size = w := by simp [octets, ByteArray.size]

private theorem full (x : Bytes) (j : Nat) (h : x.size ≤ j) : x.extract 0 j = x := by
  simpa [Nat.max_eq_left h] using ByteArray.extract_zero_max_size (a := x) (i := j)

private theorem blank (x : Bytes) (i j : Nat) (h : min j x.size ≤ i) :
    x.extract i j = ByteArray.empty := ByteArray.extract_eq_empty_iff.mpr h

private theorem addr_next (j tree nextTree : Nat) :
    SetTreeAddress (SetLayerAddress (layerAddress j tree) (j+1)) nextTree =
      layerAddress (j+1) nextTree := by
  simp (disch := simp [wordSize]) [SetTreeAddress, SetLayerAddress, layerAddress,
    ByteArray.extract_append, wordSize, full, blank]

private abbrev Acc := Nat × Nat × Address × Bytes × Bytes

private def afterLayer (p : Params) (M sig seed : Bytes) (tree leaf j : Nat) : Acc :=
  (treeNumber p tree j, layerLeaf p tree leaf j, layerAddress j (treeNumber p tree j),
    layerSig p sig j, layerRoot p M sig seed tree leaf j)

private def ascend (p : Params) (sig seed : Bytes) (a : Acc) (j : Nat) : Acc :=
  let leaf := a.1 % 2^p.h'
  let tree := a.1 >>> p.h'
  let addr := setTreeAddress (setLayerAddress a.2.2.1 j) tree
  let part := sig.extract (j*(p.h'+p.len)*p.n) ((j+1)*(p.h'+p.len)*p.n)
  (tree, leaf, addr, part, xmss_pkFromSig p leaf part a.2.2.2.2 seed addr (F p seed))

private theorem ascend_eq (p : Params) (M sig seed : Bytes) (tree leaf j : Nat) :
    ascend p sig seed (afterLayer p M sig seed tree leaf j) (j+1) =
      afterLayer p M sig seed tree leaf (j+1) := by
  simp only [ascend, afterLayer, treeNumber_succ, layerSig, setLayerAddress_eq, setTreeAddress_eq,
    addr_next, xmss_eq, layerRoot, layerLeaf, Nat.mul_assoc]

private theorem layers (p : Params) (M sig seed : Bytes) (tree leaf n : Nat) :
    (List.range' 1 n).foldl (ascend p sig seed) (afterLayer p M sig seed tree leaf 0) =
      afterLayer p M sig seed tree leaf n := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [List.range'_concat, List.foldl_append, ih]
    simpa [Nat.add_comm] using ascend_eq p M sig seed tree leaf n

/-- The accepted hypertree has reconstructed exactly the claimed root. -/
theorem tree_iff (p : Params) (M sig seed : Bytes) (tree leaf : Nat) (root : Bytes) :
    ht_verify p M sig seed tree leaf root (F p seed) = true ↔
      layerRoot p M sig seed tree leaf (p.d-1) = root := by
  let zeroAddr := setTreeAddress (toByte 0 32) tree
  let first := sig.extract 0 ((p.h' + p.len)*p.n)
  let init : Acc := (tree, leaf, zeroAddr, first, xmss_pkFromSig p leaf first M seed zeroAddr (F p seed))
  have hinit : init = afterLayer p M sig seed tree leaf 0 := by
    simp [init, first, zeroAddr, layerRoot, afterLayer, treeNumber, layerLeaf, layerSig,
      xmss_eq, setTreeAddress_eq, toByte_eq, addr_init]
  simp only [ht_verify, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.add_sub_cancel, Nat.div_one, List.forIn_pure_yield_eq_foldl]
  change (((List.range' 1 (p.d-1)).foldl (ascend p sig seed) init).2.2.2.2 == root) = true ↔ _
  rw [hinit, layers]
  exact beq_iff_eq

end SafeVote.Sig.SlhSpec

import SafeVote.Sig.SlhDigits
import SafeVote.Sig.SlhFields
import SafeVote.Sig.SlhHash

/-! FIPS 205 Algorithm 17. Each FORS tree contributes one signed secret
value and one sibling per level. The selected leaf's bits determine sibling
order at every level of its authentication path. -/
namespace SafeVote.Sig.SlhSpec
open SlhDsa (Params Bytes)

private def climb (p : Params) (seed auth : Bytes) (index : Nat)
    (state : Bytes × Bytes) (level : Nat) : Bytes × Bytes :=
  let addr := SetTreeHeight state.1 (level + 1)
  let sibling := auth.extract (level * p.n) ((level + 1) * p.n)
  if index / 2^level % 2 = 0 then
    let parent := SetTreeIndex addr (GetTreeIndex addr / 2)
    (parent, nodeHash p seed parent (state.2 ++ sibling))
  else
    let parent := SetTreeIndex addr ((GetTreeIndex addr - 1) / 2)
    (parent, nodeHash p seed parent (sibling ++ state.2))

private def treeRoot (p : Params) (sig seed : Bytes) (indices : Array Nat)
    (state : Bytes × Bytes) (i : Nat) : Bytes × Bytes :=
  let start := i * (p.a + 1)
  let secret := sig.extract (start * p.n) ((start + 1) * p.n)
  let auth := sig.extract ((start + 1) * p.n) ((i + 1) * (p.a + 1) * p.n)
  let index := indices[i]!
  let leafAddr := SetTreeIndex (SetTreeHeight state.1 0) (i * 2^p.a + index)
  let root := (List.range p.a).foldl (climb p seed auth index)
    (leafAddr, leafHash p seed leafAddr secret)
  (root.1, state.2 ++ root.2)

/-- Hash the ordered roots under the FORS roots address, restoring the
original key-pair field after changing the address type. -/
def forest (p : Params) (sig md seed a : Bytes) : Bytes :=
  let indices := digits md p.a p.k
  let out := (List.range p.k).foldl (treeRoot p sig seed indices) (a, ByteArray.empty)
  rootsHash p seed (SetKeyPairAddress (SetTypeAndClear out.1 4) (GetKeyPairAddress out.1)) out.2

private theorem branch {α : Type} (c : Prop) [Decidable c] (l r : α) :
    (if c then pure (.yield l) else pure (.yield r) : Id (ForInStep α)) =
      pure (.yield (if c then l else r)) := by split <;> rfl

theorem fors_eq (p : Params) (sig md seed a : Bytes) :
    SlhDsa.fors_pkFromSig p sig md seed a (SlhDsa.F p seed) = forest p sig md seed a := by
  unfold forest treeRoot climb
  simp [SlhDsa.fors_pkFromSig, branch, List.range_eq_range',
    SlhDsa.FORS_ROOTS, base_2b_eq, setTypeAndClear_eq, setKeyPairAddress_eq, getKeyPairAddress_eq,
    setTreeIndex_eq, setTreeHeight_eq, getTreeIndex_eq, f_eq, h_eq, t_eq]

end SafeVote.Sig.SlhSpec

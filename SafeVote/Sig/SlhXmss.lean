import SafeVote.Sig.SlhWots

/-! FIPS 205 Algorithm 11. Start at the WOTS+ public key for this leaf and
combine it with one authentication node per level, from the leaf to the root. -/
namespace SafeVote.Sig.SlhSpec
open SlhDsa (Params Bytes)

private def parent (p : Params) (idx : Nat) (auth seed : Bytes)
    (state : Bytes × Bytes) (k : Nat) : Bytes × Bytes :=
  let height := SetTreeHeight state.1 (k+1)
  let index := GetTreeIndex height
  let sibling := auth.extract (k*p.n) ((k+1)*p.n)
  if idx / 2^k % 2 = 0 then
    let address := SetTreeIndex height (index/2)
    (address, nodeHash p seed address (state.2 ++ sibling))
  else
    let address := SetTreeIndex height ((index-1)/2)
    (address, nodeHash p seed address (sibling ++ state.2))

def xmss (p : Params) (idx : Nat) (sig M seed a : Bytes) : Bytes :=
  let leafAddress := SetKeyPairAddress (SetTypeAndClear a 0) idx
  let wotsBytes := p.len*p.n
  let leaf := wots p (sig.extract 0 wotsBytes) M seed leafAddress
  let auth := sig.extract wotsBytes ((p.len+p.h')*p.n)
  let treeAddress := SetTreeIndex (SetTypeAndClear leafAddress 2) idx
  ((List.range p.h').foldl (parent p idx auth seed) (treeAddress, leaf)).2

private theorem choose (c : Prop) [Decidable c] (a b : Bytes × Bytes) :
    (if c then pure (.yield a) else pure (.yield b) : Id (ForInStep (Bytes × Bytes))) =
    pure (.yield (if c then a else b)) := by split <;> rfl

theorem xmss_eq (p : Params) (idx : Nat) (sig M seed a : Bytes) :
    SlhDsa.xmss_pkFromSig p idx sig M seed a (SlhDsa.F p seed) = xmss p idx sig M seed a := by
  simp [SlhDsa.xmss_pkFromSig, xmss, SlhDsa.WOTS_HASH, SlhDsa.TREE,
    setTypeAndClear_eq, setKeyPairAddress_eq, setTreeIndex_eq, setTreeHeight_eq,
    getTreeIndex_eq, wots_eq, h_eq, choose, ← List.range_eq_range']
  rfl

end SafeVote.Sig.SlhSpec

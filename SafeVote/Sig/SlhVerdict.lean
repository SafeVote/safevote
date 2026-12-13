import SafeVote.Sig.SlhDispatch
import SafeVote.Sig.SlhFors
import SafeVote.Sig.SlhTree

/-! Pure SLH-DSA verification for the three SHA-2 small-signature variants.
FIPS 205 Algorithms 20 and 24. Split the digest at the variant's byte offsets,
recover the FORS public key and compare the last XMSS root to the public root. -/
namespace SafeVote.Sig.SlhSpec
open SlhDsa (Bytes Variant formatted indexWord)

/-- Table 2, in order n, h, d, h′, a, k, lg w and m. -/
def parameters : Variant → List Nat
  | .s128 => [16, 63, 7, 9, 12, 14, 4, 30]
  | .s192 => [24, 63, 7, 9, 14, 17, 4, 39]
  | .s256 => [32, 64, 8, 8, 14, 22, 4, 47]

theorem parameter_table (v : Variant) :
    let p := v.params
    [p.n, p.h, p.d, p.h', p.a, p.k, p.lg_w, p.m] = parameters v ∧
      p.len1 = 2 * p.n ∧ p.len2 = 3 := by
  cases v <;> decide

def Accepts (v : Variant) (pk msg sig ctx : Bytes) : Prop :=
  let p := v.params
  let l := v.layout
  ctx.size ≤ 255 ∧ pk.size = l.keyBytes ∧ sig.size = l.sigBytes ∧
  let seed := pk.extract 0 l.block
  let root := pk.extract l.block l.keyBytes
  let digest := messageHash p (sig.extract 0 l.block) seed root (formatted ctx msg)
  let tree := indexWord digest l.mdEnd (l.treeEnd - l.mdEnd) % 2^l.treeBits
  let leaf := indexWord digest l.treeEnd (l.digestBytes - l.treeEnd) % 2^l.leafBits
  let address := SetKeyPairAddress (SetTypeAndClear (SetTreeAddress (octets 0 32) tree) 3) leaf
  let forestKey := forest p (sig.extract l.block l.forsEnd) (digest.extract 0 l.mdEnd) seed address
  layerRoot p forestKey (sig.extract l.forsEnd l.sigBytes) seed tree leaf (p.d - 1) = root

theorem accepted_iff (v : Variant) (pk msg sig ctx : Bytes) :
    SlhDsa.Accepted v pk msg sig ctx ↔ Accepts v pk msg sig ctx := by
  simp only [SlhDsa.Accepted, SlhDsa.RootsMatch, Accepts,
    ← SlhDsa.challenge_eq, h_msg_eq, tree_iff, fors_eq, setKeyPairAddress_eq,
    setTypeAndClear_eq, setTreeAddress_eq, toByte_eq, SlhDsa.FORS_TREE]

theorem verify_iff (v : Variant) (pk msg sig ctx : Bytes) :
    Sig.verify (.slhDsa v.params) pk msg sig ctx = true ↔ Accepts v pk msg sig ctx :=
  (SlhDsa.dispatch_iff v ..).trans (accepted_iff v ..)

theorem refuse_iff (v : Variant) (pk msg sig ctx : Bytes) :
    Sig.verify (.slhDsa v.params) pk msg sig ctx = false ↔ ¬ Accepts v pk msg sig ctx :=
  (SlhDsa.refuse_iff v ..).trans (not_congr (accepted_iff v ..))

end SafeVote.Sig.SlhSpec

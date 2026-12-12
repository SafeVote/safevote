import SafeVote.Sig.SlhAddressBounds

/-! Replacing a leaf function on an entire FORS or hypertree traversal requires
agreement only on addresses in the lossless domain of SHA-2 compression. -/
namespace SafeVote.Sig.SlhDsa

private theorem keep_fold {α β : Type} (ok : β → Prop) (xs : List α)
    (step : β → α → β) (b : β) (hb : ok b)
    (keep : ∀ x, ok x → ∀ i, ok (step x i)) : ok (xs.foldl step b) := by
  induction xs generalizing b with
  | nil => exact hb
  | cons i xs ih => exact ih (step b i) (keep b hb i)

private theorem same_fold {α β : Type} (ok : β → Prop) (xs : List α)
    (left right : β → α → β) (b : β) (hb : ok b)
    (keep : ∀ x, ok x → ∀ i ∈ xs, ok (left x i))
    (same : ∀ x, ok x → ∀ i ∈ xs, left x i = right x i) :
    xs.foldl left b = xs.foldl right b := by
  induction xs generalizing b with
  | nil => rfl
  | cons i xs ih =>
    exact (ih _ (keep b hb i (by simp))
      (fun x hx j hj => keep x hx j (by simp [hj]))
      (fun x hx j hj => same x hx j (by simp [hj]))).trans
      (congrArg (xs.foldl right) (same b hb i (by simp)))

private theorem branch {α} (c : Prop) [Decidable c] (b d : α) :
    (if c then pure (.yield b) else pure (.yield d) : Id (ForInStep α)) =
      pure (.yield (if c then b else d)) := by split <;> rfl

theorem fors_compressible (p : Params) (sig md seed : Bytes) (a : Address) (ha : Compressible a)
    (f g : Address → Bytes → Bytes) (agree : ∀ b, Compressible b → ∀ m, f b m = g b m) :
    fors_pkFromSig p sig md seed a f = fors_pkFromSig p sig md seed a g := by
  simp [fors_pkFromSig, branch]
  apply congrArg (fun b : Address × Bytes =>
    T p seed (setKeyPairAddress (setTypeAndClear b.1 FORS_ROOTS) (getKeyPairAddress b.1)) b.2)
  apply same_fold (fun b : Address × Bytes => Compressible b.1) _ _ _ _ ha
  · intro b hb i _
    apply keep_fold (fun b : Address × Bytes => Compressible b.1)
    · exact (hb.setHeight 0).setIndex _
    · intro x hx j
      split <;> exact (hx.setHeight (j+1)).setIndex _
  · intro b hb i _
    rw [agree _ ((hb.setHeight 0).setIndex _) _]

theorem hypertree_compressible (v : Variant) (msg sig seed : Bytes) (tree idx : Nat)
    (root : Bytes) (ht : tree < 2^64) (f g : Address → Bytes → Bytes)
    (agree : ∀ b, Compressible b → ∀ m, f b m = g b m) :
    ht_verify v.params msg sig seed tree idx root f = ht_verify v.params msg sig seed tree idx root g := by
  have init := compressible_zero.setTree ht
  have layerBound (j : Nat) (hj : j ∈ List.range' 1 (v.params.d-1)) : j < v.params.d := by
    obtain ⟨k,hk,rfl⟩ := List.mem_range'.mp hj
    simp only [Nat.one_mul]
    omega
  simp [ht_verify, xmss_compressible _ _ _ _ _ _ init f g agree]
  apply congrArg (fun b : Nat × Nat × Address × Bytes × Bytes => b.2.2.2.2 == root)
  apply same_fold (fun b : Nat × Nat × Address × Bytes × Bytes =>
    b.1 < 2^64 ∧ Compressible b.2.2.1)
  · exact ⟨ht,init⟩
  · intro b hb j hj
    exact hypertree_step_compressible v hb.2 hb.1 (layerBound j hj)
  · intro b hb j hj
    have valid := (hypertree_step_compressible v hb.2 hb.1 (layerBound j hj)).2
    rw [xmss_compressible _ _ _ _ _ _ valid f g agree]

/-- The complete Algorithm 20 root check with an arbitrary replacement for F.
The actual digest selects the initial tree and leaf for each registered variant.
Agreement with F is needed only at compressible addresses. H and T are the
fixed functions in the shipping FORS, WOTS+ and hypertree procedures. -/
theorem rootsMatch_compressible (v : Variant) (pk sig digest : Bytes) (leaf : Address → Bytes → Bytes)
    (agree : ∀ b, Compressible b → ∀ m, F v.params (pk.extract 0 v.layout.block) b m = leaf b m) :
    RootsMatch v pk sig digest ↔
    let l := v.layout
    let seed := pk.extract 0 l.block
    let tree := indexWord digest l.mdEnd (l.treeEnd - l.mdEnd) % 2^l.treeBits
    let idx := indexWord digest l.treeEnd (l.digestBytes - l.treeEnd) % 2^l.leafBits
    let addr := setKeyPairAddress (setTypeAndClear (setTreeAddress (toByte 0 32) tree) FORS_TREE) idx
    let forest := fors_pkFromSig v.params (sig.extract l.block l.forsEnd) (digest.extract 0 l.mdEnd)
      seed addr leaf
    ht_verify v.params forest (sig.extract l.forsEnd l.sigBytes) seed tree idx
      (pk.extract l.block l.keyBytes) leaf = true := by
  let word := indexWord digest v.layout.mdEnd (v.layout.treeEnd - v.layout.mdEnd)
  have bits : v.layout.treeBits = v.params.h - v.params.h / v.params.d := by cases v <;> decide
  have bound : word % 2^v.layout.treeBits < 2^64 := bits ▸ initial_tree_bound v word
  have addr (idx : Nat) :=
    (((compressible_zero.setTree bound).setType (i := FORS_TREE) (by decide)).setKeyPair idx)
  dsimp only [RootsMatch]
  rw [fors_compressible _ _ _ _ _ (addr _) _ leaf agree,
    hypertree_compressible _ _ _ _ _ _ _ bound _ leaf agree]

end SafeVote.Sig.SlhDsa

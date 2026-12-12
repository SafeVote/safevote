import SafeVote.Sig.SlhAddress
import SafeVote.Sig.SlhDispatch

/-! Preservation of the address widths used by the SHA-2 signature verifier.
    A layer and type each fit one byte; a tree fits eight. The last twelve
    bytes are carried in full by the compressed address. -/
namespace SafeVote.Sig.SlhDsa

private def zeros (n : Nat) : Bytes := ⟨Array.replicate n 0⟩

private theorem word4_high (x : Nat) (h : x < 256) :
    (toByte x 4).extract 0 3 = zeros 3 := by
  have low : x >>> 8 = 0 := by rw [Nat.shiftRight_eq_div_pow]; exact Nat.div_eq_of_lt h
  apply ByteArray.ext
  apply Array.toList_inj.mp
  simp [toByte, List.range'_succ, ByteArray.set!, zeros, low]

private theorem word12_high (x : Nat) (h : x < 2^64) :
    (toByte x 12).extract 0 4 = zeros 4 := by
  have high (n : Nat) (hn : 64 ≤ n) : x >>> n = 0 := by
    rw [Nat.shiftRight_eq_div_pow]
    exact Nat.div_eq_of_lt (Nat.lt_of_lt_of_le h (Nat.pow_le_pow_right (by decide) hn))
  apply ByteArray.ext
  apply Array.toList_inj.mp
  simp (disch := decide) [toByte, List.range'_succ, ByteArray.set!, List.extract_eq_take_drop,
    zeros, ← Nat.shiftRight_add, high]

private theorem empty_slice (a : Bytes) (i j : Nat) (h : min j a.size ≤ i) :
    a.extract i j = ByteArray.empty := ByteArray.extract_eq_empty_iff.mpr h

private theorem whole_slice (a : Bytes) (j : Nat) (h : a.size ≤ j) :
    a.extract 0 j = a := by
  simpa [Nat.max_eq_left h] using ByteArray.extract_zero_max_size (a := a) (i := j)

-- Unfold each setter against the three retained-zero ranges of Figure 18.
local macro "preserve" : tactic => `(tactic|
  (rcases ‹Compressible _› with ⟨hs,hl,ht,hy⟩
   change _ = 32 ∧ _ = zeros 3 ∧ _ = zeros 4 ∧ _ = zeros 3
   change _ = zeros 3 at hl hy
   change _ = zeros 4 at ht
   simp (disch := first | assumption | omega | simp [toByte_size]) [ByteArray.extract_append,
     ByteArray.extract_extract, toByte_size, empty_slice, whole_slice, word4_high, word12_high, *]))

theorem compressible_zero : Compressible (toByte 0 32) := by
  have zero : toByte 0 32 = zeros 32 := by
    apply ByteArray.ext
    apply Array.toList_inj.mp
    simp [toByte, List.range'_succ, ByteArray.set!, zeros]
  rw [zero]
  change (zeros 32).size = 32 ∧ (zeros 32).extract 0 3 = zeros 3 ∧
    (zeros 32).extract 4 8 = zeros 4 ∧ (zeros 32).extract 16 19 = zeros 3
  decide

theorem Compressible.setLayer {a : Address} (ha : Compressible a) {i : Nat} (hi : i < 256) :
    Compressible (setLayerAddress a i) := by
  unfold setLayerAddress
  preserve

theorem Compressible.setTree {a : Address} (ha : Compressible a) {i : Nat} (hi : i < 2^64) :
    Compressible (setTreeAddress a i) := by
  unfold setTreeAddress
  preserve

theorem Compressible.setType {a : Address} (ha : Compressible a) {i : Nat} (hi : i < 256) :
    Compressible (setTypeAndClear a i) := by
  unfold setTypeAndClear
  preserve

theorem Compressible.setKeyPair {a : Address} (ha : Compressible a) (i : Nat) :
    Compressible (setKeyPairAddress a i) := by
  unfold setKeyPairAddress
  preserve

theorem Compressible.setChain {a : Address} (ha : Compressible a) (i : Nat) :
    Compressible (setChainAddress a i) := by
  unfold setChainAddress
  preserve

theorem Compressible.setHash {a : Address} (ha : Compressible a) (i : Nat) :
    Compressible (setHashAddress a i) := by
  unfold setHashAddress
  preserve

theorem Compressible.setHeight {a : Address} (ha : Compressible a) (i : Nat) :
    Compressible (setTreeHeight a i) := ha.setChain i

theorem Compressible.setIndex {a : Address} (ha : Compressible a) (i : Nat) :
    Compressible (setTreeIndex a i) := ha.setHash i

/-- Bounds at the Algorithm 20 interface for all three registered variants. -/
theorem initial_tree_bound (v : Variant) (word : Nat) :
    word % 2^(v.params.h - v.params.h / v.params.d) < 2^64 := by
  have cap : 2^(v.params.h - v.params.h / v.params.d) ≤ 2^64 := by cases v <;> decide
  exact Nat.lt_of_lt_of_le (Nat.mod_lt _ (Nat.pow_pos (by decide))) cap

/-- These are all address-type constants selected by verification. -/
theorem verification_types_fit (i : Nat)
    (used : i ∈ [WOTS_HASH, WOTS_PK, TREE, FORS_TREE, FORS_ROOTS]) : i < 256 := by
  simp only [List.mem_cons, List.not_mem_nil, or_false] at used
  rcases used with rfl | rfl | rfl | rfl | rfl <;> decide

theorem fors_address_compressible (v : Variant) (word leaf : Nat) :
    Compressible (setKeyPairAddress (setTypeAndClear (setTreeAddress (toByte 0 32)
      (word % 2^(v.params.h - v.params.h / v.params.d))) FORS_TREE) leaf) :=
  ((compressible_zero.setTree (initial_tree_bound v word)).setType (by decide)).setKeyPair leaf

/-- Every Algorithm 13 loop iteration shifts an already bounded tree index
and uses a layer smaller than the variant's layer count (seven or eight). -/
theorem hypertree_step_compressible (v : Variant) {a : Address} (ha : Compressible a)
    {tree layer : Nat} (htree : tree < 2^64) (hlayer : layer < v.params.d) :
    tree >>> v.params.h' < 2^64 ∧
      Compressible (setTreeAddress (setLayerAddress a layer) (tree >>> v.params.h')) := by
  have hd : v.params.d ≤ 256 := by cases v <;> decide
  have bound : tree >>> v.params.h' < 2^64 := by
    rw [Nat.shiftRight_eq_div_pow]
    exact Nat.lt_of_le_of_lt (Nat.div_le_self ..) htree
  exact ⟨bound, (ha.setLayer (Nat.lt_of_lt_of_le hlayer hd)).setTree bound⟩

private theorem fold_agrees {α β : Type} (valid : β → Prop) (step other : β → α → β)
    (preserve : ∀ b, valid b → ∀ j, valid (step b j))
    (agree : ∀ b, valid b → ∀ j, step b j = other b j) (xs : List α)
    (b : β) (hb : valid b) : xs.foldl step b = xs.foldl other b := by
  induction xs generalizing b with
  | nil => rfl
  | cons j js ih =>
    exact (ih (step b j) (preserve b hb j)).trans (congrArg (js.foldl other) (agree b hb j))

/-- Substituting a leaf function which agrees on compressible addresses
leaves the shipping WOTS+ hash chain unchanged, for any chain length. -/
theorem chain_compressible (p : Params) (msg : Bytes) (i s : Nat) (seed : Bytes)
    (a : Address) (ha : Compressible a) (f g : Address → Bytes → Bytes)
    (agree : ∀ b, Compressible b → ∀ m, f b m = g b m) :
    chain p msg i s seed a f = chain p msg i s seed a g := by
  let step (leaf : Address → Bytes → Bytes) (b : Address × Bytes) (j : Nat) :=
    (setHashAddress b.1 j, leaf (setHashAddress b.1 j) b.2)
  have eq := fold_agrees (fun b : Address × Bytes => Compressible b.1) (step f) (step g)
    (fun b h j => h.setHash j)
    (fun b h j => congrArg (fun m => (setHashAddress b.1 j, m)) (agree _ (h.setHash j) _))
    (List.range' i s) (a, msg) ha
  simpa [chain, step] using congrArg Prod.snd eq

theorem wots_compressible (p : Params) (sig msg seed : Bytes) (a : Address) (ha : Compressible a)
    (f g : Address → Bytes → Bytes) (agree : ∀ b, Compressible b → ∀ m, f b m = g b m) :
    wots_pkFromSig p sig msg seed a f = wots_pkFromSig p sig msg seed a g := by
  let step (leaf : Address → Bytes → Bytes) (digits : Array Nat) (b : Address × Bytes) (j : Nat) :=
    (setChainAddress b.1 j, b.2 ++ chain p (sig.extract (j*p.n) ((j+1)*p.n))
      digits[j]! (p.w - 1 - digits[j]!) seed (setChainAddress b.1 j) leaf)
  have chains (digits : Array Nat) :
      (List.range' 0 p.len).foldl (step f digits) (a, ByteArray.empty) =
      (List.range' 0 p.len).foldl (step g digits) (a, ByteArray.empty) := by
    apply fold_agrees (fun b : Address × Bytes => Compressible b.1)
    · exact fun b h j => h.setChain j
    · intro b h j
      simp only [step, chain_compressible _ _ _ _ _ _ (h.setChain j) f g agree]
    · exact ha
  dsimp only [step] at chains
  simp [wots_pkFromSig, chains]

theorem xmss_compressible (p : Params) (idx : Nat) (sig msg seed : Bytes) (a : Address)
    (ha : Compressible a) (f g : Address → Bytes → Bytes)
    (agree : ∀ b, Compressible b → ∀ m, f b m = g b m) :
    xmss_pkFromSig p idx sig msg seed a f = xmss_pkFromSig p idx sig msg seed a g := by
  have hw := (ha.setType (i := WOTS_HASH) (by decide)).setKeyPair idx
  simp [xmss_pkFromSig, wots_compressible p _ _ seed _ hw f g agree]

end SafeVote.Sig.SlhDsa

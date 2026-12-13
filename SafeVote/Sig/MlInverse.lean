import SafeVote.Sig.MlZetas

/-! FIPS 204 Algorithm 42. At half-width L the 256/L blocks of the preceding
level have been reduced to 128/L pairs. Block b uses bit-reversed index
256/L − 1 − b. Both outputs of a butterfly use its original pair of inputs. -/
namespace SafeVote.Sig.MlSpec
open MlDsa (Poly q zetas)

private def spans := [1, 2, 4, 8, 16, 32, 64, 128]
private def blocks (len : Nat) := 256 / (2*len)
private def root (i : Nat) := q - 1753 ^ (BitVec.ofNat 8 i).reverse.toNat % q

private abbrev Difference := Nat → Nat → Nat
private def wordDiff (lo hi : Nat) := (lo + q - hi) % q
private def fieldDiff (lo hi : Nat) := (((lo : Int) - hi) % (q : Int)).toNat

private def butterfly (sub : Difference) (len z : Nat) (w : Poly) (j : Nat) : Poly :=
  let lo := w[j]!
  let hi := w[j+len]!
  (w.set! j ((lo+hi) % q)).set! (j+len) (z * sub lo hi % q)

private def blockAt (sub : Difference) (len b z : Nat) (w : Poly) : Poly :=
  (List.range' (2*len*b) len).foldl (butterfly sub len z) w

private def stage (sub : Difference) (w : Poly) (len : Nat) : Poly :=
  (List.range (blocks len)).foldl (fun a b => blockAt sub len b (root (256/len-1-b)) a) w

/-- Because q = 1 modulo 256, this residue is the inverse of the transform length. -/
private def scale := q - (q - 1) / 256

theorem inverse_scale : (256 * scale) % q = 1 := by decide

private def normalize (w : Poly) : Poly :=
  (List.range 256).foldl (fun a j => a.set! j (scale * a[j]! % q)) w

def inverse (w : Poly) : Poly := normalize (spans.foldl (stage fieldDiff) w)

private def machineButterfly (len z : Nat) (w : Poly) (j : Nat) : Poly :=
  let lo := w[j]!
  let a := w.set! j ((lo + w[j+len]!) % q)
  let b := a.set! (j+len) ((lo + q - a[j+len]!) % q)
  b.set! (j+len) (z * b[j+len]! % q)

private theorem butterfly_eq (len z : Nat) (positive : 0 < len) :
    machineButterfly len z = butterfly wordDiff len z := by
  funext w j
  unfold machineButterfly butterfly wordDiff
  let a := w.set! j ((w[j]! + w[j+len]!) % q)
  dsimp only
  rw [Array.getElem!_set!_ne w j (j+len) _ (by omega)]
  simp only [Nat.mul_mod_mod]
  change (a.set! (j+len) _).set! (j+len) _ = a.set! (j+len) _
  by_cases h : j+len < a.size
  · rw [Array.getElem!_set!_self a _ _ h, Nat.mul_mod_mod]
    exact Array.setIfInBounds_setIfInBounds _
  · have out := Nat.le_of_not_gt h
    simp only [Array.set!_eq_setIfInBounds, Array.setIfInBounds_eq_of_size_le out]

private def machineBlock (len : Nat) (a : Poly × Nat) (b : Nat) : Poly × Nat :=
  let z := q - zetas[a.2-1]!
  ((List.range' (2*len*b) len).foldl (machineButterfly len z) a.1, a.2-1)

private def machineStage (a : Poly × Nat) (len : Nat) : Poly × Nat :=
  (List.range (blocks len)).foldl (machineBlock len) a

private theorem forFold {α β : Type} (xs : List α) (a : β) (f : α → β → β) :
    forIn (m := Id) xs a (fun i w => ForInStep.yield (f i w)) =
      xs.foldl (fun w i => f i w) a := by
  apply List.forIn_pure_yield_eq_foldl

set_option maxRecDepth 2048 in
private theorem runtime (w : Poly) :
    MlDsa.NTT_inverse w = normalize ((spans.foldl machineStage (w,256)).1) := by
  unfold MlDsa.NTT_inverse
  unfold normalize machineStage machineBlock spans blocks
  simp only [List.range_eq_range']
  simp only [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size, Nat.sub_zero,
    Nat.add_sub_cancel_left, Nat.add_one_sub_one, Nat.div_one,
    bind, pure, Id.run]
  simp only [forFold, Prod.eta]
  rfl

private theorem stage_eq (w : Poly) (len start stop : Nat)
    (shape : 0 < len ∧ start = 256 / len ∧ stop = blocks len ∧ start = 2 * stop ∧ start ≤ 256) :
    machineStage (w, start) len = (stage wordDiff w len, stop) := by
  obtain ⟨positive, hs, he, pair, bounded⟩ := shape
  let visit := fun a b => blockAt wordDiff len b (root (256/len-1-b)) a
  have prefixEq (k : Nat) (hk : k ≤ stop) :
      (List.range k).foldl (machineBlock len) (w,start) =
        ((List.range k).foldl visit w, start-k) := by
    induction k with
    | zero => rfl
    | succ k ih =>
      simp only [List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil]
      rw [ih (by omega)]
      have hi : 0 < start-k-1 := by omega
      have low : start-k-1 < 256 := by omega
      unfold machineBlock
      dsimp only
      rw [butterfly_eq len _ positive, zeta_eq _ hi low]
      have index : start-k-1 = 256/len-1-k := by omega
      change (_, start-k-1) = (_, start-(k+1))
      apply Prod.ext
      · unfold visit blockAt root
        dsimp only
        rw [index]
      · dsimp only; omega
  have last : start-stop = stop := by omega
  simpa only [machineStage, stage, ← he, visit, last] using prefixEq stop (by omega)

set_option maxRecDepth 2048 in
private theorem runtime_stages (w : Poly) : MlDsa.NTT_inverse w = normalize (spans.foldl (stage wordDiff) w) := by
  rw [runtime]
  apply congrArg normalize
  simp only [spans, List.foldl_cons, List.foldl_nil]
  rw [stage_eq _ 1 256 128 (by decide),
    stage_eq _ 2 128 64 (by decide),
    stage_eq _ 4 64 32 (by decide),
    stage_eq _ 8 32 16 (by decide),
    stage_eq _ 16 16 8 (by decide),
    stage_eq _ 32 8 4 (by decide),
    stage_eq _ 64 4 2 (by decide),
    stage_eq _ 128 2 1 (by decide)]

private def Reduced (w : Poly) : Prop := ∀ i : Nat, w[i]! < q

private theorem set_reduced (w : Poly) (h : Reduced w) (j a : Nat) (ha : a < q) :
    Reduced (w.set! j a) := by
  intro i
  by_cases hi : j = i
  · subst i
    by_cases inside : j < w.size
    · simpa only [Array.getElem!_set!_self _ _ _ inside] using ha
    · simp only [Array.set!_eq_setIfInBounds, Array.setIfInBounds_eq_of_size_le (Nat.le_of_not_gt inside)]
      exact h j
  · simpa only [Array.getElem!_set!_ne _ _ _ _ hi] using h i

private theorem diff_eq (lo hi : Nat) (h : hi < q) : wordDiff lo hi = fieldDiff lo hi := by
  have positive : hi ≤ lo + q := by omega
  have same : ((lo + q - hi : Nat) : Int) = ((lo : Int) - hi) + q := by omega
  unfold wordDiff fieldDiff
  rw [← Int.toNat_natCast ((lo+q-hi) % q), Int.natCast_emod, same, ← Int.emod_eq_add_self_emod]

private theorem fold_reduced (xs : List Nat) (f g : Poly → Nat → Poly)
    (same : ∀ w i, Reduced w → f w i = g w i ∧ Reduced (f w i)) (w : Poly) (h : Reduced w) :
    xs.foldl f w = xs.foldl g w ∧ Reduced (xs.foldl f w) := by
  induction xs generalizing w with
  | nil => exact ⟨rfl,h⟩
  | cons i xs ih =>
    obtain ⟨eqn, next⟩ := same w i h
    simpa only [List.foldl_cons, ← eqn] using ih (f w i) next

private theorem block_reduced (len b z : Nat) (w : Poly) (h : Reduced w) :
    blockAt wordDiff len b z w = blockAt fieldDiff len b z w ∧
      Reduced (blockAt wordDiff len b z w) := by
  apply fold_reduced _ _ _ _ _ h
  intro a j ha
  constructor
  · unfold butterfly
    dsimp only
    rw [diff_eq _ _ (ha (j+len))]
  · apply set_reduced _ _ _ _ (Nat.mod_lt _ (by decide : 0 < q))
    exact set_reduced _ ha _ _ (Nat.mod_lt _ (by decide : 0 < q))

/-- Algorithm 42 on a polynomial with canonical coefficients, including signed
field subtraction and multiplication by the inverse of 256. -/
theorem inverse_eq (w : Poly) (hs : w.size = 256) (hb : ∀ i < 256, w[i]! < q) :
    MlDsa.NTT_inverse w = inverse w := by
  have h : Reduced w := by
    intro i
    by_cases inside : i < w.size
    · exact hb i (hs ▸ inside)
    · rw [getElem!_neg w i inside]
      decide
  rw [runtime_stages]
  apply congrArg normalize
  apply (fold_reduced _ _ _ _ _ h).1
  intro a len ha
  apply fold_reduced _ _ _ _ _ ha
  intro b i h'
  exact block_reduced _ _ _ _ h'

end SafeVote.Sig.MlSpec

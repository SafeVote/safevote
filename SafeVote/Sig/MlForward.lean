import SafeVote.Sig.MlZetas

/-! FIPS 204 §7.5, Algorithm 41. The immutable butterfly computes both outputs from its
    input pair. Each block chooses its root from the stage width and block index. -/
namespace SafeVote.Sig.MlSpec
open MlDsa (Poly q)

private def pair (z left right : Nat) : Nat × Nat :=
  let term := z * right % q
  ((left + term) % q, (left + q - term) % q)

private def putPair (out : Poly) (j len : Nat) (v : Nat × Nat) : Poly :=
  (out.setIfInBounds (j + len) v.2).setIfInBounds j v.1

private def twiddle (index : Nat) := 1753 ^ (BitVec.ofNat 8 index).reverse.toNat % q

/-- Pair the left and right halves of this block at equal offsets. -/
def forwardBlock (input : Poly) (len block z : Nat) : Poly :=
  let start := 2 * len * block
  (List.range len).foldl (fun out off =>
    let j := start + off
    putPair out j len (pair z out[j]! out[j + len]!)) input

def forwardStage (input : Poly) (len : Nat) : Poly :=
  let blocks := 256 / (2 * len)
  (List.range blocks).foldl (fun out b => forwardBlock out len b (twiddle (blocks + b))) input

def forward (w : Poly) : Poly :=
  [128,64,32,16,8,4,2,1].foldl forwardStage w

private theorem read_other (a : Poly) {i j : Nat} (h : i ≠ j) (v : Nat) :
    (a.setIfInBounds i v)[j]! = a[j]! := by
  simp only [getElem!_def, Array.getElem?_setIfInBounds_ne h]

private def machinePair (out : Poly) (len z j : Nat) : Poly :=
  let t := z * out[j + len]! % q
  let next := out.set! (j + len) ((out[j]! + q - t) % q)
  next.set! j ((next[j]! + t) % q)

private theorem machinePair_eq (out : Poly) (len z j : Nat) (positive : 0 < len) :
    machinePair out len z j = putPair out j len (pair z out[j]! out[j + len]!) := by
  simp only [machinePair, putPair, pair, Array.set!_eq_setIfInBounds,
    read_other out (show j + len ≠ j by omega)]

private def machineBlock (w : Poly) (len block z : Nat) : Poly :=
  (List.range' (2 * len * block) len).foldl (fun out j => machinePair out len z j) w

private theorem block_eq (w : Poly) (len b z : Nat) (pos : 0 < len) :
    machineBlock w len b z = forwardBlock w len b z := by
  simp only [machineBlock, forwardBlock, List.range'_eq_map_range, List.foldl_map,
    machinePair_eq _ _ _ _ pos]

private def machineBlocks (len : Nat) (init : Poly × Nat) (k : Nat) : Poly × Nat :=
  (List.range k).foldl (fun acc b =>
    (machineBlock acc.1 len b MlDsa.zetas[acc.2 + 1]!, acc.2 + 1)) init

private def machineStage (init : Poly × Nat) (len : Nat) := machineBlocks len init (256 / (2*len))

private theorem blocks_eq (w : Poly) (len base k : Nat) (pos : 0 < len) (bpos : 0 < base)
    (limit : base + k ≤ 256) :
    machineBlocks len (w, base-1) k =
      ((List.range k).foldl (fun out b => forwardBlock out len b (twiddle (base+b))) w,
       base-1+k) := by
  induction k with
  | zero => rfl
  | succ k ih =>
    have prev := ih (by omega)
    have last : machineBlocks len (w, base-1) (k+1) =
        (machineBlock (machineBlocks len (w, base-1) k).1 len k
          MlDsa.zetas[(machineBlocks len (w, base-1) k).2 + 1]!,
          (machineBlocks len (w, base-1) k).2 + 1) := by
      simp only [machineBlocks, List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil]
    rw [last, prev]
    simp only [List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil]
    rw [show base - 1 + k + 1 = base+k by omega, zeta_eq _ (by omega) (by omega), block_eq _ _ _ _ pos]
    congr 1 <;> omega

private theorem stage_eq (w : Poly) (len base : Nat) (h : base = 256 / (2*len))
    (pos : 0 < len) (basePos : 0 < base) (bound : base + base ≤ 256) :
    machineStage (w,base-1) len = (forwardStage w len, base-1+base) := by
  subst base
  exact blocks_eq w len _ _ pos basePos bound

private def loop {α : Type} (left stop : Nat) (acc : α) (update : α → Nat → α) : α :=
  (forIn (m := Id) [left:stop] acc (fun i v => pure (.yield (update v i)))).run

private theorem loop_eq {α : Type} (left stop : Nat) (acc : α) (update : α → Nat → α) :
    loop left stop acc update = (List.range' left (stop-left)).foldl update acc := by
  unfold loop
  rw [Std.Legacy.Range.forIn_eq_forIn_range', List.forIn_pure_yield_eq_foldl]
  simp [Std.Legacy.Range.size]

private def runtimeStage (acc : Poly × Nat) (len : Nat) : Poly × Nat :=
  loop 0 (256 / (2*len)) acc fun s b =>
    let w := s.1
    let m := s.2
    let start := 2 * len * b
    (loop start (start+len) w (fun out j => machinePair out len MlDsa.zetas[m+1]! j), m+1)

private theorem runtimeStage_eq : runtimeStage = machineStage := by
  funext acc len
  simp only [runtimeStage, loop_eq, Nat.sub_zero, Nat.add_sub_cancel_left,
    machineStage, machineBlocks, machineBlock, List.range_eq_range']

private def machineOuter (lengths : List Nat) (acc : Poly × Nat) : Poly × Nat :=
  (forIn (m := Id) lengths acc (fun len s => pure (.yield (runtimeStage s len)))).run

private theorem outer_eq (ls : List Nat) (acc : Poly × Nat) :
    machineOuter ls acc = ls.foldl machineStage acc := by
  unfold machineOuter
  rw [List.forIn_pure_yield_eq_foldl]
  rw [runtimeStage_eq]
  rfl

-- Abstract the list of stage lengths before reducing the executable's loops.
private def runtime (lengths : List Nat) (w : Poly) : Poly := Id.run do
  let mut w := w
  let mut m := 0
  for len in lengths do
    for block in [0:256 / (2 * len)] do
      let start := 2 * len * block
      m := m + 1
      let z := MlDsa.zetas[m]!
      for j in [start:start + len] do
        let t := (z * w[j + len]!) % q
        w := w.set! (j + len) ((w[j]! + q - t) % q)
        w := w.set! j ((w[j]! + t) % q)
  return w

private theorem runtime_eq (ls : List Nat) (w : Poly) :
    runtime ls w = (ls.foldl machineStage (w,0)).1 := by
  change (machineOuter ls (w,0)).1 = _
  rw [outer_eq]

private def validStages (used : Nat) : List Nat → Bool
  | [] => true
  | len :: rest =>
    let blocks := 256 / (2 * len)
    0 < len && blocks == used + 1 && blocks + blocks ≤ 256 && validStages (used + blocks) rest

private theorem stages_eq (ls : List Nat) (w : Poly) (used : Nat) (ok : validStages used ls = true) :
    (ls.foldl machineStage (w,used)).1 = ls.foldl forwardStage w := by
  induction ls generalizing w used with
  | nil => rfl
  | cons len rest ih =>
    simp only [validStages, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at ok
    obtain ⟨⟨⟨pos, count⟩, limit⟩, tail⟩ := ok
    have e := stage_eq w len (used + 1) count.symm pos (by omega) (by omega)
    simp only [Nat.add_sub_cancel] at e
    simp only [List.foldl_cons, e]
    exact ih _ _ (count ▸ tail)

theorem forward_eq (w : Poly) (_hw : w.size = 256) : MlDsa.NTT w = forward w := by
  let lengths := [128,64,32,16,8,4,2,1]
  change runtime lengths w = lengths.foldl forwardStage w
  exact (runtime_eq lengths w).trans (stages_eq lengths w 0 (by decide +kernel))

private theorem fold_size {α : Type} (f : Poly → α → Poly)
    (preserves : ∀ x i, (f x i).size = x.size) (is : List α) (x : Poly) :
    (is.foldl f x).size = x.size := by
  induction is generalizing x with
  | nil => rfl
  | cons i is ih => exact (ih (f x i)).trans (preserves x i)

private theorem block_size (w : Poly) (len b z : Nat) : (forwardBlock w len b z).size = w.size := by
  unfold forwardBlock
  exact fold_size _ (fun _ _ => by simp [putPair]) _ _

private theorem stage_size (w : Poly) (len : Nat) : (forwardStage w len).size = w.size :=
  fold_size _ (fun _ _ => block_size _ _ _ _) _ _

theorem forward_size (w : Poly) (hw : w.size = 256) : (forward w).size = 256 :=
  (fold_size forwardStage stage_size _ w).trans hw

end SafeVote.Sig.MlSpec

import SafeVote.Profile.Bytes
import SafeVote.Log.Tiles
import SafeVote.Log.Sound

/-! Reconstruction of an RFC 6962 tree and its two proof paths from the
complete subtree hashes stored in C2SP tiles. -/
namespace SafeVote.Log.TileReconstruction
open Profile (Bytes)

private abbrev segment (hs : List Bytes) (start len : Nat) := (hs.drop start).take len

private theorem seg_len {hs : List Bytes} {s n : Nat} (bound : s + n ≤ hs.length) :
    (segment hs s n).length = n := by simp [segment]; omega

private theorem seg_take {hs : List Bytes} {s n k : Nat} (le : k ≤ n) :
    (segment hs s n).take k = segment hs s k := by simp [segment, List.take_take, le]

private theorem seg_drop (hs : List Bytes) (s n k : Nat) :
    (segment hs s n).drop k = segment hs (s+k) (n-k) := by simp [segment, List.drop_take, List.drop_drop]

private theorem split_double (k : Nat) : split (2^k + 2^k) = 2^k := by
  have pos : 0 < 2^k := Nat.two_pow_pos _
  unfold split
  congr 1
  exact (Nat.log2_eq_iff (by omega)).2 ⟨by omega, by rw [Nat.pow_succ]; omega⟩

/-- Roots of adjacent complete blocks of the same fixed width collapse to the
    root of their concatenation when the number and width are powers of two. -/
private def blocks (hs : List Bytes) (start width count : Nat) :=
  (List.range count).map fun i => root (segment hs (start+i*width) width)

private theorem blocks_add (hs : List Bytes) (s w n m : Nat) :
    blocks hs s w (n+m) = blocks hs s w n ++ blocks hs (s+n*w) w m := by
  simp [blocks, List.range_add, List.map_append, List.map_map, Function.comp_def,
    Nat.add_mul, Nat.add_assoc]

private theorem root_blocks (hs : List Bytes) (s h k : Nat)
    (bound : s + 2^k * 2^h ≤ hs.length) :
    root (blocks hs s (2^h) (2^k)) = root (segment hs s (2^k * 2^h)) := by
  induction k generalizing s with
  | zero => simp [blocks, List.range_succ, root_singleton]
  | succ k ih =>
    let n := 2^k
    let w := 2^h
    have hn : 0 < n := Nat.two_pow_pos _
    have nw : n*w = 2^(k+h) := (Nat.pow_add ..).symm
    have hw : 0 < n*w := by rw [nw]; exact Nat.two_pow_pos _
    change s + 2^(k+1)*w ≤ hs.length at bound
    have twice : 2^(k+1) = n+n := by simp [n, Nat.pow_succ, Nat.mul_two]
    rw [twice, Nat.add_mul] at bound
    rw [twice, Nat.add_mul, blocks_add]
    have splitBlocks (a b : List Bytes) (ha : a.length = n) (hb : b.length = n) :
        root (a++b) = nodeHash (root a) (root b) := by
      have sp : split (n+n) = n := split_double k
      rw [root_node (by simp [ha,hb]; omega), List.length_append, ha, hb, sp, ← ha,
        List.take_left, List.drop_left]
    have left : s + n*w ≤ hs.length := by omega
    have right : s + n*w + n*w ≤ hs.length := by omega
    rw [splitBlocks _ _ (by simp [blocks,n]) (by simp [blocks,n]), ih _ left, ih _ right,
      root_node (hs := segment hs s (n*w+n*w)) (by rw [seg_len bound]; omega), seg_len bound]
    have sp : split (n*w + n*w) = n*w := by rw [nw, split_double]
    rw [sp, seg_take (by omega), seg_drop, Nat.add_sub_cancel_left]


private def Reads (hs : List Bytes) (read : Nat → Nat → Option Bytes) : Prop :=
  ∀ l p, (p+1)*256^l ≤ hs.length → read l p = some (tileHash hs l p)

private theorem map_range {α β : Type} (xs : List α) (f : α → Option β) (g : α → β)
    (follows : ∀ i ∈ xs, f i = some (g i)) : xs.mapM f = some (xs.map g) := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    rw [List.mapM_cons, follows x (by simp), ih (fun i hi => follows i (by simp [hi]))]
    rfl

private theorem subtree (hs : List Bytes) {read} (r : Reads hs read) (h index : Nat)
    (bound : (index+1)*2^h ≤ hs.length) :
    subtreeHash read h index = some (root (segment hs (index*2^h) (2^h))) := by
  let k := h%8
  let j := h/8*8
  have exp : k+j = h := by dsimp [k,j]; omega
  have step : 256^(h/8) = 2^j := by
    change (2^8)^(h/8) = 2^(h/8*8)
    rw [← Nat.pow_mul, Nat.mul_comm]
  have width : 2^k * 2^j = 2^h := by rw [← Nat.pow_add, exp]
  unfold subtreeHash
  rw [map_range _ _ (fun i => tileHash hs (h/8) (index*2^k+i)) (by
    intro i hi
    apply r
    have lt : i < 2^k := List.mem_range.mp hi
    rw [step]
    calc
      _ ≤ (index*2^k + 2^k)*2^j := Nat.mul_le_mul_right _ (by change index*2^k+i+1 ≤ index*2^k+2^k; omega)
      _ = (index+1)*2^h := by rw [← Nat.succ_mul, Nat.mul_assoc, width]
      _ ≤ _ := bound)]
  apply congrArg some
  change root ((List.range _).map _) = _
  have rows : ((List.range (2^k)).map fun i => tileHash hs (h/8) (index*2^k+i)) =
      blocks hs (index*2^h) (2^j) (2^k) := by
    simp [tileHash, blocks, segment, step, Nat.add_mul, Nat.mul_assoc, width]
  rw [rows, root_blocks hs _ j k (by rw [width]; simpa [Nat.succ_mul] using bound), width]

private def Aligned (start len : Nat) : Prop := ∀ h, 2^h ≤ len → 2^h ∣ start

private theorem sides {s n : Nat} (a : Aligned s n) (hn : 2 ≤ n) :
    Aligned s (split n) ∧ Aligned (s+split n) (n-split n) := by
  have lt := split_lt hn
  refine ⟨fun h le => a h (by omega), ?_⟩
  intro h le
  apply Nat.dvd_add (a h (by omega))
  apply Nat.pow_dvd_pow 2
  apply (Nat.pow_le_pow_iff_right (by decide : 1 < 2)).mp
  have := le_two_split n
  change 2^h ≤ split n
  omega

private theorem range_tree (hs : List Bytes) {read} (r : Reads hs read) (s n : Nat)
    (pos : 0 < n) (bound : s+n ≤ hs.length) (aligned : Aligned s n) :
    rangeRoot read s n = some (root (segment hs s n)) := by
  rw [rangeRoot.eq_def, dite_eq_right (by omega)]
  split
  next full =>
    have d := aligned n.log2 (Nat.le_of_eq full.symm)
    rw [subtree hs r _ _ (by rw [← full, Nat.succ_mul, Nat.div_mul_cancel (by rwa [full])]; exact bound),
      ← full, Nat.div_mul_cancel (by rwa [full])]
  next uneven =>
    have hn : 2 ≤ n := by
      by_cases one : n = 1
      · subst n; exact False.elim (uneven (by decide))
      · omega
    have lt := split_lt hn
    have positive := split_pos n
    have a := sides aligned hn
    rw [range_tree hs r s _ positive (by omega) a.1,
        range_tree hs r (s+split n) _ (by omega) (by omega) a.2,
        root_node (hs := segment hs s n) (by rw [seg_len bound]; omega), seg_len bound,
        seg_take (by omega), seg_drop]
    rfl
termination_by n
decreasing_by all_goals first | exact lt | omega


private theorem inclusion_tree (hs : List Bytes) {read} (r : Reads hs read) (i s n : Nat)
    (bound : s+n ≤ hs.length) (aligned : Aligned s n) :
    inclusionFrom read i s n = some (inclusionProof i (segment hs s n)) := by
  rw [inclusionFrom.eq_def, inclusionProof.eq_def, seg_len bound]
  by_cases small : n ≤ 1
  · simp [small]
  simp only [dite_eq_right small]
  have hn : 2 ≤ n := by omega
  have lt := split_lt hn
  have p := split_pos n
  obtain ⟨al,ar⟩ := sides aligned hn
  rw [seg_take (by omega), seg_drop]
  by_cases left : i < split n
  · rw [ite_eq_left left, ite_eq_left left, inclusion_tree hs r _ _ _ (by omega) al,
      range_tree hs r _ _ (by omega) (by omega) ar]; rfl
  · rw [ite_eq_right left, ite_eq_right left, inclusion_tree hs r _ _ _ (by omega) ar,
      range_tree hs r _ _ p (by omega) al]; rfl
termination_by n
decreasing_by all_goals first | exact lt | omega

private theorem consistency_tree (hs : List Bytes) {read} (r : Reads hs read) (m : Nat)
    (flag : Bool) (s n : Nat) (bound : s+n ≤ hs.length) (aligned : Aligned s n)
    (nz : flag = false → 0 < n) :
    subproofFrom read m flag s n = some (subproof m flag (segment hs s n)) := by
  rw [subproofFrom.eq_def, subproof.eq_def, seg_len bound]
  by_cases small : n ≤ m ∨ m = 0
  · rw [dite_eq_left small, dite_eq_left small]; cases flag
    · rw [ite_eq_right (by decide), ite_eq_right (by decide), range_tree hs r _ _ (nz rfl) bound aligned]; rfl
    · rfl
  simp only [dite_eq_right small]
  have hn : 2 ≤ n := by omega
  have lt := split_lt hn
  have p := split_pos n
  obtain ⟨al,ar⟩ := sides aligned hn
  rw [seg_take (by omega), seg_drop]
  by_cases left : m ≤ split n
  · rw [ite_eq_left left, ite_eq_left left, consistency_tree hs r _ _ _ _ (by omega) al (fun _ => p),
      range_tree hs r _ _ (by omega) (by omega) ar]; rfl
  · rw [ite_eq_right left, ite_eq_right left, consistency_tree hs r _ _ _ _ (by omega) ar (fun _ => by omega),
      range_tree hs r _ _ p (by omega) al]; rfl
termination_by n
decreasing_by all_goals first | exact lt | omega


/-- Tiles at exactly the coordinates enumerated by the static log layout,
    populated by the executable tile producer. -/
def generated (hs : List Bytes) : List Tile := (tilesOf hs.length).map fun (l,i,_) =>
  ⟨l,i,tile hs l i⟩

private theorem tile_at {hs : List Bytes} {l p : Nat} (level : l < 8)
    (inside : p < hs.length / 256^l) :
    (tile hs l (p/256))[p%256]? = some (tileHash hs l p) := by
  have coord : p/256*256+p%256 = p := by omega
  have w : p%256 < tileWidth hs.length l (p/256) := by
    simp only [tileWidth, ite_eq_left (show l ≤ 63 by omega), Nat.lt_min]
    omega
  simp [tile, List.getElem?_map, List.getElem?_range w, coord]

private theorem generated_reads (hs : List Bytes) (size : hs.length < 2^64) :
    Reads hs (hashAt (generated hs)) := by
  intro l p bound
  have inside : p+1 ≤ hs.length / 256^l := (Nat.le_div_iff_mul_le (Nat.pow_pos (by decide))).2 bound
  have level : l < 8 := by
    by_cases ge : 8 ≤ l
    · have a := Nat.pow_le_pow_right (by decide : 0 < 256) ge
      have b : 256^l ≤ (p+1)*256^l := Nat.le_mul_of_pos_left _ (by omega)
      exact False.elim (by omega)
    · omega
  let t : Tile := ⟨l,p/256,tile hs l (p/256)⟩
  have found : t ∈ generated hs := by
    apply List.mem_map.mpr
    refine ⟨(l,p/256,tileWidth hs.length l (p/256)), ?_, rfl⟩
    apply List.mem_flatMap.mpr
    refine ⟨l,List.mem_range.mpr level,List.mem_map.mpr ⟨p/256,List.mem_range.mpr (by omega),rfl⟩⟩
  let get := fun t : Tile =>
    if t.level == l && t.index == p/256 then t.hashes[p%256]? else none
  have good : get t = some (tileHash hs l p) := by simpa [get,t] using tile_at (hs := hs) level inside
  change (generated hs).findSome? get = _
  match eq : (generated hs).findSome? get with
  | none => have := List.findSome?_eq_none_iff.mp eq t found; simp_all
  | some val =>
    obtain ⟨pre,u,post,all,hit,_⟩ := List.findSome?_eq_some_iff.mp eq
    have hu : u ∈ generated hs := by rw [all]; simp
    obtain ⟨⟨lev,idx,w⟩,_,rfl⟩ := List.mem_map.mp hu
    simp only [get, Bool.and_eq_true, beq_iff_eq] at hit
    split at hit
    · rename_i matchId
      obtain ⟨rfl,rfl⟩ := matchId
      exact hit.symm.trans (tile_at level inside)
    · cases hit

private theorem zero_aligned (n : Nat) : Aligned 0 n := fun _ _ => Nat.dvd_zero _

/-- Reconstruct any historical prefix, including the empty tree, from the
    static tiles of a larger log. No hash injectivity assumption is needed. -/
theorem root_from_tiles (hs : List Bytes) (size : hs.length < 2^64) {n : Nat} (hn : n ≤ hs.length) :
    rootFromTiles (generated hs) n = some (root (hs.take n)) := by
  unfold rootFromTiles
  split
  · rename_i h; subst n; simp [root_nil]
  · rename_i h
    simpa [segment] using range_tree hs (generated_reads hs size) 0 n (by omega) (by omega) (zero_aligned n)

/-- The returned siblings have the same order and values as RFC PATH. -/
theorem inclusion_from_tiles (hs : List Bytes) (size : hs.length < 2^64) {i n : Nat}
    (hi : i < n) (hn : n ≤ hs.length) :
    inclusionFromTiles (generated hs) i n = some (inclusionProof i (hs.take n)) := by
  rw [inclusionFromTiles, ite_eq_left hi]
  simpa [segment] using inclusion_tree hs (generated_reads hs size) i 0 n (by omega) (zero_aligned n)

/-- The returned proof is exactly RFC SUBPROOF including either empty-proof boundary. -/
theorem consistency_from_tiles (hs : List Bytes) (size : hs.length < 2^64) {m n : Nat}
    (hm : m ≤ n) (hn : n ≤ hs.length) :
    consistencyFromTiles (generated hs) m n = some (consistencyProof m (hs.take n)) := by
  rw [consistencyFromTiles, ite_eq_left hm]
  simpa [segment,consistencyProof] using
    consistency_tree hs (generated_reads hs size) m true 0 n (by omega) (zero_aligned n) (by simp)


/-! A verifier ordinarily fetches only the tiles used by its proof. Extending a
partial tile reader preserves each successful result, including its sibling
order. No claim about an arbitrary unauthenticated server's hashes follows. -/
private def Extends {α : Type} (a b : Option α) := ∀ x, a = some x → b = some x

private theorem ex_refl (a : Option α) : Extends a a := fun _ h => h

private theorem ex_bind {a b : Option α} {f g : α → Option β}
    (h : Extends a b) (k : ∀ x, Extends (f x) (g x)) : Extends (a.bind f) (b.bind g) := by
  intro y ok
  obtain ⟨x, first, second⟩ := Option.bind_eq_some_iff.mp ok
  exact Option.bind_eq_some_iff.mpr ⟨x,h _ first,k _ _ second⟩

private theorem ex_map {a b : Option α} (f : α → β) (h : Extends a b) :
    Extends (a.map f) (b.map f) := by
  intro y ok
  cases eq : a with
  | none => simp [eq] at ok
  | some x => simpa [h x eq] using (show (some x).map f = some y by simpa [eq] using ok)

private theorem ex_traverse {f g : α → Option β} (h : ∀ i, Extends (f i) (g i))
    (xs : List α) : Extends (xs.mapM f) (xs.mapM g) := by
  induction xs with
  | nil => exact ex_refl _
  | cons x xs ih =>
    simp only [List.mapM_cons]
    exact ex_bind (h x) fun v => ex_bind ih fun vs => ex_refl (some (v::vs))

private abbrev Source := Nat → Nat → Option Bytes

private theorem ex_range {f g : Source} (h : ∀ l p, Extends (f l p) (g l p)) (s n : Nat) :
    Extends (rangeRoot f s n) (rangeRoot g s n) := by
  rw [rangeRoot.eq_def, rangeRoot.eq_def (read := g)]
  split
  · exact ex_refl _
  split
  · exact ex_map root (ex_traverse (fun _ => h _ _) _)
  · exact ex_bind (ex_range h _ _) fun v => ex_map (nodeHash v) (ex_range h _ _)
termination_by n
decreasing_by
  · apply split_lt
    by_cases h1 : n = 1
    · subst n; contradiction
    · omega
  · have := split_pos n; omega

private theorem ex_inclusion {f g : Source} (h : ∀ l p, Extends (f l p) (g l p)) (i s n : Nat) :
    Extends (inclusionFrom f i s n) (inclusionFrom g i s n) := by
  rw [inclusionFrom.eq_def, inclusionFrom.eq_def (read := g)]
  split
  · exact ex_refl _
  split <;> exact ex_bind (ex_inclusion h _ _ _) fun _ => ex_map _ (ex_range h _ _)
termination_by n
decreasing_by all_goals first | exact split_lt (by omega) | have := split_pos n; omega

private theorem ex_consistency {f g : Source} (h : ∀ l p, Extends (f l p) (g l p))
    (m : Nat) (b : Bool) (s n : Nat) :
    Extends (subproofFrom f m b s n) (subproofFrom g m b s n) := by
  rw [subproofFrom.eq_def, subproofFrom.eq_def (read := g)]
  split
  · split
    · exact ex_refl _
    · exact ex_map _ (ex_range h _ _)
  split <;> exact ex_bind (ex_consistency h _ _ _ _) fun _ => ex_map _ (ex_range h _ _)
termination_by n
decreasing_by all_goals first | exact split_lt (by omega) | have := split_pos n; omega

/-- A subset may be reordered or contain duplicates. All matching coordinates
    in the generated layout contain the same hashes, so first-match lookup is safe. -/
private theorem sparse_lookup (hs : List Bytes) {ts : List Tile}
    (subset : ∀ t ∈ ts, t ∈ generated hs) (l p : Nat) :
    Extends (hashAt ts l p) (hashAt (generated hs) l p) := by
  let read := fun t : Tile =>
    if t.level == l && t.index == p/256 then t.hashes[p%256]? else none
  intro x ok
  obtain ⟨pre,u,post,all,hit,_⟩ := List.findSome?_eq_some_iff.mp ok
  have hu := subset u (by rw [all]; simp)
  change (generated hs).findSome? read = _
  match res : (generated hs).findSome? read with
  | none => have missing := List.findSome?_eq_none_iff.mp res u hu; rw [show read u = some x from hit] at missing; cases missing
  | some y =>
    obtain ⟨pre',v,post',all',hit',_⟩ := List.findSome?_eq_some_iff.mp res
    have hv : v ∈ generated hs := by rw [all']; simp
    have same (t : Tile) (ht : t ∈ generated hs) {z : Bytes} (hz : read t = some z) :
        (tile hs l (p/256))[p%256]? = some z := by
      obtain ⟨⟨lev,idx,w⟩,_,rfl⟩ := List.mem_map.mp ht
      simp only [read, Bool.and_eq_true, beq_iff_eq] at hz
      split at hz
      · rename_i matched; obtain ⟨rfl,rfl⟩ := matched; exact hz
      · cases hz
    exact (same v hv hit').symm.trans (same u hu hit)

/-- Every successful reconstruction from any subset of the generated tiles
    equals the tree calculation. Missing required tiles can yield no result. -/
theorem sparse_results (hs : List Bytes) (size : hs.length < 2^64) {ts : List Tile}
    (subset : ∀ t ∈ ts, t ∈ generated hs) {n : Nat} (hn : n ≤ hs.length) :
    (∀ x, rootFromTiles ts n = some x → x = root (hs.take n)) ∧
    (∀ i xs, inclusionFromTiles ts i n = some xs → xs = inclusionProof i (hs.take n)) ∧
    (∀ m xs, consistencyFromTiles ts m n = some xs → xs = consistencyProof m (hs.take n)) := by
  have h := sparse_lookup hs subset
  refine ⟨?_,?_,?_⟩
  · intro x hroot
    have ok : rootFromTiles (generated hs) n = some x := by
      by_cases empty : n = 0
      · simpa [rootFromTiles,empty] using hroot
      · simpa [rootFromTiles,empty] using
          ex_range h 0 n x (by simpa [rootFromTiles,empty] using hroot)
    exact Option.some.inj (ok.symm.trans (root_from_tiles hs size hn))
  · intro i xs hi
    by_cases good : i < n
    · have ok := ex_inclusion h i 0 n xs (by simpa [inclusionFromTiles,good] using hi)
      have eq := inclusion_from_tiles hs size good hn
      exact Option.some.inj (ok.symm.trans (by simpa [inclusionFromTiles,good] using eq))
    · simp [inclusionFromTiles,good] at hi
  · intro m xs hm
    by_cases good : m ≤ n
    · have ok := ex_consistency h m true 0 n xs (by simpa [consistencyFromTiles,good] using hm)
      have eq := consistency_from_tiles hs size good hn
      exact Option.some.inj (ok.symm.trans (by simpa [consistencyFromTiles,good] using eq))
    · simp [consistencyFromTiles,good] at hm


private theorem extract_join {xs : List Bytes} (width : ∀ x ∈ xs, x.size = 32)
    (i : Nat) (bound : i < xs.length) :
    (Profile.join xs).extract (32*i) (32*i+32) = xs[i] := by
  induction xs generalizing i with
  | nil => simp at bound
  | cons x xs ih =>
    rw [Profile.join_cons]
    have w := width x (by simp)
    cases i with
    | zero => exact ByteArray.extract_append_eq_left w.symm
    | succ i =>
      have h1 : 32*(i+1) = x.size + 32*i := by omega
      rw [h1, show x.size + 32*i + 32 = x.size + (32*i+32) by omega, ByteArray.extract_append_size_add]
      exact ih (fun y hy => width y (by simp [hy])) i (by simpa using bound)

/-- The raw byte string served by the tile command reads back into the exact
    hash list at every populated coordinate, full or partial. -/
theorem read_tile (entries : List Bytes) (l i : Nat)
    (populated : 0 < tileWidth entries.length l i) :
    readTile (Profile.join (tile (entries.map leafHash) l i)) =
      some (tile (entries.map leafHash) l i) := by
  let xs := tile (entries.map leafHash) l i
  have width : ∀ x ∈ xs, x.size = 32 := by
    intro x hx
    obtain ⟨_,_,rfl⟩ := List.mem_map.mp hx
    apply root_size
    intro y hy
    have hy := List.mem_of_mem_drop (List.mem_of_mem_take hy)
    obtain ⟨entry,_,rfl⟩ := List.mem_map.mp hy
    exact leafHash_size entry
  have len : xs.length = tileWidth entries.length l i := by simp [xs,tile]
  have max : xs.length ≤ 256 := by rw [len]; unfold tileWidth; split <;> omega
  have nonempty : xs.length ≠ 0 := by omega
  have bytes := Profile.join_size width
  change readTile (Profile.join xs) = some xs
  unfold readTile
  have positive : (Profile.join xs).size ≠ 0 := by omega
  have rem : (Profile.join xs).size % 32 = 0 := by omega
  have small : (Profile.join xs).size ≤ 8192 := by omega
  simp only [ByteArray.isEmpty, beq_eq_false_iff_ne.mpr positive, rem, bne_self_eq_false,
    Bool.false_or, decide_eq_false (by omega : ¬(Profile.join xs).size > 8192), Bool.false_eq_true,
    ite_false, Option.some.injEq]
  have count : (Profile.join xs).size / 32 = xs.length := by omega
  rw [count]
  apply List.ext_getElem
  · simp
  · intro j h1 h2
    simpa using extract_join width j h2

end SafeVote.Log.TileReconstruction

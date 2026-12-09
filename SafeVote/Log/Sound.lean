import SafeVote.Log.Merkle

/-! # What a verified Merkle proof establishes

Completeness: a generated proof verifies. Soundness: a proof that verifies
against a root says the same about every list of entries with that root, or
two different inputs to SHA-256 with the same digest are exhibited. Each
theorem names the two lists the colliding inputs come from: the inputs hashed
for a tree, and the inputs hashed when a proof is checked. Nothing here says
that such inputs do not exist or are hard to find. -/

namespace SafeVote.Log
open SafeVote.Profile (Bytes sha)

/-- Two different inputs with the same SHA-256 digest. -/
def Collide (x y : Bytes) : Prop := x ≠ y ∧ sha x = sha y

/-- A collision between an input from the first list and one from the second. -/
def CollideIn (xs ys : List Bytes) : Prop := ∃ x ∈ xs, ∃ y ∈ ys, Collide x y

theorem CollideIn.mono {xs xs' ys ys' : List Bytes} (hx : ∀ x ∈ xs, x ∈ xs')
    (hy : ∀ y ∈ ys, y ∈ ys') (h : CollideIn xs ys) : CollideIn xs' ys' := by
  obtain ⟨x, hxm, y, hym, hc⟩ := h
  exact ⟨x, hx x hxm, y, hy y hym, hc⟩

theorem sha_size (b : Bytes) : (sha b).size = 32 := (Hash.Sha256.sha256 b).size_eq

theorem leafHash_size (entry : Bytes) : (leafHash entry).size = 32 := sha_size _

theorem nodeHash_size (left right : Bytes) : (nodeHash left right).size = 32 := sha_size _

theorem emptyHash_size : emptyHash.size = 32 := sha_size _

/-! ## The two hash inputs are injective -/

/-- Equal leaf hashes come from equal entries, or the two leaf inputs collide. -/
theorem leafHash_inj {a b : Bytes} (h : leafHash a = leafHash b) :
    a = b ∨ Collide (leafInput a) (leafInput b) := by
  by_cases hab : a = b
  · exact .inl hab
  · exact .inr ⟨fun heq => hab ((ByteArray.append_eq_append_iff_of_size_eq_left rfl).mp heq).2, h⟩

private theorem nodeInput_inj_left {a b c d : Bytes} (hsize : a.size = c.size)
    (h : nodeInput a b = nodeInput c d) : a = c ∧ b = d := by
  obtain ⟨hac, hbd⟩ := (ByteArray.append_eq_append_iff_of_size_eq_left
    (by simp only [ByteArray.size_append, hsize])).mp h
  exact ⟨((ByteArray.append_eq_append_iff_of_size_eq_left rfl).mp hac).2, hbd⟩

private theorem nodeInput_inj_right {a b c d : Bytes} (hsize : b.size = d.size)
    (h : nodeInput a b = nodeInput c d) : a = c ∧ b = d := by
  obtain ⟨hac, hbd⟩ := (ByteArray.append_eq_append_iff_of_size_eq_right hsize).mp h
  exact ⟨((ByteArray.append_eq_append_iff_of_size_eq_left rfl).mp hac).2, hbd⟩

/-- Equal node hashes come from equal children, or the two node inputs collide.
    The left children have the same size. -/
theorem nodeHash_inj_left {a b c d : Bytes} (hsize : a.size = c.size)
    (h : nodeHash a b = nodeHash c d) :
    (a = c ∧ b = d) ∨ Collide (nodeInput a b) (nodeInput c d) := by
  by_cases heq : nodeInput a b = nodeInput c d
  · exact .inl (nodeInput_inj_left hsize heq)
  · exact .inr ⟨heq, h⟩

/-- The same when the right children have the same size. -/
theorem nodeHash_inj_right {a b c d : Bytes} (hsize : b.size = d.size)
    (h : nodeHash a b = nodeHash c d) :
    (a = c ∧ b = d) ∨ Collide (nodeInput a b) (nodeInput c d) := by
  by_cases heq : nodeInput a b = nodeInput c d
  · exact .inl (nodeInput_inj_right hsize heq)
  · exact .inr ⟨heq, h⟩

/-! ## The tree hash -/

theorem root_nil : root [] = emptyHash := by
  rw [root.eq_1]
  rfl

theorem root_singleton (h : Bytes) : root [h] = h := by
  rw [root.eq_1]
  rfl

theorem root_node {hs : List Bytes} (h : 2 ≤ hs.length) :
    root hs =
      nodeHash (root (hs.take (split hs.length))) (root (hs.drop (split hs.length))) := by
  rw [root.eq_1, dite_eq_right (by omega)]

/-- The tree hash of 32-byte leaf hashes is 32 bytes. -/
theorem root_size {hs : List Bytes} (hsize : ∀ h ∈ hs, h.size = 32) : (root hs).size = 32 := by
  match hs, hsize with
  | [], _ =>
    rw [root_nil]
    exact emptyHash_size
  | [h], hsize =>
    rw [root_singleton]
    exact hsize h (List.mem_singleton_self h)
  | _ :: _ :: _, _ =>
    rw [root_node (by simp)]
    exact nodeHash_size _ _

/-- The first `m` leaves of a tree, when they reach past its split point, form
    the left subtree and a prefix of the right one. -/
theorem root_take {hs : List Bytes} {m : Nat} (hk : split hs.length < m) (hm : m ≤ hs.length) :
    root (hs.take m) = nodeHash (root (hs.take (split hs.length)))
      (root ((hs.drop (split hs.length)).take (m - split hs.length))) := by
  have hpos := split_pos hs.length
  have hlen : (hs.take m).length = m := by
    rw [List.length_take]
    omega
  rw [root_node (by omega), hlen, split_eq hk hm, List.take_take, List.drop_take,
    Nat.min_eq_left (Nat.le_of_lt hk)]

/-- Every input given to SHA-256 for the interior nodes when `root hs` is computed. -/
def rootInputs (hs : List Bytes) : List Bytes :=
  if _ : hs.length ≤ 1 then []
  else nodeInput (root (hs.take (split hs.length))) (root (hs.drop (split hs.length))) ::
    (rootInputs (hs.take (split hs.length)) ++ rootInputs (hs.drop (split hs.length)))
termination_by hs.length
decreasing_by
  · have := split_lt (n := hs.length) (by omega)
    simp only [List.length_take]
    omega
  · have := split_pos hs.length
    simp only [List.length_drop]
    omega

/-- Every input given to SHA-256 when `mth entries` is computed for a list that
    is not empty: one for each leaf and one for each interior node. -/
def mthInputs (entries : List Bytes) : List Bytes :=
  entries.map leafInput ++ rootInputs (entries.map leafHash)

theorem rootInputs_node {hs : List Bytes} (h : 2 ≤ hs.length) :
    rootInputs hs =
      nodeInput (root (hs.take (split hs.length))) (root (hs.drop (split hs.length))) ::
        (rootInputs (hs.take (split hs.length)) ++ rootInputs (hs.drop (split hs.length))) := by
  rw [rootInputs.eq_1, dite_eq_right (by omega)]

private theorem sizes_take {hs : List Bytes} (hsize : ∀ h ∈ hs, h.size = 32) (k : Nat) :
    ∀ h ∈ hs.take k, h.size = 32 := fun h hm => hsize h (List.mem_of_mem_take hm)

private theorem sizes_drop {hs : List Bytes} (hsize : ∀ h ∈ hs, h.size = 32) (k : Nat) :
    ∀ h ∈ hs.drop k, h.size = 32 := fun h hm => hsize h (List.mem_of_mem_drop hm)

private theorem sizes_map (entries : List Bytes) : ∀ h ∈ entries.map leafHash, h.size = 32 := by
  intro h hm
  obtain ⟨entry, -, rfl⟩ := List.mem_map.mp hm
  exact leafHash_size entry

/-- Two lists of 32-byte leaf hashes of the same length with the same tree hash
    are the same list, or an input hashed for one tree collides with an input
    hashed for the other. -/
theorem root_injective {n : Nat} : ∀ {xs ys : List Bytes}, (∀ h ∈ xs, h.size = 32) →
    (∀ h ∈ ys, h.size = 32) → xs.length = n → ys.length = n → root xs = root ys →
    xs = ys ∨ CollideIn (rootInputs xs) (rootInputs ys) := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro xs ys hx hy hxn hyn h
    by_cases hn : n ≤ 1
    · match xs, ys, hxn, hyn, h with
      | [], [], _, _, _ => exact .inl rfl
      | [a], [b], _, _, h =>
        rw [root_singleton, root_singleton] at h
        exact .inl (by rw [h])
      | [], _ :: _, hxn, hyn, _ => simp at hxn hyn; omega
      | _ :: _, [], hxn, hyn, _ => simp at hxn hyn; omega
      | [_], _ :: _ :: _, hxn, hyn, _ => simp at hxn hyn; omega
      | _ :: _ :: _, _, hxn, _, _ => simp at hxn; omega
    · have hk := split_lt (n := n) (by omega)
      have hpos := split_pos n
      rw [root_node (hs := xs) (by omega), root_node (hs := ys) (by omega), hxn, hyn] at h
      rw [rootInputs_node (hs := xs) (by omega), rootInputs_node (hs := ys) (by omega), hxn, hyn]
      rcases nodeHash_inj_left (by rw [root_size (sizes_take hx _), root_size (sizes_take hy _)])
        h with ⟨hleft, hright⟩ | hc
      · rcases ih (split n) hk (sizes_take hx _) (sizes_take hy _)
            (by rw [List.length_take]; omega) (by rw [List.length_take]; omega) hleft with
          hl | hc
        · rcases ih (n - split n) (by omega) (sizes_drop hx _) (sizes_drop hy _)
              (by rw [List.length_drop]; omega) (by rw [List.length_drop]; omega) hright with
            hr | hc
          · left
            rw [← List.take_append_drop (split n) xs, ← List.take_append_drop (split n) ys, hl, hr]
          · exact .inr (hc.mono
              (fun x hm => List.mem_cons_of_mem _ (List.mem_append_right _ hm))
              (fun y hm => List.mem_cons_of_mem _ (List.mem_append_right _ hm)))
        · exact .inr (hc.mono
            (fun x hm => List.mem_cons_of_mem _ (List.mem_append_left _ hm))
            (fun y hm => List.mem_cons_of_mem _ (List.mem_append_left _ hm)))
      · exact .inr ⟨_, List.mem_cons_self .., _, List.mem_cons_self .., hc⟩

private theorem map_leafHash_inj : ∀ {xs ys : List Bytes}, xs.map leafHash = ys.map leafHash →
    xs = ys ∨ CollideIn (xs.map leafInput) (ys.map leafInput)
  | [], [], _ => .inl rfl
  | [], _ :: _, h => by simp at h
  | _ :: _, [], h => by simp at h
  | a :: xs, b :: ys, h => by
    simp only [List.map_cons, List.cons.injEq] at h
    rcases leafHash_inj h.1 with hab | hc
    · rcases map_leafHash_inj h.2 with hrest | hc
      · exact .inl (by rw [hab, hrest])
      · exact .inr (hc.mono (fun x hm => List.mem_cons_of_mem _ hm)
          (fun y hm => List.mem_cons_of_mem _ hm))
    · exact .inr ⟨_, List.mem_cons_self .., _, List.mem_cons_self .., hc⟩

/-- The tree hash commits to the entries. Two lists of entries of the same
    length with the same tree hash are the same list, or an input hashed for
    one tree collides with an input hashed for the other. -/
theorem mth_injective {xs ys : List Bytes} (hlen : xs.length = ys.length) (h : mth xs = mth ys) :
    xs = ys ∨ CollideIn (mthInputs xs) (mthInputs ys) := by
  rcases root_injective (n := xs.length) (sizes_map xs) (sizes_map ys) (List.length_map ..)
      (by rw [List.length_map, hlen]) h with heq | hc
  · rcases map_leafHash_inj heq with hsame | hc
    · exact .inl hsame
    · exact .inr (hc.mono (fun x hm => List.mem_append_left _ hm)
        (fun y hm => List.mem_append_left _ hm))
  · exact .inr (hc.mono (fun x hm => List.mem_append_right _ hm)
      (fun y hm => List.mem_append_right _ hm))

/-! ## Inclusion proofs -/

theorem climb_cons {i n : Nat} {leaf sibling : Bytes} {rest : List Bytes} (hn : ¬n ≤ 1) :
    climb i n leaf (sibling :: rest) =
      if i < split n then (climb i (split n) leaf rest).map (nodeHash · sibling)
      else (climb (i - split n) (n - split n) leaf rest).map (nodeHash sibling ·) := by
  rw [climb.eq_def, dite_eq_right hn]

/-- Every input given to SHA-256 when `climb` recomputes a root from a path. -/
def climbInputs (i n : Nat) (leaf : Bytes) (path : List Bytes) : List Bytes :=
  if _ : n ≤ 1 then []
  else
    match path with
    | [] => []
    | sibling :: rest =>
      if i < split n then
        ((climb i (split n) leaf rest).map (nodeInput · sibling)).toList ++
          climbInputs i (split n) leaf rest
      else
        ((climb (i - split n) (n - split n) leaf rest).map (nodeInput sibling ·)).toList ++
          climbInputs (i - split n) (n - split n) leaf rest
termination_by n
decreasing_by
  · exact split_lt (by omega)
  · have := split_pos n
    omega

/-- Every input given to SHA-256 when an inclusion proof is checked. -/
def inclusionInputs (i n : Nat) (leaf : Bytes) (path : List Bytes) : List Bytes :=
  climbInputs i n leaf path.reverse

theorem climbInputs_cons {i n : Nat} {leaf sibling : Bytes} {rest : List Bytes} (hn : ¬n ≤ 1) :
    climbInputs i n leaf (sibling :: rest) =
      if i < split n then
        ((climb i (split n) leaf rest).map (nodeInput · sibling)).toList ++
          climbInputs i (split n) leaf rest
      else
        ((climb (i - split n) (n - split n) leaf rest).map (nodeInput sibling ·)).toList ++
          climbInputs (i - split n) (n - split n) leaf rest := by
  rw [climbInputs.eq_def, dite_eq_right hn]

/-- A path that climbs to the root of a tree starts from the leaf hash at its
    index, or an input hashed for the tree collides with an input hashed along
    the path. -/
theorem climb_sound {n : Nat} : ∀ {i : Nat} {leaf r : Bytes} {path : List Bytes},
    (∀ s ∈ path, s.size = 32) → climb i n leaf path = some r →
    ∀ hs : List Bytes, (∀ h ∈ hs, h.size = 32) → hs.length = n → root hs = r →
    hs[i]? = some leaf ∨ CollideIn (rootInputs hs) (climbInputs i n leaf path) := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro i leaf r path hpath hclimb hs hsize hlen hroot
    by_cases hn : n ≤ 1
    · rw [climb.eq_def, dite_eq_left hn] at hclimb
      split at hclimb
      · next hcond =>
        obtain ⟨hn1, hi, -⟩ := hcond
        obtain ⟨h, rfl⟩ := List.length_eq_one_iff.mp (hlen.trans hn1)
        rw [root_singleton] at hroot
        cases hclimb
        left
        rw [hi, hroot]
        rfl
      · cases hclimb
    · match path, hpath, hclimb with
      | [], _, hclimb =>
        rw [climb.eq_def, dite_eq_right hn] at hclimb
        cases hclimb
      | sibling :: rest, hpath, hclimb =>
        have hk := split_lt (n := n) (by omega)
        have hpos := split_pos n
        have hsibling := hpath sibling (List.mem_cons_self ..)
        have hrest : ∀ s ∈ rest, s.size = 32 := fun s hm => hpath s (List.mem_cons_of_mem _ hm)
        rw [climb_cons hn] at hclimb
        rw [root_node (by omega), hlen] at hroot
        rw [rootInputs_node (by omega), hlen, climbInputs_cons hn]
        by_cases hi : i < split n
        · rw [ite_eq_left hi] at hclimb ⊢
          obtain ⟨l, hl, rfl⟩ := Option.map_eq_some_iff.mp hclimb
          rw [hl]
          rcases nodeHash_inj_right (by rw [root_size (sizes_drop hsize _), hsibling]) hroot with
            ⟨hleft, -⟩ | hc
          · rcases ih (split n) hk hrest hl (hs.take (split n)) (sizes_take hsize _)
                (by rw [List.length_take]; omega) hleft with hget | hc
            · left
              rwa [List.getElem?_take_of_lt hi] at hget
            · exact .inr (hc.mono
                (fun x hm => List.mem_cons_of_mem _ (List.mem_append_left _ hm))
                (fun y hm => List.mem_append_right _ hm))
          · exact .inr ⟨_, List.mem_cons_self .., _, List.mem_append_left _ (by simp), hc⟩
        · rw [ite_eq_right hi] at hclimb ⊢
          obtain ⟨r', hr', rfl⟩ := Option.map_eq_some_iff.mp hclimb
          rw [hr']
          rcases nodeHash_inj_left (by rw [root_size (sizes_take hsize _), hsibling]) hroot with
            ⟨-, hright⟩ | hc
          · rcases ih (n - split n) (by omega) hrest hr' (hs.drop (split n))
                (sizes_drop hsize _) (by rw [List.length_drop]; omega) hright with hget | hc
            · left
              rw [List.getElem?_drop] at hget
              rwa [show split n + (i - split n) = i by omega] at hget
            · exact .inr (hc.mono
                (fun x hm => List.mem_cons_of_mem _ (List.mem_append_right _ hm))
                (fun y hm => List.mem_append_right _ hm))
          · exact .inr ⟨_, List.mem_cons_self .., _, List.mem_append_left _ (by simp), hc⟩

/-- The path `inclusionProof` generates climbs from the leaf hash at its index
    to the root. -/
theorem climb_complete {n : Nat} : ∀ {hs : List Bytes} {i : Nat} {leaf : Bytes},
    hs.length = n → hs[i]? = some leaf →
    climb i n leaf (inclusionProof i hs).reverse = some (root hs) := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro hs i leaf hlen hget
    have hi : i < hs.length := (List.getElem?_eq_some_iff.mp hget).1
    by_cases hn : n ≤ 1
    · obtain ⟨h, rfl⟩ := List.length_eq_one_iff.mp (show hs.length = 1 by omega)
      have hi0 : i = 0 := by simpa using hi
      subst hi0
      cases hget
      rw [inclusionProof.eq_1, climb.eq_def, root_singleton]
      simp [← hlen]
    · have hk := split_lt (n := n) (by omega)
      have hpos := split_pos n
      rw [inclusionProof.eq_1, dite_eq_right (by omega), hlen, root_node (hs := hs) (by omega),
        hlen]
      by_cases hik : i < split n
      · rw [ite_eq_left hik, List.reverse_append, List.reverse_singleton, List.singleton_append,
          climb_cons hn, ite_eq_left hik,
          ih (split n) hk (by rw [List.length_take]; omega)
            (by rw [List.getElem?_take_of_lt hik]; exact hget)]
        rfl
      · rw [ite_eq_right hik, List.reverse_append, List.reverse_singleton, List.singleton_append,
          climb_cons hn, ite_eq_right hik,
          ih (n - split n) (by omega) (by rw [List.length_drop]; omega)
            (by rw [List.getElem?_drop, show split n + (i - split n) = i by omega]; exact hget)]
        rfl

private theorem inclusionRoot_eq {i n : Nat} {leaf r : Bytes} {path : List Bytes}
    (h : inclusionRoot i n leaf path = some r) :
    (∀ s ∈ path.reverse, s.size = 32) ∧ climb i n leaf path.reverse = some r := by
  unfold inclusionRoot at h
  split at h
  · next hcond =>
    simp only [Bool.and_eq_true, beq_iff_eq, List.all_eq_true] at hcond
    exact ⟨fun s hm => hcond.2 s (List.mem_reverse.mp hm), h⟩
  · cases h

private theorem inclusionProof_sizes {n : Nat} : ∀ {hs : List Bytes} (i : Nat),
    (∀ h ∈ hs, h.size = 32) → hs.length = n → ∀ s ∈ inclusionProof i hs, s.size = 32 := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro hs i hsize hlen s hm
    rw [inclusionProof.eq_1] at hm
    by_cases hn : hs.length ≤ 1
    · rw [dite_eq_left hn] at hm
      cases hm
    · have hk := split_lt (n := hs.length) (by omega)
      have hpos := split_pos hs.length
      rw [dite_eq_right hn] at hm
      split at hm
      · rcases List.mem_append.mp hm with hm | hm
        · exact ih (split hs.length) (by omega) i (sizes_take hsize _)
            (by rw [List.length_take]; omega) s hm
        · rw [List.mem_singleton.mp hm]
          exact root_size (sizes_drop hsize _)
      · rcases List.mem_append.mp hm with hm | hm
        · exact ih (hs.length - split hs.length) (by omega) _ (sizes_drop hsize _)
            (by rw [List.length_drop]) s hm
        · rw [List.mem_singleton.mp hm]
          exact root_size (sizes_take hsize _)

/-- **Inclusion completeness.** The generated proof for entry `i` verifies
    against the tree hash of the entries. -/
theorem inclusion_complete (entries : List Bytes) (i : Nat) (hi : i < entries.length) :
    verifyInclusion i entries.length (leafHash entries[i])
      (inclusionProof i (entries.map leafHash)) (mth entries) = true := by
  have hsizes : (inclusionProof i (entries.map leafHash)).all (·.size == 32) = true := by
    rw [List.all_eq_true]
    intro s hm
    rw [beq_iff_eq]
    exact inclusionProof_sizes i (sizes_map entries) rfl s hm
  have hclimb := climb_complete (hs := entries.map leafHash) (i := i) (leaf := leafHash entries[i])
    (List.length_map ..) (by rw [List.getElem?_map, List.getElem?_eq_getElem hi]; rfl)
  unfold verifyInclusion inclusionRoot
  rw [leafHash_size, hsizes, hclimb]
  simp [mth]

/-- **Inclusion soundness.** If a proof verifies for index `i` and leaf hash
    `leaf` against root `r` and size `n`, then in every list of `n` entries
    whose tree hash is `r`, entry `i` hashes to `leaf`, or an input hashed for
    that tree collides with an input hashed when the proof was checked. -/
theorem inclusion_sound {i n : Nat} {leaf r : Bytes} {path : List Bytes}
    (h : verifyInclusion i n leaf path r = true) (entries : List Bytes)
    (hn : entries.length = n) (hr : mth entries = r) :
    (∃ entry, entries[i]? = some entry ∧ leafHash entry = leaf) ∨
      CollideIn (mthInputs entries) (inclusionInputs i n leaf path) := by
  obtain ⟨hpath, hclimb⟩ := inclusionRoot_eq (eq_of_beq h)
  rcases climb_sound hpath hclimb (entries.map leafHash) (sizes_map entries)
      (by rw [List.length_map, hn]) hr with hget | hc
  · rw [List.getElem?_map] at hget
    exact .inl (Option.map_eq_some_iff.mp hget)
  · exact .inr (hc.mono (fun x hm => List.mem_append_right _ hm) (fun y hm => hm))

/-- The same for an entry and not only its hash: a proof that verifies for the
    leaf hash of `entry` at index `i` fixes entry `i` of every list of `n`
    entries with that tree hash, or a collision is exhibited. The leaf input of
    `entry` joins the inputs hashed on the verifier's side. -/
theorem inclusion_entry {i n : Nat} {entry r : Bytes} {path : List Bytes}
    (h : verifyInclusion i n (leafHash entry) path r = true) (entries : List Bytes)
    (hn : entries.length = n) (hr : mth entries = r) :
    entries[i]? = some entry ∨
      CollideIn (mthInputs entries)
        (leafInput entry :: inclusionInputs i n (leafHash entry) path) := by
  rcases inclusion_sound h entries hn hr with ⟨other, hget, hhash⟩ | hc
  · rcases leafHash_inj hhash with hsame | hc
    · exact .inl (by rw [hget, hsame])
    · refine .inr ⟨_, List.mem_append_left _ (List.mem_map.mpr ⟨other, ?_, rfl⟩), _,
        List.mem_cons_self .., hc⟩
      exact List.mem_of_getElem? hget
  · exact .inr (hc.mono (fun x hm => hm) (fun y hm => List.mem_cons_of_mem _ hm))

/-! ## Consistency proofs -/

theorem descend_cons {m n : Nat} {b : Bool} {old sibling : Bytes} {rest : List Bytes}
    (hn : ¬(n ≤ m ∨ m = 0)) :
    descend m n b old (sibling :: rest) =
      if m ≤ split n then
        (descend m (split n) b old rest).map fun p => (p.1, nodeHash p.2 sibling)
      else
        (descend (m - split n) (n - split n) false old rest).map fun p =>
          (nodeHash sibling p.1, nodeHash sibling p.2) := by
  rw [descend.eq_def, dite_eq_right hn]

/-- The inputs given to SHA-256 for the second root when `descend` recomputes
    both roots from a consistency proof. -/
def descendInputs (m n : Nat) (b : Bool) (old : Bytes) (proof : List Bytes) : List Bytes :=
  if _ : n ≤ m ∨ m = 0 then []
  else
    match proof with
    | [] => []
    | sibling :: rest =>
      if m ≤ split n then
        ((descend m (split n) b old rest).map fun p => nodeInput p.2 sibling).toList ++
          descendInputs m (split n) b old rest
      else
        ((descend (m - split n) (n - split n) false old rest).map fun p =>
          nodeInput sibling p.2).toList ++
          descendInputs (m - split n) (n - split n) false old rest
termination_by n
decreasing_by
  · exact split_lt (by omega)
  · have := split_pos n
    omega

/-- The inputs given to SHA-256 for the second root when a consistency proof is checked. -/
def consistencyInputs (m n : Nat) (r₁ : Bytes) (proof : List Bytes) : List Bytes :=
  descendInputs m n true r₁ proof.reverse

theorem descendInputs_cons {m n : Nat} {b : Bool} {old sibling : Bytes} {rest : List Bytes}
    (hn : ¬(n ≤ m ∨ m = 0)) :
    descendInputs m n b old (sibling :: rest) =
      if m ≤ split n then
        ((descend m (split n) b old rest).map fun p => nodeInput p.2 sibling).toList ++
          descendInputs m (split n) b old rest
      else
        ((descend (m - split n) (n - split n) false old rest).map fun p =>
          nodeInput sibling p.2).toList ++
          descendInputs (m - split n) (n - split n) false old rest := by
  rw [descendInputs.eq_def, dite_eq_right hn]

/-- A proof that descends to the root of a tree also gives the root of its
    first `m` leaves, or an input hashed for the tree collides with an input
    hashed for the second root. -/
theorem descend_sound {n : Nat} : ∀ {m : Nat} {b : Bool} {old : Bytes} {proof : List Bytes}
    {p : Bytes × Bytes}, (∀ s ∈ proof, s.size = 32) → descend m n b old proof = some p →
    ∀ hs : List Bytes, (∀ h ∈ hs, h.size = 32) → hs.length = n → root hs = p.2 →
    root (hs.take m) = p.1 ∨ CollideIn (rootInputs hs) (descendInputs m n b old proof) := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro m b old proof p hproof hd hs hsize hlen hroot
    by_cases hn : n ≤ m ∨ m = 0
    · rw [descend.eq_def, dite_eq_left hn] at hd
      split at hd
      · next hcond =>
        left
        rw [List.take_of_length_le (by omega)]
        split at hd
        · split at hd
          · cases hd
            exact hroot
          · cases hd
        · split at hd
          · cases hd
            exact hroot
          · cases hd
      · cases hd
    · match proof, hproof, hd with
      | [], _, hd =>
        rw [descend.eq_def, dite_eq_right hn] at hd
        cases hd
      | sibling :: rest, hproof, hd =>
        have hk := split_lt (n := n) (by omega)
        have hpos := split_pos n
        have hsibling := hproof sibling (List.mem_cons_self ..)
        have hrest : ∀ s ∈ rest, s.size = 32 := fun s hm => hproof s (List.mem_cons_of_mem _ hm)
        rw [descend_cons hn] at hd
        rw [root_node (by omega), hlen] at hroot
        rw [rootInputs_node (by omega), hlen, descendInputs_cons hn]
        by_cases hm : m ≤ split n
        · rw [ite_eq_left hm] at hd ⊢
          obtain ⟨q, hq, rfl⟩ := Option.map_eq_some_iff.mp hd
          rw [hq]
          rcases nodeHash_inj_right (by rw [root_size (sizes_drop hsize _), hsibling]) hroot with
            ⟨hleft, -⟩ | hc
          · rcases ih (split n) hk hrest hq (hs.take (split n)) (sizes_take hsize _)
                (by rw [List.length_take]; omega) hleft with htake | hc
            · left
              rwa [List.take_take, Nat.min_eq_left hm] at htake
            · exact .inr (hc.mono
                (fun x hx => List.mem_cons_of_mem _ (List.mem_append_left _ hx))
                (fun y hy => List.mem_append_right _ hy))
          · exact .inr ⟨_, List.mem_cons_self .., _, List.mem_append_left _ (by simp), hc⟩
        · rw [ite_eq_right hm] at hd ⊢
          obtain ⟨q, hq, rfl⟩ := Option.map_eq_some_iff.mp hd
          rw [hq]
          rcases nodeHash_inj_left (by rw [root_size (sizes_take hsize _), hsibling]) hroot with
            ⟨hleft, hright⟩ | hc
          · rcases ih (n - split n) (by omega) hrest hq (hs.drop (split n)) (sizes_drop hsize _)
                (by rw [List.length_drop]; omega) hright with htake | hc
            · left
              rw [root_take (hs := hs) (m := m) (by rw [hlen]; omega) (by omega), hlen, htake,
                hleft]
            · exact .inr (hc.mono
                (fun x hx => List.mem_cons_of_mem _ (List.mem_append_right _ hx))
                (fun y hy => List.mem_append_right _ hy))
          · exact .inr ⟨_, List.mem_cons_self .., _, List.mem_append_left _ (by simp), hc⟩

/-- The proof `subproof` generates descends to the root of the first `m`
    leaves and the root of the whole tree. -/
theorem descend_complete {n : Nat} : ∀ {hs : List Bytes} {m : Nat} {b : Bool} {old : Bytes},
    hs.length = n → 0 < m → m ≤ n → (b = true → old = root (hs.take m)) →
    descend m n b old (subproof m b hs).reverse = some (root (hs.take m), root hs) := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro hs m b old hlen hpos hm hold
    by_cases hn : n ≤ m ∨ m = 0
    · have hmn : n = m := by omega
      rw [subproof.eq_1, dite_eq_left (by omega), descend.eq_def, dite_eq_left hn,
        ite_eq_left ⟨hmn, by omega⟩, List.take_of_length_le (by omega)]
      cases b
      · rfl
      · rw [hold rfl, List.take_of_length_le (by omega)]
        rfl
    · have hk := split_lt (n := n) (by omega)
      have hkpos := split_pos n
      rw [subproof.eq_1, dite_eq_right (by omega), hlen]
      by_cases hmk : m ≤ split n
      · rw [ite_eq_left hmk, List.reverse_append, List.reverse_singleton, List.singleton_append,
          descend_cons hn, ite_eq_left hmk,
          ih (split n) hk (by rw [List.length_take]; omega) hpos hmk
            (by rw [List.take_take, Nat.min_eq_left hmk]; exact hold),
          List.take_take, Nat.min_eq_left hmk, root_node (hs := hs) (by omega), hlen]
        rfl
      · rw [ite_eq_right hmk, List.reverse_append, List.reverse_singleton, List.singleton_append,
          descend_cons hn, ite_eq_right hmk,
          ih (n - split n) (by omega) (by rw [List.length_drop]; omega) (by omega) (by omega)
            (by intro hfalse; cases hfalse),
          root_take (hs := hs) (m := m) (by rw [hlen]; omega) (by omega),
          root_node (hs := hs) (by omega), hlen]
        rfl

private theorem subproof_sizes {n : Nat} : ∀ {hs : List Bytes} (m : Nat) (b : Bool),
    (∀ h ∈ hs, h.size = 32) → hs.length = n → ∀ s ∈ subproof m b hs, s.size = 32 := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro hs m b hsize hlen s hmem
    rw [subproof.eq_1] at hmem
    by_cases hn : hs.length ≤ m ∨ m = 0
    · rw [dite_eq_left hn] at hmem
      cases b
      · rw [List.mem_singleton.mp hmem]
        exact root_size hsize
      · cases hmem
    · have hk := split_lt (n := hs.length) (by omega)
      have hpos := split_pos hs.length
      rw [dite_eq_right hn] at hmem
      split at hmem
      · rcases List.mem_append.mp hmem with hmem | hmem
        · exact ih (split hs.length) (by omega) m b (sizes_take hsize _)
            (by rw [List.length_take]; omega) s hmem
        · rw [List.mem_singleton.mp hmem]
          exact root_size (sizes_drop hsize _)
      · rcases List.mem_append.mp hmem with hmem | hmem
        · exact ih (hs.length - split hs.length) (by omega) _ false (sizes_drop hsize _)
            (by rw [List.length_drop]) s hmem
        · rw [List.mem_singleton.mp hmem]
          exact root_size (sizes_take hsize _)

private theorem consistencyRoots_eq {m n : Nat} {r₁ : Bytes} {proof : List Bytes}
    {p : Bytes × Bytes} (h : consistencyRoots m n r₁ proof = some p) :
    (∀ s ∈ proof.reverse, s.size = 32) ∧ descend m n true r₁ proof.reverse = some p := by
  unfold consistencyRoots at h
  split at h
  · next hcond =>
    simp only [Bool.and_eq_true, beq_iff_eq, List.all_eq_true] at hcond
    exact ⟨fun s hm => hcond.2 s (List.mem_reverse.mp hm), h⟩
  · cases h

/-- **Consistency completeness.** The generated proof verifies between the tree
    hash of the first `m` entries and the tree hash of all of them. -/
theorem consistency_complete (entries : List Bytes) (m : Nat) (hm : m ≤ entries.length) :
    verifyConsistency m entries.length (mth (entries.take m)) (mth entries)
      (consistencyProof m (entries.map leafHash)) = true := by
  unfold verifyConsistency
  by_cases hzero : m = 0
  · subst hzero
    have hroot : (mth entries).size = 32 := root_size (sizes_map entries)
    have hempty : mth (entries.take 0) = emptyHash := by
      rw [List.take_zero]
      exact root_nil
    have hproof : consistencyProof 0 (entries.map leafHash) = [] := by
      rw [consistencyProof, subproof.eq_1, dite_eq_left (Or.inr rfl)]
      rfl
    rw [ite_eq_left rfl, hproof, hempty, hroot]
    cases entries with
    | nil => simp [mth, root_nil]
    | cons e es => simp
  · have hsizes : (consistencyProof m (entries.map leafHash)).all (·.size == 32) = true := by
      rw [List.all_eq_true]
      intro s hmem
      rw [beq_iff_eq]
      exact subproof_sizes m true (sizes_map entries) rfl s hmem
    have hold : (mth (entries.take m)).size = 32 := root_size (sizes_map _)
    have hd := descend_complete (hs := entries.map leafHash) (m := m) (b := true)
      (old := mth (entries.take m)) (List.length_map ..) (by omega) hm
      (fun _ => by rw [mth, List.map_take])
    rw [ite_eq_right hzero]
    unfold consistencyRoots
    rw [hold, hsizes]
    unfold consistencyProof at *
    rw [hd]
    simp [mth, List.map_take]

/-- **Consistency soundness.** If a proof verifies between `(m, r₁)` and
    `(n, r₂)`, then for every list of `n` entries whose tree hash is `r₂` the
    tree hash of its first `m` entries is `r₁`, or an input hashed for that
    tree collides with an input hashed for the second root when the proof was
    checked. -/
theorem consistency_sound {m n : Nat} {r₁ r₂ : Bytes} {proof : List Bytes}
    (h : verifyConsistency m n r₁ r₂ proof = true) (entries : List Bytes)
    (hn : entries.length = n) (hr : mth entries = r₂) :
    mth (entries.take m) = r₁ ∨
      CollideIn (mthInputs entries) (consistencyInputs m n r₁ proof) := by
  unfold verifyConsistency at h
  by_cases hzero : m = 0
  · subst hzero
    rw [ite_eq_left rfl] at h
    simp only [Bool.and_eq_true, beq_iff_eq] at h
    left
    rw [List.take_zero, h.1.1.2]
    exact root_nil
  · rw [ite_eq_right hzero] at h
    obtain ⟨hproof, hd⟩ := consistencyRoots_eq (eq_of_beq h)
    rcases descend_sound hproof hd (entries.map leafHash) (sizes_map entries)
        (by rw [List.length_map, hn]) hr with htake | hc
    · left
      rw [mth, List.map_take]
      exact htake
    · exact .inr (hc.mono (fun x hm => List.mem_append_right _ hm) (fun y hm => hm))

/-- A consistency proof only verifies from a smaller tree to a larger one. -/
theorem consistency_le {m n : Nat} {r₁ r₂ : Bytes} {proof : List Bytes}
    (h : verifyConsistency m n r₁ r₂ proof = true) : m ≤ n := by
  unfold verifyConsistency at h
  by_cases hzero : m = 0
  · omega
  · rw [ite_eq_right hzero] at h
    obtain ⟨-, hd⟩ := consistencyRoots_eq (eq_of_beq h)
    rw [descend.eq_def] at hd
    by_cases hbase : n ≤ m ∨ m = 0
    · rw [dite_eq_left hbase] at hd
      split at hd
      · omega
      · cases hd
    · omega

/-- **Two linked trees share a prefix.** If a consistency proof verifies between
    `(m, r₁)` and `(n, r₂)`, every list of `m` entries with tree hash `r₁` is
    the first `m` entries of every list of `n` entries with tree hash `r₂`, or
    a collision is exhibited: between the larger tree and the check of the
    proof, or between the two trees of `m` entries. -/
theorem consistent_prefix {m n : Nat} {r₁ r₂ : Bytes} {proof : List Bytes}
    (h : verifyConsistency m n r₁ r₂ proof = true) {older newer : List Bytes}
    (ho : older.length = m) (hor : mth older = r₁)
    (hn : newer.length = n) (hnr : mth newer = r₂) :
    newer.take m = older ∨
      CollideIn (mthInputs newer) (consistencyInputs m n r₁ proof) ∨
      CollideIn (mthInputs (newer.take m)) (mthInputs older) := by
  have hle := consistency_le h
  rcases consistency_sound h newer hn hnr with htake | hc
  · rcases mth_injective (xs := newer.take m) (ys := older)
        (by rw [List.length_take, ho]; omega) (htake.trans hor.symm) with hsame | hc
    · exact .inl hsame
    · exact .inr (.inr hc)
  · exact .inr (.inl hc)

/-- **An included entry stays included.** If an inclusion proof verifies for
    `entry` at index `i` against `(m, r₁)` and a consistency proof verifies
    from `(m, r₁)` to `(n, r₂)`, then `entry` is entry `i` of every list of `n`
    entries with tree hash `r₂`, or a collision is exhibited: between that tree
    and the check of the consistency proof, or between the tree of its first
    `m` entries and the check of the inclusion proof. -/
theorem inclusion_persists {i m n : Nat} {entry r₁ r₂ : Bytes} {path proof : List Bytes}
    (hi : verifyInclusion i m (leafHash entry) path r₁ = true)
    (hc : verifyConsistency m n r₁ r₂ proof = true) (entries : List Bytes)
    (hn : entries.length = n) (hr : mth entries = r₂) :
    entries[i]? = some entry ∨
      CollideIn (mthInputs entries) (consistencyInputs m n r₁ proof) ∨
      CollideIn (mthInputs (entries.take m))
        (leafInput entry :: inclusionInputs i m (leafHash entry) path) := by
  have hle := consistency_le hc
  rcases consistency_sound hc entries hn hr with htake | hcollide
  · rcases inclusion_entry hi (entries.take m) (by rw [List.length_take]; omega) htake with
      hget | hcollide
    · left
      rw [List.getElem?_take] at hget
      split at hget
      · exact hget
      · cases hget
    · exact .inr (.inr hcollide)
  · exact .inr (.inl hcollide)

end SafeVote.Log

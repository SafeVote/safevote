import SafeVote.Format2.PresentedMarks

/-! # Mark bounds before sealing a named ballot

The definition parser checks the canonical names for duplicates. Together
with alignment this makes the number of one bits exactly the number of
selected names, regardless of display order. -/

namespace SafeVote.Format2.Definition
open Profile Cbor

private theorem loop_unique {ids : List Token} {seen final : Ids}
    (ok : (forIn ids seen fun id acc => do
      require (!acc.contains id.val) "definition.invalid"
      pure (ForInStep.yield (acc.insert id.val))) = (Except.ok final : Check Ids)) :
    ids.Nodup ∧ ∀ id ∈ ids, id.val ∉ seen := by
  induction ids generalizing seen with
  | nil => simp
  | cons a rest ih =>
    rw [List.forIn_cons] at ok
    obtain ⟨step, first, tail⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, fresh, made⟩ := Profile.Checked.bind_ok.mp first
    cases Profile.Checked.pure_ok.mp made
    obtain ⟨distinct, absent⟩ := ih tail
    have free : a.val ∉ seen := by
      intro h
      have no := Profile.Checked.require_ok.mp fresh
      rw [Std.TreeSet.contains_iff_mem.mpr h] at no
      cases no
    refine ⟨List.nodup_cons.mpr ⟨?_, distinct⟩, ?_⟩
    · intro h
      exact absent a h (Std.TreeSet.mem_insert.mpr (.inl (by simp)))
    · intro b hb
      rcases List.mem_cons.mp hb with rfl | h
      · exact free
      · exact fun inSeen => absent b h (Std.TreeSet.mem_insert.mpr (.inr inSeen))

theorem uniqueIds_nodup {ids : List Token} {seen : Ids}
    (ok : uniqueIds ids = .ok seen) : ids.Nodup := by
  unfold uniqueIds at ok
  obtain ⟨_, loop, _⟩ := Profile.Checked.bind_ok.mp ok
  exact (loop_unique loop).1

structure IntegerShape (s : ContestShape) : Prop where
  text : s.textCiphertexts = 0
  columns : 0 < s.columns
  binary : s.bound = 1
  positive : 0 < s.votesAllowed
  votesFit : s.votesAllowed < 2^64
  unranked : s.ranked = false

theorem contest_shape {caps : Caps} {units candidates : Ids} {v : Value} {c : Contest}
    (ok : contest caps units candidates v = .ok c) :
    c.canonical.Nodup ∧ IntegerShape c.shape := by
  unfold contest at ok
  split at ok
  · iterate 4 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, dimensions, ok⟩ := Profile.Checked.bind_ok.mp ok
    iterate 5 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, unique, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    have dims := Profile.Checked.require_ok.mp dimensions
    simp only [Bool.and_eq_true, decide_eq_true_eq] at dims
    refine ⟨uniqueIds_nodup unique, rfl, List.length_pos_iff.mpr (by simpa using dims.1.2),
      rfl, ?_, UInt64.toNat_lt _, rfl⟩
    exact UInt64.le_iff_toNat_le.mp dims.2
  · cases ok

theorem contest_canonical {caps : Caps} {units candidates : Ids} {v : Value} {c : Contest}
    (ok : contest caps units candidates v = .ok c) :
    c.canonical.Nodup ∧ c.shape.bound = 1 :=
  ⟨(contest_shape ok).1, (contest_shape ok).2.binary⟩

private theorem style_forall {P : ContestShape → Prop} {caps : Caps} {units : Ids} {cs : List Contest}
    {lookup : Std.TreeMap String Contest} {v : Value} {s : Style}
    (ok : style caps units cs lookup v = .ok s)
    (holds : ∀ c ∈ cs, P c.shape) :
    ∀ shape ∈ s.ballot.contests, P shape := by
  unfold style at ok
  split at ok
  · iterate 8 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    split at ok
    · cases Profile.Checked.pure_ok.mp ok
      intro shape h
      obtain ⟨c, hc, rfl⟩ := List.mem_map.mp h
      exact holds c (List.mem_filter.mp hc).1
    · cases ok
  · cases ok

theorem style_binary {caps : Caps} {units : Ids} {cs : List Contest}
    {lookup : Std.TreeMap String Contest} {v : Value} {s : Style}
    (ok : style caps units cs lookup v = .ok s)
    (binary : ∀ c ∈ cs, c.shape.bound = 1) :
    ∀ shape ∈ s.ballot.contests, shape.bound = 1 :=
  style_forall (P := fun s => s.bound = 1) ok binary

private theorem parsed_member {α β : Type} {xs : List α} {ys : List β} {f : α → Check β}
    (ok : xs.mapM f = .ok ys) {y : β} (mem : y ∈ ys) : ∃ x, f x = .ok y := by
  obtain ⟨i, atY⟩ := List.mem_iff_getElem?.mp mem
  obtain ⟨size, atIndex⟩ := ContestProof.traversal ok
  obtain ⟨lt, _⟩ := List.getElem?_eq_some_iff.mp atY
  rw [size] at lt
  obtain ⟨_, same, done⟩ := atIndex (List.getElem?_eq_getElem lt)
  cases Option.some.inj (same.symm.trans atY)
  exact ⟨_, done⟩

theorem parse_shapes {caps : Caps} {mode : Mode} {value : Value} {e : Election}
    (ok : parse caps mode value = .ok e) :
    (∀ c ∈ e.contests, c.canonical.Nodup) ∧
      ∀ s ∈ e.styles, ∀ shape ∈ s.ballot.contests, IntegerShape shape := by
  unfold parse at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  conv at ok => lhs; whnf
  split at ok
  · iterate 6 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨⟨_, _, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨⟨_, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨⟨_, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨cs, contests, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨ss, styles, ok⟩ := Profile.Checked.bind_ok.mp ok
    iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    have valid : ∀ c ∈ cs, c.canonical.Nodup ∧ IntegerShape c.shape := by
      intro c hc
      obtain ⟨_, found⟩ := parsed_member contests hc
      exact contest_shape found
    refine ⟨fun c hc => (valid c hc).1, ?_⟩
    intro s hs
    obtain ⟨_, found⟩ := parsed_member styles hs
    exact style_forall (P := IntegerShape) found fun c hc => (valid c hc).2
  · cases ok

theorem parse_marks {caps : Caps} {mode : Mode} {value : Value} {e : Election}
    (ok : parse caps mode value = .ok e) :
    (∀ c ∈ e.contests, c.canonical.Nodup) ∧
      ∀ s ∈ e.styles, ∀ shape ∈ s.ballot.contests, shape.bound = 1 :=
  ⟨(parse_shapes ok).1, fun s hs shape h => ((parse_shapes ok).2 s hs shape h).binary⟩

end SafeVote.Format2.Definition

namespace SafeVote.Format2.DraftChoices
open Profile Cbor

private theorem sum_filter (canonical selected : List Token) :
    (columns canonical selected).sum =
      (canonical.filter fun id => decide (id ∈ selected)).length := by
  induction canonical with
  | nil => rfl
  | cons x xs ih =>
    by_cases h : x ∈ selected <;> simp [columns_eq] at ih <;>
      simp [columns_eq, h, ih, Nat.add_comm]

/-- Reordering the options cannot change the number of marks. A duplicate
    in either list would invalidate this count, so we use both proofs. -/
theorem columns_sum {canonical selected : List Token} (distinct : canonical.Nodup)
    (unique : selected.Nodup) (known : ∀ id ∈ selected, id ∈ canonical) :
    (columns canonical selected).sum = selected.length := by
  rw [sum_filter]
  apply List.Perm.length_eq
  apply (List.perm_ext_iff_of_nodup (distinct.filter _) unique).mpr
  intro id
  simp only [List.mem_filter, decide_eq_true_eq]
  exact ⟨And.right, fun h => ⟨known id h, h⟩⟩

variable {e : Definition.Election} {shapes : List ContestShape}
  {choices : List Selection} {rows : List (List Nat)}
  {i : Nat} {shape : ContestShape} {marks : List Nat}

theorem Aligned.length (ok : Aligned e shapes choices rows) :
    rows.length = shapes.length := by
  induction ok with
  | nil => rfl
  | cons _ _ _ _ _ _ _ ih => exact congrArg Nat.succ ih

theorem Aligned.row (ok : Aligned e shapes choices rows)
    (canonical : ∀ c ∈ e.contests, c.canonical.Nodup)
    (atShape : shapes[i]? = some shape) (atMarks : rows[i]? = some marks) :
    marks.length = shape.columns ∧ (∀ m ∈ marks, m ≤ 1) ∧
    ∃ selected, choices[i]? = some (shape.id, selected) ∧
      marks.sum = selected.length ∧ selected.length ≤ shape.votesAllowed := by
  induction ok generalizing i with
  | nil => simp at atShape
  | cons c declared width unique known allowed tail ih =>
    cases i with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at atShape atMarks
      subst shape
      subst marks
      refine ⟨by simpa [columns] using width, ?_, _, rfl,
        columns_sum (canonical c (List.mem_of_find?_eq_some declared)) unique known, allowed⟩
      intro m hm
      rw [columns_eq] at hm
      obtain ⟨_, _, rfl⟩ := List.mem_map.mp hm
      split <;> decide
    | succ j => exact ih (i := j) atShape atMarks

theorem Aligned.valid (ok : Aligned e shapes choices rows)
    (canonical : ∀ c ∈ e.contests, c.canonical.Nodup)
    (atShape : shapes[i]? = some shape) (atMarks : rows[i]? = some marks)
    (positive : 0 < shape.bound) :
    marks.length = shape.columns ∧ (∀ m ∈ marks, m ≤ shape.bound) ∧
      (shape.ranked = false → marks.sum ≤ shape.votesAllowed) := by
  obtain ⟨width, bits, _, _, count, limit⟩ := ok.row canonical atShape atMarks
  exact ⟨width, fun m hm => Nat.le_trans (bits m hm) positive, fun _ => count ▸ limit⟩

variable {pin code handle : Digest} {x : AdmissionWire.Input} {credential raw : Bytes}
    {v : AdmissionReport.Checked .test pin code x false}
    {a : AuthenticatedDraft.Authorized v handle credential}

/-- Each output row has one column per canonical option, with exactly the
    number of ones specified by the decoded choices at that index. -/
theorem Mapped.row (m : Mapped a raw)
    (atShape : a.snapshot.style.contests[i]? = some shape) (atMarks : m.marks[i]? = some marks) :
    marks.length = shape.columns ∧ (∀ n ∈ marks, n ≤ 1) ∧
    ∃ selected, m.input.choices[i]? = some (shape.id, selected) ∧
      marks.sum = selected.length ∧ selected.length ≤ shape.votesAllowed :=
  m.aligned.row (Definition.parse_marks v.timeline.view.current.checked.parsed).1 atShape atMarks

/-- Named rows resolved against the checked current definition meet the
    sealer's mark constraints before drawing randomness or sealing. -/
theorem Mapped.valid (m : Mapped a raw)
    (atShape : a.snapshot.style.contests[i]? = some shape) (atMarks : m.marks[i]? = some marks) :
    marks.length = shape.columns ∧ (∀ n ∈ marks, n ≤ shape.bound) ∧
      (shape.ranked = false → marks.sum ≤ shape.votesAllowed) := by
  obtain ⟨canonical, binary⟩ := Definition.parse_marks v.timeline.view.current.checked.parsed
  have bound := binary a.style a.listed shape (List.mem_of_getElem? atShape)
  exact m.aligned.valid canonical atShape atMarks (by rw [bound]; decide)

/-- The outer length check in DraftBallot.prepare and the two mark guards
    in ContestRandomness.prepare hold on every zipped input, including
    explicit undervotes. This does not assert the other preflight checks
    or success of nonce generation. -/
theorem Mapped.guards (m : Mapped a raw) :
    (m.marks.length == a.snapshot.style.contests.length) = true ∧
      ∀ shape marks, (shape, marks) ∈ a.snapshot.style.contests.zip m.marks →
        (marks.length == shape.columns && marks.all (· ≤ shape.bound)) = true ∧
        (shape.ranked || marks.sum ≤ shape.votesAllowed) = true := by
  refine ⟨beq_iff_eq.mpr m.aligned.length, ?_⟩
  intro shape marks present
  obtain ⟨j, atPair⟩ := List.mem_iff_getElem?.mp present
  obtain ⟨atShape, atMarks⟩ := List.getElem?_zip_eq_some.mp atPair
  obtain ⟨width, bounded, limit⟩ := m.valid atShape atMarks
  refine ⟨Bool.and_eq_true _ _ |>.mpr ⟨beq_iff_eq.mpr width, List.all_eq_true.mpr ?_⟩, ?_⟩
  · exact fun n hn => decide_eq_true (bounded n hn)
  · cases ranked : shape.ranked with
    | true => rfl
    | false => exact decide_eq_true (limit ranked)

end SafeVote.Format2.DraftChoices

namespace SafeVote.Format2.AuthenticatedDraft
open Profile

private theorem mem_le_total {xs : List Nat} {n : Nat} (h : n ∈ xs) : n ≤ xs.sum := by
  induction xs with
  | nil => cases h
  | cons x xs ih =>
    rw [List.sum_cons]
    rcases List.mem_cons.mp h with rfl | rest
    · exact Nat.le_add_right _ _
    · exact Nat.le_trans (ih rest) (Nat.le_add_left _ _)

/-- The checked current definition supplies the contest dimensions. The
    style-wide budget covers each of its members, including an undervote. -/
theorem Authorized.contestFits {pin code : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody : Bytes}
    (a : Authorized v handle credentialBody)
    (allowed : DraftBallot.allowed a.snapshot Audit.work = .ok ())
    {shape : ContestShape} (mem : shape ∈ a.snapshot.style.contests) :
    ContestRandomness.Fits shape Audit.work := by
  have shapeOK := (Definition.parse_shapes v.timeline.view.current.checked.parsed).2
    a.style a.listed shape mem
  unfold DraftBallot.allowed at allowed
  split at allowed
  · iterate 5 obtain ⟨_, _, allowed⟩ := Profile.Checked.bind_ok.mp allowed
    simp [require] at allowed
    exact ⟨shapeOK.text, shapeOK.columns, by rw [shapeOK.binary]; decide, shapeOK.positive,
      by simp [shapeOK.unranked],
      Nat.le_trans (mem_le_total (List.mem_map_of_mem (f := ContestShape.columns) mem)) allowed.2.1,
      shapeOK.votesFit,
      Nat.le_trans (mem_le_total (List.mem_map_of_mem (f := ContestRandomness.cost) mem)) allowed.2.2,
      by decide⟩
  · cases allowed

end SafeVote.Format2.AuthenticatedDraft

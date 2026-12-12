import SafeVote.Format2.MixInput

/-! # Source ballots for the initial shuffle matrices

The references and groups in these theorems are witnesses of the computation.
Prepared matrices retain only the data used to verify the signed mix. -/
namespace SafeVote.Format2.MixInput
open Profile Cbor
variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base}

private theorem mapM_at {α β : Type} {f : α → Check β} {xs : List α} {ys : List β}
    {R : α → β → Prop} (ok : xs.mapM f = .ok ys)
    (step : ∀ x ∈ xs, ∀ y, f x = .ok y → R x y) (i : Nat) :
    Option.Rel R xs[i]? ys[i]? := by
  induction xs generalizing ys i with
  | nil => cases ok; simp
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨y,first,rest⟩ := Checked.bind_ok.mp ok
    obtain ⟨tail,later,final⟩ := Checked.bind_ok.mp rest
    cases final
    cases i with
    | zero => exact Option.rel_some_some.mpr (step x (by simp) y first)
    | succ i => exact ih later (fun a ha b hb => step a (by simp [ha]) b hb) i

private theorem mapM_projects {α β γ : Type} {f : α → Check β} {xs : List α} {ys : List β}
    (left : α → γ) (right : β → γ) (ok : xs.mapM f = .ok ys)
    (step : ∀ x y, f x = .ok y → right y = left x) : ys.map right = xs.map left := by
  induction xs generalizing ys with
  | nil => cases ok; rfl
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨y,first,rest⟩ := Checked.bind_ok.mp ok
    obtain ⟨tail,later,final⟩ := Checked.bind_ok.mp rest
    cases final
    simp [step x y first, ih later]

/-- Per-plan guarantees keep the tracker, the source reference and the
    ciphertext matrix at the same row index. A successful row reads blocks
    in contest order through columns, whose present case is columns_signed. -/
structure UnitSource (v : Lifecycle.Checked d code base) (unit : MixUnits.Unit Canvass.Ballot)
    (p : Prepared) : Prop where
  id : p.id = unit.id
  contests : p.shapes.map ContestShape.id = unit.contests
  refs : (unit.ballots.map MixUnits.Ballot.ref).Sublist (ordered v)
  logOrder : (unit.ballots.map MixUnits.Ballot.ref).Pairwise (fun a b => a.position ≤ b.position)
  trackers : p.trackers.map Subtype.val = unit.ballots.map (fun b => b.ref.tracker)
  matrix : ∃ chosen : List (Selection v), p.contests = chosen.map Selection.contest ∧
    p.shapes = chosen.map Selection.shape ∧
    ∀ i : Nat, Option.Rel (fun b cells => row chosen unit.merged b = .ok cells)
      unit.ballots[i]? p.initial[i]?

/-- Mark ciphertexts precede the text ciphertexts from the same signed part.
    A merged unit pads every column of a missing contest with the identity. -/
def BlockSource (s : Selection v) (merged : Bool) (b : MixUnits.Ballot Canvass.Ballot)
    (block : Row) : Prop :=
  (b.contests.contains s.shape.id = true ∧
    ∃ c marks chunks, c.ballot = b.ref ∧ b.ref ∈ v.counted ∧ SumInput.SignedAt v s.shape.id c ∧
      SumAggregate.read s.shape c.part = .ok marks ∧ text s.contest c.part = .ok chunks ∧
      block = marks.map (fun cell => (point cell.a, point cell.b)) ++
        chunks.map (fun chunk => (chunk.alpha, chunk.beta)) ∧
      ∀ layout, s.contest.writeIns = some layout →
        WriteInChunks.bind s.shape layout (partDigest c.part) c.part = .ok chunks ∧
        chunks.map WriteInChunks.Chunk.owner =
          (List.range (layout.slots * layout.width)).map layout.owner) ∨
    (b.contests.contains s.shape.id = false ∧ merged = true ∧
      SumInput.participates v s.shape.id b.ref = false ∧
      block = List.replicate (s.shape.columns + s.shape.textCiphertexts) (point 1,point 1))

private theorem block_source {s : Selection v} {merged b block}
    (ok : columns s merged b = .ok block) : BlockSource s merged b block := by
  cases present : b.contests.contains s.shape.id with
  | true =>
    obtain ⟨c, marks, chunks, same, counted, signed, read, parsed, cells⟩ := columns_signed present ok
    refine .inl ⟨present, c, marks, chunks, same, counted, signed, read, parsed, cells, ?_⟩
    intro layout configured
    have bound : WriteInChunks.bind s.shape layout (partDigest c.part) c.part = .ok chunks := by
      simpa [text, configured, Selection.shape] using parsed
    exact ⟨bound, WriteInChunks.bind_owners bound⟩
  | false =>
    apply Or.inr
    refine ⟨present,?_⟩
    unfold columns at ok
    split at ok
    · obtain ⟨_,guard,done⟩ := Checked.bind_ok.mp ok
      have yes := Checked.require_ok.mp guard
      simp only [Bool.and_eq_true,Bool.not_eq_true'] at yes
      exact ⟨yes.1.1,yes.2,(Checked.pure_ok.mp done).symm⟩
    · obtain ⟨_,guard,_⟩ := Checked.bind_ok.mp ok
      have yes := Checked.require_ok.mp guard
      rw [present] at yes
      contradiction

/-- Every initial row consists exactly of the checked contest blocks at the
    same positions. Keep this relation at indices even if ciphertexts repeat. -/
theorem row_sources {chosen : List (Selection v)} {merged b cells}
    (ok : row chosen merged b = .ok cells) :
    ∃ blocks : List Row, cells = blocks.flatten ∧ ∀ i : Nat,
      Option.Rel (fun s block => BlockSource s merged b block) chosen[i]? blocks[i]? := by
  obtain ⟨blocks,checked,done⟩ := Checked.bind_ok.mp ok
  exact ⟨blocks,(Checked.pure_ok.mp done).symm,mapM_at checked (fun _ _ _ h => block_source h)⟩

private theorem lookup_id {ss : List (Selection v)} {id : Token} {s : Selection v}
    (h : lookup ss id = .ok s) : s.shape.id = id := by
  unfold lookup at h
  split at h
  next found =>
    cases h
    have matched := List.find?_some found
    exact beq_iff_eq.mp matched
  next => cases h

private theorem tracker_bytes {b : MixUnits.Ballot Canvass.Ballot} {t : Digest}
    (h : tracker b = .ok t) : t.val = b.ref.tracker := by
  unfold tracker at h
  split at h <;> cases h
  rfl

theorem prepare_source {selections : List (Selection v)} {u : MixUnits.Unit Canvass.Ballot}
    {p : Prepared} (orderedRefs : (u.ballots.map MixUnits.Ballot.ref).Sublist (ordered v))
    (ok : prepare selections u = .ok p) : UnitSource v u p := by
  unfold prepare at ok
  obtain ⟨chosen,selected,rest⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,_,rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨ts,tracked,rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨rs,read,done⟩ := Checked.bind_ok.mp rest
  cases done
  refine ⟨rfl,?_,orderedRefs,(ordered_counted v).2.sublist orderedRefs,?_,
    chosen,rfl,?_,mapM_at read (fun _ _ _ h => h)⟩
  · simpa [Prepared.shapes, Selection.shape, List.map_map, Function.comp_def] using
      mapM_projects id (fun (s : Selection v) => s.shape.id) selected (fun _ _ h => lookup_id h)
  · exact mapM_projects _ _ tracked (fun _ _ h => tracker_bytes h)
  · simp [Prepared.shapes, Selection.shape, List.map_map, Function.comp_def]

def groupIds (contests : List Definition.Contest) (g : Token) : List Token :=
  (members contests g).map (fun c => c.shape.id)

/-- Each counted ballot contributes once for this group exactly when the
    final roster style participates in at least one member contest. -/
def takesPart (v : Lifecycle.Checked d code base) (ids : List Token) (b : Canvass.Ballot) :=
  ids.any fun id => SumInput.participates v id b

private theorem eligible_refs (ids : List Token) (bs : List Canvass.Ballot) :
    ((eligible v ids bs).filter fun b => !b.contests.isEmpty).map MixUnits.Ballot.ref =
      bs.filter (takesPart v ids) := by
  induction bs with
  | nil => rfl
  | cons b bs ih =>
    change (List.filter _ (⟨b,ids.filter fun id => SumInput.participates v id b⟩ :: eligible v ids bs)).map _ =
      List.filter _ (b :: bs)
    simp only [List.filter_cons]
    cases h : takesPart v ids b <;> simp_all [takesPart]

structure GroupSource (v : Lifecycle.Checked d code base) (group : Token)
    (plans : List Prepared) : Prop where
  source : ∃ units : List (MixUnits.Unit Canvass.Ballot),
    MixUnits.derive code group (groupIds (openContests d) group) d.election.policy.minimumGroupSize
      (eligible v (groupIds (openContests d) group) (ordered v)) = .ok units ∧
    ((units.flatMap MixUnits.Unit.ballots).map MixUnits.Ballot.ref).Perm
      (v.counted.filter (takesPart v (groupIds (openContests d) group))) ∧
    ∀ i : Nat, Option.Rel (UnitSource v) units[i]? plans[i]?

theorem deriveGroup_source {group : Token} {plans : List Prepared}
    (ok : deriveGroup v (openContests d) (ordered v) group = .ok plans) : GroupSource v group plans := by
  unfold deriveGroup at ok
  obtain ⟨units,assigned,rest⟩ := Checked.bind_ok.mp ok
  obtain ⟨selections,_,made⟩ := Checked.bind_ok.mp rest
  refine ⟨units,assigned,?_,mapM_at made (fun u inside p built => prepare_source ?_ built)⟩
  · have perm := MixUnits.derive_refs_perm assigned
    have morph := (ordered_counted v).1.filter (takesPart v (groupIds (openContests d) group))
    apply perm.trans
    rw [eligible_refs]
    exact morph
  · simpa [eligible,List.map_map,Function.comp_def] using MixUnits.derive_refs_sublist assigned inside

/-- The actual returned list is partitioned in first-occurrence mix-group
    order. The witnesses also align simultaneous ends, including groups with
    no participants, and preserve multiplicity rather than set membership. -/
theorem derive_source {plans : List Prepared} (ok : derive v = .ok plans) :
    ∃ batches : List (List Prepared), plans = batches.flatten ∧
      ∀ i : Nat, Option.Rel (GroupSource v) (groups (openContests d))[i]? batches[i]? := by
  unfold derive at ok
  obtain ⟨batches,made,done⟩ := Checked.bind_ok.mp ok
  exact ⟨batches,(Checked.pure_ok.mp done).symm,mapM_at made (fun _ _ _ h => deriveGroup_source h)⟩

end SafeVote.Format2.MixInput

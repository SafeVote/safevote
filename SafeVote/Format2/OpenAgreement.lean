import SafeVote.Format2.OpenBeforeCompare

/-! The signed open count selects the contest separately in each authenticated
unit. Track the positions, widths and ballot bodies selected by the actual
reader before comparing with any homomorphic result. -/
namespace SafeVote.Format2.OpenAgreement
open Profile Cbor OpenTotals

private def select (target : Token) (u : OpenedUnit) (selected : Option Contribution)
    (field : (Token × OpenPlaintext.Contest) × Nat) : Option Contribution :=
  if field.1.1.val == target.val then
    some ⟨field.2, field.1.2.markColumns, field.1.2.text, u.bodies⟩
  else selected

/-- Select the declared contest position and its signed plaintext bodies in
one unit. The checked reader rejects any duplicate contest identifier. -/
def selected (target : Token) (u : OpenedUnit) : Option Contribution :=
  (u.ids.zip u.layout).zipIdx.foldl (select target u) none

/-- The stored index addresses the same contest in both authenticated lists. -/
theorem selected_at {target : Token} {u : OpenedUnit} {x : Contribution}
    (ok : selected target u = some x) :
    ∃ c, u.ids[x.index]? = some target ∧ u.layout[x.index]? = some c ∧
      x.width = c.markColumns ∧ x.text = c.text ∧ x.chunks = u.bodies := by
  let valid (pick : Option Contribution) := ∀ y, pick = some y →
    ∃ c, u.ids[y.index]? = some target ∧ u.layout[y.index]? = some c ∧
      y.width = c.markColumns ∧ y.text = c.text ∧ y.chunks = u.bodies
  have finished : valid (selected target u) := by
    apply List.foldlRecOn (motive := valid) _ (select target u) (by intro y h; cases h)
    rintro previous prior ⟨⟨id,c⟩,i⟩ member
    obtain ⟨atId,atContest⟩ := List.getElem?_zip_eq_some.mp (List.mk_mem_zipIdx_iff_getElem?.mp member)
    by_cases name : id.val = target.val
    · cases Subtype.ext name
      intro y picked
      simp [select] at picked
      cases picked
      exact ⟨c,atId,atContest,rfl,rfl,rfl⟩
    · simpa [select,name] using prior
  exact finished x ok

/-- Discard units without this contest and retain the order of the others. -/
def contributions {a code root keys} (target : Token) (us : List (UnitEvidence a code root keys)) :=
  us.filterMap (fun u => selected target u.opened)

/-- Project a completed checked traversal onto one pure accumulator. -/
private theorem projected {α σ β : Type} {visit : α → σ → Check (ForInStep σ)}
    (get : σ → β) (step : β → α → β)
    (one : ∀ x s r, visit x s = .ok r → ∃ next, r = .yield next ∧ get next = step (get s) x)
    (xs : List α) (s finish : σ) (ok : forIn xs s visit = .ok finish) :
    get finish = xs.foldl step (get s) := by
  induction xs generalizing s with
  | nil => rw [List.forIn_nil, Checked.pure_ok] at ok; cases ok; rfl
  | cons x xs ih =>
    rw [List.forIn_cons, Checked.bind_ok] at ok
    obtain ⟨r, first, rest⟩ := ok
    obtain ⟨next, rfl, value⟩ := one x s r first
    simpa only [List.foldl_cons, ← value] using ih next rest

private def prepend (list : List Contribution) (c : Option Contribution) :=
  match c with
  | some value => value :: list
  | none => list

private theorem ordered {α : Type} (f : α → Option Contribution)
    (xs : List α) (acc : List Contribution) :
    (xs.foldl (fun items x => prepend items (f x)) acc).reverse = acc.reverse ++ xs.filterMap f := by
  induction xs generalizing acc with
  | nil => simp
  | cons x xs ih =>
    simp only [List.foldl_cons, ih, List.filterMap_cons]
    cases f x <;> simp [prepend, List.append_assoc]

/-- The exact contributions passed to recomputation by the signed count reader.
Both full-body and ranged-opening evidence use this same selection. -/
theorem count_recompute {a code root keys target width}
    {units : List (UnitEvidence a code root keys)} {t : Totals}
    (ok : count target width units = .ok t) :
    recompute width (contributions target units) = .ok t := by
  unfold count at ok
  obtain ⟨stop, loop, total⟩ := Checked.bind_ok.mp ok
  have accum := projected Prod.snd
    (fun list (u : UnitEvidence a code root keys) => prepend list (selected target u.opened))
    (xs := units) (s := (_, [])) (finish := stop) (ok := loop)
  have value := accum (by
    intro u s r checked
    obtain ⟨⟨id,pick⟩, looked, afterPick⟩ := Checked.bind_ok.mp checked
    obtain ⟨_, _, afterGuard⟩ := Checked.bind_ok.mp afterPick
    have choose : pick = selected target u.opened := by
      obtain ⟨_, _, afterLength⟩ := Checked.bind_ok.mp looked
      obtain ⟨endState, scan, returned⟩ := Checked.bind_ok.mp afterLength
      have answer := Checked.pure_ok.mp returned
      cases answer
      apply projected Prod.snd (select target u.opened) _ _ _ _ scan
      intro field state result took
      obtain ⟨_,_,finish⟩ := Checked.bind_ok.mp took
      split at finish <;> rename_i branch
      all_goals
        cases Checked.pure_ok.mp finish
        exact ⟨_,rfl, by simp [select,branch]⟩
    rw [← choose]
    cases pick <;> cases Checked.pure_ok.mp afterGuard <;> exact ⟨_,rfl,rfl⟩)
  have correct := congrArg List.reverse value
  rw [ordered, List.reverse_nil, List.nil_append] at correct
  change recompute width stop.2.reverse = .ok t at total
  rwa [correct] at total

/-- Every contribution passed the width check, including ones without ballots. -/
theorem count_width {a code root keys target width}
    {units : List (UnitEvidence a code root keys)} {t : Totals}
    (ok : count target width units = .ok t) {x : Contribution}
    (mem : x ∈ contributions target units) : x.width = width := by
  have checked := count_recompute ok
  unfold recompute at checked
  iterate 2 obtain ⟨_, _, checked⟩ := Checked.bind_ok.mp checked
  obtain ⟨_, loop, _⟩ := Checked.bind_ok.mp checked
  apply Checked.forIn_ok (inv := fun rest _ => x.width = width ∨ x ∈ rest)
    (post := fun _ => x.width = width) _ _ _ _ _ (.inr mem) loop
  · intro u rest state r prior worked
    obtain ⟨_, hw, after⟩ := Checked.bind_ok.mp worked
    have hu : u.width = width := eq_of_beq (Checked.require_ok.mp hw)
    have next : x.width = width ∨ x ∈ rest := by
      rcases prior with done | here
      · exact .inl done
      · rcases List.mem_cons.mp here with rfl | tail
        · exact .inl hu
        · exact .inr tail
    split at after
    · obtain ⟨_, _, after⟩ := Checked.bind_ok.mp after
      obtain ⟨_, _, yielded⟩ := Checked.bind_ok.mp after
      cases Checked.pure_ok.mp yielded
      exact next
    · obtain ⟨_, _, yielded⟩ := Checked.bind_ok.mp after
      cases Checked.pure_ok.mp yielded
      exact next
  · intro _ prior
    simpa using prior

/-- Counted marks of the participating units through the actual recount. -/
theorem count_columns {a code root keys target width}
    {units : List (UnitEvidence a code root keys)} {t : Totals}
    (ok : count target width units = .ok t) :
    t.columns.length = width ∧ ∀ j < width,
      t.columns[j]?.getD 0 = columnSum (contributions target units) j :=
  recompute_columns (count_recompute ok)

private theorem map_sum_le {α : Type} (xs : List α) (f : α → Nat) (bound : Nat)
    (upper : ∀ x ∈ xs, f x ≤ bound) : (xs.map f).sum ≤ xs.length * bound := by
  induction xs with
  | nil => simp
  | cons x xs ih =>
    have first := upper x (by simp)
    have last := ih (fun y hy => upper y (List.mem_cons_of_mem _ hy))
    simpa only [List.map_cons, List.sum_cons, List.length_cons, Nat.succ_mul, Nat.add_comm] using
      Nat.add_le_add first last

/-- A signed row has at most 2^26 groups and a UInt64 total in each.
Consequently the *sum* across groups is strictly below the integer suite's
order, even at the maximum wire widths. -/
theorem group_sum_lt_order (body : CountRow.Body) (j : Nat) :
    (body.groups.map (fun g => g.totals[j]?.getD 0)).sum < q := by
  have bound := map_sum_le body.groups (fun g => g.totals[j]?.getD 0) (2^64) (by
    intro g hg
    obtain ⟨raw, _, rfl⟩ := List.mem_map.mp hg
    simp only [CountRow.RawGroup.view, List.getElem?_map]
    cases raw.totals.val[j]? with
    | none => simp
    | some n => exact Nat.le_of_lt n.toNat_lt)
  have count : body.groups.length ≤ CountRow.maxBytes := by
    simpa [CountRow.Body.groups] using body.rows.property.2
  exact Nat.lt_of_le_of_lt (Nat.le_trans bound (Nat.mul_le_mul_right _ count))
    (by rw [q_value]; decide)

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base} {state row}

/-- Both sides are independently bounded before comparison. Their group
encodings agree exactly when the numerical columns agree. -/
theorem accepted_iff_powers (verified : Tally.Verified v state row)
    {body : CountPath.OpenBody} {units : List (UnitEvidence d.election.authorities code
      v.canvass.body.root v.admitted.result.keys)}
    (opened : Recounted body verified.grouped.contest.shape.id verified.grouped.contest.shape.columns units) :
    (∃ checked, OpenCrossCheck.verify opened.totals.columns
      (Tally.result verified.signed.body verified.unknown) = .ok checked) ↔
    ∀ j < verified.grouped.contest.shape.columns,
      power g (columnSum (contributions verified.grouped.contest.shape.id units) j) =
        power g ((verified.signed.body.groups.map (fun group => group.totals[j]?.getD 0)).sum) := by
  have computed := count_recompute opened.counted
  rw [OpenBeforeCompare.accepted_iff_marks verified computed]
  constructor
  · intro equal j hj; rw [equal j hj]
  · intro equal j hj
    obtain ⟨length, marks⟩ := recompute_columns computed
    have present : j < body.totals.val.length := by
      rw [← length, ← opened.columns, List.length_map] at hj
      exact hj
    have bounded := marks j hj
    rw [← opened.columns, List.getElem?_map, List.getElem?_eq_getElem present] at bounded
    exact g_log _ _ (bounded ▸ Nat.lt_trans body.totals.val[j].toNat_lt
      (show 2^64 < q by rw [q_value]; decide)) (group_sum_lt_order _ j) (equal j hj)

/-- Divide the aggregate ciphertext's second coordinate by the threshold
mask reconstructed from the group's actual signed factors. Neither the
claimed group totals nor the open count enter this expression. -/
def unmasked (j : Nat) (group : CountRow.Group) (columns : List Cipher) : Nat :=
  match columns[j]? with
  | none => 1
  | some ct =>
    let factors := (SumShares.factors group.shares).filterMap (·[j]?)
    let mask := int4096.recombine (int4096.weights (SumShares.indices group.shares)) factors
    mul (power mask (q-1)) ct.b

private theorem unmasked_eq {params shape i group columns}
    (valid : Tally.Opened params shape i group columns) {j : Nat} (pos : j < shape.columns) :
    unmasked j group columns = power g (group.totals[j]?.getD 0) := by
  have hct : j < columns.length := valid.group.2.2 ▸ pos
  have hm : j < group.totals.length := valid.width ▸ pos
  obtain ⟨ds, factors, _, equation⟩ := valid.column
    (List.getElem?_eq_getElem hct) (List.getElem?_eq_getElem hm)
  have all : (SumShares.factors group.shares).filterMap (·[j]?) = ds := by
    simpa [List.filterMap_map,Function.comp_def] using congrArg (List.filterMap id) factors
  have good : ∀ d ∈ ds, member d = true := by
    intro d hd
    rw [← all] at hd
    obtain ⟨fs, hfs, getD⟩ := List.mem_filterMap.mp hd
    obtain ⟨share,hs,rfl⟩ := List.mem_map.mp hfs
    obtain ⟨f,hf,rfl⟩ := List.mem_map.mp (List.mem_of_getElem? getD)
    have validFactor := valid.elements share hs f hf
    exact (Bool.and_eq_true_iff.mp validFactor).2
  have memberMask := int4096_laws.member_recombine (int4096.weights (SumShares.indices group.shares)) good
  simp only [unmasked, List.getElem?_eq_getElem hct, List.getElem?_eq_getElem hm, Option.getD_some, all]
  rw [← equation, ← mul_assoc, power_succ, Nat.sub_add_cancel q_pos,
    (member_iff.mp memberMask).2.2, one_mul (power_lt ..)]

/-- Product of unmasked ciphertext columns for the whole contest, in the
authenticated group order. -/
def publicProduct (j : Nat) (groups : List CountRow.Group) (columns : List (List Cipher)) : Nat :=
  (groups.zipWith (unmasked j) columns).foldr mul 1

private theorem product_eq {params shape i groups columns} (valid : Tally.Groups params shape i groups columns)
    {j : Nat} (hj : j < shape.columns) :
    publicProduct j groups columns = power g ((groups.map (fun gr => gr.totals[j]?.getD 0)).sum) := by
  induction valid with
  | nil => simp [publicProduct,power_zero]
  | cons valid tail ih =>
    obtain ⟨opened⟩ := valid
    simp only [publicProduct,List.zipWith_cons_cons,List.foldr_cons,List.map_cons,List.sum_cons] at ih ⊢
    rw [ih, unmasked_eq opened hj, power_add]

/-- The outstanding cryptographic equality can now be stated without any
claimed sum totals on its right-hand side. Every mask and ciphertext comes
from the verified homomorphic record. No hypothesis asserts equality of
the two paths, assigns plaintext openings or trusts guardians. -/
theorem accepted_iff_public_products (verified : Tally.Verified v state row)
    {body : CountPath.OpenBody} {units : List (UnitEvidence d.election.authorities code
      v.canvass.body.root v.admitted.result.keys)}
    (opened : Recounted body verified.grouped.contest.shape.id verified.grouped.contest.shape.columns units) :
    (∃ checked, OpenCrossCheck.verify opened.totals.columns
      (Tally.result verified.signed.body verified.unknown) = .ok checked) ↔
    ∀ j < verified.grouped.contest.shape.columns,
      power g (columnSum (contributions verified.grouped.contest.shape.id units) j) =
        publicProduct j verified.signed.body.groups verified.grouped.outputs := by
  rw [accepted_iff_powers verified opened]
  exact forall_congr' (fun j => forall_congr' (fun hj => by rw [product_eq verified.combined hj]))

end SafeVote.Format2.OpenAgreement

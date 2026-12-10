import SafeVote.Reconcile
import SafeVote.Profile.Columns

/-! Private synthetic relation for one style and district. The independent
    snapshot must already authenticate the policy, submissions, ciphertexts
    and reviews. It is never serialized or passed to the public recount. -/
namespace SafeVote.Reconcile.Selection
open SafeVote.Profile

structure Submission where
  row : Return
  vector : List Cipher
  deriving DecidableEq

structure Snapshot where
  definition : String
  district : String
  style : String
  width : Nat
  plan : Plan
  submissions : List Submission
  reviews : List Review
  deriving DecidableEq

def wellFormed (s : Snapshot) (v : Submission) : Prop :=
  v.row.district = s.district ∧ v.row.style = s.style ∧
  v.vector.length = s.width ∧ v.vector.all Cipher.valid = true

instance (s : Snapshot) (v : Submission) : Decidable (wellFormed s v) := by
  unfold wellFormed
  infer_instance

/-- Filter whole submissions, so that even identical plaintext votes keep
    their own admission and vector. Preserve the original inventory order. -/
def winners (s : Snapshot) (b : Batch) : List Submission :=
  s.submissions.filter fun v => approved b.reviews v.row &&
    highest b.plan (contenders b) v.row

structure Claim where
  inventory : Snapshot
  ids : List String
  aggregate : List Cipher

/-- Everything here, including the winning identifiers, stays private. -/
structure Verified (s : Snapshot) (c : Claim) where
  frozen : c.inventory = s
  nonempty : 0 < s.width
  shape : ∀ v ∈ s.submissions, wellFormed s v
  batch : Batch
  checked : check s.plan (s.submissions.map Submission.row) s.reviews = .ok batch
  plan : batch.plan = s.plan
  rows : batch.rows = s.submissions.map Submission.row
  reviews : batch.reviews = s.reviews
  selected : c.ids = (winners s batch).map (fun v => v.row.id)
  combined : c.aggregate = Profile.Columns.combine s.width ((winners s batch).map Submission.vector)

def verify (s : Snapshot) (c : Claim) : Check (Verified s c) := do
  if frozen : c.inventory = s then
    if !validId s.definition || !validId s.district || !validId s.style then
      throw "invalid-context"
    if width : 0 < s.width then
      -- Even with no submissions, avoid allocating a claimed width
      -- that the caller has not supplied in full.
      if c.aggregate.length != s.width then throw "wrong-aggregate"
      if shape : ∀ v ∈ s.submissions, wellFormed s v then
        match checked : check s.plan (s.submissions.map Submission.row) s.reviews with
        | .error e => throw e
        | .ok b =>
          have inputs := check_inputs checked
          let picked := winners s b
          if ids : c.ids = picked.map (fun v => v.row.id) then
            if product : c.aggregate = Profile.Columns.combine s.width (picked.map Submission.vector) then
              return ⟨frozen, width, shape, b, checked, inputs.1, inputs.2.1, inputs.2.2, ids, product⟩
            else throw "wrong-aggregate"
          else throw "wrong-selection"
      else throw "invalid-vector"
    else throw "invalid-width"
  else throw "different-inventory"

variable {s : Snapshot} {c : Claim}

theorem Verified.exact (h : Verified s c) :
    (winners s h.batch).map Submission.row = effective h.batch := by
  unfold effective
  conv => rhs; arg 2; unfold contenders; rw [h.rows]
  rw [List.filter_filter, List.filter_map]
  simp only [winners, Function.comp_def, Bool.and_comm]

theorem Verified.ids (h : Verified s c) :
    c.ids = (effective h.batch).map Return.id := by
  rw [h.selected, ← h.exact, List.map_map]
  rfl

theorem Verified.unique (h : Verified s c) :
    ((winners s h.batch).map (fun v => v.row.person)).Nodup := by
  simpa only [← h.exact, List.map_map, Function.comp_def] using one_per_person h.batch

theorem Verified.represented (h : Verified s c) (person : String) :
    person ∈ (winners s h.batch).map (fun v => v.row.person) ↔
      person ∈ (contenders h.batch).map Return.person := by
  simpa only [← h.exact, List.map_map, Function.comp_def] using represented_people h.batch person

theorem Verified.contributes (h : Verified s c) (v : Submission) (hv : v ∈ s.submissions) :
    v ∈ winners s h.batch ↔ disposition h.batch v.row = .effective := by
  have mem : v.row ∈ h.batch.rows := by rw [h.rows]; exact List.mem_map_of_mem hv
  rw [disposition_correct _ _ mem]
  simp only [winners, List.mem_filter, hv, Bool.and_eq_true, effective, contenders, mem, true_and]

theorem Verified.authorized (h : Verified s c) (v : Submission) (hv : v ∈ winners s h.batch) :
    Entitled s.plan v.row ∧ Authorized s.plan v.row ∧ approved s.reviews v.row = true := by
  rw [← h.plan, ← h.reviews]
  exact effective_authorized _ _ (h.exact ▸ List.mem_map_of_mem hv)

theorem Verified.widths (h : Verified s c) :
    ∀ v ∈ (winners s h.batch).map Submission.vector, v.length = s.width := by
  intro v hv
  obtain ⟨x, hx, rfl⟩ := List.mem_map.mp hv
  exact (h.shape x (List.mem_filter.mp hx).1).2.2.1

theorem Verified.length (h : Verified s c) : c.aggregate.length = s.width := by
  rw [h.combined]
  exact Profile.Columns.combine_length h.widths

theorem Verified.column (h : Verified s c) {j : Nat} (hj : j < s.width) :
    c.aggregate[j]? = some (Profile.Columns.product ((winners s h.batch).map Submission.vector |>.filterMap (·[j]?))) := by
  rw [h.combined]
  exact Profile.Columns.combine_column hj h.widths

end SafeVote.Reconcile.Selection

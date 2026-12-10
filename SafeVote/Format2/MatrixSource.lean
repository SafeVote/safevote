import SafeVote.Format2.CountedSource

/-! # From a reported group's encrypted matrix to its signed sources

The matrix indices refer to the ordered contributions selected for this
group, even when distinct participants supplied identical encrypted rows.
These positions are separate from the log and ballot indices in SignedAt. -/

namespace SafeVote.Format2.Tally
open Profile SumInput

/-- Success preserves every slot, including the simultaneous end of both lists. -/
private theorem mapM_at {α β : Type} {f : α → Check β} {xs : List α} {ys : List β}
    (ok : xs.mapM f = .ok ys) (i : Nat) :
    Option.Rel (fun a b => f a = .ok b) xs[i]? ys[i]? := by
  induction xs generalizing ys i with
  | nil => cases ok; simp
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨y, first, rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨tail, later, final⟩ := Profile.Checked.bind_ok.mp rest
    cases final
    cases i with
    | zero => exact Option.rel_some_some.mpr first
    | succ i => exact ih later i

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {x : TallyLog.Input} {t : Checked v x}
  {ri gi : Nat} {out : Result} {reported : SumGroups.Group × List Nat}
  {i : Nat} {row : List Cipher} {c : Contribution}

/-- A ciphertext row and its contribution occupy the same group-relative
    slot. The reader operates on the exact part bytes of that contribution. -/
theorem GroupEvidence.matrix_at (e : GroupEvidence t ri gi out reported) (i : Nat) :
    Option.Rel (fun c row => SumAggregate.read e.verified.grouped.contest.shape c.part = .ok row)
      (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[i]?
      e.matrix[i]? := by
  have h := mapM_at e.decoded i
  rw [parts, List.getElem?_map] at h
  generalize (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[i]? = a
    at h ⊢
  generalize e.matrix[i]? = slot at h ⊢
  cases a <;> cases slot <;> simp_all

theorem GroupEvidence.row_iff (e : GroupEvidence t ri gi out reported) :
    e.matrix[i]? = some row ↔ ∃ c,
      (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[i]? = some c ∧
      SumAggregate.read e.verified.grouped.contest.shape c.part = .ok row := by
  have atSlot := e.matrix_at i
  constructor
  · intro found
    rw [found] at atSlot
    generalize (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[i]? = slot
      at atSlot ⊢
    cases atSlot with
    | some ok => exact ⟨_, rfl, ok⟩
  · rintro ⟨c, found, read⟩
    rw [found] at atSlot
    generalize e.matrix[i]? = slot at atSlot ⊢
    cases atSlot with
    | some ok => rw [Except.ok.inj (ok.symm.trans read)]

theorem GroupEvidence.input_row (e : GroupEvidence t ri gi out reported)
    (found : (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[i]? =
      some c) :
    ∃ row, e.matrix[i]? = some row ∧
      SumAggregate.read e.verified.grouped.contest.shape c.part = .ok row := by
  have atSlot := e.matrix_at i
  rw [found] at atSlot
  generalize e.matrix[i]? = slot at atSlot ⊢
  cases atSlot with
  | some ok => exact ⟨_, rfl, ok⟩

theorem GroupEvidence.mem_matrix_iff (e : GroupEvidence t ri gi out reported) :
    row ∈ e.matrix ↔
      ∃ c ∈ e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell),
        SumAggregate.read e.verified.grouped.contest.shape c.part = .ok row := by
  constructor
  · intro mem
    obtain ⟨i, found⟩ := List.mem_iff_getElem?.mp mem
    obtain ⟨c, slot, read⟩ := e.row_iff.mp found
    exact ⟨c, List.mem_of_getElem? slot, read⟩
  · rintro ⟨c, mem, read⟩
    obtain ⟨i, slot⟩ := List.mem_iff_getElem?.mp mem
    exact List.mem_of_getElem? (e.row_iff.mpr ⟨c, slot, read⟩)

/-- Each row occurrence has a signed source, with the same entry at
    its original log position in the final witnessed tally. -/
theorem GroupEvidence.signed_row (e : GroupEvidence t ri gi out reported)
    (found : e.matrix[i]? = some row) :
    ∃ c, (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[i]? =
        some c ∧
      SumAggregate.read e.verified.grouped.contest.shape c.part = .ok row ∧
      SignedAt v out.contest c ∧
      (x.entries base)[c.ballot.position]? =
        (base.snapshot.rows.map RollPrefix.Row.raw)[c.ballot.position]? ∧
      c.ballot ∈ v.counted := by
  obtain ⟨c, slot, read⟩ := e.row_iff.mp found
  exact ⟨c, slot, read, e.signed_input (List.mem_of_getElem? slot)⟩

/-- Also preserve the inner column index. The signed bytes encode this
    contest and the reader obtained this ciphertext from that exact slot. -/
theorem GroupEvidence.signed_ciphertext (e : GroupEvidence t ri gi out reported)
    {j : Nat} {ct : Cipher} (atRow : e.matrix[i]? = some row) (atColumn : row[j]? = some ct) :
    ∃ c, (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[i]? =
        some c ∧
      SignedAt v out.contest c ∧ c.ballot ∈ v.counted ∧
      ∃ columns proofs limit text encoded,
        c.part = Cbor.encode (.array [.text out.contest.val, .array columns,
          .array proofs, limit, text]) ∧
        columns[j]? = some encoded ∧ ContestProof.readColumn encoded = .ok ct := by
  obtain ⟨c, slot, read, signed, _, counted⟩ := e.signed_row atRow
  obtain ⟨_, columns, proofs, limit, text, bytes, mapped⟩ := SumAggregate.read_ok read
  rw [e.authenticated.2.2.2.1] at bytes
  refine ⟨c, slot, signed, counted, columns, proofs, limit, text, ?_⟩
  have h := mapM_at mapped j
  rw [atColumn] at h
  generalize columns[j]? = item at h ⊢
  cases h with
  | some ok => exact ⟨_, bytes, rfl, ok⟩

end SafeVote.Format2.Tally

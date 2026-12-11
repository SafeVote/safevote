import SafeVote.Format2.RollPrefix

/-! # Attach replacement evidence by zero-based log position

The entries and both payloads remain opaque here. RollPrefix.project checks
which entries require evidence and refuses evidence on any other type. -/

namespace SafeVote.Format2.Attachments
open Profile RollPrefix

abbrev Change := Nat × Bytes × Bytes

/-- Recover just the occupied positions, in order, counting every row. -/
def extract (rows : List Row) (start : Nat := 0) : List Change :=
  (rows.zipIdx start).filterMap fun (row, i) =>
    row.replacement.map fun payload => (i, payload)

private def put (i : Nat) (payload : Option (Bytes × Bytes)) (rest : List Change) :
    List Change :=
  match payload with
  | none => rest
  | some p => (i, p) :: rest

/-- Consume exactly the change at the current position, if any. A position
    already passed indicates a duplicate or an out-of-order attachment. -/
private def takeAt (i : Nat) (changes : List Change) :
    Option { r : Option (Bytes × Bytes) × List Change // put i r.1 r.2 = changes } :=
  match changes with
  | [] => some ⟨(none, []), rfl⟩
  | (j, p) :: rest =>
    if j < i then none
    else if eq : j = i then some ⟨(some p, rest), by rw [eq]; rfl⟩
    else some ⟨(none, (j, p) :: rest), rfl⟩

private def scan (i : Nat) (acc : List Row) (entries : List Bytes) (changes : List Change) :
    Check (List Row) :=
  match entries with
  | [] => if changes.isEmpty then .ok acc.reverse else .error "encoding.shape"
  | raw :: tail =>
    match takeAt i changes with
    | none => .error "encoding.shape"
    | some next => scan (i + 1) (⟨raw, next.val.1⟩ :: acc) tail next.val.2

/-- Merge a strictly increasing, in-range list with the log in one linear
    scan. No per-entry search, indexing by untrusted offsets or sorting. -/
def attach (entries : List Bytes) (changes : List Change) : Check (List Row) :=
  scan 0 [] entries changes

private theorem scan_ok {i : Nat} {acc rows : List Row} {entries : List Bytes}
    {changes : List Change} (ok : scan i acc entries changes = .ok rows) :
    ∃ suffix, rows = acc.reverse ++ suffix ∧ suffix.map Row.raw = entries ∧
      extract suffix i = changes := by
  induction entries generalizing i acc changes with
  | nil =>
    cases changes with
    | nil =>
      simp [scan] at ok
      exact ⟨[], by simp [ok], rfl, rfl⟩
    | cons => simp [scan] at ok
  | cons raw tail ih =>
    rw [scan] at ok
    cases step : takeAt i changes with
    | none => simp [step] at ok
    | some next =>
      rw [step] at ok
      obtain ⟨suffix, full, raws, attached⟩ := ih ok
      refine ⟨⟨raw, next.val.1⟩ :: suffix, by simpa using full, by simp [raws], ?_⟩
      refine Eq.trans ?_ next.property
      rw [← attached]
      cases next.val.1 <;> simp [extract, put]

/-- Reading the result back recovers both complete inputs exactly, including
    empty byte strings and repeated raw entries at different positions. -/
theorem attach_ok {entries : List Bytes} {changes : List Change} {rows : List Row}
    (ok : attach entries changes = .ok rows) :
    rows.map Row.raw = entries ∧ extract rows = changes := by
  obtain ⟨suffix, eq, raw, payloads⟩ := scan_ok ok
  simp only [List.reverse_nil, List.nil_append] at eq
  exact eq.symm ▸ And.intro raw payloads

theorem extract_length (rows : List Row) : (extract rows).length ≤ rows.length := by
  unfold extract
  exact Nat.le_trans (List.length_filterMap_le _ _) (by simp)

private theorem extract_cons (a : Row) (rows : List Row) (i : Nat) :
    extract (a :: rows) i = put i a.replacement (extract rows (i + 1)) := by
  cases h : a.replacement <;> simp [extract, put, h]

theorem extract_position {rows : List Row} {i : Nat} {c : Change} (h : c ∈ extract rows i) :
    i ≤ c.1 ∧ c.1 < i + rows.length := by
  induction rows generalizing i with
  | nil => simp [extract] at h
  | cons a rows ih =>
    rw [extract_cons] at h
    simp only [List.length_cons]
    cases e : a.replacement with
    | none =>
      rw [e] at h
      have := ih (i := i + 1) h
      omega
    | some p =>
      rw [e, put, List.mem_cons] at h
      rcases h with rfl | h
      · simp
      · have := ih h
        omega

private theorem scan_extract (rows : List Row) (i : Nat) (acc : List Row) :
    scan i acc (rows.map Row.raw) (extract rows i) = .ok (acc.reverse ++ rows) := by
  induction rows generalizing i acc with
  | nil => simp [scan, extract]
  | cons a rows ih =>
    have next (payload : Option (Bytes × Bytes)) (cs : List Change)
        (later : ∀ c ∈ cs, i < c.1) :
        takeAt i (put i payload cs) = some ⟨(payload, cs), rfl⟩ := by
      cases payload with
      | some p => simp [put, takeAt]
      | none =>
        cases cs with
        | nil => rfl
        | cons c cs =>
          have lt := later c (by simp)
          simp [put, takeAt, show ¬c.1 < i by omega, show c.1 ≠ i by omega]
    rw [List.map_cons, scan, extract_cons, next _ _ (fun _ h => (extract_position h).1)]
    simpa using ih (i + 1) (a :: acc)

/-- Extracting the indexed bodies and merging them with the original raw log
    recovers every row, including rows with no attachment. -/
theorem attach_extract (rows : List Row) :
    attach (rows.map Row.raw) (extract rows) = .ok rows := by
  simpa [attach] using scan_extract rows 0 []

end SafeVote.Format2.Attachments

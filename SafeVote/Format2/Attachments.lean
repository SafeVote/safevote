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

end SafeVote.Format2.Attachments

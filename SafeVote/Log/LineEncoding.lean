import SafeVote.Log.Text

/-! Exact spelling of the byte fields separated by the log text reader. -/
namespace SafeVote.Log
open Profile (Bytes)

/-- Contents of a row followed by its separator. -/
def terminated (s : UInt8) (row : Bytes) : List UInt8 := row.data.toList ++ [s]

private def step (s : UInt8) (st : List Bytes × Bytes) (b : UInt8) : List Bytes × Bytes :=
  if b == s then (st.2 :: st.1, .empty) else (st.1, st.2.push b)

private def spelling (s : UInt8) (st : List Bytes × Bytes) : List UInt8 :=
  st.1.reverse.flatMap (terminated s) ++ st.2.data.toList

private theorem spelled (s : UInt8) (st : List Bytes × Bytes) (xs : List UInt8) :
    spelling s (xs.foldl (step s) st) = spelling s st ++ xs := by
  induction xs generalizing st with
  | nil => simp
  | cons x xs ih =>
    rw [List.foldl_cons, ih]
    by_cases eq : x = s
    · simp [step, eq, spelling, terminated, List.flatMap_append, List.append_assoc]
    · simp [step, eq, spelling, ByteArray.data_push, List.append_assoc]

private theorem interspersed (s : UInt8) (parts : List Bytes) (last : Bytes) :
    (((parts ++ [last]).map (·.data.toList)).intersperse [s]).flatten =
      parts.flatMap (terminated s) ++ last.data.toList := by
  induction parts with
  | nil => simp
  | cons p ps ih =>
    generalize q : ps ++ [last] = xs
    cases xs with
    | nil => simp at q
    | cons x xs =>
      rw [List.cons_append, q, List.map_cons, List.map_cons, List.intersperse_cons_cons,
        List.flatten_cons, List.flatten_cons]
      rw [q,List.map_cons] at ih
      rw [ih]; simp [terminated, List.append_assoc]

theorem splitBytes_reassemble (b : Bytes) (s : UInt8) :
    (((splitBytes b s).map (·.data.toList)).intersperse [s]).flatten = b.data.toList := by
  let st := b.data.toList.foldl (step s) ([],.empty)
  have eq : splitBytes b s = st.1.reverse ++ [st.2] := by
    dsimp [st]
    rw [Array.foldl_toList]
    exact List.reverse_cons
  rw [eq,interspersed]
  simpa [spelling,st] using spelled s ([],.empty) b.data.toList

theorem splitBytes_injective {a b : Bytes} (s : UInt8) (same : splitBytes a s = splitBytes b s) : a = b := by
  apply ByteArray.ext
  apply Array.toList_inj.mp
  rw [← splitBytes_reassemble a s, same, splitBytes_reassemble]

/-- If the separator is the last byte, every field except the final empty
    field is terminated, as in the bytes consumed by readLines. -/
theorem splitBytes_terminated {b : Bytes} {s : UInt8} (last : b.data.back? = some s) :
    (splitBytes b s).dropLast.flatMap (terminated s) = b.data.toList := by
  obtain ⟨xs, eq⟩ := List.getLast?_eq_some_iff.mp ((Array.getLast?_toList _).trans last)
  let st := xs.foldl (step s) ([],.empty)
  have parts : splitBytes b s = (st.2::st.1).reverse ++ [.empty] := by
    change ((b.data.foldl (step s) ([],.empty)).2 :: (b.data.foldl (step s) ([],.empty)).1).reverse = _
    rw [← Array.foldl_toList, eq, List.foldl_append]
    change ((step s st s).2 :: (step s st s).1).reverse = _
    simp [step,List.reverse_cons]
  rw [parts, List.dropLast_append_cons]
  simp only [List.dropLast_singleton, List.append_nil, List.reverse_cons, List.flatMap_append,
    List.flatMap_cons, List.flatMap_nil, List.append_nil]
  have hx := spelled s ([],.empty) xs
  change spelling s st = _ at hx
  rw [eq, ← show spelling s st = xs by simpa [spelling] using hx]
  simp [spelling, terminated, List.append_assoc]

end SafeVote.Log

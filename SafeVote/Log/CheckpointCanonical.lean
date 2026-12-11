import SafeVote.Log.Note
import SafeVote.Log.LineEncoding
import SafeVote.Log.DecimalCanonical
import SafeVote.Log.Base64Canonical

/-! Exact bytes of an accepted checkpoint, including its ordered extension lines. -/
namespace SafeVote.Log
open Profile (Bytes)

private theorem terminated_fields (row : Bytes) (more : List Bytes) :
    ((((row :: more).map (·.data.toList)).intersperse [10]).flatten ++ [10]) =
      (row :: more).flatMap (terminated 10) := by
  induction more generalizing row with
  | nil => simp [terminated]
  | cons next rest ih =>
    simp only [List.map_cons, List.intersperse_cons_cons, List.flatten_cons,
      List.append_assoc, List.cons_append, List.nil_append, List.flatMap_cons, terminated]
    have tail := ih next
    simpa only [List.map_cons, List.flatMap_cons, terminated, List.append_assoc,
      List.singleton_append] using congrArg (row.data.toList ++ 10 :: ·) tail

private def spelling (c : Checkpoint) : Bytes :=
  c.extensions.foldl (fun out line => (out ++ line).push 10)
    ((((c.origin.push 10) ++ decimal c.size).push 10 ++ base64 c.root).push 10)

private theorem extension_bytes (xs : List Bytes) (acc : Bytes) :
    (xs.foldl (fun (out : Bytes) line => (out ++ line).push 10) acc).data.toList =
      acc.data.toList ++ xs.flatMap (terminated 10) := by
  induction xs generalizing acc with
  | nil => simp
  | cons x xs ih => simp [ih, terminated, ByteArray.data_push, List.append_assoc]

private theorem final_lf {b : Bytes} (nonempty : b.isEmpty = false)
    (lf : b[b.size - 1]! = 10) :
    (b.extract 0 (b.size - 1)).data.toList ++ [10] = b.data.toList := by
  have pos : 0 < b.size := by
    change (b.size == 0) = false at nonempty
    by_cases hz : b.size = 0
    · simp [hz] at nonempty
    · omega
  let i := b.size - 1
  have hi : i < b.size := by dsimp [i]; omega
  have endAt : i + 1 = b.size := by omega
  have last : b[i] = 10 := by
    change b[i]! = 10 at lf
    simpa [getElem!_pos b i hi] using lf
  have one := ByteArray.extract_add_one (a := b) (i := i) (by omega)
  rw [last, endAt] at one
  have cut := ByteArray.extract_eq_extract_append_extract (a := b) (i := 0) (k := b.size) i
    (Nat.zero_le _) (Nat.le_of_lt hi)
  rw [ByteArray.extract_zero_size, one] at cut
  simpa [i] using (congrArg (fun x : Bytes => x.data.toList) cut).symm

private theorem read_spelling
    (dec : ∀ {b : Bytes} {n : Nat}, readDecimal b = some n → decimal n = b)
    (b64 : ∀ {b v : Bytes}, readBase64 b = some v → base64 v = b)
    {raw : Bytes} {c : Checkpoint} (ok : readCheckpoint raw = some c) : spelling c = raw := by
  unfold readCheckpoint at ok
  simp only [Option.bind_eq_bind, Option.bind_eq_some_iff] at ok
  obtain ⟨_, first, body⟩ := ok
  have valid : (!raw.isEmpty && raw[raw.size - 1]! == 10 && noteText raw) = true := by
    by_cases h : (!raw.isEmpty && raw[raw.size - 1]! == 10 && noteText raw) = true
    · exact h
    · simp [guard, h] at first
  simp only [Bool.and_eq_true, Bool.not_eq_true', beq_iff_eq] at valid
  split at body
  next origin size root ext parts =>
    simp only [Option.bind_eq_some_iff, Option.pure_def, Option.some.injEq] at body
    obtain ⟨_, _, n, hn, digest, hd, _, _, rfl⟩ := body
    apply ByteArray.ext
    apply Array.toList_inj.mp
    rw [← final_lf valid.1.1 valid.1.2,
      ← splitBytes_reassemble (raw.extract 0 (raw.size - 1)) 10, parts, terminated_fields]
    simp [spelling, extension_bytes, terminated, ByteArray.data_push, dec hn, b64 hd,
      List.append_assoc]
  next => contradiction

private theorem checkpoint_beq (a b : Checkpoint) : (a == b) = true ↔ a = b := by
  obtain ⟨origin, size, root, ext⟩ := a
  obtain ⟨other, count, digest, lines⟩ := b
  change (origin == other && (size == count && (root == digest && ext == lines))) = true ↔ _
  simp [Bool.and_eq_true]

theorem readCheckpoint_canonical_of
    (dec : ∀ {b : Bytes} {n : Nat}, readDecimal b = some n → decimal n = b)
    (b64 : ∀ {b v : Bytes}, readBase64 b = some v → base64 v = b)
    {raw : Bytes} {c : Checkpoint} (ok : readCheckpoint raw = some c) :
    printCheckpoint c = some raw := by
  change (if readCheckpoint (spelling c) == some c then some (spelling c) else none) = _
  rw [read_spelling dec b64 ok, ok]
  change (if (c == c) = true then some raw else none) = some raw
  rw [(checkpoint_beq c c).2 rfl, ite_eq_left rfl]

theorem printCheckpoint_read {c : Checkpoint} {raw : Bytes}
    (ok : printCheckpoint c = some raw) : readCheckpoint raw = some c := by
  change (if readCheckpoint (spelling c) == some c then some (spelling c) else none) = _ at ok
  split at ok
  next h =>
    cases ok
    cases read : readCheckpoint (spelling c) with
    | none => simp [read] at h
    | some d =>
      rw [read] at h
      exact congrArg some ((checkpoint_beq d c).1 h)
  next => contradiction

/-- Parsing and printing are partial inverses on the accepted syntax. -/
theorem readCheckpoint_canonical {raw : Bytes} {c : Checkpoint}
    (ok : readCheckpoint raw = some c) : printCheckpoint c = some raw :=
  readCheckpoint_canonical_of readDecimal_canonical readBase64_canonical ok

theorem readCheckpoint_iff_print {raw : Bytes} {c : Checkpoint} :
    readCheckpoint raw = some c ↔ printCheckpoint c = some raw :=
  ⟨readCheckpoint_canonical, printCheckpoint_read⟩

/-- Two accepted texts of the same full checkpoint are byte-identical.
    The extension lines and their order are part of the checkpoint. -/
theorem readCheckpoint_unique {a b : Bytes} {c : Checkpoint}
    (ha : readCheckpoint a = some c) (hb : readCheckpoint b = some c) : a = b :=
  Option.some.inj ((readCheckpoint_canonical ha).symm.trans (readCheckpoint_canonical hb))

end SafeVote.Log

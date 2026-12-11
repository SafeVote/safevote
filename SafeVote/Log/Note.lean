import SafeVote.Log.LineEncoding

/-! # Signed notes and checkpoints

The signed note of c2sp.org/signed-note@v1.1.0 and the checkpoint text of
c2sp.org/tlog-checkpoint@v1.1.0, read strictly. A reader refuses every note the
documents do not describe, and a printer only prints what the reader accepts,
so a note has one spelling. -/

namespace SafeVote.Log
open SafeVote.Profile (Bytes)

/-- The largest note a reader accepts, in bytes. -/
def maxNoteBytes : Nat := 1048576

/-- The most signature lines a reader accepts. The document asks for at least 16. -/
def maxSignatures : Nat := 100

/-- One signature line: the key name, the four-byte key ID and the signature
    bytes that follow it. -/
structure Line where
  name : Bytes
  id : Bytes
  signature : Bytes
  deriving BEq

/-- A signed note: its text, which ends in a newline, and its signature lines. -/
structure Note where
  text : Bytes
  lines : List Line
  deriving BEq

/-- The start of a signature line: an em dash (U+2014) and a space. -/
def linePrefix : Bytes := ⟨#[0xe2, 0x80, 0x94, 0x20]⟩

/-- The index of the newline that ends the text: the first of the last two
    adjacent newlines. -/
private def lastBlank (b : Bytes) : Option Nat :=
  (List.range (b.size - 1)).reverse.find? fun i => b[i]! == 0x0a && b[i + 1]! == 0x0a

private def readLine (row : Bytes) : Option Line := do
  guard (row.extract 0 4 == linePrefix)
  let rest := row.extract 4 row.size
  let space ← (List.range rest.size).find? fun i => rest[i]! == 0x20
  let name := rest.extract 0 space
  guard (keyName name)
  let blob ← readBase64 (rest.extract (space + 1) rest.size)
  guard (blob.size ≥ 5)
  return ⟨name, blob.extract 0 4, blob.extract 4 blob.size⟩

/-- One or more newline-terminated signed-note signature lines. This is also
the success response body of a witness's add-checkpoint call. -/
def readLines (b : Bytes) : Option (List Line) := do
  guard (b.size ≤ maxNoteBytes && b.data.back? == some 10)
  let rows := (splitBytes b 10).dropLast
  guard (rows.length ≤ maxSignatures)
  rows.mapM readLine

/-- Read a signed note. The text is everything up to the last empty line, and
    every line after it must be a signature line. -/
def readNote (b : Bytes) : Option Note := do
  guard (b.size ≤ maxNoteBytes && noteText b)
  let split ← lastBlank b
  let lines ← readLines (b.extract (split + 2) b.size)
  return ⟨b.extract 0 (split + 1), lines⟩

def writeLines (lines : List Line) (out : Bytes := .empty) : Bytes :=
  lines.foldl
    (fun acc l =>
      ((acc ++ linePrefix ++ l.name).push 0x20 ++ base64 (l.id ++ l.signature)).push 0x0a)
    out

private def writeNote (n : Note) : Bytes := writeLines n.lines (n.text.push 0x0a)

/-- Print a signed note, or `none` if a reader would not read these parts back. -/
def printNote (n : Note) : Option Bytes :=
  let b := writeNote n
  if readNote b == some n then some b else none

/-- What a checkpoint says: the log's origin, the number of entries, the tree
    hash of those entries, and any extension lines. -/
structure Checkpoint where
  origin : Bytes
  size : Nat
  root : Bytes
  extensions : List Bytes
  deriving BEq

/-- Read the text of a checkpoint: an origin, a size and a root, then extension
    lines, each line not empty and ended by a newline. -/
def readCheckpoint (text : Bytes) : Option Checkpoint := do
  guard (!text.isEmpty && text[text.size - 1]! == 0x0a && noteText text)
  match splitBytes (text.extract 0 (text.size - 1)) 0x0a with
  | origin :: size :: root :: extensions =>
    guard (cosignerName origin && !extensions.any (·.isEmpty))
    let size ← readDecimal size
    let root ← readBase64 root
    guard (root.size == 32)
    return ⟨origin, size, root, extensions⟩
  | _ => none

private def writeCheckpoint (c : Checkpoint) : Bytes :=
  c.extensions.foldl (fun out line => (out ++ line).push 0x0a)
    ((((c.origin.push 0x0a) ++ decimal c.size).push 0x0a ++ base64 c.root).push 0x0a)

/-- Print the text of a checkpoint, or `none` if a reader would not read these
    parts back. -/
def printCheckpoint (c : Checkpoint) : Option Bytes :=
  let text := writeCheckpoint c
  if readCheckpoint text == some c then some text else none

/-- Read a signed checkpoint: a signed note whose text is a checkpoint and in
    which no two lines carry the same key name and key ID. -/
def readSigned (note : Bytes) : Option (Note × Checkpoint) :=
  match readNote note with
  | none => none
  | some n =>
    match readCheckpoint n.text with
    | none => none
    | some c =>
      if distinct (n.lines.map fun line => (line.name, line.id)) then some (n, c) else none


/-! Byte-for-byte reconstruction of accepted signed-note lines. Signature order
    is part of the parsed note. A checkpoint identity alone does not specify it. -/

private theorem cutBytes (b : Bytes) {i : Nat} (hi : i ≤ b.size) :
    b.extract 0 i ++ b.extract i b.size = b := by
  rw [ByteArray.extract_append_extract, Nat.zero_min, Nat.max_eq_right hi, ByteArray.extract_zero_size]

private theorem cutSeparator (b : Bytes) (i : Nat) {s : UInt8} (hi : i < b.size) (atI : b[i]! = s) :
    (b.extract 0 i).push s ++ b.extract (i+1) b.size = b := by
  have val : b[i] = s := by simpa [getElem!_pos b i hi] using atI
  have one := ByteArray.extract_add_one (a := b) (i := i) (by omega)
  rw [val] at one
  have piece : (b.extract 0 i).push s = b.extract 0 (i+1) := by
    rw [ByteArray.extract_eq_extract_append_extract (a := b) (k := i+1) i (by omega) (by omega), one]
    ext1
    simp [ByteArray.data_push]
  rw [piece, cutBytes _ (by omega)]

private def lineBytes (l : Line) : Bytes :=
  (linePrefix ++ l.name).push 32 ++ base64 (l.id ++ l.signature)

private theorem line_canonical (canonical : ∀ {b v : Bytes}, readBase64 b = some v → base64 v = b)
    {row : Bytes} {l : Line} (ok : readLine row = some l) : lineBytes l = row := by
  simp only [readLine, Option.bind_eq_bind, Option.bind_eq_some_iff, Option.pure_def,
    Option.some.injEq] at ok
  obtain ⟨_, pre, i, atSpace, _, _, blob, decoded, _, enough, rfl⟩ := ok
  have prefixOk : row.extract 0 4 = linePrefix := by
    by_cases h : row.extract 0 4 = linePrefix
    · exact h
    · simp [guard,h] at pre
  have large : 5 ≤ blob.size := by
    by_cases h : 5 ≤ blob.size
    · exact h
    · simp [guard,h] at enough
  let rest := row.extract 4 row.size
  have hi : i < rest.size := List.mem_range.mp (List.mem_of_find?_eq_some atSpace)
  have sep : rest[i]! = 32 := beq_iff_eq.mp (List.find?_some (p := fun j => rest[j]! == 32) atSpace)
  have start : 4 ≤ row.size := by
    have hs := congrArg ByteArray.size prefixOk
    change (row.extract 0 4).size = 4 at hs
    simp at hs
    omega
  change (linePrefix ++ rest.extract 0 i).push 32 ++ base64 _ = row
  rw [cutBytes blob (by omega), canonical decoded, ← prefixOk]
  have move (a b : Bytes) (c : UInt8) : (a++b).push c = a ++ b.push c := by
    ext1; simp [ByteArray.data_push]
  rw [move, ByteArray.append_assoc, cutSeparator rest i hi sep, cutBytes row start]


private theorem readLines_spelling
    (canonical : ∀ {b v : Bytes}, readBase64 b = some v → base64 v = b)
    {raw : Bytes} {ls : List Line} (ok : readLines raw = some ls) :
    ls.flatMap (fun l => terminated 10 (lineBytes l)) = raw.data.toList := by
  simp only [readLines, Option.bind_eq_bind, Option.bind_eq_some_iff] at ok
  obtain ⟨_, ending, _, bounded, parsed⟩ := ok
  have last : raw.data.back? = some 10 := by
    by_cases h : raw.data.back? = some 10
    · exact h
    · simp [guard,h] at ending
  rw [← splitBytes_terminated last]
  generalize (splitBytes raw 10).dropLast = rows at *
  clear ending last bounded
  induction rows generalizing ls with
  | nil => cases parsed; rfl
  | cons row rows ih =>
    simp only [List.mapM_cons, Option.bind_eq_bind, Option.bind_eq_some_iff, Option.pure_def,
      Option.some.injEq] at parsed
    obtain ⟨l, good, ls, more, rfl⟩ := parsed
    simp only [List.flatMap_cons, line_canonical canonical good, ih more]

private theorem writeLines_spelling (ls : List Line) (acc : Bytes) :
    (writeLines ls acc).data.toList = acc.data.toList ++ ls.flatMap (fun l => terminated 10 (lineBytes l)) := by
  induction ls generalizing acc with
  | nil => simp [writeLines]
  | cons l ls ih =>
    unfold writeLines
    rw [List.foldl_cons]
    rw [← writeLines, ih]
    simp [terminated,lineBytes, ByteArray.data_push, List.append_assoc]

/-- Every accepted note has its original byte spelling. The only primitive
    inverse used here is that accepted base64 re-encodes canonically. -/
theorem readNote_bytes_of (canonical : ∀ {b v : Bytes}, readBase64 b = some v → base64 v = b)
    {raw : Bytes} {n : Note} (ok : readNote raw = some n) :
    writeLines n.lines (n.text.push 10) = raw := by
  simp only [readNote, Option.bind_eq_bind, Option.bind_eq_some_iff, Option.pure_def,
    Option.some.injEq] at ok
  obtain ⟨_,_,i,found,ls,parsed,rfl⟩ := ok
  unfold lastBlank at found
  have ib := List.mem_of_find?_eq_some found
  simp only [List.mem_reverse, List.mem_range] at ib
  have pair := List.find?_some found
  simp only [Bool.and_eq_true, beq_iff_eq] at pair
  have divider := cutSeparator raw (i+1) (by omega) pair.2
  apply ByteArray.ext
  apply Array.toList_inj.mp
  rw [writeLines_spelling,readLines_spelling canonical parsed, ← Array.toList_append,
    ← ByteArray.data_append, divider]


private theorem note_reflexive (n : Note) : (n == n) = true := by
  have line (l : Line) : (l == l) = true := by
    change (l.name == l.name && (l.id == l.id && l.signature == l.signature)) = true
    simp
  have lines (ls : List Line) : (ls == ls) = true := by
    induction ls with
    | nil => rfl
    | cons l ls ih =>
      change (l == l && (ls == ls)) = true
      simp [line,ih]
  change (n.text == n.text && n.lines == n.lines) = true
  simp [lines]

theorem readNote_canonical_of (canonical : ∀ {b v : Bytes}, readBase64 b = some v → base64 v = b)
    {raw : Bytes} {n : Note} (ok : readNote raw = some n) : printNote n = some raw := by
  have eq := readNote_bytes_of canonical ok
  unfold printNote writeNote
  simp only [eq,ok]
  change (if (n == n) = true then some raw else none) = some raw
  rw [note_reflexive,ite_eq_left rfl]

end SafeVote.Log

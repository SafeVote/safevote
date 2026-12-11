import SafeVote.Log.Text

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

end SafeVote.Log

import SafeVote.Log.ExchangePolicy

/-! Bounded byte formats for offline witness interchange. The caller supplies
the trusted policy, previously retained head and independently computed leaf.
Checking a request does not sign or persist a new head. -/
namespace SafeVote.Log.Exchange
open SafeVote.Profile (Bytes)

private def cutHeader (b : Bytes) : Option (List Bytes × Bytes) := do
  guard (b.size ≤ 2 * maxNoteBytes)
  let cut ← Id.run do
    for i in [0:b.size - 1] do
      if b[i]! == 10 && b[i+1]! == 10 then return some i
    return none
  let note := b.extract (cut + 2) b.size
  guard (note.size ≤ maxNoteBytes)
  return (splitBytes (b.extract 0 cut) 10, note)

private def field (name b : Bytes) : Option Bytes := do
  let tag := name.push 32
  guard (b.extract 0 tag.size == tag)
  return b.extract tag.size b.size

private def hashes (rows : List Bytes) : Option (List Bytes) := do
  guard (rows.length ≤ 63)
  rows.mapM fun row => do
    guard (row.size == 44)
    let h ← readBase64 row
    guard (h.size == 32)
    return h

private def withNote (header : Bytes) (proof : List Bytes) (note : Bytes) : Bytes :=
  (proof.foldl (fun out h => (out ++ base64 h).push 10) header).push 10 ++ note

structure Request where
  old : Nat
  proof : List Bytes
  note : Bytes
  deriving BEq

private def requestParts (b : Bytes) : Option (Request × Note × Checkpoint) := do
  let (line :: rows, note) ← cutHeader b | none
  let old ← readDecimal (← field (ascii "old") line)
  let signed ← readSigned note
  return (⟨old, ← hashes rows, note⟩, signed)

def readRequest (b : Bytes) := (requestParts b).map Prod.fst

def printRequest (r : Request) : Option Bytes := do
  let out := withNote ((ascii "old " ++ decimal r.old).push 10) r.proof r.note
  guard (readRequest out == some r)
  return out

/-- Protocol error status, or the authenticated checkpoint eligible for atomic
retention. Each configured log signer represents a trusted key for its origin. -/
def checkRequest (logs : List Signer) (prior : Option Checkpoint) (body : Bytes) :
    Except Nat Checkpoint := do
  let some (r, n, c) := requestParts body | throw 400
  let known := logs.filter (·.name == c.origin)
  if known.isEmpty then throw 404
  let some present := known.mapM (fun s => signed? s n c) | throw 403
  if !present.contains true then throw 403
  if r.old > c.size then throw 400
  let p := prior.getD ⟨c.origin, 0, emptyHash, []⟩
  if p.origin != c.origin then throw 404
  if p.size != r.old then throw 409
  if !verifyConsistency p.size c.size p.root c.root r.proof then throw 422
  return c

def sizeMediaType := "text/x.tlog.size"

def readConflict (mediaType : String) (body : Bytes) : Option Nat := do
  guard (mediaType == sizeMediaType && body.size ≤ 17 && body.data.back? == some 10)
  readDecimal (body.extract 0 (body.size - 1))

def printConflict (size : Nat) : Option Bytes :=
  if size ≤ maxNumber then some ((decimal size).push 10) else none

def readReply (b : Bytes) : Option (List Line) := do
  let lines ← readLines b
  guard (distinct (lines.map fun l => (l.name, l.id)))
  return lines

def printReply (lines : List Line) : Option Bytes := do
  let out := writeLines lines
  guard (readReply out == some lines)
  return out

/-- Authenticate signatures from the response itself. A signature already
present on the submitted checkpoint cannot substitute for a response. -/
def checkReply (trusted : Signer) (submitted body : Bytes) : Bool := Id.run do
  let some (n, c) := readSigned submitted | return false
  let some lines := readReply body | return false
  return (c.size != 0 || c.root == emptyHash) && trusted.ok && trusted.keys.all (·.type.form.timed) && trusted.signed c n.text lines

structure Proof where
  extra : Option Bytes
  index : Nat
  path : List Bytes
  note : Bytes
  deriving BEq

def readProof (b : Bytes) : Option Proof := do
  let (version :: first :: rest, note) ← cutHeader b | none
  guard (version == ascii "c2sp.org/tlog-proof@v1")
  let (extra, indexLine, rows) ← if let some raw := field (ascii "extra") first then do
    let index :: rows := rest | none
    pure (some (← readBase64 raw), index, rows)
  else pure (none, first, rest)
  let index ← readDecimal (← field (ascii "index") indexLine)
  let _ ← readSigned note
  return ⟨extra, index, ← hashes rows, note⟩

def printProof (p : Proof) : Option Bytes := do
  let head := ascii "c2sp.org/tlog-proof@v1\n" ++ (p.extra.map
    (fun e => (ascii "extra " ++ base64 e).push 10)).getD .empty
  let out := withNote ((head ++ ascii "index " ++ decimal p.index).push 10) p.path p.note
  guard (readProof out == some p)
  return out

def checkProof (policy trustedLeafHash body : Bytes) : Bool := Id.run do
  let some p := readProof body | return false
  let some c := verifyPolicy policy p.note | return false
  return verifyInclusion p.index c.size trustedLeafHash p.path c.root

end SafeVote.Log.Exchange

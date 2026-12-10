import SafeVote.Log.Policy
import SafeVote.Log.Tiles
import SafeVote.JsonDecode

/-! # The `log` mode of the executable

One request on each line of standard input, one reply on each line of standard
output. A request is a JSON array: the name of an operation and its arguments.
Bytes are lowercase hexadecimal strings and numbers are decimal strings of at
most `maxNumber`, in both directions. A reply is `{"ok":true,"result":…}` or
`{"ok":false,"error":"<code>"}`.

A request is decoded first, and one that does not decode is refused with
`invalid-wire`. The operation then refuses with a code of `Refusal`, or with
`argument` where the arguments are outside what the operation is defined for:
an index beyond the size, a tile with no hashes, parts that would not print.

This is the interface the differential tests drive: a second implementation
given the same requests must give the same replies. `tests/log/vectors.json`
holds requests with the replies expected. -/

namespace SafeVote.Log.Command
open Lean SafeVote.JsonDecode
open SafeVote.Profile (Bytes)

/-- The longest request line, in bytes. -/
def maxLine : Nat := 16777216

/-- The most items in one array of a request, and the most tiles in a reply. -/
def maxItems : Nat := 1048576

private def wire {α : Type} (decoded : Decode α) : Decode α :=
  decoded.mapError fun _ => "invalid-wire"

private def hex (b : Bytes) : Json := .str (Hash.Sha256.Hex.encode b)
private def bytes (j : Json) : Decode Bytes := wire (hexBytes j)
private def text (j : Json) : Decode String := wire (string j)
private def list {α : Type} (j : Json) (max : Nat) (decode : Json → Decode α) : Decode (List α) :=
  wire (items j max decode)
private def nat (j : Json) : Decode Nat := do
  let n ← wire (SafeVote.JsonDecode.decimal j)
  if n > maxNumber then throw "invalid-wire"
  return n
private def number (n : Nat) : Json := .str (toString n)
private def hexes (bs : List Bytes) : Json := .arr (bs.map hex).toArray
private def bytesList (j : Json) : Decode (List Bytes) := list j maxItems bytes
private def orRefuse {α : Type} (reason : String) : Option α → Decode α
  | some a => .ok a
  | none => .error reason
private def require (ok : Bool) (reason : String) : Decode Unit :=
  if ok then .ok () else .error reason

/-- Refuse entries of which one is longer than a log entry may be. -/
private def sized (entries : List Bytes) : Decode Unit :=
  require (entries.all (·.size ≤ maxEntryBytes)) Refusal.oversize

private def form : Json → Decode Form
  | .str "note" => pure .note
  | .str "cosignature/v1" => pure .cosignature
  | .str "subtree/v1" => pure .subtree
  | _ => throw "invalid-wire"

/-- Schemes by their names, each of which must be one this verifier knows. -/
private def schemeList (j : Json) : Decode (List Scheme) := do
  (← list j 16 text).mapM fun name =>
    orRefuse "invalid-wire" (schemes.find? fun s => s.name == name)

private def sigType : Json → Decode SigType
  | .arr #[id, formName, parts] => return ⟨← bytes id, ← form formName, ← schemeList parts⟩
  | _ => throw "invalid-wire"

private def sigTypes (j : Json) : Decode (List SigType) := list j 64 sigType

private def key (known : List SigType) : Json → Decode Key
  | .arr #[id, material] => do
    let id ← bytes id
    return ⟨← orRefuse "invalid-wire" (known.find? fun t => t.id == id), ← bytes material⟩
  | _ => throw "invalid-wire"

private def signer (known : List SigType) : Json → Decode Signer
  | .arr #[name, keys] => return ⟨← bytes name, ← list keys 16 (key known)⟩
  | _ => throw "invalid-wire"

private def policy : Json → Decode Policy
  | .arr #[origin, known, log, witnesses, threshold] => do
    let known ← sigTypes known
    return ⟨← bytes origin, ← signer known log, ← list witnesses 256 (signer known),
      ← nat threshold⟩
  | _ => throw "invalid-wire"

private def witnessKey : Json → Decode (Bytes × Bytes)
  | .arr #[name, material] => return (← bytes name, ← bytes material)
  | _ => throw "invalid-wire"

/-- The format 2 entry accepts no algorithm identifiers or user-chosen message forms. -/
private def trust : Json → Decode CheckpointTrust
  | .arr #[origin, intake, witnesses, threshold] =>
    return ⟨← bytes origin, ← bytes intake, ← list witnesses 256 witnessKey, ← nat threshold⟩
  | _ => throw "invalid-wire"

private def line : Json → Decode Line
  | .arr #[name, id, signature] => return ⟨← bytes name, ← bytes id, ← bytes signature⟩
  | _ => throw "invalid-wire"

/-- A tile as a request carries it: its level, its index and its bytes. -/
private def fetched : Json → Decode (Nat × Nat × Bytes)
  | .arr #[level, index, data] => return (← nat level, ← nat index, ← bytes data)
  | _ => throw "invalid-wire"

private def rawTiles (j : Json) : Decode (List (Nat × Nat × Bytes)) := list j maxItems fetched

/-- The tiles of a request, each with between 1 and 256 hashes. -/
private def readTiles (raw : List (Nat × Nat × Bytes)) : Decode (List Tile) :=
  raw.mapM fun (level, index, data) =>
    (readTile data).elim (.error Refusal.tile) fun hashes => .ok ⟨level, index, hashes⟩

private def checkpointJson (c : Checkpoint) : Json := Json.mkObj [
  ("origin", hex c.origin), ("size", number c.size), ("root", hex c.root),
  ("extensions", hexes c.extensions)]

private def timesJson (times : List (Option Nat)) : Json :=
  .arr (times.map fun time => time.elim Json.null number).toArray

/-- An accepted checkpoint with the times its lines carry: for the log and for
    each cosigner, one time for each key, `null` where the key's type has none. -/
private def verifiedJson (p : Policy) (note : Bytes) (v : Verified) : Json :=
  let lines := (readNote note).elim [] Note.lines
  Json.mkObj [
    ("checkpoint", checkpointJson v.checkpoint),
    ("log", timesJson (p.log.times lines)),
    ("cosigners", .arr (v.cosigners.map number).toArray),
    ("times", .arr (v.cosigners.map fun i =>
      timesJson ((p.witnesses[i]?.map fun w => w.times lines).getD [])).toArray)]

def run : Json → Decode Json
  | .arr #[.str "mth", entries] => return hex (mth (← bytesList entries))
  | .arr #[.str "inclusion-proof", index, entries] => do
    let (index, entries) := (← nat index, ← bytesList entries)
    sized entries
    require (index < entries.length) "argument"
    return hexes (inclusionProof index (entries.map leafHash))
  | .arr #[.str "inclusion-verify", index, size, leaf, path, wanted] => do
    let (index, size) := (← nat index, ← nat size)
    let (leaf, path, wanted) := (← bytes leaf, ← bytesList path, ← bytes wanted)
    return Json.mkObj [
      ("accept", verifyInclusion index size leaf path wanted),
      ("root", (inclusionRoot index size leaf path).elim Json.null hex)]
  | .arr #[.str "consistency-proof", m, entries] => do
    let (m, entries) := (← nat m, ← bytesList entries)
    sized entries
    require (m ≤ entries.length) "argument"
    return hexes (consistencyProof m (entries.map leafHash))
  | .arr #[.str "consistency-verify", m, n, first, second, proof] => do
    let (m, n) := (← nat m, ← nat n)
    let (first, second, proof) := (← bytes first, ← bytes second, ← bytesList proof)
    return Json.mkObj [
      ("accept", verifyConsistency m n first second proof),
      ("roots", (consistencyRoots m n first proof).elim Json.null fun roots =>
        .arr #[hex roots.1, hex roots.2])]
  | .arr #[.str "note-read", note] => do
    let n ← orRefuse Refusal.checkpoint (readNote (← bytes note))
    return Json.mkObj [("text", hex n.text),
      ("lines", .arr (n.lines.map fun l => .arr #[hex l.name, hex l.id, hex l.signature]).toArray)]
  | .arr #[.str "note-print", body, lines] => do
    let n : Note := ⟨← bytes body, ← list lines 4096 line⟩
    return hex (← orRefuse "argument" (printNote n))
  | .arr #[.str "checkpoint-read", checkpoint] =>
    return checkpointJson (← orRefuse Refusal.checkpoint (readCheckpoint (← bytes checkpoint)))
  | .arr #[.str "checkpoint-print", origin, size, wanted, extensions] => do
    let c : Checkpoint := ⟨← bytes origin, ← nat size, ← bytes wanted, ← bytesList extensions⟩
    return hex (← orRefuse "argument" (printCheckpoint c))
  | .arr #[.str "type-id", formName, parts] =>
    return hex (customId (← form formName) (← schemeList parts))
  | .arr #[.str "key-id", name, known, id, material] => do
    let (name, k) := (← bytes name, ← key (← sigTypes known) (.arr #[id, material]))
    require (keyName name) "argument"
    return hex (keyId name k.type k.material)
  | .arr #[.str "vkey-read", known, vkeyText] => do
    let (name, k) ← orRefuse "argument" (readVkey (← sigTypes known) (← bytes vkeyText))
    return Json.mkObj [("name", hex name), ("type", hex k.type.id), ("material", hex k.material)]
  | .arr #[.str "vkey-print", known, name, id, material] => do
    let (name, k) := (← bytes name, ← key (← sigTypes known) (.arr #[id, material]))
    return hex (← orRefuse "argument" (vkey name k))
  | .arr #[.str "message", formName, name, time, checkpoint] => do
    let (shape, name) := (← form formName, ← bytes name)
    let (time, checkpoint) := (← nat time, ← bytes checkpoint)
    let c ← orRefuse Refusal.checkpoint (readCheckpoint checkpoint)
    require (cosignerName name) "argument"
    return hex (message shape name time c checkpoint)
  | .arr #[.str "checkpoint-sv2", t, note] => do
    let (t, note) := (← trust t, ← bytes note)
    return verifiedJson t.policy note (← t.verify note)
  | .arr #[.str "receipt-sv2", t, entry, index, proof, note] => do
    let (t, entry, index) := (← trust t, ← bytes entry, ← nat index)
    let (proof, note) := (← bytesList proof, ← bytes note)
    return verifiedJson t.policy note (← t.receipt entry index proof note)
  | .arr #[.str "checkpoint-verify", p, note] => do
    let (p, note) := (← policy p, ← bytes note)
    return verifiedJson p note (← verifyCheckpoint p note)
  | .arr #[.str "receipt-verify", p, entry, index, proof, note] => do
    let (p, entry, index) := (← policy p, ← bytes entry, ← nat index)
    let (proof, note) := (← bytesList proof, ← bytes note)
    return verifiedJson p note (← verifyReceipt p entry index proof note)
  | .arr #[.str "append-verify", older, newer, proof] => do
    let (older, newer, proof) := (← bytes older, ← bytes newer, ← bytesList proof)
    let older ← orRefuse Refusal.checkpoint (readCheckpoint older)
    let newer ← orRefuse Refusal.checkpoint (readCheckpoint newer)
    verifyAppend older newer proof
    return .bool true
  | .arr #[.str "tile-path", level, index, width] => do
    return .str (← orRefuse "argument" (tilePath (← nat level) (← nat index) (← nat width)))
  | .arr #[.str "entries-path", index, width] => do
    return .str (← orRefuse "argument" (entriesPath (← nat index) (← nat width)))
  | .arr #[.str "tiles-of", size] => do
    let size ← nat size
    require ((size + 255) / 256 ≤ maxItems) "request-limit"
    return .arr ((tilesOf size).map fun (level, index, width) =>
      .arr #[number level, number index, number width]).toArray
  | .arr #[.str "tile", level, index, entries] => do
    let (level, index, entries) := (← nat level, ← nat index, ← bytesList entries)
    sized entries
    let hashes := tile (entries.map leafHash) level index
    require (!hashes.isEmpty) "argument"
    return hex (SafeVote.Profile.join hashes)
  | .arr #[.str "tiles-root", size, raw] => do
    let (size, raw) := (← nat size, ← rawTiles raw)
    return hex (← orRefuse Refusal.tile (rootFromTiles (← readTiles raw) size))
  | .arr #[.str "tiles-inclusion", index, size, raw] => do
    let (index, size, raw) := (← nat index, ← nat size, ← rawTiles raw)
    let tiles ← readTiles raw
    require (index < size) "argument"
    return hexes (← orRefuse Refusal.tile (inclusionFromTiles tiles index size))
  | .arr #[.str "tiles-consistency", m, n, raw] => do
    let (m, n, raw) := (← nat m, ← nat n, ← rawTiles raw)
    let tiles ← readTiles raw
    require (m ≤ n) "argument"
    return hexes (← orRefuse Refusal.tile (consistencyFromTiles tiles m n))
  | .arr #[.str "bundle-read", data] =>
    return hexes (← orRefuse Refusal.tile (readBundle (← bytes data)))
  | .arr #[.str "bundle-print", entries] => do
    let entries ← bytesList entries
    sized entries
    return hex (← orRefuse "argument" (bundle entries))
  | _ => throw "unknown-operation"

/-- The reply to one request line. -/
def reply (request : String) : String :=
  let result : Decode Json :=
    if request.utf8ByteSize > maxLine then .error "request-limit"
    else match Json.parse request with
      | .ok j => run j
      | .error _ => .error "invalid-wire"
  match result with
  | .ok v => (Json.mkObj [("ok", true), ("result", v)]).compress
  | .error e => (Json.mkObj [("ok", false), ("error", e)]).compress

/-- Answer every line of the input until it ends. -/
def serve (input output : IO.FS.Stream) : IO UInt32 := do
  repeat
    let request ← input.getLine
    if request.isEmpty then break
    output.putStrLn (reply request)
  output.flush
  return 0

end SafeVote.Log.Command

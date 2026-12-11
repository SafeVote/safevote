import SafeVote.Log.Tiles
import SafeVote.BoundedInput
import Lean.Data.Json

/-! Local static-log publication. At each level an append extends just the
    right partial tile. A full tile contributes one hash to the next level. -/
namespace SafeVote.Log.Publish
open SafeVote.Profile (Bytes join)
open System (FilePath)

private def get {α} (x : Option α) (code := "log.tile") : IO α :=
  x.elim (throw (IO.userError code)) pure

private def bounded (dir : FilePath) (name : String) (limit : Nat) : IO Bytes := do
  let file ← IO.FS.Handle.mk (dir / name) .read
  let bytes ← SafeVote.readRequest (.ofHandle file) limit
  if bytes.size > limit then throw (IO.userError "row.oversize")
  return bytes

private def loadTile (dir : FilePath) (size level index : Nat) : IO Tile := do
  let width := tileWidth size level index
  let path ← get (tilePath level index width)
  let raw ← bounded dir path (width * 32)
  let hs ← get (readTile raw)
  unless hs.length = width do throw (IO.userError "log.tile")
  return ⟨level, index, hs⟩

/-- Tiles containing the right edge of each occupied level. At a boundary
    the completed tile is represented by its parent hash. -/
private def partials (dir : FilePath) (size : Nat) : IO (List Tile) := do
  let mut tiles := []
  for level in [0:8] do
    let count := size / 256 ^ level
    if count % 256 != 0 then
      tiles := (← loadTile dir size level (count / 256)) :: tiles
  return tiles

private def save (stage : FilePath) (path : String) (bytes : Bytes) : IO Unit := do
  let target := stage / path
  if let some parent := target.parent then IO.FS.createDirAll parent
  IO.FS.writeBinFile target bytes

/-- Stage immutable files only. The host durably installs them before publishing
    the corresponding signed checkpoint. The old root authenticates every
    partial tile and the hashes in the existing entry bundle. -/
def append (dir stage : FilePath) (size : Nat) (old entry : Bytes) : IO (Bytes × List String) := do
  unless size < maxNumber && entry.size ≤ maxEntryBytes do throw (IO.userError "limits.exceeded")
  let previous ← partials dir size
  unless (← get (rootFromTiles previous size)) == old do throw (IO.userError "log.consistency")
  let width := size % 256
  let index := size / 256
  let mut bundleBytes := ByteArray.empty
  if width > 0 then
    let path ← get (entriesPath index width)
    bundleBytes ← bounded dir path (width * (maxEntryBytes + 2))
    let entries ← get (readBundle bundleBytes)
    let tile ← get (previous.find? fun t => t.level == 0)
    unless entries.map leafHash == tile.hashes do throw (IO.userError "log.tile")
  let tail ← get (bundle [entry])
  let bundlePath ← get (entriesPath index (width + 1))
  save stage bundlePath (bundleBytes ++ tail)
  let mut paths := [bundlePath]
  let mut current := previous
  let mut carry := leafHash entry
  for level in [0:8] do
    let count := size / 256 ^ level
    let hashes := ((previous.find? fun t => t.level == level).map Tile.hashes).getD [] ++ [carry]
    let idx := count / 256
    let path ← get (tilePath level idx hashes.length)
    save stage path (join hashes)
    paths := path :: paths
    current := ⟨level, idx, hashes⟩ :: current
    if hashes.length < 256 then break
    carry := root hashes
  let digest ← get (rootFromTiles current (size + 1))
  return (digest, paths)

/-- With C2SP tiles, aligned siblings are in the tiles containing either
    endpoint of the old or new prefix at their level. The verifier checks the
    generated path against both supplied roots before releasing it. -/
def proof (dir : FilePath) (m n : Nat) (old current : Bytes) : IO Lean.Json := do
  unless m ≤ n && n ≤ maxNumber do throw (IO.userError "log.consistency")
  let mut tiles := []
  for level in [0:8] do
    let count := n / 256 ^ level
    for pos in [m / 256 ^ level - 1, m / 256 ^ level, count - 1] do
      let idx := pos / 256
      if pos < count && !tiles.any (fun t : Tile => t.level == level && t.index == idx) then
        tiles := (← loadTile dir n level idx) :: tiles
  let path ← get (consistencyFromTiles tiles m n)
  unless verifyConsistency m n old current path do throw (IO.userError "log.consistency")
  return Lean.toJson (path.map Hash.Sha256.Hex.encode)

end SafeVote.Log.Publish

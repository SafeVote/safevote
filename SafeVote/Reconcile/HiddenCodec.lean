import SafeVote.Reconcile.HiddenTypes

/-! Fixed-width encoding for the public reconciliation inventory and its
24-branch proof. All lengths are checked before decoding group elements. -/
namespace SafeVote.Reconcile.Hidden
open Profile

private def pointWidth := 512
private def cipherWidth := 2 * pointWidth
private def rowWidth := 2 * cipherWidth
private def countOffset := 32 + 2 * pointWidth + cipherWidth
private def headerWidth := countOffset + 4
private def scalarWidth := 32
private def branchWidth := 4 * scalarWidth
private def evidenceWidth := 2 * cipherWidth + 24 * branchWidth

private def natAt (raw : Bytes) (offset width : Nat) : Nat :=
  num (raw.extract offset (offset + width))

private def cipherAt (raw : Bytes) (offset : Nat) : Cipher :=
  ⟨natAt raw offset pointWidth, natAt raw (offset + pointWidth) pointWidth⟩

private def rowAt (raw : Bytes) (offset : Nat) : List Cipher :=
  [cipherAt raw offset, cipherAt raw (offset + cipherWidth)]

/-- Only the four-byte row count is read before the exact input size is known. -/
private def rowCount (raw : Bytes) (suffix : Nat) : Except String Nat := do
  if raw.size < headerWidth + suffix then throw "private.encoding"
  let count := natAt raw countOffset 4
  if count > 3 || raw.size != headerWidth + count * rowWidth + suffix then throw "private.encoding"
  return count

private def inventoryAt (raw : Bytes) (count : Nat) : Inventory :=
  { election := raw.extract 0 32
    registryKey := natAt raw 32 pointWidth
    tallyKey := natAt raw (32 + pointWidth) pointWidth
    assignment := cipherAt raw (32 + 2 * pointWidth)
    rows := (List.range count).map (fun i => rowAt raw (headerWidth + i * rowWidth)) }

def readInventory (raw : Bytes) : Except String Inventory := do
  return inventoryAt raw (← rowCount raw 0)

private def branchAt (raw : Bytes) (offset : Nat) : Branch :=
  ⟨natAt raw offset scalarWidth,
    (List.range 3).map (fun i => natAt raw (offset + (i + 1) * scalarWidth) scalarWidth)⟩

def readPacket (raw : Bytes) : Except String Packet := do
  let count ← rowCount raw evidenceWidth
  let totalOffset := headerWidth + count * rowWidth
  let proofOffset := totalOffset + 2 * cipherWidth
  return { inventory := inventoryAt raw count
           total := rowAt raw totalOffset
           proof := (List.range 24).map (fun i => branchAt raw (proofOffset + i * branchWidth)) }

private def branchBytes (b : Branch) : Bytes :=
  scalar b.challenge ++ join (b.values.map scalar)

def packetBytes (packet : Packet) : Bytes :=
  inventoryBytes packet.inventory ++ join (packet.total.map Cipher.bytes) ++
    join (packet.proof.map branchBytes)

end SafeVote.Reconcile.Hidden

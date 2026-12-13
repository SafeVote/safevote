import SafeVote.Reconcile.ChannelTypes

/-! Fixed-width public record for the five-channel selection proof.
The two entry points check the entire frame length before reading its first field. -/
namespace SafeVote.Reconcile.ChannelProof
open Profile

private def pointWidth := 512
private def cipherWidth := 2 * pointWidth
private def scalarWidth := 32
private def branchWidth := (1 + 12) * scalarWidth
private def referenceOffset := 4 + pointWidth
private def vectorOffset := referenceOffset + 3 * 8 * cipherWidth

def catalogueSize := vectorOffset + 7 * 4 * cipherWidth
def closeSize := catalogueSize + 8 * cipherWidth
private def proofOffset := closeSize + 4 * cipherWidth
def packetSize := proofOffset + 3 * origins * branchWidth

private def natAt (raw : Bytes) (offset width : Nat) : Nat :=
  num (raw.extract offset (offset + width))

private def ciphersAt (raw : Bytes) (offset count : Nat) : List Cipher :=
  (List.range count).map fun i =>
    let first := offset + i * cipherWidth
    ⟨natAt raw first pointWidth, natAt raw (first + pointWidth) pointWidth⟩

private def matrixAt (raw : Bytes) (offset rows columns : Nat) : List (List Cipher) :=
  (List.range rows).map fun row => ciphersAt raw (offset + row * columns * cipherWidth) columns

private def closeAt (raw : Bytes) : Close :=
  { catalogue := {
      rotation := natAt raw 0 4
      key := natAt raw 4 pointWidth
      references := matrixAt raw referenceOffset 3 8
      vectors := matrixAt raw vectorOffset 7 4 }
    sources := ciphersAt raw catalogueSize 8 }

def readClose (raw : Bytes) : Except String Close := do
  unless raw.size == closeSize do throw "private.encoding"
  return closeAt raw

private def branchAt (raw : Bytes) (index : Nat) : Hidden.Branch :=
  let first := proofOffset + index * branchWidth
  ⟨natAt raw first scalarWidth,
    (List.range 12).map (fun i => natAt raw (first + (i + 1) * scalarWidth) scalarWidth)⟩

def readPacket (raw : Bytes) : Except String Packet := do
  unless raw.size == packetSize do throw "private.encoding"
  return { closed := closeAt raw, totals := ciphersAt raw closeSize 4,
           proof := (List.range (3 * origins)).map (branchAt raw) }

def packetBytes (packet : Packet) : Bytes :=
  closeBytes packet.closed ++ cipherBytes packet.totals ++
    join (packet.proof.map fun branch => scalar branch.challenge ++ join (branch.values.map scalar))

end SafeVote.Reconcile.ChannelProof

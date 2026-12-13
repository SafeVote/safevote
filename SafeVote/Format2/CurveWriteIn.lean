import SafeVote.Format2.Definition
import SafeVote.Format2.WriteInChunks
import SafeVote.Profile.P384

/-! §6.7 P-384 candidate for a single write-in slot. These operations map
public diagnostic text to plaintext points and recover text from opened
points. The caller supplies NFC text. -/
namespace SafeVote.Format2.CurveWriteIn
open Profile
open Sig.Ecdsa (Point)

private abbrev group := P384.suite

def encodeWord (word : UInt16) : Bytes := group.encode (group.power group.g word.toNat)

/-- Store [j]G for the low byte j, including the identity for zero. -/
private def lowBytes : Std.TreeMap Bytes Nat := Id.run do
  let mut table : Std.TreeMap Bytes Nat := {}
  let mut point := group.one
  for j in [:256] do
    table := table.insert (group.encode point) j
    point := group.mul point group.g
  return table

private def backward := group.power group.gInv 256

/-- At high byte i the lookup asks whether the remaining point is [j]G.
The search bound covers all 65,536 words without a discrete-log table of
that size. -/
private def lookupWord (target : Point) : Option UInt16 := Id.run do
  let mut remaining := target
  for i in [:256] do
    if let some j := lowBytes[(group.encode remaining)]? then
      return some (i * 256 + j).toUInt16
    remaining := group.mul remaining backward
  return none

/-- Confirm a table hit against the input bytes before reporting a word. -/
private def checkedWord (raw : Bytes) : Option {w : UInt16 // encodeWord w = raw} := do
  let point ← P384.decode raw
  let word ← lookupWord point
  if same : encodeWord word = raw then some ⟨word,same⟩ else none

def decodeWord (raw : Bytes) : Option UInt16 := (checkedWord raw).map Subtype.val

/-- Every recovered word re-encodes to exactly the supplied point bytes. -/
theorem decodeWord_ok {raw : Bytes} {w : UInt16} (ok : decodeWord raw = some w) :
    encodeWord w = raw := by
  unfold decodeWord at ok
  cases found : checkedWord raw with
  | none => simp only [found,Option.map_none] at ok; contradiction
  | some result =>
    simp only [found,Option.map_some,Option.some.injEq] at ok
    exact ok ▸ result.property

private def supported (limit : Nat) := 0 < limit && limit ≤ Definition.curveDraftCaps.writeInBytes

private def wordCount (limit : Nat) := (limit + 1) / 2

/-- Pad the UTF-8 bytes of one slot with zeros to its fixed word count. A
two-byte word always puts the earlier byte in the most significant position. -/
def encode (limit : Nat) (text : String) : Option (List Bytes) := do
  guard (supported limit && text.utf8ByteSize ≤ limit && Cbor.isPlain text)
  let data := text.toUTF8
  return (List.range (wordCount limit)).map fun i =>
    let high := data[2*i]?.getD 0
    let low := data[2*i+1]?.getD 0
    encodeWord ((high.toUInt16 <<< 8) ||| low.toUInt16)

/-- Require the exact slot width, recover all its words, then check the
shared UTF-8 and zero-padding rules, including an odd final byte limit. -/
def decode (limit : Nat) (points : List Bytes) : Option String := do
  guard (supported limit)
  let count := wordCount limit
  guard ((points.take (count+1)).length == count)
  let words ← points.mapM decodeWord
  WriteInChunks.decodeName limit (words.map some)

end SafeVote.Format2.CurveWriteIn

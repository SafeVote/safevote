import SafeVote.Format2.OpenTallyWire

/-! Reader boundaries for SVU1. Oversized declarations are refused before any
    payload is copied. Nested SVT1 must end at exactly its canvass checkpoint. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def fixed : Digest := ⟨zeros 32,by decide⟩

private def refused (bytes : Bytes) (reason : String) : IO Unit := do
  match OpenTallyWire.read fixed fixed bytes with
  | .error actual => unless actual == reason do throw (IO.userError s!"expected {reason}, got {actual}")
  | .ok _ => throw (IO.userError s!"unexpected success (expected {reason})")

private def frame (b : Bytes) := word b.size ++ b
private def header (sums units counts : Nat) := "SVU1".toUTF8 ++ word sums ++ word units ++ word counts

private def startPacket (sums units counts : Nat) :=
  header sums units counts ++ word 0 ++ word 0

private def closed (suffixRows : Nat) (finalNote : Bytes) : Bytes :=
  "SVT1".toUTF8 ++ zeros 24 ++ word suffixRows ++ zeros 16 ++ frame finalNote ++ zeros (8*suffixRows)

def main : IO Unit := do
  refused "SVT1".toUTF8 "invalid-wire"
  refused ("SVU1".toUTF8 ++ zeros 11) "invalid-wire"
  refused (header 257 0 0) "limits.exceeded"
  refused (header 128 0 129) "limits.exceeded"
  refused (header 0 257 0) "limits.exceeded"
  refused (header 0 0 0 ++ word (TallyWire.maxBytes+1)) "limits.exceeded"
  refused (header 0 0 0 ++ word 0 ++ word (Log.maxNoteBytes+1)) "limits.exceeded"
  refused (startPacket 0 1 0 ++ word 65) "limits.exceeded"
  refused (startPacket 0 1 0 ++ word 1 ++ word 65) "limits.exceeded"
  refused (startPacket 0 1 0 ++ zeros 8 ++ word 65) "limits.exceeded"
  refused (startPacket 0 1 0 ++ word 1 ++ zeros 8 ++ zeros 8 ++ word 65) "limits.exceeded"
  refused (startPacket 0 1 0 ++ word 1 ++ zeros 8 ++ zeros 8 ++ word 1 ++ word 8 ++ zeros 7) "invalid-wire"
  refused (startPacket 0 1 0 ++ word 1 ++ zeros 8 ++ word 0 ++ word (headerLimit+1)) "limits.exceeded"
  -- With 255 terminal counts, only the first unit can consume a single row.
  refused (startPacket 0 2 255 ++ zeros 8 ++ word 1 ++ zeros 8 ++ word 1) "limits.exceeded"
  -- One actual entry byte already uses part of the 64 MiB body/chunk allowance.
  refused (startPacket 1 0 0 ++ frame (zeros 1) ++ word CountRow.maxBytes) "limits.exceeded"
  let nested := fun prior => header 0 0 0 ++ frame prior ++ word 0
  let withCount := nested (closed 1 ByteArray.empty)
  refused withCount "tally.suffix"
  refused (nested (closed 0 (zeros 1))) "tally.suffix"
  refused (withCount.push 0) "invalid-wire"
  IO.println "SVU1 framing, cumulative row and byte bounds, and exact nested canvass boundary checked."

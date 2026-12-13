import SafeVote.BoundedInput
import SafeVote.Format2.MixPacket

/-! Print the authenticated events file from a synthetic SVU2 election. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def pin (text : String) : Option Digest := do
  guard (text.utf8ByteSize == 64)
  let bytes ← Hash.Sha256.Hex.decode? text
  (DefinitionReport.digest bytes).toOption

def main (args : List String) : IO UInt32 := do
  let [definition, election] := args | return 1
  let some definition := pin definition | return 1
  let some election := pin election | return 1
  try
    let input ← readRequest (← IO.getStdin) MixPacket.maxBytes
    let .ok verified := MixPacket.read definition election input | return 1
    let out ← IO.getStdout
    out.write verified.packet.events
    out.flush
    return 0
  catch _ =>
    return 1

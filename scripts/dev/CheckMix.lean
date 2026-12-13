import SafeVote.BoundedInput
import SafeVote.Format2.MixPacket

/-! Print the authenticated events file from a synthetic SVU2 election. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def pin (text : String) : Option Digest := do
  guard (text.utf8ByteSize == 64)
  let bytes ← Hash.Sha256.Hex.decode? text
  (DefinitionReport.digest bytes).toOption

def main (args : List String) : IO UInt32 := do
  let county := args.head? == some "--county"
  let [definition, election] := (if county then args.drop 1 else args) | return 1
  let some definition := pin definition | return 1
  let some election := pin election | return 1
  try
    let input ← readRequest (← IO.getStdin) MixPacket.maxBytes
    let events := if county then
        (MixPacket.readCounty definition election input).map fun v => v.packet.events
      else
        (MixPacket.read definition election input).map fun v => v.packet.events
    let .ok file := events | return 1
    let out ← IO.getStdout
    out.write file
    out.flush
    return 0
  catch _ =>
    return 1

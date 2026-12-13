import SafeVote.BoundedInput
import SafeVote.Reconcile.ChannelCodec
import SafeVote.Reconcile.ChannelVerify
import ChannelCases
import ChannelFaults
import ChannelPrepare

/-! Test driver for private five-channel preparation and public byte-only
verification. Each private mode authenticates the catalogue once. -/
namespace ChannelProofMain
open SafeVote Profile Reconcile.ChannelProof

private inductive Mode where
  | close | prepare | faults

private def Mode.draws : Mode → Nat
  | .close | .faults => 62
  | .prepare => 339

private def slots := [0, 3, 6, 9, 12, 13, 14]

private def coins (mode : Mode) (raw : Bytes) : Check (Array Nat) := do
  let count := slots.length * mode.draws
  require (raw.size == 32 * count) "private.encoding"
  let values := (Array.range count).map fun i => num (raw.extract (32*i) (32*(i+1)))
  require (values.all (fun s => 0 < s && s < q) && decide values.toList.Nodup) "private.coins"
  return values

private def prepareAll (mode : Mode) (values : Array Nat) : IO Bytes := do
  let data ← ChannelCases.catalogue
  let mut out := ByteArray.empty
  for (slot, i) in slots.zipIdx do
    let draws := (values.extract (i * mode.draws) ((i + 1) * mode.draws)).toList
    match mode with
    | .close | .prepare => out := out ++ (← ChannelPrepare.prepare data slot draws)
    | .faults =>
      let some c := data.cases[slot]? | throw (IO.userError "invalid catalogue")
      let key :: _ := draws | throw (IO.userError "missing key")
      out := out ++ (← ChannelFaults.faults c (power g key) ((draws.drop 53).take 8))
  return out

private def changeTotal (raw : Bytes) : Check Bytes := do
  let packet ← readPacket raw
  return packetBytes {packet with totals := packet.totals.modify 0 fun ct => {ct with b := mul ct.b g}}

private def keyOffset := 4 + 2 * 32
private def signatureOffset := keyOffset + 8 * 32
private def trustSize := signatureOffset + 8 * 64

private def fields (raw : Bytes) (offset width : Nat) : List Bytes :=
  (List.range 8).map fun i => raw.extract (offset + i * width) (offset + (i+1) * width)

private def publicCheck (raw : Bytes) : Check Unit := do
  require (raw.size == trustSize + packetSize) "private.encoding"
  let packet ← readPacket (raw.extract trustSize raw.size)
  let trust : Trust := ⟨num (raw.extract 0 4), raw.extract 4 36, raw.extract 36 keyOffset,
    fields raw keyOffset 32⟩
  verify trust (fields raw signatureOffset 64) packet

private def writeResult : Check Bytes → IO UInt32
  | .ok bytes => do (← IO.getStdout).write bytes; return 0
  | .error reason => do IO.eprintln ("refuse " ++ reason); return 1

private def privateMode (input : IO.FS.Stream) (mode : Mode) : IO UInt32 := do
  match coins mode (← readRequest input (slots.length * mode.draws * 32)) with
  | .error reason => writeResult (.error reason)
  | .ok values =>
    try writeResult (.ok (← prepareAll mode values))
    catch _ => writeResult (.error "private.preparation")

def run (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  match args with
  | ["--close"] => privateMode input .close
  | ["--prepare"] => privateMode input .prepare
  | ["--faults"] => privateMode input .faults
  | ["--changed"] => writeResult (changeTotal (← readRequest input packetSize))
  | ["--verify"] =>
    match publicCheck (← readRequest input (trustSize + packetSize)) with
    | .ok () => IO.println "ok"; return 0
    | .error reason => IO.println ("refuse " ++ reason); return 1
  | _ => IO.eprintln "expected --close, --prepare, --faults, --changed or --verify"; return 2

end ChannelProofMain

def main := ChannelProofMain.run

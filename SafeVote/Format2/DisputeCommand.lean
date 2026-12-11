import SafeVote.BoundedInput
import SafeVote.Format2.Dispute

/-! Bounded private input and public/private projections for the offline
    admission dispute command. The selector and evidence travel on stdin. -/
namespace SafeVote.Format2.DisputeCommand
open Profile
open Lean (Json toJson)

private def headerSize := 44
private def limit := headerSize + DefinitionWire.maxBytes + TallyWire.maxBytes

private def parsePin (s : String) : Option Digest := do
  guard (s.utf8ByteSize == 64)
  let bytes ← Hash.Sha256.Hex.decode? s
  (DefinitionReport.digest bytes).toOption

private def historyName : Dispute.History → String
  | .consistent => "consistent"
  | .extendsPastClose => "extends-past-close"
  | .divergent => "divergent"

private def ballotName : Dispute.Ballot → String
  | .outsideClose => "outside-close"
  | .slotConflict => "slot-conflict"
  | .counted => "counted"
  | .excluded => "excluded"

private def check (pin code : Digest) (includePrivate : Bool) (input : Bytes) : Check String := do
  require (input.size ≤ limit) "limits.exceeded"
  require (headerSize ≤ input.size) "invalid-wire"
  let size := HistoryWire.word input 40
  require (size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  let boundary := headerSize + size
  require (0 < size && boundary < input.size) "invalid-wire"
  require (input.size - boundary ≤ TallyWire.maxBytes) "limits.exceeded"
  -- Both lengths are checked before either evidence packet is copied.
  let admission := input.extract headerSize boundary
  let final := input.extract boundary input.size
  let tracker ← DefinitionReport.digest (input.extract 4 36)
  let finding ← Dispute.verify pin code (HistoryWire.word input 0) tracker
    (HistoryWire.word input 36).toUInt64 admission final
  let hex := Hash.Sha256.Hex.encode
  let fields := [("definitionPin", toJson (hex pin.val)), ("electionCode", toJson (hex code.val)),
    ("history", toJson (historyName finding.history)), ("ballot", toJson (ballotName finding.ballot))]
  let privateFields := if includePrivate then
    [("firstDifference", toJson finding.firstDifference), ("admissionSha256", toJson (hex (sha admission))),
      ("finalSha256", toJson (hex (sha final)))]
    else []
  return (Json.mkObj (fields ++ privateFields)).compress

def run (input : IO.FS.Stream) (args : List String) : IO UInt32 := do
  let some (pin, code, includePrivate) := (do
    let "test" :: d :: e :: flags := args | none
    guard (flags == [] || flags == ["--private"])
    return (← parsePin d, ← parsePin e, !flags.isEmpty))
    | IO.println "refuse invalid-arguments"; return 1
  match check pin code includePrivate (← readRequest input limit) with
  | .ok report => IO.println report; return 0
  | .error reason => IO.println ("refuse " ++ reason); return 1

end SafeVote.Format2.DisputeCommand

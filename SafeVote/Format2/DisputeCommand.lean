import SafeVote.BoundedInput
import SafeVote.Format2.AmendedDispute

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

private def amendedBallotName : AmendedDispute.Ballot → String
  | .outsideClose => "outside-close"
  | .slotConflict => "slot-conflict"
  | .selected => "selected"
  | .excluded => "excluded"

private def pinFields (pin code : Digest) : List (String × Json) :=
  [("definitionPin", toJson (Hash.Sha256.Hex.encode pin.val)),
   ("electionCode", toJson (Hash.Sha256.Hex.encode code.val))]

private def ballotFields (history : Dispute.History) (ballot : String) : List (String × Json) :=
  [("history", toJson (historyName history)), ("ballot", toJson ballot)]

private def fileHash (bytes : Bytes) : Json := toJson (Hash.Sha256.Hex.encode (sha bytes))

private def admissionEnd (input : Bytes) : Check Nat := do
  require (headerSize ≤ input.size) "invalid-wire"
  let size := HistoryWire.word input 40
  require (size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  require (0 < size && headerSize + size ≤ input.size) "invalid-wire"
  return headerSize + size

private def check (amended : Bool) (pin code : Digest) (includePrivate : Bool)
    (input : Bytes) : Check String := do
  require (input.size ≤ limit) "limits.exceeded"
  let boundary ← admissionEnd input
  require (boundary < input.size) "invalid-wire"
  require (input.size - boundary ≤ TallyWire.maxBytes) "limits.exceeded"
  -- Both lengths are checked before either evidence packet is copied.
  let admission := input.extract headerSize boundary
  let final := input.extract boundary input.size
  let tracker ← DefinitionReport.digest (input.extract 4 36)
  let position := HistoryWire.word input 0
  let revision := (HistoryWire.word input 36).toUInt64
  let (fields, first) ← if amended then do
      let f ← AmendedDispute.verify pin code position tracker revision admission final
      pure (ballotFields f.history (amendedBallotName f.ballot), f.firstDifference)
    else do
      let f ← Dispute.verify pin code position tracker revision admission final
      pure (ballotFields f.history (ballotName f.ballot), f.firstDifference)
  let privateFields := if includePrivate then
    [("firstDifference", toJson first), ("admissionSha256", fileHash admission),
      ("finalSha256", fileHash final)]
    else []
  return (Json.mkObj (pinFields pin code ++ fields ++ privateFields)).compress

private def twoLimit := headerSize + DefinitionWire.maxBytes + 2 * (5 + TallyWire.maxBytes)

-- Validate both source boundaries and exact EOF before copying any packet.
-- A present empty source is distinct from a source the operator could not supply.
private def sourceFrame (input : Bytes) (pos : Nat) : Check (Option (Nat × Nat) × Nat) := do
  let some tag := input[pos]? | throw "invalid-wire"
  if tag == 0 then return (none, pos + 1)
  require (tag == 1 && pos + 5 ≤ input.size) "invalid-wire"
  let size := HistoryWire.word input (pos + 1)
  require (size ≤ TallyWire.maxBytes) "limits.exceeded"
  let stop := pos + 5 + size
  require (stop ≤ input.size) "invalid-wire"
  return (some (pos + 5, stop), stop)

private def status (name : String) : String × Json := ("status", toJson name)

private def sourceJson (includePrivate : Bool) (source : Dispute.SourceFinding)
    (bytes : Option Bytes) : Check Json := do
  match source, bytes with
  | .verified finding, some raw =>
    let details := if includePrivate then
      [("firstDifference", toJson finding.firstDifference), ("finalSha256", fileHash raw)] else []
    let fields := ballotFields finding.history (ballotName finding.ballot)
    return Json.mkObj ([status "verified"] ++ fields ++ details)
  | .invalid reason, some _ => return Json.mkObj [status "invalid", ("reason", toJson reason)]
  | .unavailable, none => return Json.mkObj [status "unavailable"]
  | _, _ => throw "invalid-wire"

private def agreementJson : Dispute.FinalAgreement → Json
  | .agreed => Json.mkObj [status "agreed"]
  | .conflict reason => Json.mkObj [status "conflict", ("reason", toJson reason)]
  | .unavailable => Json.mkObj [status "unavailable"]

private def checkTwo (pin code : Digest) (includePrivate : Bool) (input : Bytes) : Check String := do
  require (input.size ≤ twoLimit) "limits.exceeded"
  let boundary ← admissionEnd input
  let (a, next) ← sourceFrame input boundary
  let (b, stop) ← sourceFrame input next
  require (stop == input.size) "invalid-wire"
  let extract (r : Nat × Nat) := input.extract r.1 r.2
  let first := a.map extract
  let second := b.map extract
  let admission := input.extract headerSize boundary
  let tracker ← DefinitionReport.digest (input.extract 4 36)
  let report ← Dispute.verifyTwo pin code (HistoryWire.word input 0) tracker
    (HistoryWire.word input 36).toUInt64 admission first second
  let sources := [← sourceJson includePrivate report.first first,
                  ← sourceJson includePrivate report.second second]
  let hasVerified := [report.first, report.second].any fun
    | .verified _ => true
    | _ => false
  let details := if includePrivate && hasVerified then [("admissionSha256", fileHash admission)] else []
  return (Json.mkObj (pinFields pin code ++
    [("sources", toJson sources), ("agreement", agreementJson report.agreement)] ++ details)).compress

private def runWith (input : IO.FS.Stream) (args : List String) (budget : Nat)
    (verify : Digest → Digest → Bool → Bytes → Check String) : IO UInt32 := do
  let some (pin, code, includePrivate) := (do
    let "test" :: d :: e :: flags := args | none
    guard (flags == [] || flags == ["--private"])
    return (← parsePin d, ← parsePin e, !flags.isEmpty))
    | IO.println "refuse invalid-arguments"; return 1
  let bytes ← readRequest input budget
  match verify pin code includePrivate bytes with
  | .ok report => IO.println report; return 0
  | .error reason => IO.println ("refuse " ++ reason); return 1

def run (input : IO.FS.Stream) (args : List String) (twoSources := false) : IO UInt32 :=
  if twoSources then runWith input args twoLimit checkTwo
  else runWith input args limit (check false)

def runAmended (input : IO.FS.Stream) (args : List String) : IO UInt32 :=
  runWith input args limit (check true)

end SafeVote.Format2.DisputeCommand

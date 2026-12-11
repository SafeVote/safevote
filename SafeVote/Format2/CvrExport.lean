import Lean.Data.Json
import SafeVote.Format2.OpenedBallots
import SafeVote.Format2.ObserverTime

/-! NIST SP 1500-103 v1 CVR JSON for the checked integer open tally. Every
CVR is a final mix row; its public unit supplies the batch. A merged row can
cover contests from different styles, so the export assigns no original
style, precinct, paper sequence, or voter identifier to a row. -/
namespace SafeVote.Format2.CvrExport
open Profile Cbor
open Lean (Json toJson)

def profile := "safevote-cvr-open-v1"

private def obj (kind : String) (fields : List (String × Json)) : Json :=
  Json.mkObj (("@type",toJson ("CVR." ++ kind)) :: fields)

private def localCode (label value : String) : Json :=
  obj "Code" [("Type",toJson "local-level"),("Label",toJson label),("Value",toJson value)]

private def contestId (id : String) := "contest-" ++ id

/-- Option identifiers are unique within their contest. Including the byte
length keeps the two tokens unambiguous even when either contains a dash. -/
private def optionId (contest option : String) : String :=
  s!"selection-{contest.utf8ByteSize}-{contest}-{option}"

private def option (c : Definition.Contest) (o : Definition.OptionLabel) : Check Json := do
  let common := [("@id",toJson (optionId c.shape.id.val o.id.val)),
    ("Code",toJson [localCode o.title o.id.val])]
  match c.kind,o.kind,o.candidate with
  | "measure","choice",none | "measure","blank",none =>
    return obj "BallotMeasureSelection" (("Selection",toJson o.title) :: common)
  | "candidate","candidate",some id =>
    return obj "CandidateSelection" (("CandidateIds",toJson ["candidate-" ++ id.val]) :: common)
  | "candidate","blank",none => return obj "ContestSelection" common
  | _,_,_ => throw "class.unsupported"

private def contest (c : Definition.Contest) : Check Json := do
  let choices ← c.labels.mapM (option c)
  let fields := [("@id",toJson (contestId c.shape.id.val)),("Name",toJson c.title),
    ("Code",toJson [localCode "SafeVote contest" c.shape.id.val]),("VoteVariation",toJson c.variation),
    ("ContestSelection",toJson choices)]
  match c.kind with
  | "measure" => return obj "BallotMeasureContest" fields
  | "candidate" => return obj "CandidateContest" (("VotesAllowed",toJson c.shape.votesAllowed) :: fields)
  | _ => throw "class.unsupported"

private def candidates (definition : Value) : Check (List Json) := do
  let .array fs := definition | throw "class.unsupported"
  let some (Value.array cs) := fs[7]? | throw "class.unsupported"
  cs.mapM fun value => do
    let .array [.text id,.array [.array [.text "en",.text title]],.array [],_] := value
      | throw "class.unsupported"
    return obj "Candidate" [("@id",toJson ("candidate-" ++ id)),("Name",toJson title),
      ("Code",toJson [localCode "SafeVote candidate" id])]

private def votedContest (c : OpenedBallots.Contest) : Json :=
  let choices := c.options.map fun o =>
    let cell := obj "SelectionPosition" [("HasIndication", toJson (if o.mark = 0 then "no" else "yes")),
      ("NumberVotes",toJson o.mark)]
    obj "CVRContestSelection" [("ContestSelectionId",toJson (optionId c.id o.id)),
      ("SelectionPosition",toJson [cell])]
  obj "CVRContest" [("ContestId",toJson (contestId c.id)),("CVRContestSelection",toJson choices)]

private def cvr (electionId : String) (b : OpenedBallots.Ballot) : Json :=
  let audit := Hash.Sha256.Hex.encode b.auditId.val
  let snapshotId := "snapshot-" ++ audit
  let snapshot := obj "CVRSnapshot" [("@id",toJson snapshotId),("Type",toJson "original"),
    ("CVRContest",toJson (b.contests.map votedContest))]
  obj "CVR" [("BallotAuditId",toJson audit),("BatchId",toJson (Hash.Sha256.Hex.encode b.unit.val)),
    ("CVRSnapshot",toJson [snapshot]),("CurrentSnapshotId",toJson snapshotId),
    ("ElectionId",toJson electionId),("CreatingDeviceId",toJson "device-safevote")]

/-- Compact canonical JSON without a line terminator. The caller supplies the
report generation time in UTC and owns the file framing and digest. -/
def render {pin code : Digest} {x : OpenTally.Input} (view : OpenTally.View pin code x)
    (generated : String) : Check String := do
  require (generated.utf8ByteSize == 20 && (ObserverTime.unixSeconds generated).isSome) "export.mismatch"
  let ballots ← OpenedBallots.project view
  let definition := view.closed.definition
  let catalog ← (MixInput.openContests definition).mapM contest
  require (!catalog.isEmpty) "class.unsupported"
  let names ← candidates definition.value
  let electionId := "election-" ++ Hash.Sha256.Hex.encode code.val
  let election := obj "Election" [("@id",toJson electionId),("ElectionScopeId",toJson "scope-election"),
    ("Name",toJson definition.election.title),("Contest",toJson catalog),("Candidate",toJson names),
    ("Code",toJson [localCode "SafeVote definition" (Hash.Sha256.Hex.encode pin.val),
      localCode "SafeVote election" (Hash.Sha256.Hex.encode code.val)])]
  let scope := obj "GpUnit" [("@id",toJson "scope-election"),("Type",toJson "other"),
    ("OtherType",toJson "election reporting scope"),("Name",toJson definition.election.title)]
  let device := obj "ReportingDevice" [("@id",toJson "device-safevote"),("Application",toJson profile)]
  return (obj "CastVoteRecordReport" [("Version",toJson "1.0.0"),("GeneratedDate",toJson generated),
    ("ReportType",toJson ["other"]),("OtherReportType",toJson "verified opened mix rows"),
    ("Election",toJson [election]),("GpUnit",toJson [scope]),
    ("ReportGeneratingDeviceIds",toJson ["device-safevote"]),("ReportingDevice",toJson [device]),
    ("CVR",toJson (ballots.map (cvr electionId))),
    ("Notes",toJson "Opened mix rows in a test election. In a merged batch, zero marks can represent a blank contest or a contest absent from the original style.")]).compress

end SafeVote.Format2.CvrExport

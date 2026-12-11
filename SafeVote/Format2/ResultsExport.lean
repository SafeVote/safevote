import SafeVote.Format2.TallyReport
import SafeVote.Format2.ObserverTime

/-! Deterministic NIST ERR v2 summary for single-district test ballot measures.
    Authority for the data and quorum comes from the same complete SVT1 replay. -/
namespace SafeVote.Format2.ResultsExport
open Profile Cbor
open Lean (Json toJson)

def profile := "safevote-err-measure-v1"

private def obj (kind : String) (fields : List (String × Json)) : Json :=
  Json.mkObj (("@type", toJson ("ElectionResults." ++ kind)) :: fields)

private def english (content : String) : Json :=
  obj "InternationalizedText" [("Text", toJson [
    obj "LanguageString" [("Language", toJson "en"), ("Content", toJson content)]])]

private def externalId (value : String) : Json :=
  obj "ExternalIdentifier" [("Type", toJson "local-level"), ("Value", toJson value)]

private def contest (unit : String) (c : Definition.Contest) (r : Tally.Result) : Check Json := do
  require (c.kind == "measure" && c.labels.all (·.kind == "choice")) "class.unsupported"
  let mut totals := List.replicate c.labels.length 0
  for (g, columns) in r.groups do
    require (g.cells.all (·.unitId.val == unit) && columns.length == totals.length) "export.mismatch"
    totals := List.zipWith (· + ·) totals columns
  let choices := (c.labels.zip totals).zipIdx.map fun ((o,n),i) =>
    obj "BallotMeasureSelection" [
      ("@id", toJson s!"selection-{i + 1}-{c.shape.id.val}"), ("Selection", english o.title),
      ("ExternalIdentifier", toJson [externalId o.id.val]),
      ("VoteCounts", toJson [obj "VoteCounts" [("Count", toJson n), ("GpUnitId", toJson ("unit-" ++ unit)),
        ("Type", toJson "total")]])]
  return obj "BallotMeasureContest" [("@id", toJson ("contest-" ++ c.shape.id.val)),
    ("ElectionDistrictId", toJson ("unit-" ++ unit)), ("Name", toJson c.title),
    ("VoteVariation", toJson c.variation), ("ContestSelection", toJson choices),
    ("ExternalIdentifier", toJson [externalId c.shape.id.val])]

def render {pin code : Digest} (v : TallyReport.View .test pin code)
    (generated : String) : Check String := do
  let d := v.definition.election
  let .array [_,_,_,_,.array [_,_,.text electionType,.text date,.uint 10,.uint 20,_],
      .array [.array [.text unit,.text unitKind,.array [.array [.text "en",.text unitName]],_,_]],
      _,_,_,_,_,_,_] := v.definition.value | throw "class.unsupported"
  require ((ObserverTime.unixSeconds (date ++ "T00:00:00Z")).isSome) "class.unsupported"
  require (electionType == "local" && unitKind == "district") "class.unsupported"
  let contests ← d.contests.mapM fun c => do
    let some r := v.tally.results.find? (·.contest == c.shape.id) | throw "export.mismatch"
    contest unit c r
  let unitId := "unit-" ++ unit
  let election := obj "Election" [("ElectionScopeId", toJson unitId), ("Name", english d.title),
    ("Type", toJson "other"), ("OtherType", toJson electionType), ("StartDate", toJson date),
    ("EndDate", toJson date), ("Contest", toJson contests)]
  let district := obj "ReportingUnit" [("@id", toJson unitId), ("Type", toJson "other"),
    ("OtherType", toJson unitKind), ("Name", english unitName), ("ExternalIdentifier", toJson [externalId unit])]
  let hex := Hash.Sha256.Hex.encode
  let refs := [externalId ("definition-" ++ hex pin.val), externalId ("election-" ++ hex code.val),
    externalId ("checkpoint-" ++ hex v.tally.anchored.log.checkpoint.root)]
  return (obj "ElectionReport" [("Format", toJson "summary-contest"), ("GeneratedDate", toJson generated),
    ("Issuer", toJson "SafeVote test preview"), ("IssuerAbbreviation", toJson "SV"),
    ("SequenceStart", toJson 1), ("SequenceEnd", toJson 1), ("Status", toJson "unofficial-complete"),
    ("IsTest", toJson true), ("VendorApplicationId", toJson profile), ("ExternalIdentifier", toJson refs),
    ("GpUnit", toJson [district]), ("Election", toJson [election])]).compress

end SafeVote.Format2.ResultsExport

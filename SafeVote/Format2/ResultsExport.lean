import SafeVote.Format2.TallyReport
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.ObserverTime
import SafeVote.Format2.ResultsExportWitness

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

private def render {pin code : Digest} (v : TallyReport.View .test pin code)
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

private def verifyRow (a : Authorities.Block) (code : Digest) (file entry body : Bytes) : Check Unit := do
  let e ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ entry
  require (e.rowType.val == "export-row" && e.version == 1 && !e.critical) "encoding.shape"
  require (e.bodyDigest.val == sha body) "row.body-digest"
  require (withinNodes body CountRow.maxNodes 1 0) "limits.exceeded"
  let .ok (.array [.text "results", .bytes digest, sigs]) := Cbor.decode ⟨16,TallyWire.maxBytes⟩ body
    | throw "encoding.shape"
  require (digest.size == 32) "encoding.shape"
  let fields := [Value.text "results", .bytes digest]
  let message := "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array [.bytes code.val,.text "export-row",.uint 1,.array fields])
  require (e.id.val == sha message) "row.id"
  require (Cbor.encode (.array e.publicFields) == Cbor.encode (.array fields)) "row.public"
  let .ok members := CountRow.signaturesCodec.dec sigs | throw "encoding.shape"
  let ctx := "sv2/mldsa65-p384-slh192s/export-row".toUTF8
  let some _ := Close.quorum a "canvass" ctx message (members.val.map fun (i,b) => (i,b.val))
    | throw "export.signature"
  require (digest == sha file) "export.mismatch"

inductive Mode where
  | render | detached | witnessed
  deriving DecidableEq

private def signedLimit := 12 + 2 * TallyWire.maxBytes + Log.maxEntryBytes

def Mode.limit : Mode → Nat
  | .render => TallyWire.maxBytes
  | .detached => signedLimit
  | .witnessed => signedLimit + 4 + ResultsExportWitness.maxBytes

private def packet (mode : Mode) : PacketReader.Reader (Bytes × Bytes × Bytes × Option Bytes) := do
  let svt ← PacketReader.frame TallyWire.maxBytes false
  let entry ← PacketReader.frame Log.maxEntryBytes false
  let body ← PacketReader.frame TallyWire.maxBytes false
  let proof ← if mode = .witnessed then some <$> PacketReader.frame ResultsExportWitness.maxBytes false
    else pure none
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (svt,entry,body,proof)

def run (op : Mode) (generated : String) (mode : UInt32) (pin code input : Bytes) : Check String := do
  require (mode == 0 && (ObserverTime.unixSeconds generated).isSome) "invalid-arguments"
  require (input.size ≤ op.limit) "limits.exceeded"
  let (svt,entry,body,proof) ← if op = .render then pure (input,ByteArray.empty,ByteArray.empty,none)
    else (·.1) <$> (packet op).run {input}
  let pin ← DefinitionReport.digest pin
  let code ← DefinitionReport.digest code
  let view ← TallyReport.read .test pin code svt
  let json ← render view generated
  let authorities := view.definition.election.authorities
  if op ≠ .render then verifyRow authorities code (json.toUTF8.push 10) entry body
  if let some raw := proof then
    let _ ← ResultsExportWitness.verify authorities.trust view.tally.anchored.log.checkpoint entry raw
  return json

def limit (signed : Bool) := (if signed then Mode.detached else .render).limit

def check (signed : Bool) := run (if signed then .detached else .render)

end SafeVote.Format2.ResultsExport

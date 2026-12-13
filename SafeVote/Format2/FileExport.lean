import SafeVote.Format2.OpenTallyWire
import SafeVote.Format2.CvrExport
import SafeVote.Format2.PrintExport
import SafeVote.Format2.ResultsExport
import SafeVote.Format2.RecordExport
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.ResultsExportWitness

/-! A verifier reproduces the file from the checked election. The signed
    statement binds its exact bytes, including the LF written by IO.println.
    A later checkpoint can additionally authenticate the entry's placement. -/
namespace SafeVote.Format2.FileExport
open Profile Cbor

inductive Kind where
  | results | participation | events | cvr | paper
  deriving DecidableEq

def Kind.token : Kind → String
  | .cvr => "cvr"
  | .paper => "print"
  | .results => "results"
  | .participation => "participation"
  | .events => "events"

inductive Mode where
  | render | detached | witnessed
  deriving DecidableEq

def operation? (op : String) : Option (Kind × Mode) := do
  for k in [Kind.results, .participation, .events, .cvr, .paper] do
    if op == "export-" ++ k.token then return (k, .render)
    if op == "verify-" ++ k.token ++ "-export" then return (k, .detached)
    if op == "verify-witnessed-" ++ k.token ++ "-export" then return (k, .witnessed)
  none

def Kind.dated : Kind → Bool
  | .results | .cvr => true
  | _ => false

def Kind.recordLimit : Kind → Nat
  | .cvr | .paper => OpenTallyWire.maxBytes
  | _ => TallyWire.maxBytes

def limit (k : Kind) (op : Mode) : Nat :=
  if op = .render then k.recordLimit
  else 12 + k.recordLimit + TallyWire.maxBytes + Log.maxEntryBytes +
    (if op = .witnessed then 4 + ResultsExportWitness.maxBytes else 0)

/-- Check the signed file digest with the election’s canvass roster. -/
def verifyRow (kind : Kind) (a : Authorities.Block) (code : Digest) (file entry body : Bytes) : Check Unit := do
  let e ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ entry
  require (e.rowType.val == "export-row" && e.version == 1 && !e.critical) "encoding.shape"
  require (e.bodyDigest.val == sha body) "row.body-digest"
  require (withinNodes body CountRow.maxNodes 1 0) "limits.exceeded"
  let .ok (.array [.text label, .bytes digest, sigs]) := Cbor.decode ⟨16,TallyWire.maxBytes⟩ body
    | throw "encoding.shape"
  require (label == kind.token && digest.size == 32) "encoding.shape"
  let fields := [Value.text kind.token, .bytes digest]
  let message := "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array [.bytes code.val,.text "export-row",.uint 1,.array fields])
  require (e.id.val == sha message) "row.id"
  require (Cbor.encode (.array e.publicFields) == Cbor.encode (.array fields)) "row.public"
  let .ok members := CountRow.signaturesCodec.dec sigs | throw "encoding.shape"
  let ctx := "sv2/mldsa65-p384-slh192s/export-row".toUTF8
  let some _ := Close.quorum a "canvass" ctx message (members.val.map fun (i,b) => (i,b.val))
    | throw "export.signature"
  require (digest == sha file) "export.mismatch"

private def packet (k : Kind) (mode : Mode) : PacketReader.Reader (Bytes × Bytes × Bytes × Option Bytes) := do
  let record ← PacketReader.frame k.recordLimit false
  let entry ← PacketReader.frame Log.maxEntryBytes false
  let body ← PacketReader.frame TallyWire.maxBytes false
  let proof ← if mode = .witnessed then some <$> PacketReader.frame ResultsExportWitness.maxBytes false
    else pure none
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (record,entry,body,proof)

/-- Carry the authorities and checkpoint from the same replay as the file. -/
private structure File where
  content : String
  authorities : Authorities.Block
  checkpoint : Log.Checkpoint

private def reproduce (kind : Kind) (generated : String) (pin code : Digest) (record : Bytes) :
    Check File := do
  match kind with
  | .cvr | .paper =>
    let ⟨_,view⟩ ← OpenTallyWire.read pin code record
    let content ← if kind == .cvr then CvrExport.render view generated else PrintExport.render view
    return ⟨content,view.closed.definition.election.authorities,view.tally.anchored.log.checkpoint⟩
  | .results | .participation | .events =>
    let view ← TallyReport.read .test pin code record
    let content ← if kind == .results then ResultsExport.render view generated
      else if kind == .participation then RecordExport.participation view
      else RecordExport.events view
    return ⟨content,view.definition.election.authorities,view.tally.anchored.log.checkpoint⟩

def run (kind : Kind) (op : Mode) (generated : String) (mode : UInt32)
    (pin code input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  if kind.dated then require (ObserverTime.unixSeconds generated).isSome "invalid-arguments"
  else require generated.isEmpty "invalid-arguments"
  require (input.size ≤ limit kind op) "limits.exceeded"
  let (record,entry,body,proof) ← if op = .render then pure (input,ByteArray.empty,ByteArray.empty,none)
    else (·.1) <$> (packet kind op).run {input}
  let pin ← DefinitionReport.digest pin
  let code ← DefinitionReport.digest code
  let file ← reproduce kind generated pin code record
  if op ≠ .render then verifyRow kind file.authorities code (file.content.toUTF8.push 10) entry body
  if let some raw := proof then
    let _ ← ResultsExportWitness.verify file.authorities.trust file.checkpoint entry raw
  return file.content

end SafeVote.Format2.FileExport

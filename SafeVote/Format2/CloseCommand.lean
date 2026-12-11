import SafeVote.Format2.CloseProducer
import SafeVote.Format2.RecordCommand
import SafeVote.Format2.SumProducer
import SafeVote.Format2.TallyEncode

/-! Native test operator. Validate every signed entry and the entire prefix
    before requesting its checkpoint. A proposal alone never produces an
    election result. The note must sign the exact proposed text. -/
namespace SafeVote.Format2.CloseCommand
open Profile PacketReader
open Lean (Json toJson)

inductive Operation where
  | voting | enrolledVoting | canvass | propose | confirm | countPrefix | proposeCount | confirmCount

def limit : Operation → Nat
  | .enrolledVoting => 32 + 4 + TallyWire.maxBytes
  | .countPrefix => 4 + 2 * TallyWire.maxBytes
  | .proposeCount | .confirmCount => 8 + 2 * TallyWire.maxBytes + Log.maxNoteBytes
  | _ => 24 + DefinitionWire.maxBytes + 2 * (Log.maxEntryBytes + headerLimit) + Log.maxNoteBytes

private def field (cap : Nat) : Reader Bytes := do
  let b ← frame cap false
  unless !b.isEmpty do throw "invalid-wire"
  return b

private def pair : Reader (Bytes × Bytes) := do
  return (← field Log.maxEntryBytes, ← field headerLimit)

private def rows : Reader (List TallyLog.Row) := do
  let s ← get
  unless s.input.size - s.pos ≤ TallyWire.maxBytes do throw "limits.exceeded"
  let mut result := #[]
  for _ in [:256] do
    let now ← get
    if now.pos == now.input.size then break
    result := result.push (TallyLog.Row.mk (← field Log.maxEntryBytes) (← field TallyWire.maxBytes))
  unless !result.isEmpty do throw "tally.rows"
  return result.toList

private def matchNote (text note : Bytes) : Check Unit := do
  let some signed := Log.readNote note | throw "log.checkpoint"
  require (signed.text == text) "log.checkpoint"

/-- Authenticate an ordered prefix against the exact close. Return only the
    framed unsigned statements so the caller can match its original request.
    A partial prefix cannot authorize a checkpoint. -/
private def countPrefix (pin code : Digest) (closed : Bytes) (rs : List TallyLog.Row) :
    Check (String × Bytes) := do
  let e ← SumProducer.read pin code closed
  let suffix : TallyLog.Input := ⟨.empty,rs⟩
  let _ ← RollPrefix.project (suffix.fullRows e.base)
  let _ ← Tally.orderedPrefix e.verified rs
  let chunks ← rs.mapM fun r => do
    let entry ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ r.raw
    let body ← CountRow.bind 1 code entry r.body
    let raw := Cbor.encode (.array (CountRow.statement body))
    return [fixed 4 raw.size, raw]
  let fields := chunks.flatten
  require (fields.foldl (fun n b => n + b.size) 0 ≤ TallyWire.maxBytes) "limits.exceeded"
  return ("statements", join fields)

private def count (pin code : Digest) (closed : Bytes) (note : Option Bytes)
    (rs : List TallyLog.Row) : Check (String × Bytes) := do
  let e ← SumProducer.read pin code closed
  let suffix : TallyLog.Input := ⟨note.getD .empty,rs⟩
  let entries := suffix.entries e.base
  let origin := e.definition.election.authorities.trust.origin
  let some text := Log.printCheckpoint ⟨origin,entries.length,Log.mth entries,[]⟩
    | throw "log.checkpoint"
  match note with
  | none =>
    let _ ← RollPrefix.project (suffix.fullRows e.base)
    let _ ← Tally.candidate e.verified rs
    let _ ← TallyEncode.encode e.raw e.base suffix
    return ("checkpoint",text)
  | some signed =>
    matchNote text signed
    let _ ← Tally.verify e.verified suffix
    let raw ← TallyEncode.encode e.raw e.base suffix
    return ("tally",raw)

/-- Check the advertised signing key before exposing the statement to the
    test voting signer. The signed row still needs full verification. -/
def enrolledVoting {pin code : Digest} {x : AdmissionWire.Input}
    (v : AdmissionReport.Checked .test pin code x) (expected : Digest) : Check Bytes :=
  if RecordCommand.enrolled v.timeline.start.checked.election.authorities "voting" expected
  then CloseProducer.voting v else .error "row.signature"

theorem enrolledVoting_ok {pin code expected : Digest} {x : AdmissionWire.Input}
    (v : AdmissionReport.Checked .test pin code x) {raw : Bytes}
    (ok : enrolledVoting v expected = .ok raw) :
    let a := v.timeline.start.checked.election.authorities
    CloseProducer.voting v = .ok raw ∧ Close.threshold a "voting" = 1 ∧
      ∃ key, (Close.recordKeys a "voting")[RecordCommand.signerIndex.toNat]? = some key ∧
        sha key = expected.val := by
  unfold enrolledVoting at ok
  split at ok
  next h => exact ⟨ok, (RecordCommand.enrolled_iff ..).mp h⟩
  next => contradiction

private def run (op : Operation) (pin code : Digest) : Reader (String × Bytes) := do
  if let .enrolledVoting := op then
    let cursor ← get
    unless cursor.pos + 32 ≤ cursor.input.size do throw "invalid-wire"
    let expected ← liftM (DefinitionReport.digest (cursor.input.extract cursor.pos (cursor.pos + 32)))
    set {cursor with pos := cursor.pos + 32}
    let x ← liftM (AdmissionWire.read (← field TallyWire.maxBytes))
    let v ← liftM (AdmissionReport.verify .test pin code x)
    return ("statement", ← liftM (enrolledVoting v expected))
  let input ← field TallyWire.maxBytes
  match op with
  | .countPrefix => liftM (countPrefix pin code input (← rows))
  | .proposeCount => liftM (count pin code input none (← rows))
  | .confirmCount =>
    let note ← field Log.maxNoteBytes
    liftM (count pin code input (some note) (← rows))
  | _ =>
    let x ← liftM (AdmissionWire.read input)
    let v ← liftM (AdmissionReport.verify .test pin code x)
    match op with
    | .voting => return ("statement", ← liftM (CloseProducer.voting v))
    | .canvass => return ("statement", ← liftM (CloseProducer.canvass v (← pair)))
    | .propose | .confirm =>
      let vote ← pair
      let canvass ← pair
      let text ← liftM (CloseProducer.checkpoint v vote canvass)
      if let .confirm := op then
        let note ← field Log.maxNoteBytes
        liftM (matchNote text note)
        let raw ← liftM (TallyEncode.closed x vote canvass note)
        let _ ← liftM (SumProducer.read pin code raw)
        return ("closed",raw)
      return ("checkpoint",text)
    | _ => throw "invalid-arguments"

def check (op : Operation) (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size ≤ limit op) "limits.exceeded"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let ((name,raw),s) ← (run op pin code).run {input}
  require (s.pos == input.size) "invalid-wire"
  let some encoded := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return (Json.mkObj [(name,toJson encoded)]).compress
end SafeVote.Format2.CloseCommand

import SafeVote.Format2.CloseProducer
import SafeVote.Format2.RecordCommand
import SafeVote.Format2.CountSession
import SafeVote.Format2.AmendedCanvass
import SafeVote.Format2.Recording
import SafeVote.Format2.TallyEncode

/-! Native test operator. Validate every signed entry and the entire prefix
    before requesting its checkpoint. A proposal alone never produces an
    election result. The note must sign the exact proposed text. -/
namespace SafeVote.Format2.CloseCommand
open Profile PacketReader
open Lean (Json toJson)

inductive Operation where
  | witnessRoster | voting | enrolledVoting | canvass | enrolledCanvass | propose | confirm
  | openVoting | openCanvass | openPropose | openConfirm
  | countPrefix | openSumPrefix | proposeCount | confirmCount

def limit : Operation → Nat
  | .witnessRoster => 4 + TallyWire.maxBytes
  | .enrolledVoting => 32 + 4 + TallyWire.maxBytes
  | .enrolledCanvass => 32 + 12 + TallyWire.maxBytes + Log.maxEntryBytes + headerLimit
  | .countPrefix | .openSumPrefix => 4 + 2 * TallyWire.maxBytes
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

private def signedSums {caps pin code} (e : TallyWire.Closed caps pin code)
    (rs : List TallyLog.Row) : Check (String × Bytes) := do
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

/-- A mixer receives all the authenticated sums for this open election.
    No partial set can be handed off as the cross-check for the opened ballots. -/
def checkedOpenSums (pin code : Digest) (closed : Bytes) (rs : List TallyLog.Row) :
    Check (TallyWire.Closed Definition.openPreviewCaps pin code × (String × Bytes)) := do
  let e ← SumProducer.readOpen pin code closed
  require (rs.length == (Tally.declared e.definition).length) "tally.rows"
  return (e, ← signedSums e rs)

/-- Authenticate an ordered prefix against the exact close. Return only the
    framed unsigned statements so the caller can match its original request.
    A partial prefix cannot authorize a checkpoint. -/
private def countPrefix (pin code : Digest) (closed : Bytes) (rs : List TallyLog.Row) :
    Check (String × Bytes) := do
  if SumProducer.isAmended closed then
    let v ← AmendedCanvass.verify .test pin code (← AmendedCanvass.read closed)
    let mut state ← CountSession.Amended.start v
    let mut chunks := #[]
    let mut size := 0
    require (!rs.isEmpty) "tally.rows"
    for r in rs do
      let (next,raw) ← state.step r
      size := size + 4 + raw.size
      require (size ≤ TallyWire.maxBytes) "limits.exceeded"
      chunks := (chunks.push (fixed 4 raw.size)).push raw
      state := next
    return ("statements",join chunks.toList)
  signedSums (← SumProducer.read pin code closed) rs

/-- Keep the exact signed SVC1 bytes. Bound the complete envelope before
    allocating it, including the row length words and witness note. -/
private def amendedPacket (closed : Bytes) (suffix : TallyLog.Input) : Check Bytes := do
  let frame := fun (b : Bytes) => [fixed 4 b.size,b]
  require (TallyLog.fits suffix) "limits.exceeded"
  let chunks := ["SVX1".toUTF8, fixed 4 suffix.rows.length] ++ frame closed ++ frame suffix.note ++
    suffix.rows.flatMap (fun r => frame r.raw ++ frame r.body)
  require (chunks.foldl (fun n b => n + b.size) 0 ≤ TallyWire.maxBytes) "limits.exceeded"
  return join chunks

private def count (pin code : Digest) (closed : Bytes) (note : Option Bytes)
    (rs : List TallyLog.Row) : Check (String × Bytes) := do
  if SumProducer.isAmended closed then
    let base ← AmendedCanvass.read closed
    let v ← AmendedCanvass.verify .test pin code base
    let suffix : TallyLog.Input := ⟨note.getD .empty,rs⟩
    let entries := suffix.entries base.lifecycle
    let origin := v.audit.timeline.start.checked.election.authorities.trust.origin
    let some text := Log.printCheckpoint ⟨origin,entries.length,Log.mth entries,[]⟩
      | throw "log.checkpoint"
    match note with
    | none =>
      let _ ← RollPrefix.project (suffix.fullRows base.lifecycle)
      let _ ← AmendedTally.candidate v rs
      let _ ← amendedPacket closed suffix
      return ("checkpoint",text)
    | some signed =>
      matchNote text signed
      let _ ← AmendedTally.verify v suffix
      return ("tally", ← amendedPacket closed suffix)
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

/-- The predecessor determines both the authority and the statement.
    A canvass request must carry the signed voting row. -/
inductive Stage where
  | voting
  | canvass (vote : Bytes × Bytes)

def Stage.role : Stage → String
  | .voting => "voting"
  | .canvass _ => "canvass"

def Stage.statement {pin code : Digest} {x : AdmissionWire.Input}
    (stage : Stage) (v : AdmissionReport.Checked .test pin code x) : Check Bytes :=
  match stage with
  | .voting => CloseProducer.voting v
  | .canvass vote => CloseProducer.canvass v vote

def enrolledClose {pin code : Digest} {x : AdmissionWire.Input}
    (stage : Stage) (v : AdmissionReport.Checked .test pin code x) (expected : Digest) : Check Bytes :=
  if RecordCommand.enrolled v.timeline.start.checked.election.authorities stage.role expected
  then stage.statement v else .error "row.signature"

theorem enrolledClose_ok {pin code expected : Digest} {x : AdmissionWire.Input}
    (stage : Stage) (v : AdmissionReport.Checked .test pin code x) {raw : Bytes}
    (ok : enrolledClose stage v expected = .ok raw) :
    let a := v.timeline.start.checked.election.authorities
    stage.statement v = .ok raw ∧ Close.threshold a stage.role = 1 ∧
      ∃ key, (Close.recordKeys a stage.role)[RecordCommand.signerIndex.toNat]? = some key ∧
        sha key = expected.val := by
  unfold enrolledClose at ok
  split at ok
  next h => exact ⟨ok, (RecordCommand.enrolled_iff ..).mp h⟩
  next => contradiction

private def enrolled (pin code : Digest) (stage : Reader Stage) : Reader (String × Bytes) := do
  let cursor ← get
  unless cursor.pos + 32 ≤ cursor.input.size do throw "invalid-wire"
  let expected ← liftM (DefinitionReport.digest (cursor.input.extract cursor.pos (cursor.pos + 32)))
  set {cursor with pos := cursor.pos + 32}
  let x ← liftM (AdmissionWire.read (← field TallyWire.maxBytes))
  let v ← liftM (AdmissionReport.verify .test pin code x)
  return ("statement", ← liftM (enrolledClose (← stage) v expected))

/-- The supervised poll has one intake key and one required witness.
    Return their ordered names and public keys from the authenticated history. -/
def witnessRoster (t : Log.CheckpointTrust) : Check Bytes := do
  let [(name, key)] := t.witnesses | throw "log.definition"
  require (t.threshold == 1) "log.definition"
  return join ([t.origin, t.intake, name, key].flatMap fun b => [fixed 4 b.size, b])

theorem witnessRoster_ok (t : Log.CheckpointTrust) {raw : Bytes}
    (ok : witnessRoster t = .ok raw) :
    t.threshold = 1 ∧ ∃ name key, t.witnesses = [(name, key)] ∧
      raw = join ([t.origin, t.intake, name, key].flatMap fun b => [fixed 4 b.size, b]) := by
  unfold witnessRoster at ok
  split at ok
  next name key h =>
    by_cases ht : t.threshold = 1
    · exact ⟨ht, name, key, h, by simpa [require, ht, pure, bind, Except.bind, Except.pure] using ok.symm⟩
    · simp [require, ht, bind, Except.bind] at ok
  next => contradiction

/-- Keep the original SVA1 bytes' attachments and revisions. Both close bodies
travel in SVC1. Authenticate the actual returned packet under the original pins. -/
private def amendedClose (pin code : Digest) (sourceSize : Nat) (x : AdmissionWire.Input)
    (vote canvass : Bytes × Bytes) (note : Bytes) : Check Bytes := do
  -- Replacing the note leaves its framing word. Two new entries and two
  -- lifecycle bodies add four more words after the twelve-byte SVC1 header.
  let size := sourceSize - x.rules.note.size + note.size + 28 +
    vote.1.size + canvass.1.size + vote.2.size + canvass.2.size
  require (size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  let entries := [vote.1, canvass.1]
  let rules := {x.rules with note, entries := x.rules.entries ++ entries}
  let extended := {x with rules, rows := x.rows ++ entries.map fun raw => ⟨raw,none⟩}
  let fields := [Recording.encode extended, vote.2, canvass.2]
  let raw := join (["SVC1".toUTF8, fixed 4 2] ++ fields.flatMap fun b => [fixed 4 b.size, b])
  require (raw.size == size) "invalid-wire"
  let decoded ← AmendedCanvass.read raw
  let _ ← AmendedCanvass.verify .test pin code decoded
  return raw

private def run (op : Operation) (pin code : Digest) : Reader (String × Bytes) := do
  if let .enrolledVoting := op then return ← enrolled pin code (pure .voting)
  if let .enrolledCanvass := op then return ← enrolled pin code (.canvass <$> pair)
  let input ← field TallyWire.maxBytes
  match op with
  | .openSumPrefix => liftM (Prod.snd <$> checkedOpenSums pin code input (← rows))
  | .countPrefix => liftM (countPrefix pin code input (← rows))
  | .proposeCount => liftM (count pin code input none (← rows))
  | .confirmCount =>
    let note ← field Log.maxNoteBytes
    liftM (count pin code input (some note) (← rows))
  | _ =>
    let x ← liftM (AdmissionWire.read input)
    let source : CloseProducer.Source pin code x ← match op with
      | .openVoting | .openCanvass | .openPropose | .openConfirm =>
        pure (.opened (← liftM (OpenAdmission.check pin code x)))
      | _ => pure (.ordinary (← liftM (AdmissionReport.verify .test pin code x)))
    match op with
    | .witnessRoster => return ("roster", ← liftM (witnessRoster source.authorities.trust))
    | .voting | .openVoting => return ("statement", ← liftM source.voting)
    | .canvass | .openCanvass => return ("statement", ← liftM (source.canvass (← pair)))
    | .propose | .openPropose | .confirm | .openConfirm =>
      let vote ← pair
      let canvass ← pair
      let text ← liftM (source.checkpoint vote canvass)
      match op with
      | .confirm | .openConfirm =>
        let note ← field Log.maxNoteBytes
        liftM (matchNote text note)
        if let .ordinary _ := source then
          unless x.rules.changes.isEmpty do
            return ("closed", ← liftM (amendedClose pin code input.size x vote canvass note))
        let raw ← liftM (TallyEncode.closed x vote canvass note)
        match source with
        | .opened _ => discard <| liftM (SumProducer.readOpen pin code raw)
        | .ordinary _ => discard <| liftM (SumProducer.read pin code raw)
        return ("closed",raw)
      | _ => return ("checkpoint",text)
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

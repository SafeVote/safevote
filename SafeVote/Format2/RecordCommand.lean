import SafeVote.Format2.OpenCountRow
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.TallyWire
import Lean.Data.Json

/-! Local test signers only see canonical messages. Matching an attachment
    is separate from authorizing it under the verified election authorities. -/
namespace SafeVote.Format2.RecordCommand
open Profile Cbor PacketReader
open Lean (Json toJson)

inductive Op where
  | prepare | attach | compare

/-- The local attach operation produces exactly one signature at this zero-based index. -/
def signerIndex : UInt64 := 0

/-- The local producer fills exactly one signature slot. The authority block
    comes from the verified election definition, never from the signing port. -/
def enrolled (a : Authorities.Block) (kind : String) (expected : Digest) : Bool :=
  Close.threshold a kind == 1 &&
    ((Close.recordKeys a kind)[signerIndex.toNat]?).any (fun key => sha key == expected.val)

theorem enrolled_iff (a : Authorities.Block) (kind : String) (expected : Digest) :
    enrolled a kind expected = true ↔ Close.threshold a kind = 1 ∧
      ∃ key, (Close.recordKeys a kind)[signerIndex.toNat]? = some key ∧
        sha key = expected.val := by
  unfold enrolled
  cases (Close.recordKeys a kind)[signerIndex.toNat]? <;> simp

def maxBytes := 12 + 2 * TallyWire.maxBytes + Log.maxEntryBytes

private def parse (op : Op) : Reader (Bytes × Bytes × Bytes) := do
  let raw ← frame TallyWire.maxBytes false
  let (entry,body) ← match op with
    | .prepare => pure (ByteArray.empty,ByteArray.empty)
    | .attach => do
      let sig ← frame 19629 false
      unless sig.size == 19629 do throw "invalid-wire"
      pure (ByteArray.empty,sig)
    | .compare => do pure (← frame Log.maxEntryBytes false,← frame TallyWire.maxBytes false)
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (raw,entry,body)

private def matched (code : Digest) (raw entry body : Bytes) : Check Unit := do
  let e ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ entry
  let statement ← match e.rowType.val with
    | "close-row" => do pure (Close.statement (← Close.bind 1 code e body))
    | "count-row" =>
      match e.publicFields with
      | [.text _,.text "open"] => do
        let bound ← OpenCountRow.bind code entry body
        pure (CountPath.statement (.opened bound.body))
      | _ => do pure (CountRow.statement (← CountRow.bind 1 code e body))
    | _ => throw "class.unsupported"
  require (Cbor.encode (.array statement) == raw) "row.mismatch"

private def encoded (raw : Bytes) : Check Json := do
  let some s := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return toJson s

def check (op : Op) (mode : UInt32) (election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size ≤ maxBytes) "limits.exceeded"
  let code ← DefinitionReport.digest election
  let ((raw,entry,sig),_) ← (parse op).run {input}
  if let .compare := op then
    matched code raw entry sig
    return (Json.mkObj [("check",toJson "matched")]).compress
  require (withinNodes raw CountRow.maxNodes 1 0) "limits.exceeded"
  let .ok (.array fields) := Cbor.decode ⟨16,TallyWire.maxBytes⟩ raw | throw "invalid-wire"
  let packed : Value := .array (fields ++ [.array [.array [.uint signerIndex,.bytes sig]]])
  let (role,kind,message,projection) ← match fields with
    | [.text name,.uint _,.bytes _,.array []] => do
      require (name == "voting" || name == "canvass") "class.unsupported"
      let .ok b := Close.codec.dec packed | throw "invalid-wire"
      pure (name,Token.of "close-row",Close.signingInput 1 code b,Close.publicFields b)
    | [.text _,.text "sum",.array _,.array []] => do
      let .ok b := CountRow.codec.dec packed | throw "invalid-wire"
      pure ("count",Token.of "count-row",CountRow.signingInput 1 code b,CountRow.publicFields b)
    | [.text _,.text "open",.array _,.array _,.array [],.array _] => do
      let .ok (.opened b) := CountPath.codec.dec packed | throw "invalid-wire"
      pure ("count",Token.of "count-row",OpenCountRow.message code b,CountPath.publicFields (.opened b))
    | _ => throw "class.unsupported"
  if let .prepare := op then
    return (Json.mkObj [("role",toJson role),("message",← encoded message)]).compress
  let body := Cbor.encode packed
  require (body.size ≤ TallyWire.maxBytes) "limits.exceeded"
  let row : LogEntry := ⟨kind,1,true,ContestProof.digest message,ContestProof.digest body,projection⟩
  let encodedEntry := LogEntry.codec.encode row
  matched code raw encodedEntry body
  return (Json.mkObj [("entry",← encoded encodedEntry),("body",← encoded body)]).compress

end SafeVote.Format2.RecordCommand

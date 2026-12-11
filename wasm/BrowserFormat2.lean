import SafeVote.Format2.Recorded
import SafeVote.Format2.TallyReport
import SafeVote.Format2.Disposition
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.OpeningReport
import SafeVote.Format2.ObserverHistory
import SafeVote.Format2.Pending
import SafeVote.Format2.AmendedCanvass
import SafeVote.Format2.AmendedTally
import SafeVote.Format2.AmendedAgreement
import SafeVote.Format2.AgreementReport
import SafeVote.Format2.Review
import SafeVote.Log.Policy

/-! Binary inputs for the experimental browser verifier. No diagnostic
    renderers, example schemas or JSON commands. Trust comes from the caller. -/
namespace SafeVote.BrowserFormat2
open Cbor

private def checked {α : Type} (size : Nat) (result : Except Refusal α) : String :=
  match result with
  | .error e => "refuse " ++ e.code
  | .ok _ => s!"accept {size}"

/-- The byte count is useful when checking a prefix in a larger buffer.
    Report the leaf only after the complete entry has passed its codec. -/
@[export sv_format2_cbor]
def check (op depth limit : UInt32) (input : ByteArray) : String :=
  let limits : Limits := { depth := depth.toNat, size := limit.toNat }
  match op.toNat with
  | 0 => checked input.size (decode limits input)
  | 1 =>
    match decodePrefix limits input with
    | .error e => "refuse " ++ e.code
    | .ok (_, rest) => s!"accept {input.size - rest.size}"
  | 2 => checked input.size (Codec.token.decode limits input)
  | 3 => checked input.size ((Codec.text limits.size).decode limits input)
  | 4 =>
    match Format2.LogEntry.decode limits input with
    | .error code => "refuse " ++ code
    | .ok _ => s!"accept {input.size} {Hash.Sha256.Hex.encode (Log.leafHash input)}"
  | _ => "refuse unsupported"

/-- Host framing only: the two digests, then the consecutive proof hashes.
    For inclusion these are the leaf and root. For consistency both are roots. -/
@[export sv_format2_proof]
def proof (op : UInt32) (a b : UInt64) (input : ByteArray) : Bool := Id.run do
  if a.toNat > Log.maxNumber || b.toNat > Log.maxNumber ||
      input.size < 64 || input.size % 32 != 0 || input.size > 66 * 32 then return false
  let first := input.extract 0 32
  let second := input.extract 32 64
  let path := (List.range ((input.size - 64) / 32)).map fun i =>
    input.extract (64 + i * 32) (96 + i * 32)
  match op.toNat with
  | 0 => return Log.verifyInclusion a.toNat b.toNat first path second
  | 1 => return Log.verifyConsistency a.toNat b.toNat first second path
  | _ => return false

/- Host framing only. Each name and public key has a two-byte big-endian
   length. The complete signed note occupies the rest of the input. -/
private def field (input : ByteArray) (pos bound : Nat) : Option (ByteArray × Nat) := do
  guard (pos + 2 ≤ input.size)
  let start := pos + 2
  let n := Profile.num (input.extract pos start)
  guard (n ≤ bound && start + n ≤ input.size)
  return (input.extract start (start + n), start + n)

private def unpack (count threshold : Nat) (input : ByteArray) :
    Option (Log.CheckpointTrust × ByteArray) := do
  guard (count ≤ 256 && threshold ≤ 256)
  let (origin, p) ← field input 0 255
  let (intake, start) ← field input p 4096
  let mut pos := start
  let mut witnesses := #[]
  for _ in [:count] do
    let (name, q) ← field input pos 255
    let (key, next) ← field input q 4096
    witnesses := witnesses.push (name, key)
    pos := next
  guard (input.size - pos ≤ Log.maxNoteBytes)
  return (⟨origin, intake, witnesses.toList, threshold⟩, input.extract pos input.size)

private def accepted (v : Log.Verified) : String :=
  let root := Hash.Sha256.Hex.encode v.checkpoint.root
  let ids := String.intercalate "," (v.cosigners.map toString)
  s!"accept {v.checkpoint.size} {root} {ids}"

/-- Lean alone decides policy validity, signature checks and quorum. Signer
    positions refer to the supplied list, never to the order of note lines. -/
@[export sv_format2_checkpoint]
def checkpoint (count threshold : UInt32) (input : ByteArray) : String :=
  match unpack count.toNat threshold.toNat input with
  | none => "refuse invalid-wire"
  | some (trust, note) =>
    match trust.verify note with
    | .error code => "refuse " ++ code
    | .ok v => accepted v

/-- Receipt transport: a complete entry, consecutive proof hashes, then
    the same independent policy and signed note as the checkpoint operation.
    Use the same entry limits as LockedLog before checking log inclusion. -/
@[export sv_format2_receipt]
def receipt (count threshold : UInt32) (index : UInt64) (length steps : UInt32)
    (input : ByteArray) : String := Id.run do
  let n := length.toNat
  let endPath := n + steps.toNat * 32
  if index.toNat > Log.maxNumber || n > 1048576 || steps.toNat > 64 || endPath > input.size then
    return "refuse invalid-wire"
  let some (trust, note) := unpack count.toNat threshold.toNat (input.extract endPath input.size)
    | return "refuse invalid-wire"
  let entry := input.extract 0 n
  match Format2.LogEntry.decode ⟨16, Log.maxEntryBytes⟩ entry with
  | .error code => return "refuse " ++ code
  | .ok _ =>
    let path := (List.range steps.toNat).map fun i =>
      input.extract (n + i * 32) (n + (i + 1) * 32)
    match trust.receipt entry index.toNat path note with
    | .error code => return "refuse " ++ code
    | .ok v =>
      let leaf := Hash.Sha256.Hex.encode (Log.leafHash entry)
      return s!"receipt {index.toNat} {leaf} {accepted v}"

@[export sv_format2_recorded]
def recorded (mode : UInt32) (input : ByteArray) : String :=
  Format2.Recorded.reply mode input

/-- Reuse the native framing and verdict. Only the independently supplied
    pins precede the framed public views in the Wasm call. -/
@[export sv_format2_extension]
def extension (mode : UInt32) (input : ByteArray) : String :=
  Format2.Recorded.extensionReply mode input

@[export sv_format2_tally]
def tally (mode : UInt32) (input : ByteArray) : String :=
  Format2.TallyReport.reply mode input

/-- Two public pins precede the independently supplied observer code and SVJ1. -/
@[export sv_format2_observer_history]
def observerHistory (mode : UInt32) (input : ByteArray) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + Format2.ObserverHistory.maxBytes then "refuse limits.exceeded"
  else
    match Format2.ObserverHistory.check mode (input.extract 0 32) (input.extract 32 64)
        (input.extract 64 input.size) with
    | .ok report => report
    | .error reason => "refuse " ++ reason

end SafeVote.BrowserFormat2

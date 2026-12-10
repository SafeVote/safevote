import SafeVote.Format2.Ceremony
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

/- The recorded-ballot adapter is local host framing only. All protocol
   decoding, policy decisions and proof checks remain in the shared core.
   The independent digest and election code precede the evidence bytes. -/
private def u32 (input : ByteArray) (pos : Nat) : Nat :=
  Profile.num (input.extract pos (pos + 4))

private def unpackFields (input : ByteArray) (expected : Nat) : Profile.Check (List ByteArray) := do
  let mut pos := 88
  let mut fields := []
  for _ in [:expected] do
    Profile.require (pos + 4 ≤ input.size) "invalid-wire"
    let len := u32 input pos
    let start := pos + 4
    Profile.require (start + len ≤ input.size) "invalid-wire"
    fields := input.extract start (start + len) :: fields
    pos := start + len
  Profile.require (pos == input.size) "invalid-wire"
  return fields.reverse

private def pin (b : ByteArray) : Profile.Check Format2.Digest :=
  if h : b.size = 32 then .ok ⟨b,h⟩ else .error "invalid-wire"

private def checkRecorded (mode : UInt32) (input : ByteArray) : Profile.Check String := do
  Profile.require (mode ≤ 1 && 88 ≤ input.size && input.size ≤ 64 + 4 * 1024 * 1024) "invalid-wire"
  let definitionPin ← pin (input.extract 0 32)
  let expected ← pin (input.extract 32 64)
  let index := u32 input 64
  let entries := u32 input 68
  let bodies := u32 input 72
  let voter := u32 input 76
  let siblings := u32 input 80
  let parts := u32 input 84
  Profile.require (entries ≤ 4096 && bodies ≤ 256 && siblings ≤ 64 && parts ≤ 256) "limits.exceeded"
  Profile.require (index < entries) "log.inclusion"
  let definition :: head :: leaf :: credential :: note :: lock :: header :: rest ←
    unpackFields input (7 + entries + bodies + siblings + parts) | throw "invalid-wire"
  let d ← Format2.Definition.read ⟨256,1024,2048,4294967295,0,16384⟩
    (if mode == 0 then .test else .live) definitionPin definition
  let (raw, rest) := rest.splitAt entries
  let (ceremony, rest) := rest.splitAt bodies
  let (proof, ballotParts) := rest.splitAt siblings
  let some bytes := raw[index]? | throw "log.inclusion"
  let entry ← Format2.LogEntry.decode ⟨16, Log.maxEntryBytes⟩ bytes
  let rows := raw.map fun x => Format2.RollPrefix.Row.mk x none
  let verified ← Format2.Ceremony.verify d ⟨256,256⟩ rows ceremony expected note lock
    (.recorded index) [] ⟨head, leaf, voter.toUInt64, proof⟩ ⟨2048,16384⟩
    ⟨credential, entry, header, ballotParts⟩
  let tracker := Hash.Sha256.Hex.encode entry.id.val
  let root := Hash.Sha256.Hex.encode verified.checked.view.witnessed.log.checkpoint.root
  return s!"recorded {tracker} {root} {index}"

@[export sv_format2_recorded]
def recorded (mode : UInt32) (input : ByteArray) : String :=
  match checkRecorded mode input with
  | .ok result => result
  | .error reason => "refuse " ++ reason

end SafeVote.BrowserFormat2

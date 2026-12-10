import SafeVote.Format2.Ceremony

namespace SafeVote.Format2.Recorded

def maxBytes : Nat := 4 * 1024 * 1024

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

def check (mode : UInt32) (input : ByteArray) : Profile.Check String := do
  Profile.require (mode ≤ 1 && 88 ≤ input.size && input.size ≤ 64 + maxBytes) "invalid-wire"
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

def reply (mode : UInt32) (input : ByteArray) : String :=
  match check mode input with
  | .ok result => result
  | .error reason => "refuse " ++ reason

end SafeVote.Format2.Recorded

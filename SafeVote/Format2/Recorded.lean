import SafeVote.Format2.Ceremony
import SafeVote.Format2.HistoryWire
import SafeVote.Format2.Attachments

namespace SafeVote.Format2.Recorded

def maxBytes : Nat := 4 * 1024 * 1024

/- The recorded-ballot adapter is local host framing only. All protocol
   decoding, policy decisions and proof checks remain in the shared core.
   The independent digest and election code precede the evidence bytes. -/
private def pin (b : ByteArray) : Profile.Check Format2.Digest :=
  if h : b.size = 32 then .ok ⟨b,h⟩ else .error "invalid-wire"

def check (mode : UInt32) (input : ByteArray) : Profile.Check String := do
  Profile.require (mode ≤ 1 && 88 ≤ input.size && input.size ≤ 64 + maxBytes) "invalid-wire"
  let definitionPin ← pin (input.extract 0 32)
  let expected ← pin (input.extract 32 64)
  let index := HistoryWire.word input 64
  let entries := HistoryWire.word input 68
  let bodies := HistoryWire.word input 72
  let voter := HistoryWire.word input 76
  let siblings := HistoryWire.word input 80
  let parts := HistoryWire.word input 84
  Profile.require (entries ≤ 4096 && bodies ≤ 256 && siblings ≤ 64 && parts ≤ 256) "limits.exceeded"
  Profile.require (index < entries) "log.inclusion"
  let (values, pos) ← HistoryWire.fields input 88 (7 + entries + bodies + siblings + parts)
  let definition :: head :: leaf :: credential :: note :: lock :: header :: rest := values
    | throw "invalid-wire"
  let history ← HistoryWire.read input pos entries index
  let d ← Format2.Definition.read ⟨256,1024,2048,4294967295,0,16384⟩
    (if mode == 0 then .test else .live) definitionPin definition
  let (raw, rest) := rest.splitAt entries
  let (ceremony, rest) := rest.splitAt bodies
  let (proof, ballotParts) := rest.splitAt siblings
  let some bytes := raw[index]? | throw "log.inclusion"
  let entry ← Format2.LogEntry.decode ⟨16, Log.maxEntryBytes⟩ bytes
  let rows ← Attachments.attach raw history.changes
  let verified ← Format2.Ceremony.verify d ⟨256,256⟩ rows ceremony expected note lock
    (.recorded index) history.earlier ⟨head, leaf, voter.toUInt64, proof⟩ ⟨2048,16384⟩
    ⟨credential, entry, header, ballotParts⟩
  let tracker := Hash.Sha256.Hex.encode entry.id.val
  let root := Hash.Sha256.Hex.encode verified.checked.view.witnessed.log.checkpoint.root
  return s!"recorded {tracker} {root} {index}"

@[export safevote_lean_recorded_v1]
def reply (mode : UInt32) (input : ByteArray) : String :=
  match check mode input with
  | .ok result => result
  | .error reason => "refuse " ++ reason

end SafeVote.Format2.Recorded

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

/-- Retain only committed entries, the lock and the selected recording.
    Authentication is established by a successful call to `readView`. -/
structure View where
  entries : List ByteArray
  lock : ByteArray
  root : ByteArray
  index : Nat
  entry : LogEntry
  included : entries[index]? = some (LogEntry.codec.encode entry)
  rooted : Log.mth entries = root

def readView (mode : UInt32) (input : ByteArray) : Profile.Check View := do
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
  let d ← Format2.Definition.read Definition.profileCaps
    (if mode == 0 then .test else .live) definitionPin definition
  let (raw, rest) := rest.splitAt entries
  let (ceremony, rest) := rest.splitAt bodies
  let (proof, ballotParts) := rest.splitAt siblings
  let some bytes := raw[index]? | throw "log.inclusion"
  let entry ← Format2.LogEntry.decode ⟨16, Log.maxEntryBytes⟩ bytes
  let rows ← Attachments.attach raw history.changes
  let verified ← Format2.Ceremony.verify d ⟨256,256⟩ rows ceremony expected note lock
    (.recorded index) history.earlier ⟨head, leaf, voter.toUInt64, proof⟩ ContestRandomness.profileBudget
    ⟨credential, entry, header, ballotParts⟩
  have recorded := verified.checked.ballot.recorded
  return ⟨rows.map RollPrefix.Row.raw, lock, verified.checked.view.witnessed.log.checkpoint.root,
    index, entry, recorded.1, recorded.2.2⟩

def View.report (v : View) : String :=
  let tracker := Hash.Sha256.Hex.encode v.entry.id.val
  let root := Hash.Sha256.Hex.encode v.root
  s!"recorded {tracker} {root} {v.index}"

def check (mode : UInt32) (input : ByteArray) : Profile.Check String :=
  View.report <$> readView mode input

/-- Both views were checked with one externally supplied mode and pair of pins.
    Neither the selected ballot nor its position has to be the same. -/
structure Views (mode : UInt32) (definitionPin electionCode before after : ByteArray) where
  earlier : View
  later : View
  checkedEarlier : readView mode (definitionPin ++ electionCode ++ before) = .ok earlier
  checkedLater : readView mode (definitionPin ++ electionCode ++ after) = .ok later
  sameLock : earlier.lock = later.lock
  prefixOK : LockedLog.rawPrefix earlier.entries later.entries = true

/-- Check two independent bounded evidence packets, without changing either
    wire format. Equal views are consistent. A prefix establishes neither
    wall-clock freshness nor that the earlier ballot still counts. -/
def checkViews (mode : UInt32) (definitionPin electionCode before after : ByteArray) :
    Profile.Check (Views mode definitionPin electionCode before after) := do
  Profile.require (mode ≤ 1 && definitionPin.size == 32 && electionCode.size == 32 &&
    before.size ≤ maxBytes && after.size ≤ maxBytes) "invalid-wire"
  let pins := definitionPin ++ electionCode
  match first : readView mode (pins ++ before) with
  | .error code => throw code
  | .ok earlier =>
    match second : readView mode (pins ++ after) with
    | .error code => throw code
    | .ok later =>
      if same : earlier.lock = later.lock then
        if ok : LockedLog.rawPrefix earlier.entries later.entries = true then
          return ⟨earlier, later, first, second, same, ok⟩
      throw "log.consistency"

/-- The earlier view's complete raw sequence, including its selected entry
    at its original position, is preserved by the later checkpoint. -/
theorem Views.preserves {mode : UInt32} {pin code before after : ByteArray}
    (v : Views mode pin code before after) :
    v.later.entries.take v.earlier.entries.length = v.earlier.entries ∧
    v.later.entries[v.earlier.index]? = some (LogEntry.codec.encode v.earlier.entry) := by
  have same := LockedLog.rawPrefix_ok v.prefixOK
  have lt := (List.getElem?_eq_some_iff.mp v.earlier.included).1
  exact ⟨same, by rw [← List.getElem?_take_of_lt lt, same]; exact v.earlier.included⟩

/-- Both public evidence blobs share the authenticated definition and election
    code. A big-endian length delimits the earlier one. The later one must
    consume the rest of the input. Check both lengths before copying. -/
def extension (mode : UInt32) (pin code input : ByteArray) :
    Profile.Check String := do
  let max := maxBytes
  Profile.require (4 ≤ input.size && input.size ≤ 4 + 2 * max) "invalid-wire"
  let n := HistoryWire.word input 0
  Profile.require (0 < n && n ≤ max && 4 + n < input.size &&
    input.size - (4 + n) ≤ max) "invalid-wire"
  let views ← checkViews mode pin code
    (input.extract 4 (4 + n)) (input.extract (4 + n) input.size)
  let before := Hash.Sha256.Hex.encode views.earlier.root
  let after := Hash.Sha256.Hex.encode views.later.root
  return s!"consistent {before} {views.earlier.entries.length} {after} {views.later.entries.length}"

/-- Host bridge with independent 32-byte pins ahead of the framed pair. -/
@[export safevote_lean_extension_v1]
def extensionReply (mode : UInt32) (input : ByteArray) : String :=
  if input.size < 64 || input.size > 64 + 4 + 2 * maxBytes then "refuse invalid-wire"
  else
    match extension mode (input.extract 0 32) (input.extract 32 64)
        (input.extract 64 input.size) with
    | .ok result => result
    | .error reason => "refuse " ++ reason

@[export safevote_lean_recorded_v1]
def reply (mode : UInt32) (input : ByteArray) : String :=
  match check mode input with
  | .ok result => result
  | .error reason => "refuse " ++ reason

end SafeVote.Format2.Recorded

import SafeVote.Format2.PacketReader
import SafeVote.Format2.DefinitionWire

/-! # SVB1 signed ballot candidate

The local signer returns one framed log entry followed by the same header,
credential and ordered parts as a ballot in SVA1. This reader checks framing
and canonical entry bytes. Admission must still bind those bytes to the body
and authenticate the ballot under the current witnessed election state. -/
namespace SafeVote.Format2.SubmissionWire
open Profile PacketReader

def maxBytes : Nat := DefinitionWire.maxBytes

structure Input where
  entry : Bytes
  body : LockedLog.Earlier
  decoded : LogEntry
  parsed : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ entry = .ok decoded

theorem Input.canonical (x : Input) : x.entry = LogEntry.codec.encode x.decoded :=
  (LogEntry.decode_ok x.parsed).1

private def parse : Reader Input := do
  unless (← number) == 0x53564231 do throw "invalid-wire"
  let entry ← frame Log.maxEntryBytes
  match parsed : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ entry with
  | .error code => throw code
  | .ok decoded =>
    let body ← ballot
    let s ← get
    unless s.pos == s.input.size do throw "invalid-wire"
    return ⟨entry, body, decoded, parsed⟩

def read (bytes : Bytes) : Check Input := do
  require (bytes.size ≤ maxBytes) "limits.exceeded"
  return (← parse.run {input := bytes, remaining := maxBytes}).1

end SafeVote.Format2.SubmissionWire

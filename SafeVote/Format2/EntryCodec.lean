import Lean.Data.Json.Printer
import SafeVote.Format2.LogEntry

namespace SafeVote.Format2.EntryCodec

/-- Structural decode of a public tile entry. Keep the full UInt64 version and
    every canonical public field, including those of unknown row types. -/
def decode (raw : ByteArray) : Except String String := do
  let entry ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw
  return (Lean.Json.mkObj [
    ("rowType", .str entry.rowType.val),
    ("version", .str (toString entry.version)),
    ("critical", .bool entry.critical),
    ("id", .str (Hash.Sha256.Hex.encode entry.id.val)),
    ("bodyDigest", .str (Hash.Sha256.Hex.encode entry.bodyDigest.val)),
    ("publicFieldsCbor", .str (Hash.Sha256.Hex.encode (Cbor.encode (.array entry.publicFields))))]).compress

@[export safevote_lean_decode_log_entry_v1]
def reply (raw : ByteArray) : String :=
  match decode raw with
  | .ok message => message
  | .error reason => "refuse " ++ reason

end SafeVote.Format2.EntryCodec

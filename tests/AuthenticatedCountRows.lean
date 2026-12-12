import SafeVote.Format2.OpenCountRow
import SafeVote.Format2.Definition

/-! CODEC-03 · Integer count rows from the signed exchange at 4d6f5845.
Offsets are zero-based, half-open payload spans in open.svu, excluding the
four-byte length prefix. The definition pin and election code are the two
external values distributed in open-pins.txt. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private structure Span where
  start : Nat
  stop : Nat
  hash : String

private def Span.read (s : Span) (packet : Bytes) : IO Bytes := do
  let raw := packet.extract s.start s.stop
  let lengthBytes := packet.extract (s.start - 4) s.start
  unless raw.size == s.stop - s.start && lengthBytes.size == 4 && num lengthBytes == raw.size &&
      Hash.Sha256.Hex.encode (sha raw) == s.hash do
    throw (IO.userError s!"exchange fixture mismatch at bytes [{s.start}, {s.stop})")
  return raw

private def pin (hex : String) : IO Digest := do
  let some bytes := Hash.Sha256.Hex.decode? hex | throw (IO.userError "invalid hex pin")
  if h : bytes.size = 32 then return ⟨bytes,h⟩
  throw (IO.userError "invalid digest width")

private structure Record where
  entry : Span
  body : Span
  id : String
  path : String

private def sumRow : Record := ⟨
  ⟨236400, 236491, "66077a0ec1e2f2bb08904db128a56b408cb8a4b19996eb10769dc22a3e737c1b"⟩,
  ⟨236495, 258570, "04556cc4eb6fb3c5bb6d59ee77843ada7bd1e545ba8400f2245251d6951dcd64"⟩,
  "5dc4c677e23121b28aa3a4d849c3906d68b54aa4ad71fb3d34f80bc3588f8a15", "sum"⟩

private def openRow : Record := ⟨
  ⟨298310, 298402, "c5dfb0caa24d4362aaae05e165f4c1b1c22552b72376d8b7bd3cdef7addb24d6"⟩,
  ⟨298406, 318121, "6a983f2693e4e640a241135d912c72bd7b5209a15321423f6ccf2a8f295114dd"⟩,
  "ff4f0de8b7d1a1ad6eab3ae2f8980f544d0f85182eae6771d5a65cbac30fab33", "open"⟩

private def Record.check (r : Record) (entry : LogEntry) (statement : Bytes) : IO Unit := do
  let [.text contest,.text path] := entry.publicFields | throw (IO.userError "missing contest and path")
  unless contest == "city" && path == r.path && entry.critical && entry.rowType.val == "count-row" &&
      entry.version == 1 && Hash.Sha256.Hex.encode entry.bodyDigest.val == r.body.hash &&
      Hash.Sha256.Hex.encode entry.id.val == r.id && Hash.Sha256.Hex.encode (sha statement) == r.id do
    throw (IO.userError s!"{r.path} count entry or statement changed")

private def refused {α} (actual : Check α) (expected : String) : IO Unit := do
  match actual with
  | .error code => unless code == expected do throw (IO.userError s!"expected {expected}, got {code}")
  | .ok _ => throw (IO.userError s!"expected {expected}, got success")

def main : IO Unit := do
  let packet ← IO.FS.readBinFile "examples/sv2/exchange/open.svu"
  let defPin := "0018670172fec58891e3dd7859e5f4653dc106e7655aa0dcaec9f5bbc187e279"
  let code ← pin "edafdb260ae0a84e21573f0ca5ff3417ed4fc9ac847d6e93635552637b3a6511"
  let definition ← Span.read ⟨56,27652,defPin⟩ packet
  let checked ← IO.ofExcept (Definition.read Definition.openPreviewCaps .test (← pin defPin) definition)
  let authority := checked.election.authorities

  let sumWire ← sumRow.entry.read packet
  let sumBody ← sumRow.body.read packet
  let sumEntry ← IO.ofExcept (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ sumWire)
  let signed ← IO.ofExcept (CountRow.verify authority 1 code sumEntry sumBody)
  sumRow.check sumEntry (CountRow.signingInput 1 code signed.body)
  unless CountRow.codec.encode signed.body == sumBody && LogEntry.codec.encode sumEntry == sumWire do
    throw (IO.userError "sum count canonical encoding changed")

  let openWire ← openRow.entry.read packet
  let openBody ← openRow.body.read packet
  let opened ← IO.ofExcept (OpenCountRow.authenticate authority code openWire openBody)
  openRow.check opened.entry (OpenCountRow.message code opened.body)
  unless CountPath.codec.encode (.opened opened.body) == openBody && LogEntry.codec.encode opened.entry == openWire do
    throw (IO.userError "open count canonical encoding changed")

  let wrongSum := {sumEntry with publicFields := [.text "city",.text "open"]}
  let wrongOpen := {opened.entry with publicFields := [.text "city",.text "sum"]}
  refused (CountRow.verify authority 1 code wrongSum sumBody) "row.public"
  refused (OpenCountRow.authenticate authority code (LogEntry.codec.encode wrongOpen) openBody) "row.public"
  refused (CountRow.verify authority 1 code sumEntry openBody) "row.body-digest"
  refused (OpenCountRow.authenticate authority code openWire sumBody) "row.body-digest"
  IO.println "Authenticated both integer count rows, their statement IDs and public fields in open.svu."

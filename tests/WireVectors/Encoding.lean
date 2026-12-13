import WireVectors.Check
import SafeVote.Format2.RollAmendment
import SafeVote.Format2.Suite
import SafeVote.Format2.ContestProof
import SafeVote.Profile.P384

namespace WireVectors.Encoding
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def bytes (n : Nat) := ByteArray.mk (Array.replicate n 0)

private def primitive (depth size : Nat) (raw : ByteArray) :=
  (Cbor.decode ⟨depth, size⟩ raw).mapError Refusal.code

private def primitiveCases : IO Unit := do
  let read := primitive 2 128
  let optional := (Codec.option Codec.bool).decode ⟨2, 2⟩
  let .ok none := optional ⟨#[0x80]⟩
    | throw (IO.userError "empty optional array must decode to none")
  let .ok (some false) := optional ⟨#[0x81, 0x00]⟩
    | throw (IO.userError "optional [0] must preserve the present false value")
  let _ ← accept "cbor.uint" (read ⟨#[0]⟩)
  refuse "cbor.non-shortest" "encoding.not-shortest" (read ⟨#[0x18, 0]⟩)
  refuse "cbor.reserved" "encoding.reserved" (read ⟨#[0x1c]⟩)
  refuse "cbor.trailing" "encoding.trailing" (read ⟨#[0, 0]⟩)
  let _ ← accept "cbor.uint-argument" (read ⟨#[0x18, 0x18]⟩)
  refuse "cbor.truncated-argument" "encoding.truncated" (read ⟨#[0x18]⟩)
  let _ ← accept "cbor.array" (read ⟨#[0x80]⟩)
  refuse "cbor.map" "encoding.major-type" (read ⟨#[0xa0]⟩)
  refuse "cbor.indefinite" "encoding.indefinite" (read ⟨#[0x9f, 0xff]⟩)
  let nested := Cbor.encode (.array [.array [.uint 0]])
  let _ ← accept "cbor.two-levels" (primitive 2 128 nested)
  refuse "cbor.one-level" "encoding.depth" (primitive 1 128 nested)
  let blob := Cbor.encode (.bytes ⟨#[42]⟩)
  let _ ← accept "cbor.bytes" (primitive 2 2 blob)
  refuse "cbor.byte-budget" "encoding.size" (primitive 2 1 blob)
  let _ ← accept "cbor.utf8" (read ⟨#[0x61, 0x61]⟩)
  refuse "cbor.invalid-utf8" "encoding.bad-utf8" (read ⟨#[0x61, 0xff]⟩)
  let text := fun s => ((Codec.text 32).decode ⟨2,128⟩ (Cbor.encode (.text s))).mapError Refusal.code
  let _ ← accept "plain.printable" (text "a")
  refuse "plain.control" "encoding.control-char" (text "\x00")
  let token := fun s => (Codec.token.decode ⟨2,128⟩ (Cbor.encode (.text s))).mapError Refusal.code
  let boundary := String.ofList (List.replicate 64 'x')
  let _ ← accept "token.full-width" (token boundary)
  refuse "token.overlong" "encoding.token" (token (boundary ++ "x"))

private def rowCases : IO Unit := do
  let id := bytes 32
  let row := fun payload => [Value.text "audit", .uint 1, .uint 0, .bytes id, .bytes id,
    .array [.bytes (bytes payload)]]
  let entry := fun payload => Cbor.encode (.array (row payload))
  let checkEntry := LogEntry.decode ⟨16,Log.maxEntryBytes + 1⟩
  -- Measure overhead at the boundary so both byte strings use the same CBOR length width.
  let overhead := (entry 64000).size - 64000
  let width := Log.maxEntryBytes - overhead
  unless (entry width).size == Log.maxEntryBytes do throw (IO.userError "entry boundary")
  let _ ← accept "entry.at-limit" (checkEntry (entry width))
  refuse "entry.over-limit" "row.oversize" (checkEntry (entry (width + 1)))
  let _ ← accept "entry.six-fields" (checkEntry (entry 0))
  refuse "entry.extra-field" "encoding.shape" (checkEntry (Cbor.encode (.array (row 0 ++ [.uint 0]))))

  -- Construct just the roll amendment's structural body. This step checks the
  -- log projection and the body limit. The separate signature step uses keys.
  let election := ContestProof.digest "vectors".toUTF8
  let body := fun n => Cbor.encode (.array [.bytes id, .bytes id, .bytes id, .text "keep-earlier",
    .text "device-change", .array [.bytes (bytes n), .bytes .empty]])
  let n := headerLimit - ((body headerLimit).size - headerLimit)
  let raw := body n
  unless raw.size == headerLimit do throw (IO.userError "amendment boundary")
  let e ← accept "amendment.at-limit" (RollAmendment.entryFor 1 election raw)
  refuse "amendment.over-limit" "row.oversize" (RollAmendment.entryFor 1 election (body (n + 1)))
  let _ ← accept "critical.known-type" (RollAmendment.bind 1 election e raw)
  refuse "critical.unknown-type" "row.unknown-critical"
    (RollAmendment.bind 1 election {e with rowType := .of "future-amendment"} raw)
  refuse "critical.unknown-version" "row.unknown-critical"
    (RollAmendment.bind 1 election {e with version := 2} raw)

private def suiteCases : IO Unit := do
  let read := fun id s => SuiteSpec.read id ⟨4,2048⟩ (SuiteSpec.codec.encode s)
  let integer := SuiteSpec.int4096
  let curve := SuiteSpec.p384
  let _ ← accept "suite.integer" (read integer.id integer)
  let _ ← accept "suite.curve" (read curve.id curve)
  refuse "suite.unknown" "suite.unknown" (read (.of "unregistered") integer)
  refuse "suite.parameter" "suite.params" (read integer.id {integer with orderBits := 255})
  let column := fun n => ContestProof.readColumn (ContestProof.ciphertext ⟨g,n⟩)
  let _ ← accept "element.subgroup" (column g)
  refuse "element.outside-subgroup" "suite.element" (column (p - 1))
  let proof := fun n => ContestProof.readProof (ContestProof.responses [⟨0,n⟩])
  let _ ← accept "scalar.below-order" (proof (q - 1))
  refuse "scalar.at-order" "suite.element" (proof q)

/-- §1.4 gives Gx and the odd Gy. G and -G have the same 48-byte x;
    their SEC 1 tags select opposite roots. SafeVote gives infinity its
    own 49-byte all-zero encoding. Check each direction against these bytes. -/
private def curveEncodings : IO Unit := do
  let some x := Hash.Sha256.Hex.decode?
      "aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7"
    | throw (IO.userError "invalid test Gx")
  let suite := P384.suite
  for (name, expected, raw) in [
      ("element.curve-even-y", suite.gInv, (ByteArray.empty.push 2) ++ x),
      ("element.curve-odd-y", suite.g, (ByteArray.empty.push 3) ++ x),
      ("element.curve-identity", suite.one, bytes 49)] do
    let _ ← accept name <| require
      (P384.decode raw == some expected && suite.encode expected == raw) "curve encoding mismatch"

def run : IO Unit := do
  primitiveCases
  rowCases
  suiteCases
  curveEncodings

end WireVectors.Encoding

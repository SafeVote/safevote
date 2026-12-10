import SafeVote.Format2.Suite
import Hash.Sha256.Api

/-! Independent wire answers and registry checks for the suite object. -/

open SafeVote.Cbor SafeVote.Format2
open SafeVote.Format2.SuiteSpec

private def check (s : SuiteSpec) (raw : ByteArray) : IO Unit := do
  unless codec.encode s == raw do throw (IO.userError "suite encoding")
  let .ok found := read s.id ⟨2, raw.size⟩ raw | throw (IO.userError "suite refused")
  unless found = s do throw (IO.userError "wrong suite")

private def reject (id : Token) (raw : ByteArray) (expected : String)
    (limits : Limits := ⟨2, 2048⟩) : IO Unit := do
  match read id limits raw with
  | .ok _ => throw (IO.userError s!"expected {expected}, accepted a suite")
  | .error code => unless code == expected do throw (IO.userError s!"expected {expected}, got {code}")

def main : IO Unit := do
  -- The literal array headers, string lengths and integers come from the CDDL.
  let curve := (⟨#[0x88, 0x6f]⟩ : ByteArray) ++ "sv2-p384-sha512".toUTF8 ++
    ⟨#[0x82, 0x65]⟩ ++ "curve".toUTF8 ++ ⟨#[0x65]⟩ ++ "P-384".toUTF8 ++
    ⟨#[0x19, 1, 0x80, 0x18, 49, 0x18, 48, 0x66]⟩ ++ "sha512".toUTF8 ++
    ⟨#[0x66]⟩ ++ "reduce".toUTF8 ++ ⟨#[0x69]⟩ ++ "p384-sswu".toUTF8
  check p384 curve
  -- SHA-256 of the raw array assembled independently from examples/eg-context.json.
  -- This is a test checksum, not H_S.
  let big := codec.encode int4096
  let digest : ByteArray := ⟨#[199,232,190,160,161,119,182,43,202,67,38,58,143,110,181,143,
    118,92,160,146,167,242,42,69,44,207,199,214,51,60,165,38]⟩
  unless big.size == 1124 && (Hash.Sha256.sha256 big).bytes == digest do
    throw (IO.userError "integer suite wire bytes")
  check int4096 big

  reject (.of "sv2-p521-sha512") curve "suite.unknown"
  reject (.of "unknown") big "suite.unknown"
  reject int4096.id curve "suite.params"
  reject p384.id big "suite.params"
  let .int p q g := int4096.group | throw (IO.userError "expected int")
  for altered in [GroupParams.int (p.push 0) q g, .int p (q.push 0) g, .int p q (g.push 0)] do
    reject int4096.id (codec.encode {int4096 with group := altered}) "suite.params"
  for altered in [{p384 with id := int4096.id}, {p384 with group := int4096.group},
      {p384 with group := .curve (.of "P-521")}, {p384 with orderBits := 385},
      {p384 with eltBytes := 48}, {p384 with scalarBytes := 49}, {p384 with hash := .of "sha256"},
      {p384 with h2s := .of "other"}, {p384 with h2g := .of "other"}] do
    reject p384.id (codec.encode altered) "suite.params"

  reject p384.id curve "encoding.depth" ⟨1, curve.size⟩
  reject int4096.id big "encoding.size" ⟨2, big.size - 1⟩
  reject p384.id (curve.push 0) "encoding.trailing"
  let wide := curve.extract 0 30 ++ ⟨#[0x1a, 0, 0, 1, 0x80]⟩ ++ curve.extract 33 curve.size
  reject p384.id wide "encoding.not-shortest"
  -- Structural decoding precedes the registry lookup.
  reject (.of "unknown") wide "encoding.not-shortest"
  reject p384.id (curve.set! 19 32) "encoding.token"
  reject p384.id (curve.set! 19 88) "encoding.shape"
  reject p384.id (curve.set! 24 0x45) "encoding.shape"
  -- A recognized tag cannot backtrack into the other group's payload.
  let .array (suiteId :: _ :: rest) := codec.enc p384 | throw (IO.userError "suite shape")
  for malformed in [[], [.text "int", .text "P-384"], [.text "curve", .text "P-384", .uint 0],
      [.text "curve", .array [.text "P-384"]], [.text "int", .bytes p, .bytes q],
      [.text "int", .bytes p, .bytes q, .text "g"]] do
    reject p384.id (encode (.array (suiteId :: .array malformed :: rest))) "encoding.shape" ⟨3, 2048⟩

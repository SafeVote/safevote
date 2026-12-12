import SafeVote.Format2.CeremonyShare

/-! A pre-lock v1 share in each registered suite. Both have the same synthetic
roster, sender, recipient and archived-share digest. Node's independent CBOR
encoder and ephemeral composite signer produced five retained base64 fields:
guardian one's public key, then the integer entry/body and P-384 entry/body.
Only the suite changes between the pinned definitions. No lock or private
wrapped share is asserted by this row test. -/
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def bytes (line : String) : IO Bytes := do
  let some value := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid base64")
  return value

private def refused {α} (r : Check α) (expected : String) : IO Unit := match r with
  | .ok _ => throw (IO.userError s!"expected {expected}")
  | .error code => unless code == expected do throw (IO.userError s!"expected {expected}, got {code}")

private def baseDefinition (key : Bytes) : IO (List Value × Authorities.Block) := do
  let lines ← IO.FS.lines "tests/fixtures/revision.txt"
  let some line := lines[0]? | throw (IO.userError "missing original definition")
  let .ok (.array f) := Cbor.decode ⟨16,Authorities.maxBytes⟩ (← bytes line)
    | throw (IO.userError "invalid original definition")
  let some (Value.array a) := f[10]? | throw (IO.userError "missing authorities")
  let some (Value.array [threshold,.array (.array guardian :: rest)]) := a[5]?
    | throw (IO.userError "missing guardian roster")
  let g := guardian.set 1 (.array [.text "mldsa65-p384", .bytes key])
  let roster := Value.array (a.set 5 (.array [threshold,.array (.array g :: rest)]))
  return (f.set 10 roster, ← IO.ofExcept (Authorities.parse roster))

private structure Expected where
  pin : String
  hd : String
  id : String
  body : String
  entry : String

private def checkRow (suite : Nonce.Suite) (e other : CeremonyShare.Evidence)
    (wire key : Bytes) (fields : List Value) (a : Authorities.Block)
    (expected : Expected) : IO Unit := do
  let raw := Cbor.encode (.array (fields.set 1 (.text suite.spec.id.val)))
  let pin : Digest := ⟨sha raw,Log.sha_size _⟩
  let hd := ElectionContext.definitionFor suite.spec pin
  let hex := Hash.Sha256.Hex.encode
  unless hex pin.val == expected.pin && hex hd.val == expected.hd &&
      hex e.entry.id.val == expected.id && hex (sha e.body) == expected.body &&
      hex (sha wire) == expected.entry && LogEntry.codec.encode e.entry == wire &&
      hex (Cbor.encode (.array e.entry.publicFields)) == "820102" do
    throw (IO.userError s!"changed {suite.spec.id.val} row or definition")
  match valid : Authorities.validate a with
  | .error code => throw (IO.userError code)
  | .ok () =>
    let verify := CeremonyShare.verifyWithSuite suite 1 pin a valid 1 2
    let checked ← IO.ofExcept (verify e)
    unless checked.sender.key.pub == key && checked.body.wrappedDigest.val ==
        sha ⟨Array.replicate 1713 0x2a⟩ && CeremonyShare.codec.encode checked.body == e.body do
      throw (IO.userError "wrong signer, wrapped-share digest or canonical body")
    refused (verify other) "row.id"
    -- Use the other suite's genuine signature and correct its envelope to the
    -- current ID. This reaches the signature check under the intended sender.
    refused (verify {other with entry := {other.entry with id := e.entry.id}}) "ceremony.signature"
    let bad := e.body.set! (e.body.size-1) (e.body[e.body.size-1]! ^^^ 1)
    refused (verify ⟨{e.entry with bodyDigest := ⟨sha bad,Log.sha_size _⟩},bad⟩) "ceremony.signature"
    refused (verify {e with entry := {e.entry with publicFields := [.uint 2,.uint 1]}}) "row.public"

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/curve-ceremony-share.txt"
  let [key,intWire,intBody,curveWire,curveBody] ← lines.toList.mapM bytes
    | throw (IO.userError "invalid share fixture")
  let (fields, a) ← baseDefinition key
  let entry := fun wire => IO.ofExcept (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ wire)
  let int : CeremonyShare.Evidence := ⟨← entry intWire,intBody⟩
  let curve : CeremonyShare.Evidence := ⟨← entry curveWire,curveBody⟩
  checkRow .int4096 int curve intWire key fields a
    ⟨"96d97c08693ac25efd03a0381a45dd05255c6047ebd867d23bf55d415013c35b",
     "d5742efafc27bc7a6fb5043216b53a8d06ce83c832f7b9517a707a3f80b86f40",
     "960577c840bddff4851cb26cb1ac72ce3567354eb4206cd573b0c4abe0ae1030",
     "adc9c4438845729995c73a99cc0dcd4b5a83e1b5ebc9c0d5d2c73da437b4992b",
     "32fc177b3c3ad09fe6e14eadcd030546199ffbd7100153019662a35d7ab14bfd"⟩
  checkRow .p384 curve int curveWire key fields a
    ⟨"07fb14bce95b6855cb4e13fed8153301b95f05b0f24412d8f2a13059e29168b9",
     "d75d1bc1e47bf0225b0579e8d030cfa683e0c7c68fc5c6ef36cde7e1097127bf",
     "d3892879c82139e60cb87473f667c599082080f46731b06f7ef8031cf329ccca",
     "6e44957a693d2aa18dab37249d3aa1dfdbfa8bdcdf185df85cb95b0f462a87b6",
     "088db0cf55dfe687f1c1bc82e6f7fdb9b61adf8612ee1e8d453ffdc8421af3bb"⟩
  IO.println "Both signed guardian shares matched the pinned pre-lock contexts and refused substitution."

import SafeVote.Format2.TallyWire

/-! CODEC-03 · A replacement suite is a change to the pinned definition.
Use the retained rehearsal, its published pin and the normal definition reader. -/
open SafeVote SafeVote.Cbor SafeVote.Format2 SafeVote.Profile

private def refused {α} (result : Check α) (expected : String) : IO Unit := do
  match result with
  | .error reason => unless reason == expected do throw (IO.userError s!"expected {expected}, got {reason}")
  | .ok _ => throw (IO.userError s!"expected {expected}, got a definition")

def main : IO Unit := do
  let packet ← IO.FS.readBinFile "examples/sv2/rehearsal/record.svt"
  let (raw, _, _) ← IO.ofExcept (TallyWire.read packet)
  let published ← IO.FS.readFile "examples/sv2/rehearsal/definition.txt"
  let fixedPin := "61f3b0c280d227e147e5f78f5b494e31fe8b677d79b82193ede1746f6ea0beb7"
  unless published.trimAscii == fixedPin.toSlice && Hash.Sha256.Hex.encode (sha raw) == fixedPin do
    throw (IO.userError "unexpected rehearsal definition or pin")
  let pin := ContestProof.digest raw
  let read := Definition.read Definition.profileCaps .test
  let accepted ← IO.ofExcept (read pin raw)
  let .array (.text "sv2" :: .text "sv2-int4096-sha256" :: rest) := accepted.value
    | throw (IO.userError "unexpected original suite")
  let replaceSuite := fun (id : String) => Cbor.encode (.array (.text "sv2" :: .text id :: rest))
  let curve := replaceSuite "sv2-p384-sha512"
  refused (read pin curve) "row.body-digest"
  refused (read (ContestProof.digest curve) curve) "class.unsupported"
  for id in ["sv2-p521-sha512", "unregistered"] do
    let unknown := replaceSuite id
    refused (read (ContestProof.digest unknown) unknown) "suite.unknown"
  IO.println "Verified integer definition, suite dispatch and original-pin refusal on a cross-suite replacement."

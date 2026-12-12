import SafeVote.Format2.PolicyPreset
import WireVectors.Check

namespace WireVectors.Preset
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def fixturePolicy : IO (List Value) := do
  let lines ← IO.FS.lines "tests/fixtures/definition-amend.txt"
  let some line := lines[0]? | throw (IO.userError "missing definition")
  let some bytes := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid fixture base64")
  let .ok (.array definition) := Cbor.decode ⟨16,PolicyPreset.maxBytes⟩ bytes
    | throw (IO.userError "invalid fixture definition")
  let some (Value.array policy) := (definition[11]? : Option Value)
    | throw (IO.userError "missing fixture policy")
  return policy

private def preset (baseline : List Value) (fields : List String) : Bytes :=
  Cbor.encode (.array [.text "test-preset", .text "Example district",
    .array baseline, .array (fields.map Value.text)])

private def digest (b : Bytes) : Digest := ⟨sha b, Log.sha_size _⟩

private def proposed (settings : List Value) (pin : Digest) : Bytes :=
  Cbor.encode (.array (settings.set 12 (.array [.bytes pin.val])))

def run : IO Unit := do
  let original ← fixturePolicy
  let preferred := Value.array [.text "voter-hybrid", .text "voter-hybrid-prf"]
  let reversed := Value.array [.text "voter-hybrid-prf", .text "voter-hybrid"]
  let baseline := ((original.set 8 preferred).set 9 (.uint 1)).set 10 (.array [.uint 10, .uint 20])
  let adopted := (baseline.set 9 (.uint 7)).set 10 (.array [.uint 100, .uint 120])
  let permitted := ["retention", "minimumGroupSize"]
  let body := preset baseline permitted
  let pin := digest body
  let check := PolicyPreset.verify SafeVote.Format2.Definition.profileCaps 70
  let stored := proposed adopted pin
  let result ← WireVectors.accept "preset.good" (check pin body stored)
  unless result.name.val == "test-preset" && result.jurisdiction == "Example district" &&
      result.openFields.map (·.val) == permitted do
    throw (IO.userError "verified preset metadata differs")
  -- The JSON report uses hex, but the §4.13 rule must retain the CBOR byte string.
  let .ok template := PolicyPreset.prepare Definition.profileCaps pin body
    | throw (IO.userError "preset template refused")
  let reference := Value.array [.bytes pin.val]
  let .ok accepted := Definition.policy Definition.profileCaps 70
      (.array (adopted.set 12 reference)) false (.testPreset template.val)
    | throw (IO.userError "preset policy refused")
  let expected := Definition.rule "preset" [reference]
  unless accepted.rules[12]?.map Cbor.encode == some (Cbor.encode expected) do
    throw (IO.userError "preset digest changed in canonical rules")
  WireVectors.refuse "preset.fixed-credential-order" "definition.preset"
    (check pin body (proposed (adopted.set 8 reversed) pin))
  WireVectors.refuse "preset.no-reference" "definition.preset"
    (check pin body (Cbor.encode (.array adopted)))
  let other := digest "different".toUTF8
  WireVectors.refuse "preset.wrong-reference" "definition.preset"
    (check pin body (proposed adopted other))
  WireVectors.refuse "preset.wrong-body" "row.body-digest" (check other body stored)
  WireVectors.refuse "preset.invalid-open-value" "definition.invalid"
    (check pin body (proposed (adopted.set 10 (.array [.uint 69,.uint 120])) pin))

  -- Recompute every dependent digest so malformed presets reach the parser.
  let following := fun raw => check (digest raw) raw (proposed adopted (digest raw))
  WireVectors.refuse "preset.unknown-open-field" "definition.preset"
    (following (preset baseline (permitted ++ ["notAPolicyField"])))
  WireVectors.refuse "preset.misnamed-open-field" "definition.preset"
    (following (preset baseline (permitted ++ ["credential-types"])))
  WireVectors.refuse "preset.nested-preset" "definition.preset"
    (following (preset (baseline.set 12 (.array [.bytes other.val])) permitted))
  WireVectors.refuse "preset.noncanonical-policy" "encoding.trailing"
    (check pin body (stored.push 0))
  WireVectors.refuse "preset.noncanonical-body" "encoding.trailing" (following (body.push 0))

  let adjustable := preset baseline (permitted ++ ["credentialTypes"])
  let adjustablePin := digest adjustable
  let _ ← WireVectors.accept "credential-preset.good"
    (check adjustablePin adjustable (proposed (adopted.set 8 reversed) adjustablePin))
  WireVectors.refuse "credential-preset.unknown-type" "definition.registry"
    (check adjustablePin adjustable (proposed (adopted.set 8 (.array [.text "unknown"])) adjustablePin))

end WireVectors.Preset

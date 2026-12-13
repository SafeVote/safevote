import SafeVote.Format2.PresetReport

/-! Read the exact §4.13 bytes from a definition bound to an independent preset.
    The caller also checks all signatures on the same SVD1 through the public CLI. -/

open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def rules (input : Bytes) : Check Bytes := do
  let .ok (.array [.bytes pinBytes, .bytes presetPin, .bytes preset, .bytes record]) :=
    Cbor.decode ⟨2, 16*1024*1024⟩ input | throw "invalid-wire"
  let pin ← DefinitionReport.digest pinBytes
  let template ← PolicyPreset.prepare Definition.profileCaps (← DefinitionReport.digest presetPin) preset
  let view ← DefinitionWire.read record
  let checked ← Definition.read Definition.profileCaps (.testPreset template.val) pin view.locked
  return Cbor.encode checked.election.rules

def main (args : List String) : IO Unit := do
  let [source, target] := args | throw (IO.userError "expected input and output")
  match rules (← IO.FS.readBinFile source) with
  | .ok encoded => IO.FS.writeBinFile target encoded
  | .error reason => throw (IO.userError reason)

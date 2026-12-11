import SafeVote.Format2.Definition

/-! Test driver for the unsigned definition vectors in test_rule_registry.ts.
    Each case supplies its own definition bytes and expected pin. The rule
    list and refusal come from the production reader. Signed locks and
    amendment history are exercised separately by test_definition.ts. -/

open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def evaluate : Value → IO Value
  | .array [.bytes pin, .bytes raw] => do
    if h : pin.size = 32 then
      match Definition.read Definition.profileCaps .test ⟨pin,h⟩ raw with
      | .ok checked => return checked.election.rules
      | .error reason => return .text reason
    throw (IO.userError "bad test pin")
  | _ => throw (IO.userError "bad test case")

def main (args : List String) : IO Unit := do
  let [input, output] := args | throw (IO.userError "expected test input and output paths")
  let .ok (.array cases) := Cbor.decode ⟨4, 16*1024*1024⟩ (← IO.FS.readBinFile input)
    | throw (IO.userError "bad test input")
  IO.FS.writeBinFile output (Cbor.encode (.array (← cases.mapM evaluate)))

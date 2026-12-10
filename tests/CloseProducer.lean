import SafeVote.Format2.CloseProducer

/-! Independently signed, three-registration fixture. The winning pair
    of closes contains no discretionary decision or optional fingerprint. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def unsigned (raw : Bytes) : IO Bytes := do
  let body ← unwrap ((Close.codec.decode ⟨16, headerLimit⟩ raw).mapError (·.code))
  return Cbor.encode (.array (Close.statement body))

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/closed.txt"
  let fields ← lines.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  unless fields.size == 102 do throw (IO.userError "wrong closed fixture length")
  let f := fun (i : Nat) => fields[i]!
  let entries := ([9,10,11,12,13,14,15,16,17,18,19] : List Nat).map f
  let rules : DefinitionWire.Input :=
    ⟨f 0,f 3,f 7,f 6,[],entries,([20,21,22,23,24,25] : List Nat).map f,[]⟩
  let rows ← unwrap (Attachments.attach entries [(8,f 27,f 5)])
  let x : AdmissionWire.Input := ⟨rules,rows,[(f 4,f 29),(f 31,f 32),(f 33,f 34)],
    [⟨f 28,f 29,[f 30]⟩,⟨f 35,f 34,[f 36]⟩,⟨f 8,f 5,[f 26]⟩]⟩
  let pin ← unwrap (DefinitionReport.digest (f 1))
  let code ← unwrap (DefinitionReport.digest (f 2))
  let v ← unwrap (AdmissionReport.verify .test pin code x)
  let vote := (f 38,f 43)
  let close := (f 96,f 97)
  let some note := Log.readNote (f 95) | throw (IO.userError "missing witnessed note")
  unless (← unwrap (CloseProducer.voting v)) == (← unsigned vote.2) &&
      (← unwrap (CloseProducer.canvass v vote)) == (← unsigned close.2) &&
      (← unwrap (CloseProducer.checkpoint v vote close)) == note.text do
    throw (IO.userError "close proposal differs from the independently signed record")
  refused (CloseProducer.canvass v close) "close.order"
  refused (CloseProducer.canvass v (f 56,f 57)) "close.root"
  refused (CloseProducer.canvass v (f 58,f 59)) "close.quorum"
  refused (CloseProducer.canvass v (f 49,f 50)) "class.unsupported"
  refused (CloseProducer.canvass v (vote.1,close.2)) "row.body-digest"
  refused (CloseProducer.checkpoint v vote vote) "close.order"
  -- A valid canvass after three intervening decisions cannot close this prefix.
  refused (CloseProducer.checkpoint v vote (f 42,f 47)) "close.root"
  IO.println "Verified automatic close statements, signed prefixes and the next checkpoint text."

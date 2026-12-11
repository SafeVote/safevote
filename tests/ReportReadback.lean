import SafeVote.Format2.ReportReadback

open SafeVote SafeVote.Format2 SafeVote.Profile

private def checked {α : Type} : Check α → IO α
  | .ok x => pure x
  | .error why => throw (IO.userError why)

def main (paths : List String) : IO Unit := do
  let expected := ["SVO1","SVO1","SVO1","SVC1","SVX1"]
  unless paths.length == expected.length do throw (IO.userError "missing report fixture")
  for (path,tag) in paths.zip expected do
    let bytes ← IO.FS.readBinFile path
    let pin ← checked (DefinitionReport.digest (bytes.extract 0 32))
    let code ← checked (DefinitionReport.digest (bytes.extract 32 64))
    let raw := bytes.extract 64 bytes.size
    unless raw.extract 0 4 == tag.toUTF8 do throw (IO.userError "wrong report fixture")
    let produced ← match tag with
      | "SVO1" => do
        let (x,bodies) ← checked (OpeningReport.read raw)
        let _ ← checked (OpeningReport.verify .test pin code x bodies)
        pure (OpeningReport.encode x bodies)
      | "SVC1" => do
        let x ← checked (AmendedCanvass.read raw)
        let _ ← checked (AmendedCanvass.verify .test pin code x)
        pure (AmendedCanvass.encode x)
      | _ => do
        let v ← checked (AmendedTally.read .test pin code raw)
        pure (AmendedTally.encode v.base v.suffix)
    unless produced == raw do throw (IO.userError s!"{tag} producer mismatch")
  IO.println "Verified five signed SVO1, SVC1 and SVX1 examples and reproduced every packet byte."

import SafeVote.Format2.Ceremony
import Lean.Data.Json

/-! Run the complete in-memory ceremony verifier once for each public test
    transcript emitted by test_ceremony_stream.ts. This driver has no streaming code. -/
open SafeVote SafeVote.Format2 SafeVote.Profile Lean

private def reference (fields : List Bytes) : Check String := do
  let pin :: raw :: parts := fields | throw "invalid test fixture"
  if pinSize : pin.size = 32 then
    let d ← Definition.read Definition.profileCaps .test ⟨pin,pinSize⟩ raw
    let (entries,bodies) := parts.splitAt (parts.length / 2)
    let r ← Ceremony.replay d ⟨256,256⟩ (entries.map (⟨·,none⟩)) bodies
    let hex := Hash.Sha256.Hex.encode
    return (Json.mkObj [("guardianRecord", toJson (hex r.guardianRecord.val)),
      ("ceremony", toJson (hex r.digest.val)), ("jointKey", toJson (hex r.keys.jointBytes)),
      ("shareKeys", toJson (r.keys.shareBytes.map hex))]).compress
  else throw "invalid test pin"

def main (paths : List String) : IO Unit := do
  for path in paths do
    let lines ← IO.FS.lines path
    let some fields := lines.toList.mapM (fun line => Log.readBase64 line.toUTF8)
      | throw (IO.userError "invalid fixture encoding")
    match reference fields with
    | .ok report => IO.println report
    | .error code => IO.println ("refuse " ++ code)

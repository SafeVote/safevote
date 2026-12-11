import SafeVote.Format2.OpenCountRow
import SafeVote.Format2.Definition

/-! Exercise canonical open-count attachments against independent synthetic
    two-of-three canvass signatures, including a genuine wrong-role signer. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok y => pure y
  | .error why => throw (IO.userError why)

private def refused {α} (checked : Check α) (why : String) : IO Unit := do
  match checked with
  | .error actual => unless actual = why do throw (IO.userError s!"expected {why}, got {actual}")
  | .ok _ => throw (IO.userError s!"expected {why}, got success")

private def bytes (s : String) : IO Bytes := do
  let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "invalid fixture base64")
  return b

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid fixture digest")

def main : IO Unit := do
  let generated ← IO.Process.run {cmd := "node", args := #["tests/generate-open-count-row.ts"]}
  let head :: cases := generated.trimAscii.toString.splitOn "\n" | throw (IO.userError "missing authority fixture")
  let [d,p,c] := head.splitOn "\t" | throw (IO.userError "invalid authority fixture")
  let auth ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test
    (← digest (← bytes p)) (← bytes d))
  let code ← digest (← bytes c)
  let run := OpenCountRow.authenticate auth.election.authorities code
  let failures := [
    ("wrong-role","row.signature"), ("wrong-domain","row.signature"),
    ("below-threshold","row.signature"), ("duplicate","row.signature"),
    ("out-of-order","row.signature"), ("unknown-signer","row.signature"),
    ("ml-dsa","row.signature"), ("p384","row.signature"), ("slh-dsa","row.signature"),
    ("totals","row.signature"), ("write-in","row.signature"), ("certificate","row.signature"),
    ("fingerprints","row.signature"), ("write-order","encoding.shape"),
    ("print-order","encoding.shape"), ("wrong-projection","row.public"), ("sum-layout","encoding.shape")]
  let expected := "valid" :: failures.map Prod.fst
  unless cases.length = expected.length do throw (IO.userError "incorrect number of generated cases")
  for line in cases, name in expected do
    let [tag,e,b] := line.splitOn "\t" | throw (IO.userError "invalid signed case")
    unless tag = name do throw (IO.userError s!"expected case {name}, got {tag}")
    let wire ← bytes e
    let raw ← bytes b
    if name = "valid" then
      let checked ← unwrap (run wire raw)
      let body := checked.body
      unless body.contestId.val == "city" && body.totals.val == [5,3] &&
          body.writeIns.val.map (fun v => (v.1.val,v.2)) == [("Ada",2),("Zoë",1)] &&
          body.certificate.map Subtype.val == some ⟨#[4,2]⟩ &&
          body.prints.val.map (·.1.val) == ["audit-a","audit-b"] &&
          (OpenCountRow.signatures body).map Prod.fst == [0,2] do
        throw (IO.userError "changed signed count fields")
      let entry := checked.entry
      let altered := fun (e : LogEntry) => run (LogEntry.codec.encode e) raw
      let other ← digest (zeros 32)
      refused (OpenCountRow.authenticate auth.election.authorities other wire raw) "row.id"
      refused (altered {entry with id := other}) "row.id"
      refused (altered {entry with version := 2}) "row.unknown-critical"
      refused (altered {entry with critical := false}) "encoding.shape"
      refused (run wire (raw.push 0)) "row.body-digest"
    else
      let some (_,why) := failures.find? (·.1 == name) | throw (IO.userError s!"unknown case {name}")
      refused (run wire raw) why
  IO.println "Authenticated open count with distinct canvass record signers. Refused altered statements, roles, signatures, paths and entry bindings."

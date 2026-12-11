import SafeVote.Format2.CountRow
import SafeVote.Format2.Definition

/-! Signed sum-row framing, projection and authority tests. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "invalid digest")

private def fixture : IO (Authorities.Block × Digest × List Bytes) := do
  let lines ← IO.FS.lines "tests/fixtures/tally.txt"
  let fields ← lines.toList.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  let raw :: pin :: code :: _ := fields | throw (IO.userError "missing pins")
  let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) raw)
  return (d.election.authorities, ← digest code, fields)

private def entry (raw : Bytes) := unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw)

def main : IO Unit := do
  let (a,code,fields) ← fixture
  let [e,raw] := (fields.drop 103).take 2 | throw (IO.userError "missing sum row")
  let [other,bad] := (fields.drop 118).take 2 | throw (IO.userError "missing wrong signer")
  let [empty,zero] := (fields.drop 141).take 2 | throw (IO.userError "missing empty count")
  let row ← entry e
  let verify := CountRow.verify a 1 code
  let valid ← unwrap (verify row raw)
  let [g] := valid.body.groups | throw (IO.userError "expected one group")
  let [cell] := g.group.cells | throw (IO.userError "expected one cell")
  let [(hash,value)] := valid.body.fingerprints | throw (IO.userError "missing fingerprint")
  unless valid.body.contestId.val == "city" && g.group.ballots == 2 &&
      cell.unitId.val == "ward" && cell.category.val == "voter" && g.totals == [1,1] &&
      g.shares.map Prod.fst == [1,2] && hash.val == "shake256-48" && value.size == 48 &&
      CountRow.codec.encode valid.body == raw do throw (IO.userError "wrong count projection")
  for (_,factors) in g.shares do
    unless factors.length == 2 && factors.all (fun (f,c,v) =>
      f.size == 512 && c.size == 32 && v.size == 32) do throw (IO.userError "wrong share shape")
  let noneCast ← unwrap (CountRow.verifyWith a valid.validated 1 code (← entry empty) zero)
  unless noneCast.body.groups.isEmpty do throw (IO.userError "invented a group")
  refused (verify (← entry other) bad) "row.signature"
  refused (verify {row with version := 2} raw) "row.unknown-critical"
  refused (verify {row with critical := false} raw) "encoding.shape"
  refused (verify {row with id := code} raw) "row.id"
  refused (verify {row with publicFields := [.text "city",.text "open"]} raw) "row.public"
  refused (verify row zero) "row.body-digest"

  -- Rebind each mutated body digest so the reader reaches its intended check.
  let replay := fun (bytes : Bytes) =>
    verify {row with bodyDigest := ContestProof.digest bytes} bytes
  refused (replay (raw.push 0)) "encoding.trailing"
  let .array [id,path,.array [.array [cells,n,totals,shares]],prints,.array [sig]] :=
      CountRow.codec.enc valid.body | throw (IO.userError "wrong signed fixture")
  let packet := fun (group : List Cbor.Value) (ss : List Cbor.Value) =>
    Cbor.encode (.array [id,path,.array [.array group],prints,.array ss])
  for group in [[.array [],n,totals,shares],[cells,n,.array [],shares],
      [cells,n,totals,.array []],[cells,n,totals,.array [.array [.uint 1,.array []]]],
      [cells,n,totals,.array [.array [.uint 1,.array [.array [.bytes .empty,.array []]]]]]] do
    refused (replay (packet group [sig])) "encoding.shape"
  let group := [cells,n,totals,shares]
  refused (replay (packet group [])) "encoding.shape"
  refused (replay (packet group [sig,sig])) "row.signature"
  refused (replay (packet group [.array [.uint 1,.bytes .empty]])) "row.signature"
  refused (replay (packet [cells,.uint 3,totals,shares] [sig])) "row.id"
  let noBytes : CountRow.Field := ⟨.empty, by decide⟩
  let dup := (Cbor.Token.of "shake256-48", noBytes)
  let duplicates := {valid.body with prints := ⟨[dup,dup], by simp [CountRow.maxBytes]⟩}
  let doubled := CountRow.codec.encode duplicates
  refused (verify {row with
    id := ContestProof.digest (CountRow.signingInput 1 code duplicates),
    bodyDigest := ContestProof.digest doubled} doubled) "encoding.shape"
  IO.println "Verified signed sum and empty rows, nested groups, public fields and canvass authority"

import WireVectors.Check
import SafeVote.Format2.Ceremony
import SafeVote.Format2.ReadinessRow
import SafeVote.Format2.ZeroReport

/-! Chapter 9 wire examples, replayed from retained public ceremony and log records. -/
namespace WireVectors.Guardian
open SafeVote SafeVote.Profile SafeVote.Format2

private def fixture (name : String) : IO (List Bytes) := do
  let lines ← IO.FS.lines s!"tests/fixtures/{name}.txt"
  let some bytes := lines.toList.mapM (fun line => Log.readBase64 line.toUTF8)
    | throw (IO.userError s!"invalid base64 in {name}")
  return bytes

private def digest (raw : Bytes) : IO Digest := do
  if h : raw.size = 32 then return ⟨raw, h⟩
  throw (IO.userError "invalid fixture digest")

private def ceremony : IO Unit := do
  let raw :: pin :: _record :: _hash :: rest ← fixture "ceremony-five"
    | throw (IO.userError "missing three-of-five ceremony")
  let (encoded, more) := rest.splitAt 30
  let (bodies, alternatives) := more.splitAt 30
  let [_, _, wrongSigner, wrongSignerBody, shortProof, shortProofBody] := alternatives
    | throw (IO.userError "missing alternate signed commits")
  let d ← IO.ofExcept (Definition.read ⟨1,2,2,1,0,17,false⟩ .test (← digest pin) raw)
  unless d.election.authorities.threshold == 3 && d.election.authorities.guardians.length == 5 do
    throw (IO.userError "expected three of five guardians")
  let rows := encoded.map fun r => RollPrefix.Row.mk r none
  let check := Ceremony.replay d ⟨30,15⟩
  let _ ← WireVectors.accept "ceremony.good" (check rows bodies)
  WireVectors.refuse "ceremony.wrong-commit-signer" "ceremony.signature"
    (check (rows.set 0 ⟨wrongSigner,none⟩) (bodies.set 0 wrongSignerBody))
  WireVectors.refuse "ceremony.missing-final" "ceremony.incomplete"
    (check rows.dropLast bodies.dropLast)
  WireVectors.refuse "ceremony.short-knowledge-proof" "proof.guardian"
    (check (rows.set 0 ⟨shortProof,none⟩) (bodies.set 0 shortProofBody))

private def entry (raw : Bytes) : IO LogEntry := IO.ofExcept (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw)

private def opening : IO Unit := do
  let fields ← fixture "witnessed-opening"
  unless fields.length == 29 do throw (IO.userError "invalid witnessed opening")
  let d ← IO.ofExcept (Definition.read Definition.profileCaps .test (← digest fields[1]!) fields[0]!)
  let code ← digest fields[2]!
  let entries := (fields.drop 8).take 10
  let rows := (entries.take 6).map fun r => RollPrefix.Row.mk r none
  let replay ← IO.ofExcept (Ceremony.replay d ⟨6,4⟩ rows ((fields.drop 18).take 6))
  let a := d.election.authorities
  let readReady := ReadinessRow.verify a 1 code replay.keys
  let first ← IO.ofExcept (readReady (← entry entries[7]!) fields[24]!)
  let second ← IO.ofExcept (readReady (← entry entries[9]!) fields[26]!)
  let checkFactor := fun f => ReadyBase.verify code replay.keys first.body.index
    f first.body.c.val first.body.v.val
  let _ ← WireVectors.accept "readiness.good" (checkFactor first.body.factor.val)
  WireVectors.refuse "readiness.another-guardian-factor" "proof.ready" (checkFactor second.body.factor.val)

  let prior := entries.take 8
  let row ← entry entries[8]!
  let body := fields[25]!
  let checkZero := ZeroReport.verify a 1 code
  let verified ← WireVectors.accept "zero-report.good" (checkZero prior row body)
  let closed ← fixture "closed"
  let ballot := closed[16]!
  unless (← entry ballot).rowType.val == "ballot-header" do throw (IO.userError "expected a logged ballot")
  let occupied := prior.set 7 ballot
  -- Recompute the public bindings so size, Merkle root and entry agree even in
  -- the negative case. Reusing the old report signature would reach row.signature
  -- if the reader skipped the ballot in the prefix.
  let root ← digest (Log.mth occupied)
  let changed := {verified.body with root}
  let raw := ZeroReport.codec.encode changed
  let bound := {row with
    id := ContestProof.digest (ZeroReport.signingInput 1 code changed)
    bodyDigest := ContestProof.digest raw}
  WireVectors.refuse "zero-report.covered-ballot" "report.zero" (checkZero occupied bound raw)

def run : IO Unit := do
  ceremony
  opening

end WireVectors.Guardian

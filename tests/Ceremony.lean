import SafeVote.Format2.Ceremony

/-! Independent two-of-two integer election. Python generated the canonical
bytes, proof transcripts and roots. Node/OpenSSL produced fresh signatures.
Only public synthetic evidence is stored. Transport bytes and wrapped share
digests are placeholders; no private exchange is simulated. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (r : Check α) (wanted : String) : IO Unit := do
  match r with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid digest")

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/ceremony.txt"
  let [raw,pin,code,record,ceremonyHash,head,leaf,cred,part,note,
       c1,c2,s12,s21,f1,f2,lock,entry,bc1,bc2,bs12,bs21,bf1,bf2,lockBody,header] ←
      lines.toList.mapM fun s => do
        let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "invalid fixture encoding")
        pure bytes
    | throw (IO.userError "invalid fixture fields")
  let expected ← digest code
  let d ← unwrap (Definition.read ⟨1,2,2,1,0,17,false⟩ .test (← digest pin) raw)
  let entries := [c1,c2,s12,s21,f1,f2,lock,entry]
  let logged := fun (xs : List Bytes) => xs.map fun x => RollPrefix.Row.mk x none
  let rows := logged entries
  let bodies := [bc1,bc2,bs12,bs21,bf1,bf2]
  let path : Roll.Path := ⟨head, leaf, 0, []⟩
  let ballot : SignedBallot.Evidence := ⟨cred,
    ← unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ entry), header, [part]⟩
  let budget : Ceremony.Budget := ⟨6,4⟩
  let verified ← unwrap (Ceremony.verify d budget rows bodies expected note lockBody
    (.recorded 7) [] path ⟨2,17⟩ ballot)
  let r := verified.ceremony
  unless r.guardianRecord.val == record && r.digest.val == ceremonyHash &&
      r.keys.joint == power g 7 && r.keys.shares == [power g 10, power g 13] &&
      r.entries == entries.take 6 && verified.checked.selected.ballot.id.val == "west" do
    throw (IO.userError "wrong ceremony or style")
  refused (Ceremony.replay d ⟨5,4⟩ rows bodies) "limits.exceeded"
  refused (Ceremony.replay d ⟨6,3⟩ rows bodies) "limits.exceeded"
  refused (Ceremony.replay d budget (rows.take 5) bodies) "ceremony.incomplete"
  refused (Ceremony.replay d budget rows (bodies.take 5)) "ceremony.incomplete"
  refused (Ceremony.replay d budget rows (bodies ++ [bf1])) "ceremony.incomplete"
  -- Swap complete signed rows and their bodies, including across the
  -- commit/share and share/final boundaries. Every ID remains unique.
  for i in [:5] do
    let swap := fun (xs : List Bytes) =>
      (xs.set i (xs[i+1]?.getD .empty)).set (i+1) (xs[i]?.getD .empty)
    refused (Ceremony.replay d budget (logged (swap entries)) (swap bodies)) "ceremony.incomplete"
  let first ← unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ c1)
  for unknown in [{first with rowType := .of "unknown-critical"}, {first with version := 2}] do
    refused (Ceremony.replay d budget (logged (entries.set 0 (LogEntry.codec.encode unknown))) bodies)
      "row.unknown-critical"
  refused (Ceremony.replay d budget rows (bodies.set 2 bs21)) "row.body-digest"
  refused (Ceremony.verify d budget rows bodies (← digest pin) note lockBody
    (.recorded 7) [] path ⟨2,17⟩ ballot) "lock.code"
  IO.println "Signed ceremony, derived election code, lock, witnessed ballot and refusal cases passed"

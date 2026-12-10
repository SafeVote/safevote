import SafeVote.Format2.Audit

/-! Ten entries, one roll leaf, two admitted ballots and a voiding
    credential replacement between them. No counting assertion. -/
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

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/revision.txt"
  let [raw,pin,code,head,leaf,key,note,lockBody,second,
       c1,c2,s12,s21,f1,f2,lock,h1,amend,h2,bc1,bc2,bs12,bs21,bf1,bf2,
       part2,amendBody,first,original,part1] ← lines.toList.mapM fun s => do
        let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
        pure bytes
    | throw (IO.userError "bad fixture fields")
  let d ← unwrap (Definition.read ⟨256,1024,2048,4294967295,0,16384⟩ .test (← digest pin) raw)
  let expected ← digest code
  let before := [c1,c2,s12,s21,f1,f2,lock,h1].map fun b => RollPrefix.Row.mk b none
  let rows := before ++ [⟨amend,some (amendBody,key)⟩, ⟨h2,none⟩]
  let old : LockedLog.Earlier := ⟨first,original,[part1]⟩
  let new : LockedLog.Earlier := ⟨second,key,[part2]⟩
  let x : Audit.Input := ⟨rows, [bc1,bc2,bs12,bs21,bf1,bf2], note, lockBody, head,
    [(leaf,original)], [old,new]⟩
  let check := Audit.verify d expected
  let checked ← unwrap (check x)
  let [change] := checked.view.witnessed.changes | throw (IO.userError "omitted replacement")
  let c := d.config (Audit.inputs x expected checked.result) checked.seed
  let r ← unwrap (Audit.replay c d.election.styles x [change] (leaf,original))
  unless r.last.ballots == 2 && Admission.revisions r.events == [1, 2] &&
      r.current.voidBefore == some 8 && r.current.id == change.newId &&
      checked.view.witnessed.log.checkpoint.size == 10 &&
      x.headers.map LogEntry.bodyDigest == [ContestProof.digest first, ContestProof.digest second] do
    throw (IO.userError "incomplete history")

  -- Isolate the admission stage. Deliberately alter the roster and
  -- history here without claiming a new roll root or witnessed note.
  let stage := Audit.checkAccounts c d.election.styles
  let other := {r.leaf with handle := ContestProof.digest "other".toUTF8}
  let stranger := (other.encode, original)
  -- The owner can be at either end of the roll. A malformed leaf cannot
  -- stand in for an owner or conceal a missing credential.
  let _ ← unwrap (stage {x with roll := stranger :: x.roll} [change])
  let _ ← unwrap (stage {x with roll := x.roll ++ [stranger]} [change])
  refused (stage {x with roll := [(.empty, original)]} [change]) "ballot.handle"
  refused (stage {x with roll := [stranger]} [change]) "ballot.handle"
  refused (stage x [{change with handle := other.handle}]) "amend.credential"
  refused (stage {x with roll := x.roll ++ [(other.encode, key)]} [change]) "row.body-digest"
  -- A replacement must pass even when its new key has never signed a ballot.
  let throughChange := {x with rows := rows.take 9, ballots := [old]}
  let _ ← unwrap (stage throughChange [change])
  refused (stage throughChange [{change with oldId := change.newId}]) "amend.credential"
  refused (stage throughChange [{change with newBody := original}]) "amend.credential"
  refused (stage throughChange [{change with position := 9}]) "amend.credential"
  refused (Audit.checkAccounts {c with replacement := .single} d.election.styles
    throughChange [change]) "amend.effect"
  let nobody := {x with rows := rows.take 7, ballots := []}
  let _ ← unwrap (stage nobody [])
  refused (stage {nobody with roll := [(leaf,key)]} []) "row.body-digest"
  refused (Audit.checkAccounts c [] nobody []) "ballot.style"

  refused (check {x with roll := []}) "roll.root"
  refused (check {x with roll := [(leaf,key)]}) "row.body-digest"
  refused (check {x with ballots := [new]}) "row.missing"
  refused (check {x with ballots := [old,new,new]}) "encoding.shape"
  refused (check {x with ballots := [new,old]}) "row.body-digest"
  refused (check {x with ballots := [{old with parts := [part2]},new]}) "ballot.part"
  refused (check {x with ballots := [old,{new with credential := original}]}) "row.body-digest"
  refused (check {x with rows := before ++ [⟨amend,none⟩, ⟨h2,none⟩]}) "row.missing"
  refused (check {x with rows := before ++ [⟨amend,some (amendBody,original)⟩, ⟨h2,none⟩]})
    "amend.credential"
  refused (check {x with rows := rows.take 9}) "log.root"
  refused (check {x with roll := List.replicate 65 (leaf,original)}) "limits.exceeded"
  refused (check {x with rows := List.replicate 257 ⟨.empty,none⟩}) "limits.exceeded"
  refused (check {x with ballots := [{old with parts := List.replicate 4097 .empty}]})
    "limits.exceeded"
  refused (check {x with note := zeros (4 * 1024 * 1024)}) "limits.exceeded"
  IO.println "Whole-roll admission audit verified both revisions and the intervening replacement"

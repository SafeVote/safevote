import SafeVote.Format2.AmendedAccount
import SafeVote.Format2.AccountScan
import SafeVote.Format2.Audit

/-! The signed revision history exercises both audit paths. The synthetic
    two-account cases below isolate admission and do not authenticate a new log. -/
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
  let scan := Audit.scanAccounts c d.election.styles
  let signed := checked.scan
  let voter := r.leaf.handle.val
  let some actual := signed.final.get? voter | throw (IO.userError "lost voter")
  unless signed.final.size == 1 && actual.admission == r.last && r.last.ballots == 2 &&
      actual.current.id == r.current.id && actual.current.next == r.current.next &&
      actual.current.voidBefore == r.current.voidBefore && r.current.voidBefore == some 8 do
    throw (IO.userError "single scan disagrees with per-account replay")

  -- Two neighboring handles and two consecutive changes between the ballots.
  -- These synthetic changes model the *output* of authentication. The
  -- duplicated amendment row is not a signed checkpoint for a second voter.
  let near ← digest (voter.set! 31 (voter[31]! ^^^ 1))
  let other := {r.leaf with handle := near}
  let more := {x with roll := (other.encode,original) :: x.roll}
  let interleaved := {more with rows := before ++ [⟨amend,some (amendBody,key)⟩] ++ rows.drop 8}
  let otherChange := {change with handle := near}
  let later := {change with position := 9}
  let both := [otherChange,later]
  let mixed ← unwrap (scan interleaved both)
  let _ ← unwrap (Audit.checkAccounts c d.election.styles interleaved both)
  let some firstAccount := mixed.final.get? voter | throw (IO.userError "lost first account")
  let some secondAccount := mixed.final.get? near.val | throw (IO.userError "lost second account")
  unless mixed.final.size == 2 && firstAccount.admission == r.last &&
      firstAccount.current.voidBefore == some 9 && firstAccount.current.next == 10 &&
      secondAccount.admission == Admission.initial && secondAccount.current.id == change.newId &&
      secondAccount.current.voidBefore == some 8 && secondAccount.current.next == 9 do
    throw (IO.userError "interleaving routed to the wrong account")
  let quiet ← unwrap (scan more [change])
  let some untouched := quiet.final.get? near.val | throw (IO.userError "lost nonvoter")
  unless untouched.current.id == other.credentialId && untouched.current.next == 0 &&
      untouched.current.voidBefore.isNone && untouched.admission == Admission.initial do
    throw (IO.userError "changed a nonvoter")
  refused (scan interleaved [later,otherChange]) "amend.credential"
  refused (scan interleaved [otherChange,change]) "amend.credential"
  refused (scan interleaved [otherChange]) "amend.credential"
  refused (scan x []) "amend.credential"
  refused (scan x [change,change]) "amend.credential"
  refused (scan more [otherChange]) "ballot.credential"
  refused (scan x [otherChange]) "amend.credential"
  refused (scan {x with ballots := [old]} [change]) "row.missing"
  refused (scan {x with ballots := [old,new,new]} [change]) "encoding.shape"
  refused (scan {x with ballots := [new,old]} [change]) "row.body-digest"
  refused (scan {x with ballots := [old,{new with parts := [part1]}]} [change]) "ballot.part"
  refused (scan {x with rows := before ++ [⟨h1,none⟩], ballots := [old,old]} []) "ballot.revision"
  let empty := {x with rows := [], ballots := [], roll := []}
  let noneLeft ← unwrap (scan empty [])
  unless noneLeft.final.isEmpty do throw (IO.userError "unexpected empty-log state")
  refused (scan {empty with ballots := [old]} []) "encoding.shape"
  refused (scan empty [change]) "amend.credential"
  refused (scan {empty with rows := List.replicate 257 ⟨.empty,none⟩} []) "limits.exceeded"
  refused (scan empty (List.replicate 257 change)) "limits.exceeded"
  refused (scan {empty with note := zeros (4 * 1024 * 1024 + 1)} []) "limits.exceeded"
  let start ← unwrap (Audit.AccountIndex.build c d.election.styles x.roll)
  let a ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ h1)
  let b ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ h2)
  match bound : BallotHeader.bind c.version c.history.code a old.header with
  | .error reason => throw (IO.userError reason)
  | .ok h =>
    let u ← unwrap (AmendedAccount.ballot start.table d.election [] a old h bound)
    let restricted := {d.election with policy.replacement := .single}
    refused (AmendedAccount.replace u.table restricted 10 8 change) "amend.effect"
    refused (AmendedAccount.replace u.table {d.election with policy.allowed := []} 10 8 change)
      "amend.credential"
    let updated ← unwrap (AmendedAccount.replace u.table d.election 10 8 change)
    match bound2 : BallotHeader.bind c.version c.history.code b new.header with
    | .error reason => throw (IO.userError reason)
    | .ok h' =>
      let accept := fun table election => AmendedAccount.ballot table election [] b new h' bound2
      refused (accept u.table d.election) "ballot.credential"
      refused (accept updated.table restricted) "ballot.replacement"
      let result ← unwrap (accept updated.table d.election)
      unless result.next.admission.ballots == 2 && result.next.current.id == change.newId do
        throw (IO.userError "revision admission failed")
  IO.println "Indexed scan matched signed replay, isolated interleaved accounts and exhausted both cursors."

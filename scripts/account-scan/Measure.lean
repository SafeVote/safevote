import SafeVote.Format2.AccountScan
import SafeVote.Format2.Audit

/-! Native measurement of the admission step only. No change to verifier code. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

@[extern "sv_scan_metric"] opaque metric (index : UInt32) : BaseIO UInt64

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "invalid digest")

def main (args : List String) : IO Unit := do
  let [method,n] := args | throw (IO.userError "expected reference|scan and a roll size")
  let some count := n.toNat? | throw (IO.userError "invalid size")
  unless (method == "reference" || method == "scan") && 1 ≤ count && count ≤ 64 do
    throw (IO.userError "expected reference|scan and a roll size in 1..64")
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

  -- These extra registrations have distinct handles and the same public
  -- credential. They exercise only the admission stage, without a new lock.
  let owner ← unwrap (Roll.readLeaf leaf)
  let extra := (List.range (count - 1)).map fun i =>
    let handle := ContestProof.digest (s!"benchmark-nonvoter-{i}").toUTF8
    (({owner with handle}).encode, original)
  let input := {x with roll := x.roll ++ extra}
  let baseline ← metric 3
  let _ ← metric 0
  let start ← IO.monoNanosNow
  if method == "reference" then
    let result ← unwrap (Audit.indexedAccounts c d.election.styles input [change])
    unless result.val.table.size == count do throw (IO.userError "reference coverage")
  else
    let result ← unwrap (Audit.scanAccounts c d.election.styles input [change])
    unless result.final.size == count do throw (IO.userError "scan coverage")
  let elapsed := (← IO.monoNanosNow) - start
  let peak ← metric 3
  let decoded ← metric 1
  let bindings ← metric 2
  let verified ← metric 4
  let passes := if method == "reference" then count else 1
  let reads := if method == "reference" then count + 1 else 1
  unless decoded.toNat == rows.length * reads && bindings.toNat == x.ballots.length * passes &&
      verified.toNat == x.ballots.length do
    throw (IO.userError s!"counter mismatch: {decoded} decodes, {bindings} bindings, {verified} verified")
  IO.println s!"{method},{count},{rows.length},{decoded},{bindings},{verified},{elapsed},{baseline},{peak}"

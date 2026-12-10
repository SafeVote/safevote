import SafeVote.Format2.Recorded

/-! A witnessed eight-entry log, a signed replacement in a ten-entry
    extension and an independently witnessed fork at the same size. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def frame (b : Bytes) := word b.size ++ b

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/views.txt"
  let fields ← lines.toList.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  let [raw,pin,code,head,leaf,key,note,lockBody,second,
       c1,c2,s12,s21,f1,f2,lock,h1,amend,h2,bc1,bc2,bs12,bs21,bf1,bf2,
       part2,amendBody,first,original,part1] := fields.take 30
    | throw (IO.userError "bad fixture fields")
  let [oldNote,forkNote,forkEntry,forkBody,forkPart] := fields.drop 30
    | throw (IO.userError "bad fixture checkpoints")
  let initial := [c1,c2,s12,s21,f1,f2,lock,h1]
  let bodies := [bc1,bc2,bs12,bs21,bf1,bf2]
  let packet := fun (i : Nat) (log : List Bytes) (credential witness header part : Bytes) =>
    join ([i,log.length,6,0,0,1].map word) ++
    join (([raw,head,leaf,credential,witness,lockBody,header] ++ log ++ bodies ++ [part]).map frame)
  let old := packet 7 initial original oldNote first part1
  let history := "SVH1".toUTF8 ++ join ([1,1,8].map word) ++
    join ([amendBody,key,first,original].map frame) ++ word 1 ++ frame part1
  let later := packet 9 (initial ++ [amend,h2]) key note second part2 ++ history
  let fork := packet 9 (initial ++ [amend,forkEntry]) key forkNote forkBody forkPart ++ history
  let compare := Recorded.checkViews 0 pin code
  let v ← unwrap (compare old later)
  unless v.earlier.entries.length == 8 && v.earlier.index == 7 &&
      v.later.entries.length == 10 && v.later.index == 9 &&
      v.earlier.root != v.later.root && v.earlier.entry.id.val != v.later.entry.id.val do
    throw (IO.userError "wrong recorded views")
  let single ← unwrap (Recorded.check 0 (pin ++ code ++ old))
  unless v.earlier.report == single do throw (IO.userError "changed recording reply")
  let _ ← unwrap (compare later later)
  -- Both successors independently extend the old log. Neither extends the other.
  let _ ← unwrap (compare old fork)
  refused (compare later fork) "log.consistency"
  refused (compare later old) "log.consistency"
  refused (compare old (later.extract 0 (later.size - 1))) "invalid-wire"
  refused (compare (old.extract 0 (old.size - 1)) later) "invalid-wire"
  refused (Recorded.checkViews 1 pin code old later) "definition.invalid"
  refused (Recorded.checkViews 0 code code old later) "row.body-digest"
  refused (Recorded.checkViews 0 pin pin old later) "lock.code"
  refused (Recorded.checkViews 0 (zeros 31) (zeros 33) old later) "invalid-wire"
  refused (Recorded.checkViews 2 pin code old later) "invalid-wire"
  let oversized := zeros (Recorded.maxBytes + 1)
  refused (compare old oversized) "invalid-wire"
  refused (compare oversized later) "invalid-wire"
  IO.println "Recorded views preserved a signed prefix and rejected a signed fork and rollback"

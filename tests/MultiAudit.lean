import SafeVote.Format2.Audit

/-! An independently signed three-registration election. Recreate the
    public evidence with node tests/generate-views.ts --multi. -/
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
  let lines ← IO.FS.lines "tests/fixtures/multi.txt"
  let fields ← lines.toList.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  let [raw,pin,code,head,west,newKey,note,lockBody,second,
       c1,c2,s12,s21,f1,f2,lock,h1,amend,other,h2] := fields.take 20
    | throw (IO.userError "bad fixture rows")
  let [bc1,bc2,bs12,bs21,bf1,bf2,part2,amendBody,first,oldKey,part1,
       quiet,quietKey,east,eastKey,third,part3] := fields.drop 20
    | throw (IO.userError "bad fixture bodies")
  let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) raw)
  let expected ← digest code
  let before := [c1,c2,s12,s21,f1,f2,lock,h1].map fun b => RollPrefix.Row.mk b none
  let rows := before ++ [⟨amend,some (amendBody,newKey)⟩, ⟨other,none⟩, ⟨h2,none⟩]
  let a : LockedLog.Earlier := ⟨first,oldKey,[part1]⟩
  let b : LockedLog.Earlier := ⟨third,eastKey,[part3]⟩
  let revised : LockedLog.Earlier := ⟨second,newKey,[part2]⟩
  let roll := [(west,oldKey),(quiet,quietKey),(east,eastKey)]
  let x : Audit.Input := ⟨rows,[bc1,bc2,bs12,bs21,bf1,bf2],note,lockBody,head,roll,[a,b,revised]⟩
  let verify := Audit.verify d expected
  let checked ← unwrap (verify x)
  let [change] := checked.view.witnessed.changes | throw (IO.userError "wrong changes")
  let table := checked.scan.final
  unless checked.view.witnessed.log.checkpoint.size == 11 && checked.roster.head.size == 3 &&
      table.size == 3 && change.position == 8 && d.election.styles.length == 2 do
    throw (IO.userError "incomplete authenticated history")

  -- Compare every account with the original per-leaf implementation, then
  -- independently check the expected style, key, cutoff and admission state.
  let c := d.config (Audit.inputs x expected checked.result) checked.seed
  for pair in roll do
    let r ← unwrap (Audit.replay c d.election.styles x [change] pair)
    let some account := table.get? r.leaf.handle.val | throw (IO.userError "missing account")
    unless account.registration.pair == pair && account.registration.style.ballot.id == r.style.ballot.id &&
        account.admission == r.last && account.current.id == r.current.id &&
        account.current.next == r.current.next && account.current.voidBefore == r.current.voidBefore do
      throw (IO.userError "scan disagrees with per-leaf replay")
    if pair.1 == west then
      unless r.style.ballot.id.val == "west" && r.leaf.handle == change.handle &&
          r.current.id.val == sha newKey && r.current.voidBefore == some 8 && r.current.next == 9 &&
          r.last == ⟨2,true⟩ && Admission.revisions r.events == [1,2] do
        throw (IO.userError "wrong replacement history")
    else if pair.1 == east then
      unless r.style.ballot.id.val == "east" && r.current.id.val == sha eastKey &&
          r.current.voidBefore.isNone && r.current.next == 0 && r.last == ⟨1,true⟩ &&
          Admission.revisions r.events == [1] do
        throw (IO.userError "wrong interleaved ballot")
    else
      unless r.style.ballot.id.val == "west" && r.current.id.val == sha quietKey &&
          r.current.voidBefore.isNone && r.current.next == 0 && r.last == Admission.initial &&
          r.events.isEmpty do
        throw (IO.userError "changed nonvoter")

  refused (verify {x with roll := [(west,oldKey),(east,eastKey)]}) "roll.root"
  refused (verify {x with roll := [(west,oldKey),(quiet,eastKey),(east,eastKey)]}) "row.body-digest"
  refused (verify {x with ballots := [a,revised,b]}) "row.body-digest"
  refused (verify {x with ballots := [a,{b with parts := [part1]},revised]}) "ballot.part"
  refused (verify {x with ballots := [a,b,{revised with credential := oldKey}]}) "row.body-digest"
  let swapped := before ++ [⟨amend,some (amendBody,newKey)⟩, ⟨h2,none⟩, ⟨other,none⟩]
  refused (verify {x with rows := swapped, ballots := [a,revised,b]}) "log.root"
  IO.println "Witnessed roll retained the nonvoter and isolated interleaved ballots across two styles."

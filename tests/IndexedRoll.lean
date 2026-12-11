import SafeVote.Format2.AdmissionWire
import SafeVote.Format2.Audit

/-! Compare the single-pass account scan with the original per-leaf replay
    on the same authenticated SVA1 history. Run with `make indexed-roll-test`. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def checked {α} : Check α → IO α
  | .ok a => pure a
  | .error e => throw (IO.userError e)

private def refused {α} (result : Check α) (expected : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected refusal {expected}")
  | .error code => unless code == expected do throw (IO.userError s!"expected {expected}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "invalid digest")

def main (args : List String) : IO Unit := do
  let [policy, path] := args | throw (IO.userError "expected policy and generated fixture path")
  let expectedPolicy ← match policy with
    | "none" => pure Admission.Policy.single
    | "last-counts" => pure .lastCounts
    | "reissue" => pure .reissue
    | _ => throw (IO.userError "unknown policy")
  let lines ← IO.FS.lines path
  let [pinBytes,codeBytes,packet] ← lines.toList.mapM fun s => do
      let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
      pure b
    | throw (IO.userError "expected two pins and one SVA1 packet")
  let code ← digest codeBytes
  let wire ← checked (AdmissionWire.read packet)
  let r := wire.rules
  let d ← checked (Definition.read Definition.profileCaps .test (← digest pinBytes) r.locked)
  let x : Audit.Input := ⟨wire.rows, r.ceremony, r.note, r.lock, r.head, wire.roll, wire.ballots⟩
  let audit ← checked (Audit.verify d code x)
  let c := d.config (Audit.inputs x code audit.result) audit.seed
  let changes := audit.view.witnessed.changes
  let styles := d.election.styles
  unless c.replacement == expectedPolicy && x.roll.length == 32 &&
      d.election.policy.limits.roll == 32 && audit.roster.head.size == 32 &&
      x.ballots.length == (if policy == "none" then 8 else 9) &&
      changes.length == (if policy == "last-counts" then 0 else 1) do
    throw (IO.userError "unexpected signed workload")

  let start ← IO.monoMsNow
  let index ← checked (Audit.scanAccounts c styles x changes)
  let middle ← IO.monoMsNow
  let _ ← checked (Audit.checkAccounts c styles x changes)
  let stop ← IO.monoMsNow
  unless index.final.size == 32 do throw (IO.userError "incomplete indexed roll")
  for pair in x.roll, i in [:x.roll.length] do
    let ref ← checked (Audit.replay c styles x changes pair)
    let some account := index.final.get? ref.leaf.handle.val | throw (IO.userError "missing account")
    let west := i < 16
    let active := i % 16 < 4
    let revisions := if i == 0 && policy != "none" then [1,2] else if active then [1] else []
    let rotated := i == 0 && policy != "last-counts"
    let expectedId ← if rotated then do
        let [change] := changes | throw (IO.userError "missing signed change")
        pure change.newId
      else pure ref.leaf.credentialId
    unless account.registration.pair == pair && ref.leaf.styleId.val == (if west then "west" else "east") &&
        ref.leaf.unitId.val == (if west then "ward" else "annex") &&
        account.registration.style.ballot.id == ref.style.ballot.id &&
        account.admission == ref.last && ref.last == ⟨revisions.length, active⟩ &&
        Admission.revisions ref.events == revisions &&
        account.current.id == ref.current.id && ref.current.id == expectedId &&
        account.current.next == ref.current.next && ref.current.next == (if rotated then 12 else 0) &&
        account.current.voidBefore == ref.current.voidBefore &&
        ref.current.voidBefore == (if i == 0 && policy == "reissue" then some 11 else none) do
      throw (IO.userError s!"account {i} differs under {policy}")

  -- The checkpoint, rows and pins stay fixed. Restore one attachment at a
  -- time to expose the next fault in public log order, then the unused item.
  let first :: second :: third :: tail := x.ballots | throw (IO.userError "missing ballots")
  let extra := x.ballots ++ [first]
  let late := first :: second :: {third with credential := first.credential} :: (tail ++ [first])
  -- East (roll index 16) appears in the log before the next West voter (roll index 1).
  let both := first :: {second with parts := third.parts} :: late.drop 2
  let some last := x.roll.getLast? | throw (IO.userError "missing registration")
  let wrongKey := x.roll.dropLast ++ [(last.1, first.credential)]
  let verify := Audit.verify d code
  refused (verify {x with roll := x.roll.dropLast, ballots := both}) "roll.root"
  refused (verify {x with roll := wrongKey, ballots := both}) "row.body-digest"
  refused (verify {x with ballots := both}) "ballot.part"
  refused (verify {x with ballots := late}) "row.body-digest"
  refused (verify {x with ballots := extra}) "encoding.shape"
  -- The old reference preflights attachment counts. It rejects all four
  -- admission-stage variants even where its first diagnostic differs.
  for (roll, ballots) in [(wrongKey, both), (x.roll, both), (x.roll, late), (x.roll, extra)] do
    refused (Audit.checkAccounts c styles {x with roll, ballots} changes) "encoding.shape"
  let noExtra := {x with ballots := both.take x.ballots.length}
  refused (verify noExtra) "ballot.part"
  refused (Audit.checkAccounts c styles noExtra changes) "row.body-digest"
  IO.println s!"{policy}: 32 registrations, {x.rows.length} rows, {x.ballots.length} ballots; indexed {middle-start} ms, reference {stop-middle} ms, packet SHA-256 {Hash.Sha256.Hex.encode (sha packet)}"

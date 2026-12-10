import SafeVote.Format2.DefinitionBallot
import SafeVote.Format2.DefinitionTimeline
import SafeVote.Format2.DefinitionSelection

/-! Reproduce the signed fixture's encrypted part from the witnessed state.
    The seed is public test data shared with tests/ViewParts.lean. -/
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor
open SafeVote.Format2.DefinitionBallot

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

private def checkReversed (current : Definition.Election) (history : BallotContext.History)
    (path : Roll.Path) (budget : ContestRandomness.Budget) (e : SignedBallot.Evidence) : IO Unit := do
  let member ← unwrap (Roll.checkPath current.units history.rollHeadDigest path)
  refused (verify current history member 1 budget e) "proof.selection"

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/definition-amend.txt"
  let get (i : Nat) := do
    let some line := lines[i]? | throw (IO.userError s!"missing field {i}")
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure raw
  let pin ← digest (← get 1)
  let code ← digest (← get 2)
  let entries ← [24,25,26,27,28,29,30,5,7,37].mapM get
  let bodies ← [31,32,33,34,35,36].mapM get
  let input : DefinitionWire.Input := ⟨← get 0, ← get 22, ← get 23, ← get 45, [], entries,
    bodies, [(← get 6, ← get 3), (← get 8, ← get 4)]⟩
  let r ← unwrap (DefinitionTimeline.verify .test pin code input)
  let [first, second] := r.view.ids | throw (IO.userError "expected two amendments")
  let [(9, entry)] := r.view.headers | throw (IO.userError "expected the final ballot")
  let current := r.view.current.checked.election
  let history : BallotContext.History := ⟨pin, ContestProof.digest input.head, r.ceremony.digest,
    r.ceremony.keys, [first, second], by simp⟩
  let path : Roll.Path := ⟨input.head, ← get 44, 0, []⟩
  let member ← unwrap (Roll.checkPath current.units history.rollHeadDigest path)
  let e : SignedBallot.Evidence := ⟨← get 43, entry, ← get 38, [← get 39]⟩
  let budget : ContestRandomness.Budget := ⟨2048,16384⟩
  let checked ← unwrap (verify current history member 1 budget e)
  let derived ← unwrap (derive current history member 1)
  unless derived.snapshot.binding.amendment.val == (← get 54) &&
      derived.snapshot.election == code && checked.ballot.header.state == 2 do
    throw (IO.userError "snapshot disagrees with the signed fixture")
  let seed : Nonce.Seed := ⟨⟨Array.replicate 32 1⟩, by simp [ByteArray.size]⟩
  let prepared ← unwrap (DraftBallot.prepare derived.snapshot budget seed [[1,0]])
  unless prepared.val.parts == e.parts do throw (IO.userError "prepared ciphertext or proof changed")
  let old ← unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (← get 40))
  let stale : SignedBallot.Evidence := ⟨e.credentialBody, old, ← get 41, [← get 42]⟩
  -- The same signed state-zero ballot is well formed at the lock. Its
  -- contest survives the title edit, but not the later option reorder.
  let original := r.start.checked.election
  let initial : BallotContext.History := {history with amendments := [], fits := by decide}
  let prior ← unwrap (Roll.checkPath original.units initial.rollHeadDigest path)
  let earlier ← unwrap (verify original initial prior 1 budget stale)
  let discarded ← unwrap (DefinitionSelection.select r.view prior.leaf earlier.ballot.header)
  let retained ← unwrap (DefinitionSelection.select r.view member.leaf checked.ballot.header)
  unless discarded.isEmpty && retained == checked.ballot.header.parts.val && !retained.isEmpty do
    throw (IO.userError "wrong signed part survived the option change")
  refused (DefinitionSelection.select r.view member.leaf {checked.ballot.header with state := 3})
    "ballot.state"
  refused (verify current history member 1 budget stale) "ballot.state"
  refused (verify current history member 2 budget e) "ballot.revision"
  refused (derive current history member 0) "ballot.revision"
  refused (derive {current with styles := []} history member 1) "ballot.style"
  let unassigned := current.styles.map fun s => {s with units := {}}
  refused (derive {current with styles := unassigned} history member 1) "ballot.style"
  refused (derive {current with policy.limits.roll := 0} history member 1) "limits.exceeded"
  -- Same index and header, different H_A because the order changed.
  let reversed := {history with amendments := [second, first], fits := by simp}
  checkReversed current reversed path budget e
  IO.println "Amended ballot preparation and verification passed."

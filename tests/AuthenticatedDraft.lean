import SafeVote.Format2.CompleteDraft

/-! Reproduce a signed public fixture from the witnessed prefix immediately
    before its last ballot. The seed and marks are synthetic and public. -/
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

private def seed : Nonce.Seed := ⟨⟨Array.replicate 32 2⟩, by simp [ByteArray.size]⟩

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/amended-audit.txt"
  let fields ← lines.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  unless fields.size == 64 do throw (IO.userError "missing amended audit evidence")
  let f := fun i : Nat => fields[i]!
  let pin ← digest (f 1)
  let code ← digest (f 2)
  let handle := (← unwrap (Roll.readLeaf (f 4))).handle
  let credentialBody := f 5
  let roll := [(f 4, f 31), (f 33, f 34), (f 35, f 36)]
  let ballots : List LockedLog.Earlier :=
    [⟨f 30, f 31, [f 32]⟩, ⟨f 37, f 36, [f 38]⟩, ⟨f 8, credentialBody, [f 28]⟩]
  let input := fun (count note : Nat) =>
    let rows := (List.range count).map fun i =>
      RollPrefix.Row.mk (f (9+i)) (if i == 11 then some (f 29, credentialBody) else none)
    let rules : DefinitionWire.Input := ⟨f 0, f 3, f 7, f note, [], rows.map RollPrefix.Row.raw,
      [22,23,24,25,26,27].map f, [(f 39, f 40), (f 41, f 42)]⟩
    AdmissionWire.Input.mk rules rows roll (ballots.take (if count == 13 then 3 else 2))
  -- West has already voted. A definition change alone cannot reopen the slot.
  let prior ← unwrap (AdmissionReport.verify .test pin code (input 11 46))
  refused (AuthenticatedDraft.authorize prior handle (f 31)) "ballot.replacement"
  refused (AuthenticatedDraft.authorize prior handle credentialBody) "row.body-digest"

  -- The next signed row replaces the credential and voids the earlier ballot.
  let v ← unwrap (AdmissionReport.verify .test pin code (input 12 47))
  refused (AuthenticatedDraft.authorize v handle (f 31)) "row.body-digest"
  refused (AuthenticatedDraft.authorize v (← digest (zeros 32)) credentialBody) "ballot.handle"
  let a ← unwrap (AuthenticatedDraft.authorize v handle credentialBody)
  let draft ← unwrap (AuthenticatedDraft.prepare a seed [[0,1]])
  let entry ← unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (f 21))
  let header ← unwrap (BallotHeader.bind 1 code entry (f 8))
  let sig := header.signature.val
  let candidate ← unwrap (CompleteDraft.finish a draft sig)
  unless draft.val.header.state == 2 && draft.val.header.revision == 2 &&
      candidate.body.parts == [f 28] && candidate.body.header == f 8 &&
      candidate.body.credential == credentialBody && LogEntry.codec.encode candidate.entry == f 21 &&
      DraftBallot.signingInput draft == BallotHeader.signingInput 1 code header &&
      DraftBallot.tracker draft == entry.id do
    throw (IO.userError "replacement draft differs from the signed fixture")
  for bad in [ByteArray.empty, sig.extract 0 (sig.size - 1),
      sig.set! 0 (sig[0]! ^^^ 1), sig.set! 3404 (sig[3404]! ^^^ 1)] do
    refused (CompleteDraft.finish a draft bad) "ballot.signature"
  refused (CompleteDraft.finish a draft (zeros (headerLimit + 1))) "row.oversize"
  -- A different choice or a fresh sealing draw changes the signing bytes.
  let changed ← unwrap (AuthenticatedDraft.prepare a seed [[1,0]])
  refused (CompleteDraft.finish a changed sig) "ballot.signature"
  let otherSeed : Nonce.Seed := ⟨⟨Array.replicate 32 3⟩, by simp [ByteArray.size]⟩
  let resealed ← unwrap (AuthenticatedDraft.prepare a otherSeed [[0,1]])
  refused (CompleteDraft.finish a resealed sig) "ballot.signature"

  -- Once the new ballot is in the checkpoint, its slot is occupied again.
  let after ← unwrap (AdmissionReport.verify .test pin code (input 13 6))
  refused (AuthenticatedDraft.authorize after handle credentialBody) "ballot.replacement"
  IO.println "Authenticated replacement draft matched the signed amended ballot."

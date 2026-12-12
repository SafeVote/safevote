import WireVectors.Check
import SafeVote.Format2.AdmissionReport

namespace WireVectors.Ballot
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error why => throw (IO.userError why)

private def field (lines : Array String) (i : Nat) : IO Bytes := do
  let some line := lines[i]? | throw (IO.userError s!"missing fixture field {i}")
  let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError s!"invalid base64 in field {i}")
  pure raw

private def contest (s : DraftBallot.Snapshot) (h : BallotHeader) (raw : Bytes) : IO Unit := do
  let [shape] := s.style.contests | throw (IO.userError "expected one contest")
  let hb := (BallotHeader.binding s.binding.amendment h).digest
  let check := fun rule b => ContestProof.verify rule ContestRandomness.profileBudget hb s.key
    (ContestProof.digest b) b
  let _ ← WireVectors.accept "contest-proof.good" (check shape raw)
  let .array [name, .array [first, second], .array [p1, p2], limits, text] ←
      unwrap (BallotPart.bind shape (ContestProof.digest raw) raw)
    | throw (IO.userError "expected two city columns")
  let encode := fun (columns proofs : List Cbor.Value) (limit : Cbor.Value) =>
    Cbor.encode (.array [name, .array columns, .array proofs, limit, text])
  WireVectors.refuse "contest-proof.missing-column" "ballot.column-count"
    (check shape (encode [first] [p1,p2] limits))

  -- The published fixture marks [1,0] using the public test secret 7.
  -- Add one to the first encrypted mark. Its original binary proof cannot cover 2.
  let ct ← unwrap (ContestProof.readColumn first)
  unless ct.b == (power ct.a 7 * g) % p do throw (IO.userError "first mark is not one")
  let two := ContestProof.ciphertext {ct with b := (ct.b * g) % p}
  WireVectors.refuse "contest-proof.above-column-bound" "proof.selection"
    (check shape (encode [two,second] [p1,p2] limits))

  -- Encrypt [0,1] independently. Substitute its valid second column and proof
  -- at the same index. Both marks are now one under the original total limit of one.
  let alternate ← unwrap (ContestProof.sealPart shape ContestRandomness.profileBudget hb s.key
    ⟨zeros 32, by decide⟩ [0,1])
  let .array [_, .array [_, other], .array [_, proof], _, _] ←
      unwrap (BallotPart.bind shape (ContestProof.digest alternate) alternate)
    | throw (IO.userError "expected alternate city ballot")
  let _ ← WireVectors.accept "contest-proof.alternate" (check shape alternate)
  WireVectors.refuse "contest-proof.above-total-limit" "proof.limit"
    (check shape (encode [first,other] [p1,proof] limits))

  -- With approval of both options permitted, the column proofs suffice.
  let approval := {shape with votesAllowed := 2}
  let _ ← WireVectors.accept "approval.good" (check approval (encode [first,second] [p1,p2] (.array [])))
  WireVectors.refuse "approval.extra-limit" "ballot.shape" (check approval raw)

private def hybrid : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/definition-amend.txt"
  let get := field lines
  let pin ← unwrap (DefinitionReport.digest (← get 1))
  let code ← unwrap (DefinitionReport.digest (← get 2))
  let entries ← [24,25,26,27,28,29,30,5,7,37].mapM get
  let bodies ← [31,32,33,34,35,36].mapM get
  let input : DefinitionWire.Input := ⟨← get 0, ← get 22, ← get 23, ← get 45, [], entries,
    bodies, [(← get 6, ← get 3), (← get 8, ← get 4)]⟩
  let timeline ← unwrap (DefinitionTimeline.verify .test pin code input)
  let current := timeline.view.current.checked.election
  let [first, second] := timeline.view.ids | throw (IO.userError "expected two amendments")
  let [(_,entry)] := timeline.view.headers | throw (IO.userError "expected one ballot header")
  let history : BallotContext.History := ⟨pin, ContestProof.digest input.head, timeline.ceremony.digest,
    timeline.ceremony.keys, [first,second], by simp⟩
  let path : Roll.Path := ⟨input.head, ← get 44, 0, []⟩
  let member ← unwrap (Roll.checkPath current.units history.rollHeadDigest path)
  let derived ← unwrap (DefinitionBallot.derive current history member 1)
  let s := derived.snapshot
  let part ← get 39
  let evidence : SignedBallot.Evidence := ⟨← get 43, entry, ← get 38, [part]⟩
  let check := fun snapshot e => (SignedBallot.verify snapshot (DefinitionBallot.policy current)
    ContestRandomness.profileBudget e).map SignedBallot.Checked.header
  let h ← WireVectors.accept "hybrid-ballot.good" (check s evidence)
  let other := ContestProof.digest "different account".toUTF8
  WireVectors.refuse "hybrid-ballot.unknown-handle" "ballot.handle"
    (check {s with binding.handle := other} evidence)
  WireVectors.refuse "hybrid-ballot.changed-state" "ballot.state" (check {s with state := s.state + 1} evidence)
  WireVectors.refuse "hybrid-ballot.replaced-key" "ballot.credential"
    (check {s with binding.credentialId := other} evidence)
  let otherStyle := {s.style with id := Cbor.Token.of "east"}
  WireVectors.refuse "hybrid-ballot.other-style" "ballot.style"
    (check {s with style := otherStyle, binding.styleId := otherStyle.id} evidence)
  WireVectors.refuse "hybrid-ballot.altered-part" "ballot.part"
    (check s {evidence with parts := [part.push 0]})

  -- Rebind the changed attachment to its entry. The tracker covers the same statement.
  let sig := h.signature.val
  let changed := sig.set! 0 (sig[0]! ^^^ 1)
  let body := Cbor.encode (.array (h.statement ++ [.bytes changed]))
  WireVectors.refuse "hybrid-ballot.forged-signature" "ballot.signature"
    (check s {evidence with headerBody := body, entry.bodyDigest := ContestProof.digest body})
  contest s h part

def run : IO Unit := do
  hybrid
  let data ← IO.FS.lines "tests/fixtures/webauthn-witnessed.txt"
  let check := AdmissionReport.check 0 (← field data 0) (← field data 1)
  let _ ← WireVectors.accept "platform-ballot.good" (check (← field data 12))
  WireVectors.refuse "platform-ballot.other-challenge" "credential.webauthn" (check (← field data 13))

end WireVectors.Ballot

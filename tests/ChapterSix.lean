import SafeVote.Format2.ContestProof
import SafeVote.Format2.AmendedAccount

/-! Chapter 6 integer-suite ballot parts with a public test key and deterministic seed. -/
open SafeVote SafeVote.Format2 SafeVote.Cbor SafeVote.Profile

/-- Once the header binds and the amendment epoch matches, absence from the
authenticated roll lookup always gives the chapter 6 refusal. -/
example {c : LockedLog.Config} {styles : List Definition.Style}
    (table : Audit.Accounts c styles) (election : Definition.Election) (ids : List Digest)
    (entry : LogEntry) (item : LockedLog.Earlier) (h : BallotHeader)
    (bound : BallotHeader.bind c.version c.history.code entry item.header = .ok h)
    (state : h.state.toNat = ids.length) (absent : table[h.handle.val]? = none) :
    AmendedAccount.ballot table election ids entry item h bound = .error "ballot.handle" := by
  simp only [AmendedAccount.ballot, dite_eq_left state]
  split
  · rfl
  · rename_i stored found
    rw [absent] at found
    contradiction

private def hb : Digest := ⟨⟨Array.replicate 32 1⟩, by decide⟩
private def seed : Nonce.Seed := ⟨zeros 32, by decide⟩

private def check (shape : ContestShape) (marks : List Nat) (hasLimit : Bool) (expectedDigest : String) : IO Unit := do
  let key := power g 7
  let budget : ContestRandomness.Budget := ⟨3,64⟩
  let raw ← IO.ofExcept (ContestProof.sealPart shape budget hb key seed marks)
  let id := ContestProof.digest raw
  unless Hash.Sha256.Hex.encode id.val == expectedDigest do
    throw (IO.userError s!"{shape.id.val}: ballot part digest changed")
  let .array [_, .array cols, .array selections, .array aggregate, .array []] ←
      IO.ofExcept (BallotPart.bind shape id raw) | throw (IO.userError "invalid contest part layout")
  unless cols.length == marks.length && selections.length == marks.length do
    throw (IO.userError "wrong number of columns or selection proofs")
  for ((col,proof),mark) in (cols.zip selections).zip marks do
    let .array branches := proof | throw (IO.userError "invalid selection proof")
    unless branches.length == shape.bound+1 do throw (IO.userError "wrong selection proof bound")
    let ct ← IO.ofExcept (ContestProof.readColumn col)
    unless ct.b == mul (power ct.a 7) (power g mark) do throw (IO.userError "wrong encrypted mark")
  if hasLimit then
    let [.array branches] := aggregate | throw (IO.userError "missing aggregate proof")
    unless branches.length == shape.votesAllowed+1 do throw (IO.userError "wrong aggregate bound")
  else unless aggregate.isEmpty do throw (IO.userError "unexpected aggregate proof")
  IO.ofExcept (ContestProof.verify shape budget hb key id raw)
  IO.println s!"{shape.id.val}: accepted {marks} ({raw.size} bytes)"

def main : IO Unit := do
  check ⟨.of "vote-for-two",3,1,2,false,0⟩ [1,0,1] true
    "582537e119f25bd2342ad0e5bbcefee81a125ef4c6c319497b99d94bb88f9f42"
  check ⟨.of "cumulative",3,3,4,false,0⟩ [3,0,1] true
    "5a8a7192af30b4f3034d7a7748c5a927fec83a7c17fe95cd974cdfbe63b4f2da"
  check ⟨.of "ranked",3,3,1,true,0⟩ [3,0,3] false
    "edd3c818ba15e2dce5d2f85a45a9de33ced4c026491579f6a16a46b8a279510a"

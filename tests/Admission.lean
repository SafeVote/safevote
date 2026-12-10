import SafeVote.Format2.Admission

open SafeVote.Format2.Admission

private def expect (p : Policy) (es : List Event) (count : Nat) (occupied : Bool) : IO Unit := do
  match run p initial es with
  | .error code => throw (IO.userError code)
  | .ok s => unless s.ballots == count && s.occupied == occupied do
      throw (IO.userError "wrong admission state")

private def refuse (p : Policy) (es : List Event) (reason : String) : IO Unit := do
  match run p initial es with
  | .error code => unless code == reason do throw (IO.userError code)
  | .ok _ => throw (IO.userError ("expected " ++ reason))

def main : IO Unit := do
  let keep := Event.replace .keepEarlier
  let void := Event.replace .voidEarlier
  let first := Event.ballot 1
  let second := Event.ballot 2
  for p in [Policy.single, .reissue, .lastCounts] do
    expect p [keep, first, keep] 1 true
    for wrong in [[.ballot 0], [second], [first, first], [first, keep, .ballot 3]] do
      refuse p wrong "ballot.revision"
  for p in [Policy.single, .reissue] do
    refuse p [first, keep, second] "ballot.replacement"
  for p in [Policy.reissue, .lastCounts] do
    expect p [first, void, keep] 1 false
    expect p [first, void, void, second, void, .ballot 3] 3 true
    refuse p [first, void, first] "ballot.revision"
  refuse .single [void] "amend.effect"
  refuse .single [first, void, second] "amend.effect"
  expect .lastCounts [first, second, keep, .ballot 3] 3 true
  let .error "ballot.revision" := step .lastCounts ⟨2^64 - 1, true⟩ (.ballot 0)
    | throw (IO.userError "revision wrapped")
  IO.println "Revision continuity and all three replacement policies passed."

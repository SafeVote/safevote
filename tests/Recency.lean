import SafeVote.Log.Recency
import SafeVote.Format2.Source

/-! The two district notes cover the same final tree and use the same intake
    line. Only the authorized witness renewed its timestamp by one second. -/
open SafeVote SafeVote.Log SafeVote.Log.Recency SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Except String α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def exercise (trust : CheckpointTrust) (note : Bytes) (stamp : Nat) : IO Unit := do
  match signed : trust.verify note with
  | .error reason => throw (IO.userError reason)
  | .ok v =>
    let times := trust.times note v signed
    unless times.intakeSignedAt == 1800000015 && v.checkpoint.size == 15 do
      throw (IO.userError "wrong district checkpoint")
    let checkWindow := fun (now age skew : Nat) (inside stale future : List Nat) => do
      let p ← unwrap (window now age skew)
      let a := assess p signed times
      unless a.threshold == 1 && a.inWindow == inside && a.stale == stale &&
          a.future == future && a.quorum == (inside == [0]) do
        throw (IO.userError s!"wrong classification for {now}, {age}, {skew}")
    -- The intake time is too old even when the witness meets a zero-width policy.
    checkWindow stamp 0 0 [0] [] []
    checkWindow (stamp + 10) 10 0 [0] [] []
    checkWindow (stamp + 11) 10 0 [] [0] []
    checkWindow (stamp - 10) 0 10 [0] [] []
    checkWindow (stamp - 11) 0 10 [] [] [0]
    checkWindow maxNumber maxNumber maxNumber [0] [] []
    checkWindow 0 maxNumber maxNumber [0] [] []
    -- One clock, same tree, two replies with different outcomes.
    let p ← unwrap (window 1800000017 0 0)
    unless (assess p signed times).quorum == (stamp == 1800000017) do
      throw (IO.userError "failed to distinguish the renewed cosignature")

/-- Use two independent keys from another synthetic election. Each mixed
    key still passes the two-source policy. Only comparing its components
    with the locked district roles should reject it. -/
private def checkSourceRoles (a : Authorities.Block) : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/lock.txt"
  let [left, right] ← ((lines.toList.drop 4).take 2).mapM fun s => do
    let some raw := Log.readBase64 s.toUTF8 | throw (IO.userError "bad source key encoding")
    pure raw
    | throw (IO.userError "missing source keys")
  let pair := fun x y => Source.requests ⟨x, fixed 32 1⟩ ⟨y, fixed 32 2⟩
  let _ ← unwrap (Source.separate a (← unwrap (pair left right)))
  for official in a.authorities do
    for mixed in [Credential.mlKey official ++ Credential.ecKey left,
                  Credential.mlKey left ++ Credential.ecKey official] do
      for candidate in [pair mixed right, pair right mixed] do
        let requests ← unwrap candidate
        let .error "source.role" := Source.separate a requests
          | throw (IO.userError "source reused an official key component")

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/districts.txt"
  let get (i : Nat) := do
    let some line := lines[i]? | throw (IO.userError "missing district fixture")
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure raw
  let pin ← get 1
  if h : pin.size = 32 then
    let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test ⟨pin,h⟩ (← get 0))
    checkSourceRoles d.election.authorities
    exercise d.election.authorities.trust (← get 58) 1800000016
    exercise d.election.authorities.trust (← get 74) 1800000017
  else throw (IO.userError "bad district pin")
  let p ← unwrap (window maxNumber maxNumber maxNumber)
  unless p.lower == 0 && p.upper == maxNumber do throw (IO.userError "window overflow")
  let tooBig := maxNumber + 1
  for bad in [window tooBig 0 0, window 0 tooBig 0, window 0 0 tooBig] do
    let .error "invalid-arguments" := bad | throw (IO.userError "accepted unsafe clock input")

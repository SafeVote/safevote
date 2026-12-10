import SafeVote.Format2.ScheduleSource

/-! Isolate §8.1 ordering and both signed fingerprints. The admission
    checker independently authenticates the roll, headers and amendments. -/
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Format2.Lifecycle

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
  let lines ← IO.FS.lines "tests/fixtures/amended-close.txt"
  let fields ← lines.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  unless fields.size ≥ 79 do throw (IO.userError "missing close evidence")
  let f := fun i : Nat => fields[i]!
  let bytes := fun indices : List Nat => indices.map f
  let d ← unwrap (Definition.read ⟨256,1024,2048,4294967295,0,16384⟩ .test (← digest (f 1)) (f 0))
  let code ← digest (f 2)
  let a := d.election.authorities
  let roll := [(f 4,f 31),(f 33,f 34),(f 35,f 36)]
  let handles ← roll.mapM fun p => do return (← unwrap (Roll.readLeaf p.1)).handle.val
  let changes := [(f 39,f 40),(f 41,f 42)]
  let make := fun note voting canvass =>
    let rows := ([9,10,11,12,13,14,15,16,17,18,19,20,21,voting,67,canvass] : List Nat).map
      fun i => RollPrefix.Row.mk (f i) (if i == 20 then some (f 29,f 5) else none)
    let s : Audit.Input := ⟨rows, bytes [22,23,24,25,26,27], f note, f 7, f 3, roll,
      [⟨f 30,f 31,[f 32]⟩, ⟨f 37,f 36,[f 38]⟩, ⟨f 8,f 5,[f 28]⟩]⟩
    Lifecycle.Input.mk s (bytes [voting+1,68,canvass+1])
  let x := make 64 65 69
  match valid : Authorities.validate a with
  | .error code => throw (IO.userError code)
  | .ok () =>
    let run := fun p pairs => schedule a valid (f 0) code handles p pairs
    let check := fun p pairs => do
      let record ← run p pairs
      let _ ← certify a valid code p record
      return record
    let record ← unwrap (check x changes)
    let before := bytes [9,22,10,23,11,24,12,25,13,26,14,27,15,7,0,3,4,31,33,34,35,36,
      16,30,32,17,39,40,18,37,38,19,41,42,20,29,5,21,8,28]
    unless record.voting.chunks.reverse == before &&
        record.canvass.chunks.reverse == before ++ bytes [65,66,67,68] &&
        record.ballots.map Canvass.Ballot.position == [7,9,12] do
      throw (IO.userError "wrong fingerprint order or ballot positions")
    refused (run x changes.dropLast) "row.missing"
    refused (run x (changes ++ changes)) "encoding.shape"
    refused (check x changes.reverse) "log.fingerprint"
    -- Both variants re-sign the close over the correct root, omitting just
    -- one successor definition from that close's SHAKE256 stream.
    refused (check (make 71 65 72) changes) "log.fingerprint"
    refused (check (make 74 75 77) changes) "log.fingerprint"
  IO.println "Amended schedule, signed fingerprints and evidence consumption passed."

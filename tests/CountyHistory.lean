import SafeVote.Format2.TallyWire

open SafeVote SafeVote.Profile SafeVote.Format2

private def refuse {α} (why : String) (result : Check α) : IO Unit := do
  match result with
  | .error e => unless e == why do throw (IO.userError s!"expected {why}, got {e}")
  | .ok _ => throw (IO.userError s!"expected {why}, got acceptance")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩ else throw (IO.userError "invalid fixture pin")

private def header (entries leaves changes ballots lifecycle counts : Nat) :=
  [entries,0,leaves,changes,ballots,lifecycle,counts].foldl (fun b n => b ++ word n) "SVT1".toUTF8

/-- Exercise the complete maximum-size directory with empty placeholder payloads.
The separate signed example below checks their meaning. -/
private def bounds : IO Unit := do
  let entries := 48907
  let voters := 48898
  let start := header entries voters 0 voters 2 0 ++ zeros (4*5 + 4*entries + 8*voters)
  -- Each ballot has an empty header, credential and part, and declares exactly one part.
  let mut ballots := zeros (16*voters)
  for i in [:voters] do ballots := ballots.set! (16*i+11) 1
  let file := start ++ ballots ++ zeros 8
  let (_,base,_) ← IO.ofExcept (TallyWire.readCounty file)
  unless base.snapshot.rows.length == entries && base.snapshot.roll.length == voters &&
      base.snapshot.ballots.length == voters && base.bodies.length == 2 do
    throw (IO.userError "wrong county boundary counts")
  -- All charged fields in the directory above are empty. Supply the
  -- aggregate separately to exercise equality and one byte over the limit.
  for (profile,limit) in [(Audit.Workload.preview,4*1024*1024),(.county,768*1024*1024)] do
    let empty : Audit.Input := ⟨[],[],.empty,.empty,.empty,[],[]⟩
    unless profile.bytes == limit && Audit.fits empty limit profile &&
        !Audit.fits empty (limit+1) profile do throw (IO.userError "wrong evidence budget")
  unless TallyWire.maxBytes == 16*1024*1024 && TallyWire.countyMaxBytes == 800*1024*1024 &&
      Audit.fits base.snapshot (768*1024*1024) .county &&
      !Audit.fits base.snapshot (768*1024*1024+1) .county do
    throw (IO.userError "wrong county budget at maximum counts")
  refuse "limits.exceeded" (TallyWire.read file)
  let oversized := file.set! (start.size+16*(voters-1)+11) 2
  refuse "limits.exceeded" (TallyWire.readCounty oversized)
  for hdr in [header (entries+1) 0 0 0 0 0, header 0 (voters+1) 0 0 0 0,
      header 0 0 0 (voters+1) 0 0, header 1 0 1 0 0 0, header 0 0 0 0 3 0,
      header 0 0 0 0 0 1] do
    refuse "limits.exceeded" (TallyWire.readCounty hdr)

private def framed (b : Bytes) := word b.size ++ b

def main (args : List String) : IO Unit := do
  bounds
  let data ← match args with
    | [] => IO.Process.run {cmd := "node", args := #["tests/generate-views.ts","--count-key-roster","1"]}
    | [file] => IO.FS.readFile file
    | _ => throw (IO.userError "expected optional --count-key-roster 1 fixture path")
  let fields ← (data.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid fixture base64")
    pure raw
  let p :: c :: file :: _ := fields | throw (IO.userError "missing signed closed history")
  let pin ← digest p
  let code ← digest c
  let preview := TallyWire.readClosed Definition.profileCaps pin code
  let county := TallyWire.readClosedCounty Definition.profileCaps pin code
  let small ← IO.ofExcept (preview file)
  let big ← IO.ofExcept (county file)
  unless small.verified.workload == .preview && big.verified.workload == .county &&
      small.verified.counted == big.verified.counted && big.verified.counted.length == 1 &&
      small.verified.canvass.body.root == big.verified.canvass.body.root &&
      big.verified.admitted.view.witnessed.log.checkpoint.size == 10 do
    throw (IO.userError "different county and preview closes")
  let audit := big.base.snapshot
  let finishAt := 32 + ([big.raw,audit.note,audit.lock,audit.rollHead].map (fun b => 4+b.size)).sum + 4
  refuse "tally.suffix" (county (file.set! finishAt (file[finishAt]! ^^^ 1)))
  refuse "invalid-wire" (county (file.extract 0 (file.size-1)))
  refuse "invalid-wire" (county (file.push 0))
  let [voting,canvass] := big.base.bodies | throw (IO.userError "expected two signed close bodies")
  let beforeClose := file.extract 0 (file.size - 8 - voting.size - canvass.size)
  refuse "row.missing" (county ((beforeClose.set! 27 1) ++ framed voting))
  refuse "row.body-digest" (county (beforeClose ++ framed canvass ++ framed voting))
  IO.println "Both SVT1 readers verified the same signed close. The county parser accepted the exact count boundary and refused missing, reordered and over-budget evidence."

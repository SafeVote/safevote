import SafeVote.Format2.OpenTotals
import SafeVote.Format2.MixRow
import SafeVote.Format2.TallyWire

/-! Tally two units with the same target at different positions, multiple
    chunks, repeated names, an undecodable name and an unmatched contest. -/
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def uints (xs : List UInt64) : Value := .array (xs.map Value.uint)
private def ballot (marks : List (List UInt64)) (writes : List (UInt64 × UInt64 × Option String)) : Value :=
  .array [.bytes (zeros 32),.array (marks.map uints),.array (writes.map fun (c,s,t) =>
    .array [.uint c,.uint s,.array (t.toList.map Value.text)])]
private def chunk (ballots : List Value) : IO BallotsRow.Body :=
  match BallotsRow.codec.dec (.array [.bytes (zeros 32),.uint 0,.array ballots,
      .array [.uint 0,.bytes (zeros 0)]]) with
  | .ok b => pure b
  | .error why => throw (IO.userError why.code)

private def expected (result : Check OpenTotals.Totals) (totals : OpenTotals.Totals) : IO Unit := do
  match result with
  | .ok t => unless t = totals do throw (IO.userError s!"Expected {repr totals}, got {repr t}")
  | .error why => throw (IO.userError why)

private def refused {α} (result : Check α) (why : String) : IO Unit := do
  match result with
  | .error e => unless e = why do throw (IO.userError s!"Expected {why}, got {e}")
  | .ok _ => throw (IO.userError s!"Expected {why}")

private def pureCases : IO Unit := do
  let slots := some ({options := 2,slots := 2,maxBytes := 30} : WriteInChunks.Layout)
  let a ← chunk [ballot [[9],[1,0,2,1]] [(0,0,some "other"),(1,0,some "Zoë"),(1,1,some "Ada")]]
  let b ← chunk [ballot [[],[0,3,4,2]] [(1,0,none),(1,1,some "Zoë")]]
  let c ← chunk [ballot [[2,0,3,1]] [(0,0,some "Ada"),(0,1,some "Ada")],
    ballot [[0,1,0,0]] [(0,0,some "Åke")]]
  let units : List OpenTotals.Contribution := [⟨1,4,slots,#[a,b]⟩,⟨0,4,slots,#[c]⟩]
  let answer : OpenTotals.Totals := ⟨[3,4,9,4],[("Ada",5),("Zoë",4),("Åke",0)]⟩
  expected (OpenTotals.recompute 4 units) answer
  expected (OpenTotals.recompute 4 units.reverse) answer
  expected (OpenTotals.recompute 3 []) ⟨[0,0,0],[]⟩
  let big ← chunk [ballot [[2^64-1]] [],ballot [[1]] []]
  expected (OpenTotals.recompute 1 [⟨0,1,none,#[big]⟩]) ⟨[2^64],[]⟩
  refused (OpenTotals.recompute 3 units) "tally.totals"
  refused (OpenTotals.recompute 4 [⟨2,4,slots,#[a]⟩]) "tally.totals"
  refused (OpenTotals.recompute 4 [⟨0,4,slots,#[a]⟩]) "tally.totals"
  let bad ← chunk [ballot [[0,0,0,0]] [(0,2,some "Ada")]]
  refused (OpenTotals.recompute 4 [⟨0,4,slots,#[bad]⟩]) "tally.totals"
  refused (OpenTotals.recompute 4 [⟨0,4,none,#[bad]⟩]) "tally.totals"
  IO.println "Open column and write-in totals checked across contests, slots, chunks and units."

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid digest")

private def fixed (x : UInt8) : Digest := ⟨⟨Array.replicate 32 x⟩,by simp [ByteArray.size]⟩

private def signedCases (generated : String) : IO Unit := do
  let some fields := generated.trimAscii.toString.splitOn "\n" |>.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "invalid base64 fixture")
  let (common, extra) := fields.splitAt 23
  let [pin,rawCode,closed,_,_,_,m0,b0,c0,c1,m1,b1,c2,c3,g1,d1,f0,f1,g2,d2,f2,f3,_] := common
    | throw (IO.userError "incomplete shuffle fixture")
  let [e0,h0,e1,h1] := extra.take 4 | throw (IO.userError "missing reports")
  let code ← digest rawCode
  let (definition,base,_) ← IO.ofExcept (TallyWire.read closed)
  let d ← IO.ofExcept (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) definition)
  let v ← IO.ofExcept (Lifecycle.verify d code base)
  let a := d.election.authorities
  let root := v.canvass.body.root
  let keys := v.admitted.result.keys
  let first : OpenRow.Attachment := ⟨m0,b0,#[c0,c1]⟩
  let second : OpenRow.Attachment := ⟨m1,b1,#[c2,c3]⟩
  let stages ← IO.ofExcept (MixRow.readSignedStages a code (fixed 3) [fixed 5,fixed 6,fixed 7]
    2 [first,second])
  let some final := stages.back? | throw (IO.userError "missing final stage")
  let one : OpenRow.Attachment := ⟨g1,d1,#[f0,f1]⟩
  let two : OpenRow.Attachment := ⟨g2,d2,#[f2,f3]⟩
  let layout : List OpenPlaintext.Contest := [⟨1,1,some ⟨0,1,1⟩⟩]
  let firstReport : BallotsRow.Attachment := ⟨e0,h0⟩
  let lastReport : BallotsRow.Attachment := ⟨e1,h1⟩
  let reports := #[firstReport,lastReport]
  let verified ← IO.ofExcept (OpenPlaintext.verify a code root keys final.output layout [one,two] reports)
  let [good,b,wrong,wb,text,tb,cert,cb,fprint,fb,_,stream] := (extra.drop 12).take 12
    | throw (IO.userError "missing counts")
  let baseline ← IO.ofExcept (OpenCountRow.authenticate a code good b)
  let target : Token := ⟨"city",by decide⟩
  let units := [OpenTotals.UnitEvidence.unit [target] verified]
  let prior := (Sig.Keccak.Shake256.empty.update ("sv2/fingerprint".toUTF8.push 0)).update stream
  let result ← IO.ofExcept (OpenTotals.verifySigned baseline prior target 1 units)
  unless result.totals.columns == [3] && result.totals.writes == [("A",1),("B",1),("C",1)] &&
      result.unknown == ["z-unknown"] do throw (IO.userError "unexpected open count")
  let run := OpenTotals.verify a code root keys prior target 1 units
  refused (run wrong wb) "tally.totals"
  refused (run text tb) "tally.totals"
  refused (run cert cb) "tally.totals"
  refused (run fprint fb) "log.fingerprint"
  refused (OpenTotals.verifySigned baseline prior target 1 (units ++ units)) "tally.unit"
  refused (OpenTotals.verifySigned baseline prior target 1 [.unit [] verified]) "tally.unit"
  refused (OpenTotals.verifySigned baseline prior ⟨"other",by decide⟩ 1 units) "tally.rows"
  IO.println "Signed count, three names, unknown fingerprint, four signed errors and repeated unit verified"

def main (args : List String) : IO Unit := do
  pureCases
  let fixture ← match args with
    | [] => IO.Process.run {cmd := "node",args := #["tests/generate-views.ts","--open-plaintext"]}
    | [file] => IO.FS.readFile file
    | _ => throw (IO.userError "expected at most one fixture path")
  signedCases fixture

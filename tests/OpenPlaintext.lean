import SafeVote.Format2.OpenPlaintext
import SafeVote.Format2.MixRow
import SafeVote.Format2.TallyWire

/-! Independent signed mark/text reports for a three-row, two-chunk mix. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def expect {α} : Check α → IO α := IO.ofExcept

private def refuse {α} (test : Check α) (why : String) : IO Unit := do
  match test with
  | .ok _ => throw (IO.userError s!"expected {why}, accepted instead")
  | .error code => unless code == why do throw (IO.userError s!"expected {why}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid digest")

private def fixed (x : UInt8) : Digest := ⟨⟨Array.replicate 32 x⟩,by simp [ByteArray.size]⟩

/-- Split the same two encrypted columns between a marks-only contest and
a counter-only contest. The text position is unchanged; its contest index moves. -/
private def splitContest (b : BallotsRow.Opened) : BallotsRow.Opened :=
  let empty : BallotsRow.Items UInt64 0 := ⟨[],by decide⟩
  let marks : BallotsRow.Items (BallotsRow.Items UInt64 0) 1 :=
    ⟨[b.marks.val.head (List.ne_nil_of_length_pos b.marks.property.1),empty],by change 1 ≤ 2 ∧ 2 ≤ BallotPart.maxBytes; decide⟩
  let writes : BallotsRow.Items BallotsRow.WriteIn 0 :=
    ⟨b.writeIns.val.map (fun (_,slot,name) => (1,slot,name)),by simpa using b.writeIns.property⟩
  {b with marks, writeIns := writes}

private def splitBody (b : BallotsRow.Body) : BallotsRow.Body :=
  {b with ballots := ⟨b.ballots.val.map splitContest,by simpa using b.ballots.property⟩}

def main : IO Unit := do
  let generated ← IO.Process.run {cmd := "node",args := #["tests/generate-views.ts","--open-plaintext"]}
  let some fields := generated.trimAscii.toString.splitOn "\n" |>.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "invalid base64 fixture")
  let (common, extra) := fields.splitAt 23
  let [pin,rawCode,closed,_,_,_,m0,b0,c0,c1,m1,b1,c2,c3,g1,d1,f0,f1,g2,d2,f2,f3,_] := common
    | throw (IO.userError "incomplete shuffle fixture")
  let [e0,h0,e1,h1,badMark,markBody,badText,textBody,missing,missingBody,extraSlot,extraBody] := extra.take 12
    | throw (IO.userError "incomplete signed ballots")
  let empty := WriteInChunks.decodeName 2 [some 0]
  let badPadding := WriteInChunks.decodeName 2 [some 65]
  unless empty == some "" && OpenPlaintext.reportedSlot 2 3 empty == none &&
      badPadding == none && OpenPlaintext.reportedSlot 2 3 badPadding == some (2,3,none) do
    throw (IO.userError "empty text and undecodable text must have distinct signed representations")
  let code ← digest rawCode
  let (definition,base,_) ← expect (TallyWire.read closed)
  let d ← expect (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) definition)
  let v ← expect (Lifecycle.verify d code base)
  let a := d.election.authorities
  let root := v.canvass.body.root
  let keys := v.admitted.result.keys
  let first : OpenRow.Attachment := ⟨m0,b0,#[c0,c1]⟩
  let second : OpenRow.Attachment := ⟨m1,b1,#[c2,c3]⟩
  let stages ← expect (MixRow.readSignedStages a code (fixed 3) [fixed 5,fixed 6,fixed 7]
    2 [first,second])
  let some final := stages.back? | throw (IO.userError "missing final stage")
  let one : OpenRow.Attachment := ⟨g1,d1,#[f0,f1]⟩
  let two : OpenRow.Attachment := ⟨g2,d2,#[f2,f3]⟩
  let layout : List OpenPlaintext.Contest := [⟨1,1,some ⟨0,1,1⟩⟩]
  let firstReport : BallotsRow.Attachment := ⟨e0,h0⟩
  let lastReport : BallotsRow.Attachment := ⟨e1,h1⟩
  let reports := #[firstReport,lastReport]
  let verified ← expect (OpenPlaintext.verify a code root keys final.output layout [one,two] reports)
  let check := OpenPlaintext.checkBodies code root keys a.threshold.toNat final.output
  -- Exercise the per-unit layout separately from the signed statement checks above.
  let splitLayout : List OpenPlaintext.Contest := [⟨1,3,none⟩,⟨0,0,some ⟨2,1,1⟩⟩]
  let _ ← expect (check splitLayout verified.tables (verified.bodies.map splitBody))
  refuse (check splitLayout.reverse verified.tables (verified.bodies.map splitBody)) "tally.opened"
  -- Each replacement has a fresh valid signature and the unchanged ciphertext audit IDs.
  for change in ([⟨badMark,markBody⟩,⟨badText,textBody⟩,⟨missing,missingBody⟩,⟨extraSlot,extraBody⟩] :
      List BallotsRow.Attachment) do
    let changed ← expect (BallotsRow.verify a code final.output #[firstReport,change])
    refuse (check layout verified.tables changed) "tally.opened"
  -- Reusing a valid proof for the wrong cell in the final row must fail the share equation.
  let t :: ts := verified.tables | throw (IO.userError "missing guardian")
  let some endChunk := t.chunks[1]? | throw (IO.userError "missing final chunk")
  let some endRow := endChunk[1]? | throw (IO.userError "missing final row")
  let some earlier := endRow[0]? | throw (IO.userError "missing mark proof")
  let altered := {t with chunks := t.chunks.set! 1 (endChunk.set! 1 (endRow.set! 1 earlier))}
  refuse (check layout (altered :: ts) verified.bodies) "proof.share"
  refuse (check layout [t,t] verified.bodies) "tally.quorum"
  refuse (check [⟨2,1,none⟩] verified.tables verified.bodies) "tally.opened"
  refuse (check layout verified.tables verified.bodies.pop) "tally.rows"
  IO.println "Verified marks and write-ins across both signed chunks and rejected late-cell substitutions."

import SafeVote.Format2.ShuffleChain
import SafeVote.Format2.TallyWire

/-! Attach a synthetic unit to a real, closed test history. Its three invented
trackers and opaque proofs deliberately cannot authorize a tally. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def expect {α} : Check α → IO α
  | .ok value => pure value
  | .error why => throw (IO.userError why)

private def refuse {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}")
  | .error why => unless why == wanted do throw (IO.userError s!"expected {wanted}, got {why}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid digest")

private def fixed (x : UInt8) : Digest := ⟨⟨Array.replicate 32 x⟩,by simp [ByteArray.size]⟩

def main : IO Unit := do
  let generated ← IO.Process.run {cmd := "node", args := #["tests/generate-views.ts","--mix-opening"]}
  let fields ← (generated.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid base64")
    pure raw
  let [pin,code,closed,note,swapOpen,swapMix,m0,b0,c0,c1,m1,b1,c2,c3,
      g1,d1,f0,f1,g2,d2,f2,f3] := fields | throw (IO.userError "bad mix fixture")
  let (raw,base,unused) ← expect (TallyWire.read closed)
  unless unused.rows.isEmpty do throw (IO.userError "unexpected tally")
  let d ← expect (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) raw)
  let v ← expect (Lifecycle.verify d (← digest code) base)
  let first : OpenRow.Attachment := ⟨m0,b0,#[c0,c1]⟩
  let last : OpenRow.Attachment := ⟨m1,b1,#[c2,c3]⟩
  let one : OpenRow.Attachment := ⟨g1,d1,#[f0,f1]⟩
  let two : OpenRow.Attachment := ⟨g2,d2,#[f2,f3]⟩
  let x : WitnessedMix.Input := ⟨fixed 3,[fixed 5,fixed 6,fixed 7],2,[first,last],[one,two],note⟩
  let slot : WitnessedMix.Slot := ⟨1,1,⟨1,1,1⟩,1,0⟩
  let run := fun evidence => WitnessedMix.checkSlot v evidence slot
  let ok ← expect (run x)
  -- The fixture authenticates opaque proof bytes. Those bytes must fail replay.
  refuse (ShuffleChain.witnessed ok (ShuffleChain.rows ok.final)) "proof.shuffle"
  unless ok.opened.name == some "C" && ok.position == 2 && ok.anchored.log.checkpoint.size == 20 do
    throw (IO.userError "unexpected witnessed opening")
  refuse (run {x with note := base.snapshot.note}) "log.root"
  refuse (run {x with openings := [two,one]}) "log.root"
  refuse (run {x with stages := [last,first]}) "log.root"
  let reordered ← expect (run {x with openings := [two,one], note := swapOpen})
  unless reordered.opened.name == some "C" do throw (IO.userError "wrong guardian order")
  refuse (run {x with stages := [last,first], note := swapMix}) "tally.input"
  refuse (run {x with trackers := x.trackers.reverse}) "tally.input"
  refuse (run {x with stages := [first,{last with body := b0}]}) "row.body-digest"
  refuse (run {x with openings := [one,{two with chunks := two.chunks.reverse}]}) "row.body-digest"
  refuse (run {x with openings := [one]}) "tally.quorum"
  IO.println "Witnessed suffix bound two mix stages and both guardians to the closed history and selected slot."

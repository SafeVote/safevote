import SafeVote.Format2.PendingRecovery

/-! Replay signed sibling histories for the same private saved request.
    The fixture generator uses only disposable test keys. -/
open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.PendingRecovery

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def expect (actual wanted : Finding) : IO Unit := do
  unless actual = wanted do
    throw (IO.userError s!"expected {repr wanted}, got {repr actual}")

private def frame (b : Bytes) := fixed 4 b.size ++ b

def main : IO Unit := do
  let raw ← IO.Process.run {cmd := "node", args := #["tests/generate-views.ts", "--pending-branches"]}
  let fields ← (raw.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some b := Log.readBase64 line.toUTF8 | throw (IO.userError "fixture encoding")
    pure b
  let [definition,election,tracker,_,ballot,_,opening,one,two,renewed,_,forkAt,other,later,
       changed,_,restored,rival,_,_,_,_,refreshed,reissued] := fields
    | throw (IO.userError "fixture layout")
  let pin ← unwrap (DefinitionReport.digest definition)
  let code ← unwrap (DefinitionReport.digest election)
  let start ← unwrap (AdmissionWire.read opening)
  let packet := fixed 4 7 ++ Log.mth start.rules.entries ++ tracker ++ frame ballot
  let (saved, _) ← unwrap (Pending.read (packet ++ opening))
  let replay := fun (history : Bytes) (wanted : Finding) => do
    let x ← unwrap (AdmissionWire.read history)
    let checked ← unwrap (Pending.verify pin code x saved)
    let expected : Expected := ⟨x.rules.entries.length, Log.mth x.rules.entries, 1⟩
    expect (service expected checked) wanted
    expect (service {expected with revision := 2} checked) .review
    expect (service {expected with root := tracker} checked) .review
    expect (service {expected with size := expected.size + 1} checked) .review
    pure (Sigma.mk (β := fun y => Pending.Checked pin code y saved) x checked)
  let before ← replay opening .unresolved
  let exact ← replay one .confirmed
  let after ← replay two .confirmed
  let sameTracker ← replay renewed .review
  let sibling ← replay forkAt .confirmed
  let _ ← replay other .unresolved
  let _ ← replay later .review
  let replacement ← replay changed .review
  let back ← replay restored .unresolved
  let consumed ← replay rival .review
  let fresh ← replay refreshed .confirmed
  let next ← replay reissued .review

  -- Even an exact second copy or a pair of exact reports stays in review.
  expect (pair before.2 exact.2) .review
  expect (pair exact.2 fresh.2) .review
  expect (pair exact.2 sameTracker.2) (.fork 7)
  expect (pair after.2 sibling.2) (.fork 8)
  expect (pair replacement.2 back.2) .review
  expect (pair consumed.2 exact.2) (.fork 7)
  expect (pair before.2 consumed.2) .excluded
  expect (pair consumed.2 before.2) .excluded
  expect (pair consumed.2 next.2) .excluded
  expect (pair next.2 consumed.2) .excluded

  let single ← unwrap (Pending.check 0 definition election (packet ++ one))
  let both ← unwrap (Pending.checkPair 0 definition election (packet ++ frame opening ++ rival))
  unless single = Pending.report exact.2 ∧ both = Pending.reportPair before.2 consumed.2 do
    throw (IO.userError "recovery evidence differs from the public check")
  IO.println "Interrupted recovery checked exact receipts, retained comparisons, forks and displacement."

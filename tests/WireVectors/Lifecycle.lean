import WireVectors.Check
import SafeVote.Format2.Lifecycle

/-! Chapters 8 and 14. The retained closed election has independently signed
    alternatives for its voting close, canvass decision and checkpoint.
    Field indices follow the closed fixture in tests/generate-views.ts. -/
namespace WireVectors.Lifecycle
open SafeVote SafeVote.Format2 SafeVote.Profile

private def get {α} : Check α → IO α
  | .ok value => pure value
  | .error e => throw (IO.userError s!"closed fixture: {e}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid closed fixture digest")

private def snapshot (f : Nat → Bytes) : Audit.Input :=
  let initial := (List.range' 9 8).map fun i => RollPrefix.Row.mk (f i) none
  let rows := initial ++ [⟨f 17,some (f 27,f 5)⟩, ⟨f 18,none⟩, ⟨f 19,none⟩]
  let ballots : List LockedLog.Earlier :=
    [⟨f 28,f 29,[f 30]⟩, ⟨f 35,f 34,[f 36]⟩, ⟨f 8,f 5,[f 26]⟩]
  ⟨rows,(List.range' 20 6).map f,f 6,f 7,f 3,[(f 4,f 29),(f 31,f 32),(f 33,f 34)],ballots⟩

private def packet (f : Nat → Bytes) (note : Nat) (suffix : List (Nat × Nat)) :
    Format2.Lifecycle.Input :=
  let base := snapshot f
  let rows := suffix.map fun (e,_) => RollPrefix.Row.mk (f e) none
  ⟨{base with rows := base.rows ++ rows, note := f note},suffix.map fun (_,b) => f b⟩

private def admissions : IO Unit := do
  let cast := fun policy revision => Admission.run policy Admission.initial [.ballot 1, .ballot revision]
  let _ ← WireVectors.accept "ballot-admission.good" (cast .lastCounts 2)
  WireVectors.refuse "ballot-admission.skipped-revision" "ballot.revision" (cast .lastCounts 3)
  WireVectors.refuse "ballot-admission.single-ballot-policy" "ballot.replacement" (cast .single 2)

def run : IO Unit := do
  admissions
  let lines ← IO.FS.lines "tests/fixtures/closed.txt"
  unless lines.size == 102 do throw (IO.userError "incomplete closed fixture")
  let fields ← lines.mapM fun line => do
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "bad closed fixture base64")
    return raw
  let f := fun i : Nat => fields[i]!
  let d ← get (Definition.read {Definition.profileCaps with roll := 3} .test (← digest (f 1)) (f 0))
  let code ← digest (f 2)
  let verify := Format2.Lifecycle.verify d code
  let input := packet f
  -- The canvass-only alternative signs its changed prefix and has its own witnessed note.
  let _ ← WireVectors.accept "close-order.good" (verify (input 95 [(38,43),(96,97)]))
  WireVectors.refuse "close-order.missing-voting" "close.order" (verify (input 68 [(77,78)]))

  let prior := ((snapshot f).rows.map RollPrefix.Row.raw)
  let close := fun e b => do
    let entry ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ (f e)
    let _ ← Close.verify d.election.authorities 1 code "voting" prior entry (f b)
    return ()
  let _ ← WireVectors.accept "voting-close.good" (close 38 43)
  WireVectors.refuse "voting-close.wrong-root" "close.root" (close 56 57)
  WireVectors.refuse "voting-close.no-witness-signer" "close.quorum" (close 58 59)

  let full := fun n v c => input n [v,(39,44),(40,45),(41,46),c]
  let plain := full 37 (38,43) (42,47)
  let checked ← get (verify plain)
  let schedule := Format2.Lifecycle.schedule d.election.authorities checked.valid (f 0) code
    (Format2.Lifecycle.handles checked.admitted)
  -- Only the first decision entry and its matching signed attachment change.
  -- This reader authenticates the signer and resolves the tracker against earlier ballots.
  let decide := fun e b => input 37 [(38,43),(e,b),(40,45),(41,46),(42,47)]
  let _ ← WireVectors.accept "decision-row.good" (schedule (decide 39 44))
  WireVectors.refuse "decision-row.undeclared-signer" "decision.signature" (schedule (decide 60 61))
  WireVectors.refuse "decision-row.other-handles-tracker" "decision.target" (schedule (decide 62 63))

  let printed ← WireVectors.accept "close-fingerprint.good" (verify (full 48 (49,50) (51,52)))
  WireVectors.refuse "close-fingerprint.wrong-transcript" "log.fingerprint"
    (verify (full 53 (49,50) (54,55)))

  -- Both complete records were accepted above. They close at the same size
  -- with different valid close statements (the second includes fingerprints).
  let held := checked.admitted.view.witnessed.log.checkpoint
  let other := printed.admitted.view.witnessed.log.checkpoint
  let _ ← WireVectors.accept "held-close.good" (Log.verifyAppend held held [])
  WireVectors.refuse "held-close.other-root-at-same-size" "close.conflict" (Log.verifyAppend held other [])

end WireVectors.Lifecycle

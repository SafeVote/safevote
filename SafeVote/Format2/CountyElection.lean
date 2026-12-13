import SafeVote.Format2.CountyCount
import SafeVote.Format2.CountyFingerprint
import SafeVote.Format2.MixExport

/-! Check a witnessed county count using the files authenticated by its
signed suffix. The caller supplies fresh guardian cursors for the second
pass. Their contents are checked against the same signed digests. -/
namespace SafeVote.Format2.CountyElection
open Profile

structure Export where
  events : Bytes
  entry : Bytes
  body : Bytes
  placement : Bytes

structure Sources (m : Type → Type) where
  stages : Nat → MixReplay.Source m
  factors : Nat → m (Option Bytes)
  reread : Nat → m (Option Bytes)

variable {pin code : Digest}

structure Checked (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (log : TallyLog.Input) (width : Nat) (record : Export) where
  stages : CountyStages.Checked closed log width
  opened : CountyCount.Opened stages
  fingerprint : Sig.Keccak.Shake256
  count : CountyCount.Checked stages opened fingerprint
  exported : MixExport.VerifiedAnchored closed stages.anchored
    record.events record.entry record.body record.placement

/-- Verify both counts against the same signed history. The opening pass
uses matching ranges from both guardians. The fingerprint pass consumes all
of each guardian's bytes in signed order before the next guardian. -/
def verifyFrom [Monad m] (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (log : TallyLog.Input) (width : Nat) (record : Export) (sources : Sources m) :
    ExceptT String m (Checked closed log width record) := do
  let (stages,prior) ← CountyFingerprint.verifyFrom closed log width sources.stages
  let opened ← OpenRanges.verifyFrom closed.definition.election.authorities code
    closed.verified.canvass.body.root closed.verified.admitted.result.keys stages.final
    (OpenTally.layout stages.unit) (CountyCount.openings log) (CountyCount.reports log)
    sources.factors
  let hash ← CountyFingerprint.finish stages prior opened.headers sources.reread
  let count ← ofExcept (CountyCount.verify stages opened hash)
  let exported ← ofExcept (MixExport.verifyAnchored closed stages.anchored
    record.events record.entry record.body record.placement)
  return ⟨stages,opened,hash,count,exported⟩

end SafeVote.Format2.CountyElection

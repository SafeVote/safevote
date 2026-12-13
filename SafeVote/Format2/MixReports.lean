import SafeVote.Format2.MixReplay
import SafeVote.Format2.OpenTally
import SafeVote.Format2.CountyMixInput

/-! A complete single-unit count with detached shuffle proofs. The log covers
the sum, file-backed stages, guardian openings, individual ballot reports and
open counts in that order. One final checkpoint authenticates the entire suffix. -/
namespace SafeVote.Format2.MixReports
open Profile WitnessedReports

structure Input where
  sums : List TallyLog.Row
  stages : List MixReplay.Attachment
  openings : List OpenRow.Attachment
  ballots : Array BallotsRow.Attachment
  counts : List TallyLog.Row
  note : Bytes

/-- The guardian and individual ballot rows use the existing open-path layout. -/
private def Input.reports (x : Input) : UnitInput := ⟨[], x.openings, x.ballots⟩

def Input.log (x : Input) : TallyLog.Input :=
  ⟨x.note, x.sums ++ x.stages.map (·.header) ++ x.reports.logRows ++ x.counts⟩

/-- Fingerprint each signed stage header, its output chunks in order, and
then its proof file bytes. Transport chunk indices are outside the file. -/
def Input.beforeCounts (x : Input) (initial : Sig.Keccak.Shake256) : Sig.Keccak.Shake256 :=
  let sums := x.sums.foldl TallyLog.advance initial
  let stages := x.stages.foldl (fun state stage =>
    let outputs := stage.outputs.foldl Sig.Keccak.Shake256.update (TallyLog.advance state stage.header)
    stage.proof.foldl (fun acc chunk => acc.update chunk.bytes) outputs) sums
  x.reports.advance stages

variable {pin code : Digest} {closed : TallyWire.Closed Definition.openPreviewCaps pin code}

/-- Use the single-contest county derivation only for a history admitted
    under the county workload. Both paths derive the unit from the witnessed
    ballots and return it in the same representation. -/
def deriveUnits (closed : TallyWire.Closed Definition.openPreviewCaps pin code) :
    Check (List MixInput.Prepared) :=
  match closed.verified.workload with
  | .preview => MixInput.derive closed.verified
  | .county => List.singleton <$> CountyMixInput.derive closed.verified

structure UnitChecked (closed : TallyWire.Closed Definition.openPreviewCaps pin code) (x : Input) where
  unit : MixInput.Prepared
  derived : deriveUnits closed = .ok [unit]
  final : OpenRow.SuppliedStage
  shuffled : MixReplay.verify closed.definition.election.authorities
    (scope closed.verified unit.id) unit.trackers unit.initial x.stages = .ok final
  opened : OpenPlaintext.Verified closed.definition.election.authorities code
    closed.verified.canvass.body.root closed.verified.admitted.result.keys
    final (OpenTally.layout unit) x.openings x.ballots

theorem UnitChecked.countySource {x : Input} (u : UnitChecked closed x)
    (county : closed.verified.workload = .county) : CountyMixInput.Source closed.verified u.unit := by
  have derived := u.derived
  unfold deriveUnits at derived
  rw [county] at derived
  cases h : CountyMixInput.derive closed.verified with
  | error => rw [h] at derived; cases derived
  | ok unit =>
    rw [h] at derived
    cases derived
    exact CountyMixInput.derive_source h

def UnitChecked.evidence {x : Input} (u : UnitChecked closed x) : OpenTally.Evidence closed.verified :=
  .unit (u.unit.shapes.map ContestShape.id) u.opened

structure Checked (closed : TallyWire.Closed Definition.openPreviewCaps pin code) (x : Input) where
  anchored : TallyLog.Anchored closed.verified x.log
  sums : Tally.OrderedPrefix closed.verified x.sums
  full : x.sums.length = (Tally.declared closed.definition).length
  unit : UnitChecked closed x
  counts : List (SignedCount closed.definition.election.authorities code)
  signed : Counts closed.definition.election.authorities code
    (x.beforeCounts (TallyLog.start closed.verified)) x.counts counts
  covered : TallyLog.Coverage (OpenTally.declared closed.definition) (counts.map (·.signed.body.contestId))
  agreed : ∀ b ∈ counts.map (·.signed.body),
    Nonempty (OpenTally.Agreement (v := closed.verified) [unit.evidence] sums.results b)

/-- Each reported open column equals the sum of the corresponding signed
homomorphic group totals from the same closed history. -/
theorem Checked.column {x : Input} (ok : Checked closed x)
    {r : SignedCount closed.definition.election.authorities code} (inside : r ∈ ok.counts)
    (i : Nat) (hi : i < r.signed.body.totals.val.length) :
    ∃ s ∈ ok.sums.results, s.contest = r.signed.body.contestId ∧
      r.signed.body.totals.val[i].toNat = (s.groups.map (fun g => g.2[i]?.getD 0)).sum := by
  obtain ⟨a⟩ := ok.agreed r.signed.body (List.mem_map_of_mem (f := fun t => t.signed.body) inside)
  exact ⟨a.sum,a.covered,a.same,a.column i hi⟩

/-- The unit derived from this election replayed the signed stage chain
from its counted inputs to the matrix used by the guardian openings. -/
theorem Checked.shuffles {x : Input} (ok : Checked closed x) :
    MixReplay.Accepted closed.definition.election.authorities (scope closed.verified ok.unit.unit.id)
      ok.unit.unit.trackers ok.unit.unit.initial (x.stages.map (·.header)) ok.unit.final :=
  MixReplay.verify_ok ok.unit.shuffled

private def verifyUnit (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (x : Input) : Check (UnitChecked closed x) := do
  match derived : deriveUnits closed with
  | .error why => throw why
  | .ok [unit] =>
    let ⟨final, shuffled⟩ ← OpenRow.witness (MixReplay.verify closed.definition.election.authorities
      (scope closed.verified unit.id) unit.trackers unit.initial x.stages)
    let opened ← OpenPlaintext.verify closed.definition.election.authorities code
      closed.verified.canvass.body.root closed.verified.admitted.result.keys
      final (OpenTally.layout unit) x.openings x.ballots
    return ⟨unit, derived, final, shuffled, opened⟩
  | .ok _ => throw "tally.unit"

def verify (closed : TallyWire.Closed Definition.openPreviewCaps pin code) (x : Input) :
    Check (Checked closed x) := do
  require ((x.sums.take 257).length ≤ 256 && (x.counts.take 257).length ≤ 256 &&
    (x.stages.take 65).length ≤ 64 && x.reports.fits) "limits.exceeded"
  require (!(OpenTally.declared closed.definition).isEmpty) "class.unsupported"
  let anchored ← TallyLog.anchor closed.verified x.log
  if full : x.sums.length = (Tally.declared closed.definition).length then
    let sums ← Tally.orderedPrefix closed.verified x.sums
    let unit ← verifyUnit closed x
    let counts ← checkCounts closed.definition.election.authorities closed.verified.valid code
      (x.beforeCounts (TallyLog.start closed.verified)) x.counts
    let coverage ← TallyLog.coverage (OpenTally.declared closed.definition)
      (counts.val.map (·.signed.body.contestId))
    let agreed ← OpenTally.compareAll (v := closed.verified) [unit.evidence] sums.results
      (counts.val.map (·.signed.body))
    return ⟨anchored, sums, full, unit, counts.val, counts.property, coverage.down, agreed.down⟩
  throw "tally.rows"

structure View (pin code : Digest) (x : Input) where
  closed : TallyWire.Closed Definition.openPreviewCaps pin code
  tally : Checked closed x

def checkClosedWith (workload : Audit.Workload) (pin code : Digest) (history : Bytes)
    (x : Input) : Check (View pin code x) := do
  let reader := match workload with
    | .preview => TallyWire.readClosed
    | .county => TallyWire.readClosedCounty
  let closed ← reader Definition.openPreviewCaps pin code history
  return ⟨closed, ← verify closed x⟩

def checkClosed := checkClosedWith .preview

private theorem verifiedWorkload {caps mode pin raw code x workload}
    {d : Definition.Checked caps mode pin raw} {v : Lifecycle.Checked d code x}
    (ok : Lifecycle.verify d code x workload = .ok v) : v.workload = workload := by
  unfold Lifecycle.verify at ok
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp rest
  dsimp only at rest
  split at rest
  · cases rest
  · split at rest
    · cases rest
    · obtain ⟨_,_,done⟩ := Profile.Checked.bind_ok.mp rest
      cases done
      rfl

/-- The county path propagates its own verifier workload through the signed
    closed history. No caller-supplied profile assertion is needed. -/
theorem checkClosed_countyWorkload {pin code history x v}
    (ok : checkClosedWith .county pin code history x = .ok v) :
    v.closed.verified.workload = .county := by
  unfold checkClosedWith at ok
  obtain ⟨closed,hist,rest⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_,_,done⟩ := Profile.Checked.bind_ok.mp rest
  cases done
  change TallyWire.readClosedCounty Definition.openPreviewCaps pin code history = .ok closed at hist
  obtain ⟨⟨_,_,_⟩,_,rest⟩ := Profile.Checked.bind_ok.mp hist
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨_,verified,done⟩ := Profile.Checked.bind_ok.mp rest
  cases done
  exact verifiedWorkload verified

end SafeVote.Format2.MixReports

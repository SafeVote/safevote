import SafeVote.Format2.MixInput
import SafeVote.Format2.OpenCrossCheck
import SafeVote.Format2.OpenTotals
import SafeVote.Format2.WitnessedReports
import SafeVote.Format2.TallyWire

/-! # A witnessed integer tally combining both paths (§10.2–10.3)

This test profile uses definition-order sum counts, all derived units in
order and one open count per open contest. One final checkpoint covers the
entire suffix. Neither a selected ballot list nor any layout comes from the
caller. The two counts must agree in every column. -/
namespace SafeVote.Format2.OpenTally
open Profile Cbor WitnessedReports

structure Input where
  sums : List TallyLog.Row
  units : List UnitInput
  counts : List TallyLog.Row
  note : Bytes

def Input.log (x : Input) : TallyLog.Input :=
  ⟨x.note, x.sums ++ x.units.flatMap UnitInput.logRows ++ x.counts⟩

/-- Charge the attachment budget once across every unit, including the
    ciphertext and factor chunks which are outside the signed row bodies. -/
def Input.fits (x : Input) : Bool := Id.run do
  if (x.sums.take 257).length > 256 || (x.units.take 257).length > 256 ||
      (x.counts.take 257).length > 256 then return false
  let mut n := x.sums.length + x.counts.length
  for u in x.units do
    if (u.stages.take 65).length > 64 || (u.openings.take 65).length > 64 then return false
    n := n + u.stages.length + u.openings.length + u.ballots.size
    if n > 256 then return false
  if n > 256 then return false
  let reports := (x.sums ++ x.counts).map fun r => OpenRow.Attachment.mk r.raw r.body #[]
  return OpenRow.fits (reports ++ x.units.flatMap fun u =>
    u.stages ++ u.openings ++ u.ballots.toList.map fun b => ⟨b.entry, b.body, #[]⟩)

def Input.beforeCounts (x : Input) (s : Sig.Keccak.Shake256) :=
  x.units.foldl (fun state u => u.advance state) (x.sums.foldl TallyLog.advance s)

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}

abbrev Evidence (v : Lifecycle.Checked d code base) :=
  OpenTotals.UnitEvidence d.election.authorities code v.canvass.body.root v.admitted.result.keys

def layout (p : MixInput.Prepared) : List OpenPlaintext.Contest :=
  p.contests.map fun c => ⟨c.shape.columns, c.shape.bound, c.writeIns⟩

/-- A verified unit and its plaintext opening always refer to the same last
    stage. Preserve that dependency when gathering evidence for the count. -/
structure Opened (v : Lifecycle.Checked d code base) (p : MixInput.Prepared) (u : UnitInput) where
  mixed : UnitChecked v p.id p.trackers p.initial u
  checked : OpenPlaintext.checkBodies code v.canvass.body.root v.admitted.result.keys
    d.election.authorities.threshold.toNat mixed.final.output (layout p)
    mixed.tables mixed.ballots = .ok ()

def Opened.evidence {v : Lifecycle.Checked d code base} {p u} (ok : Opened v p u) : Evidence v :=
  .unit (stage := ok.mixed.final.output) (layout := layout p) (openings := u.openings)
    (ballots := u.ballots) (p.shapes.map ContestShape.id)
    ⟨ok.mixed.ballots,ok.mixed.signedBallots,ok.mixed.tables,ok.mixed.signedTables,ok.checked⟩

inductive Units (v : Lifecycle.Checked d code base) :
    List MixInput.Prepared → List UnitInput → List (Evidence v) → Prop where
  | nil : Units v [] [] []
  | cons {p u ps us es} (opened : Opened v p u) (tail : Units v ps us es) :
      Units v (p::ps) (u::us) (opened.evidence::es)

def openAll (v : Lifecycle.Checked d code base)
    (plan : List MixInput.Prepared) (supplied : List UnitInput) :
    Check { es // Units v plan supplied es } :=
  match plan, supplied with
  | [], [] => .ok ⟨[],.nil⟩
  | p::ps, u::us => do
    let mixed ← verifyUnit v p.id p.trackers p.initial u
    let ⟨(),checked⟩ ← OpenRow.witness (OpenPlaintext.checkBodies code v.canvass.body.root
      v.admitted.result.keys d.election.authorities.threshold.toNat mixed.final.output
      (layout p) mixed.tables mixed.ballots)
    let opened : Opened v p u := ⟨mixed,checked⟩
    let tail ← openAll v ps us
    return ⟨opened.evidence::tail.val, .cons opened tail.property⟩
  | _, _ => .error "tally.unit"

def declared (d : Definition.Checked caps mode pin raw) :=
  (MixInput.openContests d).map (fun c => c.shape.id)

structure Agreement {v : Lifecycle.Checked d code base} (units : List (Evidence v))
    (sums : List Tally.Result) (b : CountPath.OpenBody) where
  contest : Definition.Contest
  declared : contest ∈ MixInput.openContests d
  recomputed : OpenTotals.Recounted b contest.shape.id contest.shape.columns units
  sum : Tally.Result
  covered : sum ∈ sums
  same : sum.contest = b.contestId
  compared : OpenCrossCheck.Checked recomputed.totals.columns sum

/-- The signed open total at this column equals the sum of the authenticated
group totals in the matching homomorphic contest. -/
theorem Agreement.column {v : Lifecycle.Checked d code base} {units sums b}
    (a : Agreement (v := v) units sums b) (i : Nat) (hi : i < b.totals.val.length) :
    b.totals.val[i].toNat = (a.sum.groups.map (fun g => g.2[i]?.getD 0)).sum := by
  have h := a.recomputed.columns
  have bound : i < a.recomputed.totals.columns.length := by rw [← h,List.length_map]; exact hi
  rw [← a.compared.column i bound]
  simp only [← h,List.getElem_map]

private def reconcile {v : Lifecycle.Checked d code base} (units : List (Evidence v))
    (sums : List Tally.Result) (b : CountPath.OpenBody) :
    Check (Agreement (v := v) units sums b) := do
  match hc : (MixInput.openContests d).find? (fun c => c.shape.id == b.contestId) with
  | none => throw "tally.rows"
  | some c =>
    let recounted ← OpenTotals.checkBody b c.shape.id c.shape.columns units
    match hs : sums.find? (fun s => s.contest == b.contestId) with
    | none => throw "tally.rows"
    | some s =>
      let ok ← OpenCrossCheck.verify recounted.totals.columns s
      have id := List.find?_some hs
      return ⟨c,List.mem_of_find?_eq_some hc,recounted,s,List.mem_of_find?_eq_some hs,
        beq_iff_eq.mp id,ok.down⟩

def compareAll {v : Lifecycle.Checked d code base} (units : List (Evidence v))
    (sums : List Tally.Result) (bodies : List CountPath.OpenBody) :
    Check (PLift (∀ b ∈ bodies, Nonempty (Agreement (v := v) units sums b))) :=
  match bodies with
  | [] => .ok ⟨by simp⟩
  | b::bs => do
    let ok ← reconcile (v := v) units sums b
    let rest ← compareAll (v := v) units sums bs
    return ⟨by
      intro x hx
      rcases List.mem_cons.mp hx with rfl | mem
      · exact ⟨ok⟩
      · exact rest.down x mem⟩

/-- Evidence shared by the checkpoint proposal and its witnessed replay. -/
structure SignedRows (v : Lifecycle.Checked d code base) (x : Input) where
  sums : Tally.OrderedPrefix v x.sums
  full : x.sums.length = (Tally.declared d).length
  plan : List MixInput.Prepared
  derived : MixInput.derive v = .ok plan
  evidence : List (Evidence v)
  opened : Units v plan x.units evidence
  reports : List (SignedCount d.election.authorities code)
  signedCounts : Counts d.election.authorities code (x.beforeCounts (TallyLog.start v)) x.counts reports

structure Prefix (v : Lifecycle.Checked d code base) (x : Input) extends SignedRows v x where
  agreed : ∀ b ∈ reports.map (·.signed.body), Nonempty (Agreement (v := v) evidence sums.results b)
  projected : ∃ changes, RollPrefix.project (x.log.fullRows base) = .ok changes

structure Checked (v : Lifecycle.Checked d code base) (x : Input) extends Prefix v x where
  anchored : TallyLog.Anchored v x.log
  covered : TallyLog.Coverage (declared d) (reports.map (·.signed.body.contestId))

private def preflight (d : Definition.Checked caps mode pin raw) (x : Input) : Check Unit := do
  require x.fits "limits.exceeded"
  require (!(declared d).isEmpty) "class.unsupported"

private def checkRows (v : Lifecycle.Checked d code base) (x : Input) : Check (SignedRows v x) := do
  if full : x.sums.length = (Tally.declared d).length then
    let sums ← Tally.orderedPrefix v x.sums
    let ⟨plan,derived⟩ ← OpenRow.witness (MixInput.derive v)
    let units ← openAll v plan x.units
    let reports ← checkCounts d.election.authorities v.valid code
      (x.beforeCounts (TallyLog.start v)) x.counts
    return ⟨sums,full,plan,derived,units.val,units.property,reports.val,reports.property⟩
  throw "tally.rows"

private def SignedRows.agreement {v : Lifecycle.Checked d code base} {x : Input}
    (rows : SignedRows v x) :=
  compareAll (v := v) rows.evidence rows.sums.results (rows.reports.map (·.signed.body))

def verify (v : Lifecycle.Checked d code base) (x : Input) : Check (Checked v x) := do
  preflight d x
  let anchored ← TallyLog.anchor v x.log
  let rows ← checkRows v x
  let covered ← TallyLog.coverage (declared d) (rows.reports.map (·.signed.body.contestId))
  let agreed ← rows.agreement
  return ⟨⟨rows, agreed.down, anchored.projected⟩, anchored, covered.down⟩

/-- Each reported column is the sum of the corresponding authenticated
    group totals, in the same contest. This includes contests with no groups. -/
theorem Checked.column {v : Lifecycle.Checked d code base} {x : Input} (ok : Checked v x)
    {r : SignedCount d.election.authorities code} (inside : r ∈ ok.reports)
    (i : Nat) (hi : i < r.signed.body.totals.val.length) :
    ∃ s ∈ ok.sums.results, s.contest = r.signed.body.contestId ∧
      r.signed.body.totals.val[i].toNat = (s.groups.map (fun g => g.2[i]?.getD 0)).sum := by
  obtain ⟨a⟩ := ok.agreed r.signed.body (List.mem_map_of_mem (f := fun t => t.signed.body) inside)
  exact ⟨a.sum,a.covered,a.same,a.column i hi⟩

/-- Complete typed verification from the two independent pins, a closed
    SVT1 packet, and signed suffix attachments. This profile is test only. -/
structure View (pin code : Digest) (x : Input) where
  closed : TallyWire.Closed Definition.openPreviewCaps pin code
  tally : Checked closed.verified x

def checkClosed (pin code : Digest) (history : Bytes) (x : Input) :
    Check (View pin code x) := do
  let closed ← TallyWire.readClosed Definition.openPreviewCaps pin code history
  return ⟨closed,← verify closed.verified x⟩

/-- Check the supplied count rows and their evidence while the canvass is
    collecting the remaining count signatures. -/
def checkPrefix (v : Lifecycle.Checked d code base) (x : Input) : Check (Prefix v x) := do
  preflight d x
  require (TallyLog.fits x.log) "limits.exceeded"
  let ⟨changes,projected⟩ ← RollPrefix.projectChecked (x.log.fullRows base)
  let rows ← checkRows v x
  return ⟨rows,(← rows.agreement).down,⟨changes,projected⟩⟩

structure PrefixView (pin code : Digest) (x : Input) where
  closed : TallyWire.Closed Definition.openPreviewCaps pin code
  «prefix» : Prefix closed.verified x
  emptyNote : x.note = .empty

def preparePrefix (pin code : Digest) (history : Bytes) (x : Input) : Check (PrefixView pin code x) := do
  if emptyNote : x.note = .empty then
    let closed ← TallyWire.readClosed Definition.openPreviewCaps pin code history
    return ⟨closed,← checkPrefix closed.verified x,emptyNote⟩
  throw "tally.suffix"

/-- A checkpoint can be signed once every declared open contest has an
    authenticated count agreeing with both its opened ballots and its sum. -/
def proposalText {pin code : Digest} {x : Input} (v : PrefixView pin code x) : Check Bytes := do
  let _ ← TallyLog.coverage (declared v.closed.definition) (v.prefix.reports.map (·.signed.body.contestId))
  let entries := x.log.entries v.closed.base
  let origin := v.closed.definition.election.authorities.trust.origin
  let some text := Log.printCheckpoint ⟨origin, entries.length, Log.mth entries, []⟩
    | throw "log.checkpoint"
  return text

end SafeVote.Format2.OpenTally

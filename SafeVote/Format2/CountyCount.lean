import SafeVote.Format2.CountyStages
import SafeVote.Format2.OpenTally

/-! The county count uses the witnessed sum and open count at opposite ends of the same
suffix. Between them, the guardian and ballot reports open the final verified shuffle stage. -/
namespace SafeVote.Format2.CountyCount
open Profile WitnessedReports

def openings (log : TallyLog.Input) := (log.rows.drop 3).take 2

def reports (log : TallyLog.Input) := (log.rows.drop 5).dropLast

def sumRows (log : TallyLog.Input) := log.rows.take 1

def countRows (log : TallyLog.Input) := log.rows.getLast?.toList

variable {pin code : Digest} {closed : TallyWire.Closed Definition.openPreviewCaps pin code}
  {log : TallyLog.Input} {chunkRows : Nat}

abbrev Opened (stages : CountyStages.Checked closed log chunkRows) :=
  OpenRanges.Verified closed.definition.election.authorities code closed.verified.canvass.body.root
    closed.verified.admitted.result.keys stages.final (OpenTally.layout stages.unit)
    (openings log) (reports log)

def evidence (stages : CountyStages.Checked closed log chunkRows) (opened : Opened stages) :
    OpenTally.Evidence closed.verified := .ranges (stages.unit.shapes.map ContestShape.id) opened

structure Checked (stages : CountyStages.Checked closed log chunkRows) (opened : Opened stages)
    (prior : Sig.Keccak.Shake256) where
  sums : Tally.OrderedPrefix closed.verified (sumRows log)
  full : (sumRows log).length = (Tally.declared closed.definition).length
  counts : List (SignedCount closed.definition.election.authorities code)
  signed : Counts closed.definition.election.authorities code prior (countRows log) counts
  covered : TallyLog.Coverage (OpenTally.declared closed.definition) (counts.map (·.signed.body.contestId))
  agreed : ∀ b ∈ counts.map (·.signed.body),
    Nonempty (OpenTally.Agreement (v := closed.verified) [evidence stages opened] sums.results b)

/-- Check the registered fingerprints against the supplied pre-count state. The file
reader supplies this state after hashing the witnessed prefix and every named attachment. -/
def verify (stages : CountyStages.Checked closed log chunkRows) (opened : Opened stages)
    (prior : Sig.Keccak.Shake256) : Check (Checked stages opened prior) := do
  require (!(OpenTally.declared closed.definition).isEmpty) "class.unsupported"
  if full : (sumRows log).length = (Tally.declared closed.definition).length then
    let sums ← Tally.orderedPrefix closed.verified (sumRows log)
    let counts ← checkCounts closed.definition.election.authorities closed.verified.valid code
      prior (countRows log)
    let coverage ← TallyLog.coverage (OpenTally.declared closed.definition)
      (counts.val.map (·.signed.body.contestId))
    let agreed ← OpenTally.compareAll (v := closed.verified) [evidence stages opened] sums.results
      (counts.val.map (·.signed.body))
    return ⟨sums,full,counts.val,counts.property,coverage.down,agreed.down⟩
  throw "tally.rows"

theorem Checked.column {stages : CountyStages.Checked closed log chunkRows}
    {opened : Opened stages} {prior} (ok : Checked stages opened prior)
    {r : SignedCount closed.definition.election.authorities code} (inside : r ∈ ok.counts)
    (i : Nat) (hi : i < r.signed.body.totals.val.length) :
    ∃ s ∈ ok.sums.results, s.contest = r.signed.body.contestId ∧
      r.signed.body.totals.val[i].toNat = (s.groups.map (fun g => g.2[i]?.getD 0)).sum := by
  obtain ⟨a⟩ := ok.agreed r.signed.body (List.mem_map_of_mem (f := fun t => t.signed.body) inside)
  exact ⟨a.sum,a.covered,a.same,a.column i hi⟩

end SafeVote.Format2.CountyCount

import SafeVote.Format2.OpenTallyWire
import WireVectors.Check

/-! Chapter 10 verdicts drawn from one retained witnessed election. Each
boundary receives the same authenticated evidence as the positive control
except for the named change. -/
namespace WireVectors.Tally
open SafeVote SafeVote.Format2 SafeVote.Profile

private def pin (hex : String) : IO Digest := do
  let some bytes := Hash.Sha256.Hex.decode? hex | throw (IO.userError "invalid fixture pin")
  if h : bytes.size = 32 then return ⟨bytes,h⟩
  throw (IO.userError "invalid fixture digest size")

private def first {α : Type} {lo hi : Nat} (f : α → α)
    (xs : {xs : List α // lo ≤ xs.length ∧ xs.length ≤ hi}) :
    {xs : List α // lo ≤ xs.length ∧ xs.length ≤ hi} :=
  ⟨xs.val.modify 0 f,by simpa using xs.property⟩

private def changeMark (b : BallotsRow.Body) : BallotsRow.Body :=
  let change := fun (ballot : BallotsRow.Opened) =>
    {ballot with marks := first (first fun x => if x == 0 then 1 else 0) ballot.marks}
  {b with ballots := first change b.ballots}

private def groupCases : IO Unit := do
  let ward : SumGroups.Cell := ⟨.of "ward",.of "voter"⟩
  let annex : SumGroups.Cell := ⟨.of "annex",.of "voter"⟩
  let check := SumGroups.verify [.of "ward",.of "annex"] 1 [ward,annex]
  let _ ← accept "tally-groups.two-cells" (check [⟨[ward],1⟩,⟨[annex],1⟩])
  refuse "tally-groups.overlap" "tally.group" (check [⟨[ward],1⟩,⟨[ward,annex],1⟩])

def run : IO Unit := do
  groupCases
  let #[pinHex,codeHex] ← IO.FS.lines "examples/sv2/exchange/open-pins.txt"
    | throw (IO.userError "expected definition and election pins")
  let code ← pin codeHex
  let raw ← IO.FS.readBinFile "examples/sv2/exchange/open.svu"
  let ⟨input,view⟩ ← IO.ofExcept (OpenTallyWire.read (← pin pinHex) code raw)
  let v := view.closed.verified
  let a := view.closed.definition.election.authorities
  let root := v.canvass.body.root
  let keys := v.admitted.result.keys
  let k := a.threshold.toNat
  let [prepared] := view.tally.plan | throw (IO.userError "expected one mix unit")
  let [attached] := input.units | throw (IO.userError "expected one unit of attachments")
  let [sumRow] := input.sums | throw (IO.userError "expected city sum")
  let [report] := view.tally.reports | throw (IO.userError "expected city open count")
  let [result] := view.tally.sums.results | throw (IO.userError "expected verified city result")
  let signed ← IO.ofExcept (Format2.Tally.authenticate a v.valid code (TallyLog.start v) sumRow)
  let [g] := signed.signed.body.groups | throw (IO.userError "expected one sum group")
  let grouped ← IO.ofExcept (SumInput.verify v signed.signed.body.contestId [g.group])
  let [columns] := grouped.outputs | throw (IO.userError "expected grouped products")
  let share := SumShares.verify code root grouped.contest.shape 0 keys k g.group.ballots columns
  let _ ← accept "tally-shares.good" (share g.totals g.shares)
  refuse "tally-shares.missing-guardian" "tally.quorum" (share g.totals g.shares.tail)
  let changedProof := g.shares.modify 0 fun (guardian,factors) =>
    (guardian, factors.modify 0 (fun (f,c,_) => (f,c,scalar 0)))
  refuse "tally-shares.changed-response" "proof.share" (share g.totals changedProof)
  refuse "tally-shares.lower-total" "tally.combine" (share (g.totals.modify 0 (· - 1)) g.shares)
  refuse "tally-shares.above-turnout" "tally.range"
    (share (g.totals.modify 0 (fun _ => g.group.ballots + 1)) g.shares)

  let coverage := TallyLog.coverage (OpenTally.declared view.closed.definition)
  let _ ← accept "tally-coverage.good" (coverage [report.signed.body.contestId])
  refuse "tally-coverage.missing-count" "tally.rows" (coverage [])

  let width := grouped.contest.shape.columns
  let read := fun id trackers => MixRow.readSignedStages a code id trackers width
  let stages ← accept "tally-mix.good" (read prepared.id prepared.trackers attached.stages)
  let wrongUnit := MixUnits.digest code (.of "city-mix") [.of "other"] false
  refuse "tally-mix.wrong-contest" "tally.unit" (read wrongUnit prepared.trackers attached.stages)
  refuse "tally-mix.reversed-trackers" "tally.input" (read prepared.id prepared.trackers.reverse attached.stages)
  refuse "tally-mix.short-chain" "tally.mixers" (read prepared.id prepared.trackers attached.stages.tail)
  let some initial := stages[0]? | throw (IO.userError "missing first shuffle")
  let some final := stages.back? | throw (IO.userError "missing final shuffle")
  let ctx := ShuffleChain.context (WitnessedReports.scope v prepared.id) 0
    (MixRow.firstInput code prepared.id prepared.trackers) initial
  let replay := ShuffleTranscript.verify ctx prepared.initial
  let out := ShuffleChain.rows initial
  let _ ← accept "tally-shuffle.good" (replay out initial.proof)
  let body ← IO.ofExcept (ShuffleProof.read out.length width initial.proof)
  refuse "tally-shuffle.changed-proof" "proof.shuffle" (replay out (ShuffleProof.encode {body with sum := scalar 0}))
  let [c₁::cs₁,c₂::cs₂] := out | throw (IO.userError "expected two rows of ciphertexts")
  refuse "tally-shuffle.swap-one-column" "proof.shuffle" (replay [c₂::cs₁,c₁::cs₂] initial.proof)

  let reports := fun stage => BallotsRow.verify a code stage attached.ballots
  let ballots ← accept "tally-audit.good" (reports final.output)
  let some other := final.output.chunks[1]? >>= (·[0]?) | throw (IO.userError "missing second row")
  let altered := final.output.chunks.modify 0 (fun chunk => chunk.modify 0 (fun _ => other))
  refuse "tally-audit.other-row" "tally.audit-id" (reports {final.output with chunks := altered})
  let tables ← IO.ofExcept (OpenRow.verifyTables a code final.output attached.openings)
  let checkMarks := OpenPlaintext.checkBodies code root keys k final.output (OpenTally.layout prepared) tables
  let _ ← accept "tally-opened.good" (checkMarks ballots)
  refuse "tally-opened.changed-mark" "tally.opened" (checkMarks (ballots.modify 0 changeMark))

  let count := fun b => OpenTotals.checkBody b report.signed.body.contestId width view.tally.evidence
  let recounted ← accept "tally-count.good" (count report.signed.body)
  refuse "tally-count.changed-total" "tally.totals"
    (count {report.signed.body with totals := first (· + 1) report.signed.body.totals})
  let _ ← accept "tally-cross.good" (OpenCrossCheck.verify recounted.totals.columns result)
  refuse "tally-cross.changed-column" "tally.cross-check"
    (OpenCrossCheck.verify (recounted.totals.columns.modify 0 (· + 1)) result)

end WireVectors.Tally

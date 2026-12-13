import SafeVote.Format2.MixReplay
import SafeVote.Format2.MixInput
import SafeVote.Format2.WitnessedReports
import SafeVote.Format2.OpenPlaintext
import SafeVote.Format2.TallyWire

/-! Witness a single unit's file-backed mix stages and threshold opening
in the log of the election that supplied its counted ballots. -/
namespace SafeVote.Format2.MixWitness
open Profile

structure Input where
  stages : List MixReplay.Attachment
  openings : List OpenRow.Attachment
  note : Bytes

def Input.log (x : Input) : TallyLog.Input :=
  ⟨x.note, x.stages.map (·.header) ++ x.openings.map fun r => ⟨r.entry, r.body⟩⟩

abbrev Cells := Array (Array (Nat × Nat))

/-- Check each guardian's proof against its own ceremony share and the exact
row and column of the final matrix. Preserve row order across chunk boundaries.
Each cell exposes the combined factor and the ciphertext's beta. -/
def openCells (code root : Digest) (keys : ElectionContext.Keys) (stage : OpenRow.SuppliedStage)
    (tables : List OpenRow.GuardianTable) : Check Cells := do
  let weights := OpenPlaintext.quorumWeights tables
  let mut result := #[]
  for matrix in stage.chunks, ci in [:stage.chunks.size] do
    let chunks ← OpenPlaintext.selectChunks tables ci matrix.size
    for row in matrix, ri in [:matrix.size] do
      let guardians ← OpenPlaintext.selectCells chunks ri row.size
      let scope : WriteInOpening.Scope := ⟨code, root, stage.unit, result.size.toUInt64⟩
      let mut cells := #[]
      for t in [:row.size] do
        cells := cells.push (← WriteInOpening.checkedMask scope keys weights row guardians t)
      result := result.push cells
  return result

structure Checked {pin code : Digest} (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (x : Input) where
  anchored : TallyLog.Anchored closed.verified x.log
  unit : MixInput.Prepared
  derived : MixInput.derive closed.verified = .ok [unit]
  final : OpenRow.SuppliedStage
  shuffled : MixReplay.verify closed.definition.election.authorities
    (WitnessedReports.scope closed.verified unit.id) unit.trackers unit.initial x.stages = .ok final
  tables : List OpenRow.GuardianTable
  authenticated : OpenRow.verifyTables closed.definition.election.authorities code final x.openings =
    .ok tables
  cells : Cells
  opened : openCells code closed.verified.canvass.body.root closed.verified.admitted.result.keys
    final tables = .ok cells

/-- The witnessed checkpoint extends the verified canvass by exactly the signed
stage headers and guardian rows. Its prefix root is the signed canvass checkpoint. -/
theorem Checked.placement {pin code : Digest} {closed : TallyWire.Closed Definition.openPreviewCaps pin code}
    {x : Input} (h : Checked closed x) :
    let checkpoint := closed.verified.admitted.view.witnessed.log.checkpoint
    h.anchored.log.checkpoint.size = checkpoint.size + x.log.rows.length ∧
    Log.mth ((x.log.entries closed.base).take checkpoint.size) = checkpoint.root := by
  have placed := TallyLog.Anchored.extends_canvass (v := closed.verified) h.anchored
  exact ⟨placed.1,placed.2.1⟩

/-- The closed SVT1 supplies the definition, authorities, ceremony keys, canvass
root, unit, tracker order and initial ciphertexts. The final note covers exactly
the mix entries followed by the guardian entries. -/
def verify {pin code : Digest} (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (x : Input) : Check (Checked closed x) := do
  require ((x.stages.take 65).length ≤ 64 && (x.openings.take 65).length ≤ 64) "limits.exceeded"
  let anchored ← TallyLog.anchor closed.verified x.log
  match derived : MixInput.derive closed.verified with
  | .error why => throw why
  | .ok [unit] =>
    let ⟨final,shuffled⟩ ← OpenRow.witness (MixReplay.verify closed.definition.election.authorities
      (WitnessedReports.scope closed.verified unit.id) unit.trackers unit.initial x.stages)
    let ⟨tables,signed⟩ ← OpenRow.witness (OpenRow.verifyTables closed.definition.election.authorities
      code final x.openings)
    let ⟨cells,opened⟩ ← OpenRow.witness (openCells code closed.verified.canvass.body.root
      closed.verified.admitted.result.keys final tables)
    return ⟨anchored,unit,derived,final,shuffled,tables,signed,cells,opened⟩
  | .ok _ => throw "tally.unit"

structure View (pin code : Digest) (x : Input) where
  closed : TallyWire.Closed Definition.openPreviewCaps pin code
  witnessed : Checked closed x

def checkClosed (pin code : Digest) (history : Bytes) (x : Input) : Check (View pin code x) := do
  let closed ← TallyWire.readClosed Definition.openPreviewCaps pin code history
  return ⟨closed, ← verify closed x⟩

end SafeVote.Format2.MixWitness

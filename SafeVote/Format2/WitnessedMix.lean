import SafeVote.Format2.MixRow
import SafeVote.Format2.TallyLog

/-! A signed mix and guardian opening suffix for one unit immediately after
canvass. The unit layout, tracker list and shuffle relation still require
independent verification before these openings can contribute to a tally. -/
namespace SafeVote.Format2.WitnessedMix
open Profile OpenRow

structure Input where
  unit : Digest
  trackers : List Digest
  width : Nat
  stages : List Attachment
  openings : List Attachment
  note : Bytes

def Input.log (x : Input) : TallyLog.Input :=
  ⟨x.note, (x.stages ++ x.openings).map fun a => ⟨a.entry,a.body⟩⟩

structure Slot where
  chunk : Nat
  row : Nat
  layout : WriteInChunks.Layout
  first : Nat
  slot : Nat

variable {caps mode pin definition code base}
  {d : Definition.Checked caps mode pin definition}

structure Verified (v : Lifecycle.Checked d code base) (x : Input) (s : Slot) where
  anchored : TallyLog.Anchored v x.log
  stages : Array MixRow.Stage
  authenticated : MixRow.readSignedStages d.election.authorities code x.unit x.trackers x.width
    x.stages = .ok stages
  final : MixRow.Stage
  last : stages.back? = some final
  position : UInt64
  ciphertexts : WriteInOpening.Row
  located : locate final.output s.chunk s.row = .ok (position,ciphertexts)
  guardians : List WriteInOpening.Guardian
  attached : selectGuardians d.election.authorities code final.output s.chunk s.row x.openings =
    .ok guardians
  opened : WriteInOpening.Checked ⟨code,v.canvass.body.root,final.output.unit,position⟩
    v.admitted.result.keys d.election.authorities.threshold.toNat
    s.layout s.first s.slot ciphertexts guardians

/-- No separate final-stage ID, ciphertexts, guardian keys or canvass root
can be supplied at this boundary. The proof field of each stage is opaque. -/
def checkSlot (v : Lifecycle.Checked d code base) (x : Input) (s : Slot) :
    Check (Verified v x s) := do
  let a := d.election.authorities
  require (a.guardians.length ≤ 64 && (x.stages.take 65).length ≤ a.guardians.length &&
    (x.openings.take 65).length == a.threshold.toNat) "tally.quorum"
  require (OpenRow.fits (x.stages ++ x.openings)) "limits.exceeded"
  let anchored ← TallyLog.anchor v x.log
  let ⟨stages,authenticated⟩ ← witness
    (MixRow.readSignedStages a code x.unit x.trackers x.width x.stages)
  match last : stages.back? with
  | none => throw "tally.mixers"
  | some final =>
    let ⟨(position,cts),located⟩ ← witness (locate final.output s.chunk s.row)
    let ⟨guardians,attached⟩ ← witness
      (selectGuardians a code final.output s.chunk s.row x.openings)
    let opened ← WriteInOpening.verify ⟨code,v.canvass.body.root,final.output.unit,position⟩
      v.admitted.result.keys a.threshold.toNat s.layout s.first s.slot cts guardians
    return ⟨anchored,stages,authenticated,final,last,position,cts,located,guardians,attached,opened⟩

/-- The exact stage and opening entries, in order, extend the original
witnessed history including the canvass close. -/
theorem Verified.suffix {v : Lifecycle.Checked d code base} {x s} (ok : Verified v x s) :
    let first := v.admitted.view.witnessed.log.checkpoint
    ok.anchored.log.checkpoint.size = first.size + (x.stages.length + x.openings.length) ∧
    Log.mth ((x.log.entries base).take first.size) = first.root ∧
    (x.log.entries base).drop first.size =
      x.stages.map Attachment.entry ++ x.openings.map Attachment.entry := by
  have h := TallyLog.Anchored.extends_canvass ok.anchored
  refine ⟨by simpa [Input.log] using h.1, h.2.1, ?_⟩
  rw [← v.admitted.view.witnessed.length]
  simp [TallyLog.Input.entries, Input.log]
  rfl

end SafeVote.Format2.WitnessedMix

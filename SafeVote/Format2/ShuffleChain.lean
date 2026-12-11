import SafeVote.Format2.ShuffleTranscript
import SafeVote.Format2.WitnessedMix

/-! Integer TW proof replay over a signed mix. The caller must still derive
the input matrix and its tracker order from the counted unit. -/
namespace SafeVote.Format2.ShuffleChain
open Profile ShuffleTranscript

structure Scope where
  code : Digest
  root : Digest
  unit : Digest
  key : Bytes

def rows (stage : MixRow.Stage) : Rows :=
  stage.output.chunks.toList.flatMap fun chunk => chunk.toList.map Array.toList

def context (scope : Scope) (index : Nat) (input : Digest) (stage : MixRow.Stage) : Context :=
  ⟨scope.code,scope.root,scope.unit,index.toUInt64,stage.mixer,input,scope.key⟩

/-- The next proof consumes the previous proof's exact output matrix in
signed chunk order, and the predecessor ID bound by the signed stage reader. -/
inductive Links (scope : Scope) : Nat → Digest → Rows → List MixRow.Stage → Prop where
  | nil {i input prior} : Links scope i input prior []
  | cons {i input prior stage rest}
      (head : Nonempty (Verified (context scope i input stage) prior (rows stage) stage.proof))
      (tail : Links scope (i+1) stage.output.final (rows stage) rest) :
      Links scope i input prior (stage::rest)

private def walk (scope : Scope) (i : Nat) (input : Digest) (prior : Rows)
    (stages : List MixRow.Stage) : Check (PLift (Links scope i input prior stages)) :=
  match stages with
  | [] => .ok ⟨.nil⟩
  | stage::rest => do
    let output := rows stage
    let head ← ShuffleTranscript.verify (context scope i input stage) prior output stage.proof
    let tail ← walk scope (i+1) stage.output.final output rest
    return ⟨.cons ⟨head⟩ tail.down⟩

structure Checked (a : Authorities.Block) (scope : Scope) (trackers : List Digest)
    (initial : Rows) (stages : Array MixRow.Stage) (raw : List OpenRow.Attachment) where
  width : Nat
  authenticated : MixRow.readSignedStages a scope.code scope.unit trackers width raw = .ok stages
  links : Links scope 0 (MixRow.firstInput scope.code scope.unit trackers) initial stages.toList

def verify (a : Authorities.Block) (scope : Scope) (trackers : List Digest)
    (initial : Rows) (raw : List OpenRow.Attachment) :
    Check (Σ stages, Checked a scope trackers initial stages raw) := do
  let first :: _ := initial | throw "proof.shuffle"
  let width := (first.take 257).length
  let count := (trackers.take 65).length
  require (count ≤ 64 && count * width ≤ 256) "limits.exceeded"
  require (count > 0 && width > 0 && (initial.take (count+1)).length == count) "proof.shuffle"
  let ⟨stages,auth⟩ ← OpenRow.witness
    (MixRow.readSignedStages a scope.code scope.unit trackers width raw)
  let verified ← walk scope 0 (MixRow.firstInput scope.code scope.unit trackers) initial stages.toList
  return ⟨stages,width,auth,verified.down⟩

/-- Reuse the signed stages already checked against the witnessed suffix.
The ceremony key and the root inside the canvass close come from that audit. -/
def witnessed {d : Definition.Checked caps mode pin defn} {v : Lifecycle.Checked d code base}
    {x : WitnessedMix.Input} {slot : WitnessedMix.Slot} (ok : WitnessedMix.Verified v x slot)
    (initial : Rows) :
    Check (PLift (Links ⟨code,v.canvass.body.root,x.unit,v.admitted.result.keys.jointBytes⟩
      0 (MixRow.firstInput code x.unit x.trackers) initial ok.stages.toList)) := do
  require ((x.trackers.take 65).length ≤ 64 && x.trackers.length * x.width ≤ 256)
    "limits.exceeded"
  walk ⟨code,v.canvass.body.root,x.unit,v.admitted.result.keys.jointBytes⟩
    0 (MixRow.firstInput code x.unit x.trackers) initial ok.stages.toList

end SafeVote.Format2.ShuffleChain

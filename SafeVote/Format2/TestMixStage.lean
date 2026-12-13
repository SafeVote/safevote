import SafeVote.Format2.TestShuffle
import SafeVote.Format2.ShuffleChain
import SafeVote.Format2.MixInput
import SafeVote.Format2.TallyWire

/-! Two guardian-signed TW mix stages for the small integer test election.
The caller supplies a unit derived from the witnessed close. Each continuation
reconstructs the same unsigned fields from the rehearsal seed. -/
namespace SafeVote.Format2.TestMixStage
open Profile Cbor

private structure Prepared where
  row : MixRow.Body
  chunk : Bytes
  output : ShuffleTranscript.Rows

private def prepare (ctx : ShuffleTranscript.Context) (prior : ShuffleTranscript.Rows)
    (seed : Digest) : Check Prepared := do
  let stage ← TestShuffle.prove ctx prior seed
  let chunk := Cbor.encode (.array (stage.output.map fun row =>
    .array (row.map fun (a,b) => .array [.bytes a,.bytes b])))
  if hp : stage.proof.size ≤ headerLimit then
    let chunks : OpenRow.Digests := ⟨[ContestProof.digest chunk], by simp [headerLimit]⟩
    let row : MixRow.Body := ⟨ctx.unit, ctx.stage, ctx.mixer, ctx.input, chunks,
      ⟨stage.proof,hp⟩, ⟨.empty,by decide⟩⟩
    return ⟨row,chunk,stage.output⟩
  else throw "limits.exceeded"

private def attach (code : Digest) (p : Prepared) (signature : Bytes) :
    Check OpenRow.Attachment := do
  if h : signature.size ≤ headerLimit then
    let b := {p.row with signature := ⟨signature,h⟩}
    let body := MixRow.codec.encode b
    let entry : LogEntry := ⟨.of "mix-row",1,true,ContestProof.digest (MixRow.message code b),
      ContestProof.digest body,[.bytes b.unit.val,.uint b.stage,.uint b.mixer]⟩
    return ⟨LogEntry.codec.encode entry,body,#[p.chunk]⟩
  else throw "limits.exceeded"

/-- Request each guardian's signature over the exact mix-row message in roster
    order. Completion returns the output read back from the authenticated chain. -/
def mix {pin code : Digest} (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (plan : MixInput.Prepared) (seed : Digest) (signatures : List Bytes) :
    Check (Except (UInt64 × Bytes) (List OpenRow.Attachment × OpenRow.SuppliedStage)) := do
  let authorities := closed.definition.election.authorities
  let [first,second] := authorities.guardians | throw "class.unsupported"
  require (authorities.threshold == 2) "class.unsupported"
  require (signatures.length ≤ 2) "invalid-wire"
  require (plan.trackers.length == plan.initial.length) "tally.input"
  let scope : ShuffleChain.Scope := ⟨code,closed.verified.canvass.body.root,
    plan.id,closed.verified.admitted.result.keys.jointBytes⟩
  let ctx : ShuffleTranscript.Context := ⟨scope.code,scope.root,scope.unit,0,first.index,
    MixRow.firstInput code plan.id plan.trackers,scope.key⟩
  let one ← prepare ctx plan.initial seed
  let sig₁ :: rest := signatures | return .error (first.index, MixRow.message code one.row)
  let raw₁ ← attach code one sig₁
  -- Do not offer the second signature until the first one actually verifies.
  let signed₁ ← MixRow.authenticate authorities code raw₁
  let two ← prepare {ctx with stage := 1, mixer := second.index, input := signed₁.entry.id}
    one.output seed
  let sig₂ :: _ := rest | return .error (second.index, MixRow.message code two.row)
  let raw₂ ← attach code two sig₂
  let attachments := [raw₁,raw₂]
  let ⟨stages,_⟩ ← ShuffleChain.verify authorities scope plan.trackers plan.initial attachments
  let some final := stages.back? | throw "tally.mixers"
  return .ok (attachments,final.output)

end SafeVote.Format2.TestMixStage

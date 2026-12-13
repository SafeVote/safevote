import SafeVote.Format2.ScheduleAppend

/-! Draft the first cited closing extension from an authenticated, pre-close
    election history. The issuer and reviewer sign the same definition-amend
    statement. Installing the signed row requires the separate witnessed append. -/
namespace SafeVote.Format2.ScheduleDraft
open Profile PacketReader
open Lean (Json toJson)

def maxBytes : Nat := 5 * 4 + DefinitionWire.maxBytes + 8 + 256 + 2 * 19629

private abbrev Pair := ElectionLock.Signature × ElectionLock.Signature

private def signature : Reader ElectionLock.Signature := do
  let raw ← frame 19629
  if h : raw.size = 19629 then return ⟨raw, h ▸ (by decide)⟩
  throw "invalid-wire"

private def request (assemble : Bool) :
    Reader (Bytes × UInt64 × DefinitionAmendment.Evidence × Option Pair) := do
  let history ← frame DefinitionWire.maxBytes
  let time ← frame 8
  unless time.size == 8 do throw "invalid-wire"
  let some notice := String.fromUTF8? (← frame 256) | throw "invalid-wire"
  unless !notice.isEmpty do throw "encoding.shape"
  if plain : Cbor.isPlain notice = true ∧ notice.utf8ByteSize ≤ headerLimit then
    let evidence : DefinitionAmendment.Evidence := ⟨.of "official-act", ⟨notice, plain⟩, none⟩
    let sigs ← if assemble then do pure (some (← signature, ← signature)) else pure none
    let s ← get
    unless s.pos == s.input.size do throw "invalid-wire"
    return (history, (num time).toUInt64, evidence, sigs)
  else throw "encoding.shape"

private def successor (old : DefinitionTimeline.Epoch .test) (closes : UInt64) : Check Bytes := do
  let .array fields := old.checked.value | throw "definition.invalid"
  let some (Cbor.Value.array metadata) := fields[4]? | throw "definition.invalid"
  require (old.number.toNat + 1 < 2^64) "amend.chain"
  let version : Cbor.Value := .array [.uint (old.number + 1), .array [.bytes old.pin.val]]
  return Cbor.encode (.array ((fields.set 3 version).set 4 (.array (metadata.set 5 (.uint closes)))))

private def base64 (raw : Bytes) : Check String := do
  let some text := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return text

/-- Produce either the exact signing input or the full signed body. The
    originally locked authorities authenticate both record signatures. -/
def check (pin code input : Bytes) (assemble : Bool) : Check String := do
  let pin ← DefinitionReport.digest pin
  let code ← DefinitionReport.digest code
  require (input.size ≤ maxBytes) "limits.exceeded"
  let ((history, closes, cited, sigs), _) ← (request assemble).run {input, remaining := maxBytes}
  let prior ← Submission.checkPrior pin code history
  let v := prior.checked
  let _ ← AdmissionWindow.fromChecked v
  require (prior.history.rules.entries.length < 256) "limits.exceeded"
  let old := v.timeline.view.current
  let raw ← successor old closes
  let digest := ContestProof.digest raw
  let empty : ElectionLock.Signature := ⟨ByteArray.empty, by decide⟩
  let (issuer, reviewer) := sigs.getD (empty, empty)
  let body : DefinitionAmendment.Body :=
    ⟨1, old.pin, digest, ⟨[], by decide⟩, some cited, issuer, reviewer⟩
  let (field, payload) ← match sigs with
    | none => do
      let next ← DefinitionTimeline.epoch .test digest raw
      let _ ← DefinitionEffects.verify old.fields next.val.fields body.effects
      let _ ← ScheduleReview.closingExtension old.checked.value next.val.checked.value body.evidence
      pure ("message", DefinitionAmendment.signingInput 1 code body)
    | some _ => do
      let signed := DefinitionAmendment.codec.encode body
      let entry ← DefinitionAmendment.entryFor code signed
      let auth := v.timeline.start.checked.election.authorities
      match valid : Authorities.validate auth with
      | .error why => throw why
      | .ok () =>
        let step ← DefinitionTimeline.advance auth valid code old v.timeline.view.ids.length entry signed raw
        let _ ← ScheduleReview.closingExtension old.checked.value step.current.checked.value step.signed.body.evidence
        pure ("body", signed)
  return (Json.mkObj [("definition", toJson (← base64 raw)), (field, toJson (← base64 payload))]).compress

end SafeVote.Format2.ScheduleDraft

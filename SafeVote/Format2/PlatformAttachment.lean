import SafeVote.Format2.Reissue
import SafeVote.Format2.WebAuthnEnrollment

/-! Attach the two registrar signatures to a platform replacement reserved for
the same account and witnessed prefix. This command checks public evidence.
The private claim store handles consent, freshness and spending the reservation. -/
namespace SafeVote.Format2.PlatformAttachment
open Profile PacketReader
open Lean (Json toJson)

def maxBytes : Nat := 6 * 4 + DefinitionWire.maxBytes + 32 + 256 + 1024 + 2 * 3405

structure Request where
  history : Bytes
  handle : Digest
  credential : Bytes
  reserved : Bytes
  issuer : RollAmendment.Signature
  reviewer : RollAmendment.Signature

private def signature : Reader RollAmendment.Signature := do
  let raw ← frame 3405
  if size : raw.size = 3405 then return ⟨raw, size ▸ (by decide)⟩
  throw "invalid-wire"

def read (input : Bytes) : Check Request := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  let fields : Reader Request := do
    let history ← frame DefinitionWire.maxBytes
    let handle ← frame 32
    if size : handle.size = 32 then
      let request : Request := ⟨history, ⟨handle, size⟩, ← frame 256, ← frame 1024,
        ← signature, ← signature⟩
      let s ← get
      unless s.pos == s.input.size do throw "invalid-wire"
      return request
    else throw "invalid-wire"
  return (← fields.run {input, remaining := maxBytes}).1

/-- Use the account's authenticated current ID, the digest of the proposed
credential, and the fixed replacement effect and reason. -/
def attach (prior : Submission.Prior pin code) (r : Request) :
    Check {raw : Bytes // Reissue.matchReserved prior raw r.credential r.reserved = .ok ()} := do
  let v := prior.checked
  let _ ← WebAuthnEnrollment.policy v WebAuthnPolicy.testPin
    (WebAuthnPolicy.policyBytes WebAuthnPolicy.testRp)
  let some old := v.final[r.handle.val]? | throw "enrollment.account"
  let proposed := ContestProof.digest r.credential
  let _ ← WebAuthnPreview.readKey WebAuthnPolicy.testRp proposed r.credential
  let body : RollAmendment.Body :=
    ⟨r.handle, old.current.id, proposed, .keepEarlier, .deviceChange, r.issuer, r.reviewer⟩
  let raw := RollAmendment.codec.encode body
  match matched : Reissue.matchReserved prior raw r.credential r.reserved with
  | .error why => throw why
  | .ok () => return ⟨raw, matched⟩

private def render (raw : Bytes) : Check String := do
  let some encoded := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return (Json.mkObj [("body", toJson encoded)]).compress

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let request ← read input
  let prior ← Submission.checkPrior pin code request.history
  let body ← attach prior request
  render body.val

/-- The exact base64 in a successful response carries the signed amendment
checked against this request's reserved statement, credential and witnessed
history under the supplied pins. -/
theorem check_matched {mode definitionPin electionCode input reply}
    (ok : check mode definitionPin electionCode input = .ok reply) :
    mode = 0 ∧ ∃ pin code r, ∃ prior : Submission.Prior pin code, ∃ raw encoded,
      DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧ read input = .ok r ∧
      Submission.checkPrior pin code r.history = .ok prior ∧
      Reissue.matchReserved prior raw r.credential r.reserved = .ok () ∧
      String.fromUTF8? (Log.base64 raw) = some encoded ∧
      reply = (Json.mkObj [("body", toJson encoded)]).compress := by
  unfold check at ok
  obtain ⟨_, modeOk, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, hp, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, hc, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨r, hr, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨prior, hv, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨raw, _, rendered⟩ := Checked.bind_ok.mp ok
  unfold render at rendered
  split at rendered
  · rename_i encoded he
    exact ⟨eq_of_beq (Checked.require_ok.mp modeOk), pin, code, r, prior, raw.val,
      encoded, hp, hc, hr, hv, raw.property, he, (Checked.pure_ok.mp rendered).symm⟩
  · cases rendered

end SafeVote.Format2.PlatformAttachment

import SafeVote.Format2.WebAuthnPreview
import SafeVote.Format2.AdmissionReport

/-! An off-log, proof-of-possession preview for a prospective credential
replacement. Verifying the policy and bound key does not issue a credential. -/
namespace SafeVote.Format2.WebAuthnEnrollment
open Cbor Profile

abbrev policyBytes := WebAuthnPolicy.policyBytes
abbrev references := WebAuthnPolicy.references

variable {pin code : Digest} {x : AdmissionWire.Input}

structure Policy (v : AdmissionReport.Checked .test pin code x false)
    (approved : Digest) (raw : Bytes) where
  rp : String
  valid : WebAuthnPreview.validRp rp = true
  canonical : raw = policyBytes rp
  pinned : sha raw = approved.val
  locked : references v.timeline.start.checked.value = [WebAuthnPolicy.marker approved]
  retained : v.timeline.view.successors.all (fun e =>
    references e.checked.value == [WebAuthnPolicy.marker approved]) = true

def policy (v : AdmissionReport.Checked .test pin code x false) (approved : Digest) (raw : Bytes) :
    Check (Policy v approved raw) := do
  let p ← WebAuthnPolicy.atDefinition v.timeline.start.checked.value approved raw
  if retained : v.timeline.view.successors.all (fun e =>
      references e.checked.value == [WebAuthnPolicy.marker approved]) = true then
    return ⟨p.rp,p.valid,p.canonical,p.pinned,p.referenced,retained⟩
  throw "enrollment.policy"

/-- Off-log key possession has its own challenge domain, including the independently
issued nonce, pinned election, observed checkpoint and both credential IDs. -/
def challenge (pin code approved : Digest) (size : UInt64) (root : Bytes)
    (handle oldId proposed nonce : Digest) : Digest :=
  ContestProof.digest ("sv2/webauthn-enrollment\x00".toUTF8 ++ Cbor.encode (.array
    [.uint 1,.bytes pin.val,.bytes code.val,.bytes approved.val,.uint size,.bytes root,
     .bytes handle.val,.bytes oldId.val,.bytes proposed.val,.bytes nonce.val]))

def verify (v : AdmissionReport.Checked .test pin code x false) {approved raw}
    (p : Policy v approved raw) (handle proposed nonce : Digest) (credential assertion : Bytes) :
    Check Unit := do
  let some account := v.final[handle.val]? | throw "enrollment.account"
  require (proposed != account.current.id) "enrollment.key"
  let cp := v.timeline.checkpoint.checkpoint
  let transcript := challenge pin code approved cp.size.toUInt64 cp.root handle account.current.id proposed nonce
  WebAuthnPreview.verify p.rp proposed transcript credential assertion

/-- A successful off-log proof used the credential that actually occupied this
handle in the witnessed account table, and the key proposed for its replacement. -/
theorem verify_ok {v : AdmissionReport.Checked .test pin code x false} {approved raw}
    {p : Policy v approved raw} {handle proposed nonce credential assertion}
    (ok : verify v p handle proposed nonce credential assertion = .ok ()) :
    ∃ account, v.final[handle.val]? = some account ∧ proposed ≠ account.current.id ∧
      WebAuthnPreview.verify p.rp proposed (challenge pin code approved
        v.timeline.checkpoint.checkpoint.size.toUInt64 v.timeline.checkpoint.checkpoint.root
        handle account.current.id proposed nonce) credential assertion = .ok () := by
  unfold verify at ok
  split at ok
  · rename_i a found
    by_cases changed : proposed = a.current.id
    · simp [changed, require, Bind.bind, Except.bind] at ok
    · exact ⟨a,found,changed,by simpa [changed, require, Bind.bind, Except.bind] using ok⟩
  · cases ok

end SafeVote.Format2.WebAuthnEnrollment

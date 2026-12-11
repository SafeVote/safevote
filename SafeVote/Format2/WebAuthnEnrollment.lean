import SafeVote.Format2.WebAuthnPreview
import SafeVote.Format2.AdmissionReport

/-! An off-log, proof-of-possession preview for a prospective credential
replacement. Verifying the policy and bound key does not issue a credential. -/
namespace SafeVote.Format2.WebAuthnEnrollment
open Cbor Profile

def policyBytes (rp : String) : Bytes :=
  Cbor.encode (.array [.text "sv2/ballot-rp", .uint 1, .text "webauthn-es256",
    .text rp, .text ("https://" ++ rp)])

private def family := "urn:safevote:ballot-rp"

private def marker (pin : Digest) : String × String :=
  ("other", family ++ ":v1:sha256:" ++ Hash.Sha256.Hex.encode pin.val)

/-- Inspect only the top-level election external IDs. Reserve the entire family,
including unrecognized versions and noncanonical case, so aliases cannot coexist. -/
def references (definition : Value) : List (String × String) := Id.run do
  let .array [_,_,_,_,_,_,_,_,_,_,_,_,.array ids] := definition | return []
  return ids.filterMap fun v =>
    match v with
    | .array [.text kind, .text s] =>
      if s.trimAscii.toString.toLower.startsWith family then some (kind,s) else none
    | _ => none

variable {pin code : Digest} {x : AdmissionWire.Input}

structure Policy (v : AdmissionReport.Checked .test pin code x false)
    (approved : Digest) (raw : Bytes) where
  rp : String
  valid : WebAuthnPreview.validRp rp = true
  canonical : raw = policyBytes rp
  pinned : sha raw = approved.val
  locked : references v.timeline.start.checked.value = [marker approved]
  retained : v.timeline.view.successors.all (fun e =>
    references e.checked.value == [marker approved]) = true

def policy (v : AdmissionReport.Checked .test pin code x false) (approved : Digest) (raw : Bytes) :
    Check (Policy v approved raw) := do
  require (raw.size ≤ 1024) "limits.exceeded"
  if pinned : sha raw = approved.val then
    let .ok (.array [_,_,_,.text rp,_]) := Cbor.decode ⟨2,1024⟩ raw | throw "enrollment.policy"
    if valid : WebAuthnPreview.validRp rp = true then
      if canonical : raw = policyBytes rp then
        if locked : references v.timeline.start.checked.value = [marker approved] then
          if retained : v.timeline.view.successors.all (fun e =>
              references e.checked.value == [marker approved]) = true then
            return ⟨rp,valid,canonical,pinned,locked,retained⟩
    throw "enrollment.policy"
  else throw "enrollment.policy"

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

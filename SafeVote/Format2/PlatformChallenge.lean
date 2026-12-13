import SafeVote.Format2.WebAuthnGrant

/-! Prepare the off-log possession challenge for a device change under the
signed test relying party. The registrar supplies its nonce and independently
checks the returned account and checkpoint before releasing the challenge. -/
namespace SafeVote.Format2.PlatformChallenge
open Profile PacketReader
open Lean (Json toJson)

structure Request where
  history : Bytes
  handle : Digest
  nonce : Digest
  point : { b : Bytes // b.size = 65 }

def maxBytes : Nat := 4 * 4 + DefinitionWire.maxBytes + 2 * 32 + 65

private def exactFrame (n : Nat) : Reader { b : Bytes // b.size = n } := do
  let b ← frame n
  if h : b.size = n then return ⟨b,h⟩
  throw "invalid-wire"

def read (input : Bytes) : Check Request := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  let fields : Reader Request := do
    let r : Request := ⟨← frame DefinitionWire.maxBytes false, ← exactFrame 32, ← exactFrame 32,
      ← exactFrame 65⟩
    let s ← get
    unless s.pos == s.input.size do throw "invalid-wire"
    return r
  return (← fields.run {input}).1

def policyBytes : Bytes := WebAuthnPolicy.policyBytes WebAuthnPolicy.testRp

def Request.credential (r : Request) : Bytes :=
  WebAuthnPreview.credentialBytes WebAuthnPolicy.testRp r.point.val

def Request.newId (r : Request) : Digest := ContestProof.digest r.credential

def report (pin code : Digest) (r : Request) (oldId : Digest) (head : Log.Checkpoint) : String :=
  let hex := fun bytes => toJson (Hash.Sha256.Hex.encode bytes)
  let approved := WebAuthnPolicy.testPin
  let challenge := WebAuthnEnrollment.challenge pin code approved head.size.toUInt64 head.root
    r.handle oldId r.newId r.nonce
  (Json.mkObj [("handle",hex r.handle.val),("oldId",hex oldId.val),("newId",hex r.newId.val),
    ("nonce",hex r.nonce.val),("root",hex head.root),("size",toJson head.size),
    ("statement",hex (WebAuthnGrant.statement code r.handle oldId r.newId)),("challenge",hex challenge.val),
    ("credential",hex r.credential),("approved",hex approved.val),("policy",hex policyBytes)]).compress

def prepare (pin code : Digest) (r : Request) : Check String := do
  let x ← AdmissionWire.read r.history
  let v ← AdmissionReport.verify .test pin code x false
  let _ ← WebAuthnEnrollment.policy v WebAuthnPolicy.testPin policyBytes
  require ("webauthn-es256" ∈ v.timeline.view.current.checked.election.policy.allowed.map Subtype.val)
    "credential.type"
  let some account := v.final[r.handle.val]? | throw "enrollment.account"
  require (r.newId != account.current.id) "enrollment.key"
  let _ ← WebAuthnPreview.readKey WebAuthnPolicy.testRp r.newId r.credential
  return report pin code r account.current.id v.timeline.checkpoint.checkpoint

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  prepare pin code (← read input)

/-- Each public report uses the exact proposed credential and the account
and head from one authenticated replay. Possession is checked subsequently
against the returned challenge by WebAuthnEnrollment.verify. -/
def Bound (pin code : Digest) (r : Request) (output : String) : Prop :=
  ∃ x, AdmissionWire.read r.history = .ok x ∧
    ∃ v, AdmissionReport.verify .test pin code x false = .ok v ∧
    ∃ policy, WebAuthnEnrollment.policy v WebAuthnPolicy.testPin policyBytes = .ok policy ∧
      "webauthn-es256" ∈ v.timeline.view.current.checked.election.policy.allowed.map Subtype.val ∧
      ∃ account, v.final[r.handle.val]? = some account ∧ r.newId ≠ account.current.id ∧
        WebAuthnPreview.readKey WebAuthnPolicy.testRp r.newId r.credential = .ok r.point.val ∧
        output = report pin code r account.current.id v.timeline.checkpoint.checkpoint

private theorem samePoint {r : Request} {k : Bytes}
    (ok : WebAuthnPreview.readKey WebAuthnPolicy.testRp r.newId r.credential = .ok k) :
    r.point.val = k := by
  have canonical := (WebAuthnPreview.readKey_canonical ok).1
  unfold WebAuthnPreview.readKey at ok
  obtain ⟨_, size, _⟩ := Checked.bind_ok.mp ok
  have bound : r.credential.size < 2^64 :=
    Nat.lt_of_le_of_lt (of_decide_eq_true (Checked.require_ok.mp size)) (by decide : 256 < 2^64)
  have same := Cbor.encode_injective (v := .array [.text "webauthn-es256", .bytes r.point.val,
    .array [.bytes (sha WebAuthnPolicy.testRp.toUTF8)]]) bound canonical
  simpa using same

theorem prepare_ok {pin code r output} (ok : prepare pin code r = .ok output) :
    Bound pin code r output := by
  unfold prepare at ok
  obtain ⟨x, history, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨v, replayed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨policy, pinned, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, allowed, ok⟩ := Checked.bind_ok.mp ok
  split at ok
  · rename_i account found
    obtain ⟨_, changed, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨key, checked, returned⟩ := Checked.bind_ok.mp ok
    exact ⟨x, history, v, replayed, policy, pinned, of_decide_eq_true (Checked.require_ok.mp allowed),
      account, found, bne_iff_ne.mp (Checked.require_ok.mp changed), samePoint checked ▸ checked,
      (Checked.pure_ok.mp returned).symm⟩
  · cases ok

theorem check_ok {mode definitionPin electionCode input output}
    (ok : check mode definitionPin electionCode input = .ok output) :
    mode = 0 ∧ ∃ pin code r, DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧ read input = .ok r ∧ Bound pin code r output := by
  unfold check at ok
  obtain ⟨_, inTest, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨r, parsed, ok⟩ := Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Checked.require_ok.mp inTest), pin, code, r, pinned, election, parsed, prepare_ok ok⟩

end SafeVote.Format2.PlatformChallenge

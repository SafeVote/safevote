import SafeVote.Format2.WebAuthnEnrollment

/-! An unsigned request for the two registrar roles. The holder first proves
    possession at the witnessed head. The caller still controls the nonce,
    obtains approval and checks the head when consuming the request. -/
namespace SafeVote.Format2.WebAuthnGrant
open Profile PacketReader
open Lean (Json toJson)

structure Request where
  history : Bytes
  policy : Bytes
  approved : Digest
  handle : Digest
  nonce : Digest
  credential : Bytes
  assertion : Bytes

def maxBytes : Nat := 7 * 4 + DefinitionWire.maxBytes + 1024 + 3 * 32 + 256 + 4213

private def digestField : Reader Digest := do
  let raw ← frame 32
  if h : raw.size = 32 then return ⟨raw, h⟩
  throw "invalid-wire"

def read (input : Bytes) : Check Request := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  let fields : Reader Request := do
    let r : Request := ⟨← frame DefinitionWire.maxBytes false, ← frame 1024, ← digestField,
      ← digestField, ← digestField, ← frame 256, ← frame 4213⟩
    let s ← get
    unless s.pos == s.input.size do throw "invalid-wire"
    return r
  return (← fields.run {input}).1

/-- Only the five fields covered by the ordinary roll amendment signers enter
    their signing input. Neither signature slot is serialized or issued here. -/
def statement (code handle oldId newId : Digest) : Bytes :=
  let absent : RollAmendment.Signature := ⟨ByteArray.empty, by decide⟩
  RollAmendment.signingInput 1 code ⟨handle, oldId, newId, .keepEarlier, .deviceChange, absent, absent⟩

def report (code handle oldId newId nonce : Digest) (head : Log.Checkpoint) : String :=
  let hex := Hash.Sha256.Hex.encode
  (Json.mkObj [("handle", toJson (hex handle.val)), ("oldId", toJson (hex oldId.val)),
    ("newId", toJson (hex newId.val)), ("nonce", toJson (hex nonce.val)),
    ("root", toJson (hex head.root)), ("size", toJson head.size),
    ("statement", toJson (hex (statement code handle oldId newId)))]).compress

def prepare (pin code : Digest) (r : Request) : Check String := do
  let x ← AdmissionWire.read r.history
  let v ← AdmissionReport.verify .test pin code x false
  let policy ← WebAuthnEnrollment.policy v r.approved r.policy
  let proposed := ContestProof.digest r.credential
  let _ ← WebAuthnEnrollment.verify v policy r.handle proposed r.nonce r.credential r.assertion
  let some account := v.final[r.handle.val]? | throw "enrollment.account"
  return report code r.handle account.current.id proposed r.nonce v.timeline.checkpoint.checkpoint

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let r ← read input
  prepare pin code r

/-- The reply is uniquely determined by the checked account, authenticated
    checkpoint, registrar nonce and credential whose possession was verified. -/
def Bound (pin code : Digest) (r : Request) (output : String) : Prop :=
  ∃ x, AdmissionWire.read r.history = .ok x ∧
    ∃ v, AdmissionReport.verify .test pin code x false = .ok v ∧
    ∃ policy, WebAuthnEnrollment.policy v r.approved r.policy = .ok policy ∧
      WebAuthnEnrollment.verify v policy r.handle (ContestProof.digest r.credential) r.nonce
        r.credential r.assertion = .ok () ∧
      ∃ account, v.final[r.handle.val]? = some account ∧
        output = report code r.handle account.current.id (ContestProof.digest r.credential)
          r.nonce v.timeline.checkpoint.checkpoint

theorem prepare_ok {pin code r output} (ok : prepare pin code r = .ok output) :
    Bound pin code r output := by
  unfold prepare at ok
  obtain ⟨x, history, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨v, replayed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨policy, pinned, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨⟩, possession, ok⟩ := Checked.bind_ok.mp ok
  split at ok
  · rename_i account found
    exact ⟨x, history, v, replayed, policy, pinned, possession, account, found,
      (Checked.pure_ok.mp ok).symm⟩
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

end SafeVote.Format2.WebAuthnGrant

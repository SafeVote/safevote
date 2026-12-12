import SafeVote.Format2.AdmissionReceipt
import SafeVote.Format2.IntakeReply
import SafeVote.Format2.AdmissionWindow
import SafeVote.Profile.Checked

/-! Independent second-device inclusion (§11.2). A tracker and revision from the
    voter's receipt select one ballot in a witnessed pre-close history. The
    locked intake key authenticates the time from which the fetch window runs.
    The service applies its clock and durable fetch allowance separately. -/
namespace SafeVote.Format2.DeviceInclusion
open Profile
open Lean (Json toJson)

def maxBytes := 44 + headerLimit + DefinitionWire.maxBytes

structure Request where
  tracker : Digest
  revision : UInt64
  received : Bytes
  history : Bytes

/-- The voter passes the exact receipt locator followed by two length-prefixed records. -/
def request (raw : Bytes) : Check Request := do
  require (raw.size ≤ maxBytes) "limits.exceeded"
  require (36 ≤ raw.size) "invalid-wire"
  let tracker ← DefinitionReport.digest (raw.extract 0 32)
  let fields : PacketReader.Reader Request := do
    let revision ← PacketReader.number
    unless 0 < revision && revision ≤ 256 do throw "invalid-wire"
    let received ← PacketReader.frame headerLimit false
    let history ← PacketReader.frame DefinitionWire.maxBytes false
    unless (← get).pos == raw.size && !received.isEmpty && !history.isEmpty do throw "invalid-wire"
    return ⟨tracker, revision.toUInt64, received, history⟩
  return (← fields.run {input := raw, pos := 32}).1

private def checkRules (p : Definition.Policy) : Bytes :=
  Cbor.encode (.array (p.rules.filter fun
    | .array (.text key :: _) => ["cast-as-intended", "check", "mismatch-threshold"].contains key
    | _ => false))

private def votingWindow (epoch : DefinitionTimeline.Epoch .testCheck) :
    Check AdmissionWindow.Window := do
  let .array (_ :: _ :: _ :: _ :: metadata :: _) := epoch.checked.value | throw "definition.invalid"
  let (opens, closes, _) ← Definition.metadata metadata
  if ordered : opens < closes then return ⟨opens, closes, ordered⟩
  throw "definition.invalid"

private def located (rows : List AmendedScan.Receipt) (tracker : Digest) (revision : UInt64) :
    Check {b // AdmissionReceipt.locate rows tracker revision = .found b} :=
  match AdmissionReceipt.locate rows tracker revision with
  | .found b => .ok ⟨b, rfl⟩
  | .missing => .error "row.missing"
  | .mismatch => .error "row.id"

structure Evidence (pin code : Digest) (q : Request) where
  record : AdmissionWire.Input
  parsed : AdmissionWire.read q.history = .ok record
  admissions : AdmissionReport.Checked .testCheck pin code record
  ballot : AmendedScan.Receipt
  present : AdmissionReceipt.locate admissions.receipts q.tracker q.revision = .found ballot
  promise : IntakeReply.Authenticated
    (IntakeReply.trustAt admissions.timeline admissions.replayed) .received q.tracker q.received
  received : UInt64
  deadline : UInt64
  promised : promise.statement = .received q.tracker received deadline
  window : Nat
  fetches : Nat
  authorized : Definition.checkLimits admissions.timeline.start.checked.election.policy =
    .ok (window, fetches)

private def witness {α : Type} (action : Check α) : Check {a // action = .ok a} :=
  match action with
  | .ok a => .ok ⟨a,rfl⟩
  | .error e => .error e

def verify (pin code : Digest) (q : Request) : Check (Evidence pin code q) := do
  let ⟨x, parsed⟩ ← witness (AdmissionWire.read q.history)
  let v ← AdmissionReport.verify .testCheck pin code x
  let policy := v.timeline.start.checked.election.policy
  let ⟨(window, fetches), terms⟩ ← witness (Definition.checkLimits policy)
  -- A later rules change must not reset the allowance for an older receipt.
  let rules := checkRules policy
  require (v.timeline.view.successors.all fun e => checkRules e.checked.election.policy == rules) "amend.field"
  let ⟨ballot, present⟩ ← located v.receipts q.tracker q.revision
  let some epoch := v.timeline.epochAt? ballot.header.state.toNat | throw "ballot.state"
  let hours ← votingWindow epoch
  let auth ← (IntakeReply.trustAt v.timeline v.replayed).verify .received q.tracker q.received
  match promised : auth.statement with
  | .received subject received deadline =>
    have bound : subject = q.tracker := by simpa [promised, IntakeReply.Statement.subject] using auth.bound
    require (received ≤ deadline) "encoding.shape"
    -- The host persists these seconds and computes the exclusive endpoint as a JS integer.
    require (received.toNat + window ≤ Log.maxNumber) "limits.exceeded"
    AdmissionWindow.checkTime hours received
    return ⟨x, parsed, v, ballot, present, auth, received, deadline, bound ▸ promised,
      window, fetches, terms⟩
  | .refusal .. => throw "encoding.shape"

def Evidence.report {pin code q} (e : Evidence pin code q) : String :=
  let cp := e.admissions.timeline.checkpoint.checkpoint
  (Json.mkObj [("status", toJson "present"), ("root", toJson (Hash.Sha256.Hex.encode cp.root)),
    ("size", toJson cp.size), ("received", toJson e.received.toNat),
    ("window", toJson e.window), ("fetches", toJson e.fetches)]).compress

def check (definitionPin electionCode input : Bytes) : Check String := do
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let q ← request input
  let e ← verify pin code q
  return e.report

/-- The returned report comes from a signed intake promise for the lookup's
    tracker and an admitted ballot of that exact revision in the witnessed log. -/
theorem check_authenticated {pin code raw : Bytes} {text : String}
    (ok : check pin code raw = .ok text) :
    ∃ d c q, DefinitionReport.digest pin = .ok d ∧ DefinitionReport.digest code = .ok c ∧
      request raw = .ok q ∧ ∃ e : Evidence d c q, verify d c q = .ok e ∧
        e.report = text ∧ e.ballot.header.revision = q.revision := by
  unfold check at ok
  obtain ⟨d, hd, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨c, hc, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨q, hq, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨e, he, ok⟩ := Checked.bind_ok.mp ok
  exact ⟨d,c,q,hd,hc,hq,e,he,Except.ok.inj ok,(AdmissionReceipt.signed_presence e.admissions e.present).1⟩

end SafeVote.Format2.DeviceInclusion

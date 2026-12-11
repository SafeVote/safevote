import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.ObserverSignature
import SafeVote.Format2.ObserverTime
import SafeVote.Log.Recency

/-! # Authenticate an observer's copy of a voting history

The voter supplies a trusted observer code independently of the SVJ1 file.
The observer signs the exact SVA1 length and digest as well as the checkpoint.
The optional recency policy checks the observer's collection time and the
authenticated checkpoint witness quorum against a caller-supplied clock.
Neither assertion rules out a newer, withheld history. -/

namespace SafeVote.Format2.ObserverHistory
open Profile
open Lean (Json toJson)

private def maxAttestation := 8192
def maxBytes := 32 + 8 + maxAttestation + DefinitionWire.maxBytes
def maxAssessmentBytes := 24 + maxBytes

def validName (s : String) (limit : Nat) (extra : String) : Bool :=
  s.utf8ByteSize > 0 && s.utf8ByteSize ≤ limit && s.front.isAlphanum &&
  s.all (fun c : Char => c.isAlphanum || extra.contains c)

structure Metadata where
  collected : String
  seconds : Int
  parsed : ObserverTime.unixSeconds collected = some seconds
  identity : String
  source : String
  armor : String

/-- No permitted string contains a comma or quotation mark. Extract just
    the four variable strings from this flat record. Only LF in the OpenSSH
    armor needs escaping. The complete canonical reconstruction below checks
    every byte, including field names, order, escaping and the final LF. -/
def metadata (raw : Bytes) : Option Metadata := do
  guard (raw.data.count 44 == 11)
  let text ← String.fromUTF8? raw
  let [_, stamp, _, _, _, who, _, _, _, sig, _, whereFrom] := text.splitOn "," | none
  let leaf := fun field : String => do
    let [_, _, ":", value, _] := field.splitOn "\"" | none
    return value
  let collected ← leaf stamp
  let identity ← leaf who
  let source ← leaf whereFrom
  let armor ← leaf sig
  guard (validName identity 255 "@._+-" && validName source 64 "._-")
  match parsed : ObserverTime.unixSeconds collected with
  | none => none
  | some seconds => return ⟨collected, seconds, parsed, identity, source, armor.replace "\\n" "\n"⟩

structure Input where
  trust : Bytes
  envelope : Bytes
  observer : Metadata
  history : Bytes

def read (input : Bytes) : Check Input := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  require (40 ≤ input.size && HistoryWire.word input 32 == 0x53564a31) "invalid-wire"
  let n := HistoryWire.word input 36
  require (n ≤ maxAttestation && input.size - (40 + n) ≤ DefinitionWire.maxBytes) "limits.exceeded"
  require (0 < n && 40 + n < input.size) "invalid-wire"
  let envelope := input.extract 40 (40 + n)
  let some obs := metadata envelope | throw "observer.attestation"
  return ⟨input.extract 0 32, envelope, obs, input.extract (40 + n) input.size⟩

def encode (fields : List (String × Json)) : Bytes :=
  ((Json.mkObj fields).compress ++ "\n").toUTF8

/-- Include the platform's detached signature in the canonical signed handout. -/
def envelope (fields : List (String × Json)) (armor : String) : Bytes :=
  encode (("signature", toJson armor) :: fields)

/-- Both producing and reading an attestation use exactly these signed fields. -/
def statementFields (pin code : Digest) (identity source collected : String)
    (history : Bytes) (head : Log.Checkpoint) : List (String × Json) :=
  let hex := fun b => toJson (Hash.Sha256.Hex.encode b)
  [("bytes", toJson history.size), ("collectedAt", toJson collected),
    ("definition", hex pin.val), ("election", hex code.val),
    ("format", toJson "safevote-observer-history-v1"), ("identity", toJson identity),
    ("mode", toJson "test"), ("root", hex head.root), ("sha256", hex (sha history)),
    ("size", toJson head.size), ("source", toJson source)]

/-- The signature belongs only to the outer envelope. -/
def canonical (pin code : Digest) (req : Input) (head : Log.Checkpoint) : Bytes × Bytes :=
  let fields := statementFields pin code req.observer.identity req.observer.source
    req.observer.collected req.history head
  (encode fields, envelope fields req.observer.armor)

structure Evidence where
  pin : Digest
  code : Digest
  req : Input
  x : AdmissionWire.Input
  verified : AdmissionReport.Checked .test pin code x

private def authenticate (mode : UInt32) (definitionPin electionCode input : Bytes) :
    Check Evidence := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let req ← read input
  let x ← AdmissionWire.read req.history
  let v ← AdmissionReport.verify .test pin code x
  let pair := canonical pin code req v.timeline.checkpoint.checkpoint
  require (req.envelope == pair.2) "observer.attestation"
  let key ← ObserverSignature.verify pair.1 req.observer.armor.toUTF8
  require (ObserverSignature.trustCode req.observer.identity.toUTF8 req.observer.source.toUTF8 key ==
    req.trust) "observer.identity"
  return ⟨pin, code, req, x, v⟩

/-- The evidence comes from the exact authenticated handoff, including
    both independent election pins and the trusted observer code. -/
def Evidence.Valid (e : Evidence) (definitionPin electionCode input : Bytes) : Prop :=
  DefinitionReport.digest definitionPin = .ok e.pin ∧
  DefinitionReport.digest electionCode = .ok e.code ∧ read input = .ok e.req ∧
  AdmissionWire.read e.req.history = .ok e.x ∧
  AdmissionReport.verify .test e.pin e.code e.x = .ok e.verified ∧
  let pair := canonical e.pin e.code e.req e.verified.timeline.checkpoint.checkpoint
  e.req.envelope = pair.2 ∧ ∃ key,
    ObserverSignature.verify pair.1 e.req.observer.armor.toUTF8 = .ok key ∧
    ObserverSignature.trustCode e.req.observer.identity.toUTF8 e.req.observer.source.toUTF8 key =
      e.req.trust

private theorem authenticate_ok {mode : UInt32} {definitionPin electionCode input : Bytes}
    {e : Evidence} (ok : authenticate mode definitionPin electionCode input = .ok e) :
    mode = 0 ∧ e.Valid definitionPin electionCode input := by
  unfold authenticate at ok
  obtain ⟨_, test, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨req, parsed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨x, decoded, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨v, verified, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, exactBytes, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨key, signed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, trusted, returned⟩ := Checked.bind_ok.mp ok
  rw [← Checked.pure_ok.mp returned]
  exact ⟨eq_of_beq (Checked.require_ok.mp test), pinned, election, parsed, decoded, verified,
    eq_of_beq (Checked.require_ok.mp exactBytes), key, signed,
    eq_of_beq (Checked.require_ok.mp trusted)⟩

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  let _ ← authenticate mode definitionPin electionCode input
  return "{\"check\":\"authenticated\"}"

/-- A success binds the canonical envelope to both the authenticated
    election checkpoint and a signature under the independently pinned
    observer identity, source and verification key. -/
theorem check_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {output : String}
    (ok : check mode definitionPin electionCode input = .ok output) :
    mode = 0 ∧ output = "{\"check\":\"authenticated\"}" ∧ ∃ pin code req x,
      DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧ read input = .ok req ∧
      AdmissionWire.read req.history = .ok x ∧
      ∃ v : AdmissionReport.Checked .test pin code x,
        AdmissionReport.verify .test pin code x = .ok v ∧
        let pair := canonical pin code req v.timeline.checkpoint.checkpoint
        req.envelope = pair.2 ∧ ∃ key,
          ObserverSignature.verify pair.1 req.observer.armor.toUTF8 = .ok key ∧
          ObserverSignature.trustCode req.observer.identity.toUTF8 req.observer.source.toUTF8 key =
            req.trust := by
  unfold check at ok
  obtain ⟨e, accepted, returned⟩ := Checked.bind_ok.mp ok
  obtain ⟨test, pinned, election, parsed, decoded, verified, signed⟩ := authenticate_ok accepted
  exact ⟨test, (Checked.pure_ok.mp returned).symm, e.pin, e.code, e.req, e.x, pinned, election,
    parsed, decoded, e.verified, verified, signed⟩

/-- Use exactly the witness lines authenticated by the definition timeline.
    The proof of signature verification is erased at runtime. -/
def Evidence.witnesses (e : Evidence) (p : Log.Recency.Window) : Log.Recency.Assessment :=
  let t := e.verified.timeline.start.checked.election.authorities.trust
  have signed := (DefinitionTimeline.verifyRows_pins e.verified.replayed).signed
  Log.Recency.assess p signed (t.times e.x.rules.note e.verified.timeline.checkpoint signed)

def assess (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size ≤ maxAssessmentBytes) "limits.exceeded"
  require (24 ≤ input.size) "invalid-wire"
  let p ← Log.Recency.window (num (input.extract 0 8)) (num (input.extract 8 16))
    (num (input.extract 16 24))
  let e ← authenticate mode definitionPin electionCode (input.extract 24 input.size)
  let stamp := e.req.observer.seconds
  return if Int.ofNat p.lower ≤ stamp ∧ stamp ≤ Int.ofNat p.upper ∧ (e.witnesses p).quorum then
    "{\"check\":\"recent\"}"
  else "{\"check\":\"outside-window\"}"

/-- Both outcomes require the historical check. Recency additionally
    requires the signed collection time and a witness quorum in the same
    inclusive window. Negative Unix seconds cannot meet its lower bound. -/
theorem assess_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {output : String}
    (ok : assess mode definitionPin electionCode input = .ok output) :
    let body := input.extract 24 input.size
    mode = 0 ∧ check mode definitionPin electionCode body = .ok "{\"check\":\"authenticated\"}" ∧
    ∃ p e, Log.Recency.window (num (input.extract 0 8)) (num (input.extract 8 16))
        (num (input.extract 16 24)) = .ok p ∧
      Evidence.Valid e definitionPin electionCode body ∧
      ObserverTime.unixSeconds e.req.observer.collected = some e.req.observer.seconds ∧
      (output = "{\"check\":\"recent\"}" ∨ output = "{\"check\":\"outside-window\"}") ∧
      (output = "{\"check\":\"recent\"}" ↔
        Int.ofNat p.lower ≤ e.req.observer.seconds ∧ e.req.observer.seconds ≤ Int.ofNat p.upper ∧
        (e.witnesses p).quorum = true) := by
  unfold assess at ok
  iterate 3 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨p, policy, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨e, accepted, returned⟩ := Checked.bind_ok.mp ok
  obtain ⟨test, valid⟩ := authenticate_ok accepted
  refine ⟨test, ?_, p, e, policy, valid, e.req.observer.parsed, ?_⟩
  · unfold check
    exact Checked.bind_ok.mpr ⟨e, accepted, rfl⟩
  · rw [← Checked.pure_ok.mp returned]
    split
    next h => exact ⟨.inl rfl, fun _ => h, fun _ => rfl⟩
    next h =>
      refine ⟨.inr rfl, ?_⟩
      rw [show ("{\"check\":\"outside-window\"}" = "{\"check\":\"recent\"}") = False by decide, false_iff]
      exact h

/-- Both the native and browser clients prepend the independent election
    pins to the observer trust code and the complete SVJ1 file. -/
@[export safevote_lean_observer_history_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + maxBytes then "refuse limits.exceeded"
  else
    match check mode (input.extract 0 32) (input.extract 32 64)
        (input.extract 64 input.size) with
    | .ok report => report
    | .error reason => "refuse " ++ reason

/-- The assessment prepends three unsigned big-endian clock fields to
    the historical input, immediately after the two election pins. -/
@[export safevote_lean_observer_recency_v1]
def assessReply (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + maxAssessmentBytes then "refuse limits.exceeded"
  else
    match assess mode (input.extract 0 32) (input.extract 32 64)
        (input.extract 64 input.size) with
    | .ok report => report
    | .error reason => "refuse " ++ reason

end SafeVote.Format2.ObserverHistory

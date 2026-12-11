import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.ObserverSignature

/-! # Authenticate an observer's copy of a voting history

The voter supplies a trusted observer code independently of the SVJ1 file.
The observer signs the exact SVA1 length and digest as well as the checkpoint.
Collection time is an assertion by the observer, never a freshness check. -/

namespace SafeVote.Format2.ObserverHistory
open Profile
open Lean (Json toJson)

private def maxAttestation := 8192
def maxBytes := 32 + 8 + maxAttestation + DefinitionWire.maxBytes

private def validName (s : String) (limit : Nat) (extra : String) : Bool :=
  s.utf8ByteSize > 0 && s.utf8ByteSize ≤ limit && s.front.isAlphanum &&
  s.all (fun c : Char => c.isAlphanum || extra.contains c)

/-- The exact UTC format of the handoff tool, including Gregorian leap days. -/
private def validTime (s : String) : Bool := Id.run do
  unless s.utf8ByteSize == 20 && s.endsWith "Z" do return false
  let [date, time] := (s.dropEnd 1).toString.splitOn "T" | return false
  let [y, m, d] := date.splitOn "-" | return false
  let [hh, mm, ss] := time.splitOn ":" | return false
  unless y.length == 4 && [m,d,hh,mm,ss].all (·.length == 2) do return false
  let some year := y.toNat? | return false
  let some month := m.toNat? | return false
  let some day := d.toNat? | return false
  let some hour := hh.toNat? | return false
  let some minute := mm.toNat? | return false
  let some second := ss.toNat? | return false
  let leap := year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
  let last := match month with
    | 2 => if leap then 29 else 28
    | 4 | 6 | 9 | 11 => 30
    | _ => 31
  return year > 0 && month > 0 && month ≤ 12 && day > 0 && day ≤ last &&
    hour < 24 && minute < 60 && second < 60

structure Metadata where
  collected : String
  identity : String
  source : String
  armor : String

/-- No permitted string contains a comma or quotation mark. Extract just
    the four variable strings from this flat record. Only LF in the OpenSSH
    armor needs escaping. The complete canonical reconstruction below checks
    every byte, including field names, order, escaping and the final LF. -/
private def metadata (raw : Bytes) : Option Metadata := do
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
  guard (validTime collected && validName identity 255 "@._+-" && validName source 64 "._-")
  return ⟨collected, identity, source, armor.replace "\\n" "\n"⟩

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

private def encode (fields : List (String × Json)) : Bytes :=
  ((Json.mkObj fields).compress ++ "\n").toUTF8

/-- The same sorted ASCII fields serve both encodings. Hash the actual
    history only once. The signature belongs only to the outer envelope. -/
def canonical (pin code : Digest) (req : Input) (head : Log.Checkpoint) : Bytes × Bytes :=
  let hex := fun b => toJson (Hash.Sha256.Hex.encode b)
  let fields := [("bytes", toJson req.history.size), ("collectedAt", toJson req.observer.collected),
    ("definition", hex pin.val), ("election", hex code.val),
    ("format", toJson "safevote-observer-history-v1"), ("identity", toJson req.observer.identity),
    ("mode", toJson "test"), ("root", hex head.root), ("sha256", hex (sha req.history)),
    ("size", toJson head.size), ("source", toJson req.observer.source)]
  (encode fields, encode (("signature", toJson req.observer.armor) :: fields))

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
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
  obtain ⟨_, test, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨req, parsed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨x, decoded, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨v, verified, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, exactBytes, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨key, signed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, trusted, returned⟩ := Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Checked.require_ok.mp test), (Checked.pure_ok.mp returned).symm,
    pin, code, req, x, pinned, election, parsed, decoded, v, verified,
    eq_of_beq (Checked.require_ok.mp exactBytes), key, signed,
    eq_of_beq (Checked.require_ok.mp trusted)⟩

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

end SafeVote.Format2.ObserverHistory

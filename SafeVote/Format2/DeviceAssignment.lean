import SafeVote.Format2.AuthenticatedDraft

/-! # Original device assignment for the synthetic poll

Authenticate a supplied SVA1 and the exact credential from the locked roll.
A current key alone is insufficient: a later change could even restore the
original key. This check establishes neither key possession nor freshness. -/

namespace SafeVote.Format2.DeviceAssignment
open Profile

def maxBytes := 16 + DefinitionWire.maxBytes + 32 + headerLimit + 2049

structure Input where
  evidence : Bytes
  handle : Digest
  credential : Bytes
  key : { b : Bytes // b.size = 2049 }

open PacketReader in
private def parse : Reader Input := do
  let evidence ← frame DefinitionWire.maxBytes
  let handle ← frame 32
  let credential ← frame headerLimit
  let key ← frame 2049
  let s ← get
  unless s.pos == s.input.size && !evidence.isEmpty && !credential.isEmpty do throw "invalid-wire"
  if h : handle.size = 32 then
    if k : key.size = 2049 then
      return ⟨evidence, ⟨handle,h⟩, credential, ⟨key,k⟩⟩
  throw "invalid-wire"

def read (input : Bytes) : Check Input := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  return (← parse.run {input, remaining := maxBytes}).1

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let req ← read input
  let x ← AdmissionWire.read req.evidence
  let v ← AdmissionReport.verify .test pin code x
  let a ← AuthenticatedDraft.authorize v req.handle req.credential
  require (v.changes.all fun c => c.handle != req.handle) "ballot.replacement"
  require (a.old.registration.pair.2 == req.credential &&
    req.credential == Credential.codec.encode ⟨.of "voter-hybrid",req.key⟩) "ballot.credential"
  return "{\"check\":\"assigned\"}"

/-- The exact supplied bytes are both the original credential for this
    handle on the authenticated roll and the canonical body for this device.
    No signed credential change anywhere in this view targets the handle. -/
theorem check_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {output : String}
    (ok : check mode definitionPin electionCode input = .ok output) :
    mode = 0 ∧ output = "{\"check\":\"assigned\"}" ∧ ∃ pin code req x,
      DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧ read input = .ok req ∧
      AdmissionWire.read req.evidence = .ok x ∧
      ∃ v : AdmissionReport.Checked .test pin code x,
        AdmissionReport.verify .test pin code x = .ok v ∧
        ∃ a : AuthenticatedDraft.Authorized v req.handle req.credential,
          AuthenticatedDraft.authorize v req.handle req.credential = .ok a ∧
          a.old.registration.pair ∈ x.roll ∧ a.old.registration.leaf.handle = req.handle ∧
          a.old.registration.pair.2 = req.credential ∧
          req.credential = Credential.codec.encode ⟨.of "voter-hybrid",req.key⟩ ∧
          ∀ c ∈ v.changes, c.handle ≠ req.handle := by
  unfold check at ok
  obtain ⟨_, test, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨req, parsed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨x, decoded, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨v, checked, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨a, authorized, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, kept, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, bound, returned⟩ := Checked.bind_ok.mp ok
  have both := Checked.require_ok.mp bound
  have unchanged := Checked.require_ok.mp kept
  simp only [Bool.and_eq_true, beq_iff_eq] at both
  simp only [List.all_eq_true, bne_iff_ne] at unchanged
  exact ⟨eq_of_beq (Checked.require_ok.mp test), (Checked.pure_ok.mp returned).symm,
    pin, code, req, x, pinned, election, parsed, decoded, v, checked, a, authorized,
    a.registered.2, a.named, both.1, both.2, unchanged⟩

end SafeVote.Format2.DeviceAssignment

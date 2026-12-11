import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.OpeningEvidenceSound

/-! # Witnessed pre-close opening evidence

SVO1 carries a body count, a framed SVA1 snapshot and one frame per supported
statement in log order. The snapshot supplies the only log, ceremony and roster.
A readiness quorum reports checked statements, without authorizing opening. -/
namespace SafeVote.Format2.OpeningReport
open Profile PacketReader
open Lean (Json toJson)

private def parse : Reader (Bytes × List Bytes) := do
  unless (← number) == 0x53564f31 do throw "invalid-wire"
  let n ← count 128
  let history ← frame DefinitionWire.maxBytes
  let bodies ← many n (frame headerLimit)
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (history,bodies)

def read (input : Bytes) : Check (AdmissionWire.Input × List Bytes) := do
  require (input.size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  let ((history,bodies),_) ← parse.run {input, remaining := DefinitionWire.maxBytes}
  return (← AdmissionWire.read history, bodies)

structure Checked (mode : Definition.Mode) (pin code : Digest) (x : AdmissionWire.Input)
    (bodies : List Bytes) where
  audit : AdmissionReport.Checked mode pin code x
  evidence : OpeningEvidence.Checked audit.timeline.start.checked.election.authorities
    code audit.timeline.ceremony.keys x.rules.entries bodies

def verify (mode : Definition.Mode) (pin code : Digest) (x : AdmissionWire.Input)
    (bodies : List Bytes) : Check (Checked mode pin code x bodies) := do
  let audit ← AdmissionReport.verify mode pin code x
  let evidence ← OpeningEvidence.verify audit.timeline.start.checked.election.authorities
    code audit.timeline.ceremony.keys x.rules.entries bodies
  return ⟨audit,evidence⟩

variable {mode : Definition.Mode} {pin code : Digest} {x : AdmissionWire.Input} {bodies : List Bytes}

/-- The authenticated checkpoint covers the same bytes scanned for opening
    statements. The election code commits to the share keys used in the scan. -/
theorem Checked.witnessed (r : Checked mode pin code x bodies) :
    let t := r.audit.timeline
    let entries := x.rules.entries
    let a := t.start.checked.election.authorities
    t.start.pin = pin ∧
    ElectionContext.election pin (ContestProof.digest x.rules.head)
      t.ceremony.digest t.ceremony.keys = code ∧
    a.trust.verify x.rules.note = .ok t.checkpoint ∧
    entries.length = t.checkpoint.checkpoint.size ∧ Log.mth entries = t.checkpoint.checkpoint.root ∧
    (OpeningEvidence.reports entries).length = bodies.length ∧
    ∀ p ∈ (OpeningEvidence.reports entries).zip bodies,
      OpeningEvidence.Bound a code t.ceremony.keys entries p := by
  have h := DefinitionTimeline.verifyRows_pins r.audit.replayed
  refine ⟨h.pin, ?_, h.signed, ?_, ?_, r.evidence.trace.coverage.1, r.evidence.authenticated⟩
  · have derived := h.code
    rw [h.pin] at derived
    exact derived
  · rw [← h.entries, List.length_map]
    exact h.length
  · rw [← h.entries]
    exact h.root

-- The signed prefix can be shorter than the report's own position.
def sizeAt (entries : List Bytes) (position : Nat) : Check Nat := do
  let some raw := entries[position]? | throw "row.missing"
  let e ← LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ raw
  let [.uint n] := e.publicFields | throw "row.public"
  return n.toNat

theorem Checked.signed_size (r : Checked mode pin code x bodies) {position : Nat}
    (present : position ∈ r.evidence.zeros) :
    ∃ body ∈ bodies, ∃ report : ZeroReport.Located r.audit.timeline.start.checked.election.authorities
        1 code x.rules.entries position body,
      sizeAt x.rules.entries position = .ok report.checked.body.size.toNat ∧
      report.checked.body.size.toNat ≤ position ∧ position < x.rules.entries.length ∧
      report.checked.body.root.val = Log.mth (x.rules.entries.take report.checked.body.size.toNat) ∧
      ∀ raw ∈ x.rules.entries.take report.checked.body.size.toNat, ∃ entry,
        LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry ∧
        entry.rowType.val ≠ "ballot-header" := by
  obtain ⟨body, supplied, report, projection, bounds⟩ := r.evidence.zero_at present
  refine ⟨body, supplied, report, ?_, bounds.1, bounds.2, ?_⟩
  · simp [sizeAt, report.found, report.decoded, projection, bind, Except.bind]
    rfl
  · rw [report.boundary.1]
    exact ⟨report.checked.rooted, report.checked.clear⟩

def report (r : Checked mode pin code x bodies) : Check String := do
  let checkpoint := r.audit.timeline.checkpoint.checkpoint
  let readiness := r.evidence.ready
  let zeros ← r.evidence.zeros.mapM fun position => do
    let size ← sizeAt x.rules.entries position
    return Json.mkObj [("position",toJson position), ("size",toJson size)]
  return (Json.mkObj [("root",toJson (Hash.Sha256.Hex.encode checkpoint.root)),
    ("size",toJson checkpoint.size), ("guardians",toJson (readiness.indices.map UInt64.toNat)),
    ("threshold",toJson r.audit.timeline.start.checked.election.authorities.threshold.toNat),
    ("quorum",toJson readiness.quorum), ("zeroReports",toJson zeros)]).compress

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let (x,bodies) ← read input
  report (← verify (if mode == 0 then .test else .live) pin code x bodies)

@[export safevote_lean_opening_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  DefinitionReport.respond check mode input

/-- Evidence required by the stopped test rehearsal. Operational permission
    and whether this head is still current have to be established externally. -/
structure Complete (r : Checked .test pin code x bodies) : Prop where
  quorum : r.evidence.ready.quorum = true
  present : x.rules.entries.length - 1 ∈ r.evidence.zeros
  covered : sizeAt x.rules.entries (x.rules.entries.length - 1) = .ok (x.rules.entries.length - 1)

def complete (r : Checked .test pin code x bodies) : Check (PLift (Complete r)) :=
  let last := x.rules.entries.length - 1
  if q : r.evidence.ready.quorum = true then
    if p : last ∈ r.evidence.zeros then
      match hs : sizeAt x.rules.entries last with
      | .error reason => .error reason
      | .ok size =>
        if c : size = last then .ok ⟨⟨q,p,hs.trans (congrArg Except.ok c)⟩⟩
        else .error "incomplete-zero-coverage"
    else .error "incomplete-zero-coverage"
  else .error "insufficient-readiness"

/-- The final signed zero report covers every preceding entry and binds its
    exact root. In particular an older signed prefix cannot satisfy this gate. -/
theorem Complete.final_zero {r : Checked .test pin code x bodies} (h : Complete r) :
    let last := x.rules.entries.length - 1
    ∃ body ∈ bodies, ∃ z : ZeroReport.Located r.audit.timeline.start.checked.election.authorities
        1 code x.rules.entries last body,
      last + 1 = x.rules.entries.length ∧ z.checked.body.size.toNat = last ∧
      z.checked.body.root.val = Log.mth (x.rules.entries.take last) ∧
      ∀ raw ∈ x.rules.entries.take last, ∃ e,
        LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok e ∧ e.rowType.val ≠ "ballot-header" := by
  obtain ⟨body, supplied, z, size, _, inside, root, clear⟩ := r.signed_size h.present
  have eq := Except.ok.inj (size.symm.trans h.covered)
  refine ⟨body, supplied, z, by omega, eq, ?_, ?_⟩
  · simpa only [eq] using root
  · simpa only [eq] using clear

def startHead (r : Checked .test pin code x bodies) : String :=
  let checkpoint := r.audit.timeline.checkpoint.checkpoint
  (Json.mkObj [("root", toJson (Hash.Sha256.Hex.encode checkpoint.root)),
    ("size", toJson checkpoint.size)]).compress

def checkStart (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let (x,bodies) ← read input
  let r ← verify .test pin code x bodies
  let _ ← complete r
  return startHead r

theorem checkStart_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {out : String}
    (ok : checkStart mode definitionPin electionCode input = .ok out) :
    mode = 0 ∧ ∃ pin code x bodies,
      DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧ read input = .ok (x,bodies) ∧
      ∃ r : Checked .test pin code x bodies, verify .test pin code x bodies = .ok r ∧
        Complete r ∧ out = startHead r := by
  unfold checkStart at ok
  obtain ⟨_, test, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨x,bodies⟩, parsed, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨r, checked, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨h, _, returned⟩ := Profile.Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Profile.Checked.require_ok.mp test), pin, code, x, bodies,
    pinned, election, parsed, r, checked, h.down, (Profile.Checked.pure_ok.mp returned).symm⟩

end SafeVote.Format2.OpeningReport

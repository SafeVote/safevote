import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.ScheduleSource

/-! # Signed decisions and both closes across definition changes

The voting and canvass quorums sign the actual prefix at their positions.
Choose the final eligible revision first, retaining even a winning ballot
with no surviving parts. Never fall back to an earlier revision per contest. -/
namespace SafeVote.Format2.AmendedCanvass
open Profile
open Lean (Json toJson)

structure Input where
  admission : AdmissionWire.Input
  bodies : List Bytes

def Input.lifecycle (x : Input) : Lifecycle.Input :=
  let a := x.admission
  ⟨⟨a.rows, a.rules.ceremony, a.rules.note, a.rules.lock, a.rules.head, a.roll, a.ballots⟩, x.bodies⟩

open PacketReader in
private def parse : Reader Input := do
  unless (← number) == 0x53564331 do throw "invalid-wire"
  let n ← count 256
  let x ← liftM (AdmissionWire.read (← frame DefinitionWire.maxBytes))
  let bodies ← many n (frame headerLimit)
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return ⟨x, bodies⟩

def read (input : Bytes) : Check Input := do
  require (input.size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  return (← parse.run {input, remaining := DefinitionWire.maxBytes}).1

variable {mode : Definition.Mode} {pin code : Digest} {x : Input}
abbrev Admitted (mode : Definition.Mode) (pin code : Digest) (x : Input) :=
  AdmissionReport.Checked mode pin code x.admission true

def handles (a : Admitted mode pin code x) :=
  a.index.roster.map fun r => r.leaf.handle.val

def asBallot (r : AmendedScan.Receipt) : Canvass.Ballot :=
  ⟨r.header.handle.val,r.tracker.val,r.position⟩

def eligible (a : Admitted mode pin code x) (s : Lifecycle.Schedule) : Canvass.Ballot → Bool :=
  Canvass.eligible (a.timeline.view.current.checked.election.policy.acceptance == .reviewed)
    s.decisions (fun h => a.final[h]?.bind (fun acct => acct.current.voidBefore))

def counted (a : Admitted mode pin code x) (s : Lifecycle.Schedule) :=
  Canvass.select (handles (x := x) a) (eligible (x := x) a s) s.ballots

structure Checked (mode : Definition.Mode) (pin code : Digest) (x : Input) where
  audit : Admitted mode pin code x
  valid : Authorities.validate audit.timeline.start.checked.election.authorities = .ok ()
  schedule : Lifecycle.Schedule
  scheduled : Lifecycle.schedule audit.timeline.start.checked.election.authorities valid
    x.admission.rules.locked code (handles (x := x) audit) x.lifecycle
    x.admission.rules.changes = .ok schedule
  aligned : audit.receipts.map asBallot = schedule.ballots
  certified : Lifecycle.Certified audit.timeline.start.checked.election.authorities code
    x.lifecycle schedule
  selected : List AmendedScan.Receipt
  exactOrder : selected.map asBallot = counted (x := x) audit schedule
  original : ∀ b ∈ selected, b ∈ audit.receipts

private def lookup (rs : List AmendedScan.Receipt) (b : Canvass.Ballot) :
    Check { r : AmendedScan.Receipt // r ∈ rs ∧ asBallot r = b } := do
  match found : rs.find? (fun r => decide (asBallot r = b)) with
  | none => throw "row.missing"
  | some r => return ⟨r,List.mem_of_find?_eq_some found,
      of_decide_eq_true (List.find?_some (p := fun r => decide (asBallot r = b)) found)⟩

private def select (rs : List AmendedScan.Receipt) (bs : List Canvass.Ballot) :
    Check { out : List AmendedScan.Receipt // out.map asBallot = bs ∧ ∀ r ∈ out, r ∈ rs } :=
  match bs with
  | [] => .ok ⟨[], rfl, by simp⟩
  | b :: more => do
    let r ← lookup rs b
    let rest ← select rs more
    return ⟨r.val :: rest.val, by rw [List.map_cons, r.property.2, rest.property.1], by
      intro q member
      rcases List.mem_cons.mp member with eq | later
      · exact eq ▸ r.property.1
      · exact rest.property.2 q later⟩

def verify (mode : Definition.Mode) (pin code : Digest) (x : Input) :
    Check (Checked mode pin code x) := do
  -- Amended closes need a preset attachment for each successor definition.
  require mode.presetBody.isNone "class.unsupported"
  let a ← AdmissionReport.verify mode pin code x.admission true
  let auth := a.timeline.start.checked.election.authorities
  match valid : Authorities.validate auth with
  | .error reason => throw reason
  | .ok _ =>
    match scheduled : Lifecycle.schedule auth valid x.admission.rules.locked code
        (handles (x := x) a) x.lifecycle x.admission.rules.changes with
    | .error reason => throw reason
    | .ok s =>
      if aligned : a.receipts.map asBallot = s.ballots then
        let certified ← Lifecycle.certify auth valid code x.lifecycle s
        let out ← select a.receipts (counted (x := x) a s)
        return ⟨a,valid,s,scheduled,aligned,certified,out.val,out.property.1,out.property.2⟩
      else throw "row.public"

theorem Checked.no_duplicates (v : Checked mode pin code x) :
    (v.selected.map (fun r => r.header.handle.val)).Nodup := by
  have eq : v.selected.map (fun r => r.header.handle.val) = (v.selected.map asBallot).map Canvass.Ballot.handle := by rw [List.map_map]; rfl
  rw [eq]
  rw [v.exactOrder]
  exact (Audit.AccountIndex.build_nodup v.audit.built).sublist (Canvass.ordered _ _ _)

theorem Checked.selected_iff (v : Checked mode pin code x) (b : Canvass.Ballot) :
    b ∈ v.selected.map asBallot ↔ b.handle ∈ handles (x := x) v.audit ∧
      Canvass.Last (fun a => a.handle == b.handle)
        (v.schedule.ballots.filter (eligible (x := x) v.audit v.schedule)) b := by
  rw [v.exactOrder]
  exact Canvass.counted_iff_last

def report (v : Checked mode pin code x) : String :=
  let cp := v.audit.timeline.checkpoint.checkpoint
  let c := v.certified
  let hex := Hash.Sha256.Hex.encode
  (Json.mkObj [("root",toJson (hex cp.root)), ("size",toJson cp.size),
    ("state",toJson v.audit.timeline.view.ids.length),
    ("votingRoot",toJson (hex c.voting.body.root.val)),
    ("canvassRoot",toJson (hex c.canvass.body.root.val)),
    ("votingUnknown",toJson c.votingUnknown), ("canvassUnknown",toJson c.canvassUnknown),
    ("selected",toJson (v.selected.map AdmissionReport.receipt))]).compress

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let x ← read input
  let v ← verify (if mode == 0 then .test else .live) pin code x
  return report v

/-- The definition timeline alone cannot authenticate a close. Classify
    edits only after verifying both signed prefixes and the complete schedule. -/
def reviewRules (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let x ← read input
  let v ← verify (if mode == 0 then .test else .live) pin code x
  let c := v.certified
  DefinitionReport.report code v.audit.timeline (some
    ⟨c.voting.body.size.toNat, c.canvass.body.size.toNat, c.votingUnknown, c.canvassUnknown⟩)

@[export safevote_lean_amended_canvass_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  DefinitionReport.respond check mode input

end SafeVote.Format2.AmendedCanvass

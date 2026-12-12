import SafeVote.Format2.AmendedSum
import SafeVote.Format2.TallyReport

/-! # A witnessed sum recount under the final definition

Anchor the suffix to the exact canvassed log. Every counted contest must
have one signed result, including a contest with no surviving parts. -/
namespace SafeVote.Format2.AmendedTally
open Profile Cbor
variable {mode : Definition.Mode} {pin code : Digest} {base : AmendedCanvass.Input}

def parameters (v : AmendedCanvass.Checked mode pin code base) : Tally.Parameters :=
  ⟨code, v.certified.canvass.body.root, v.audit.timeline.ceremony.keys,
    v.audit.timeline.start.checked.election.authorities.threshold.toNat⟩

structure Verified (v : AmendedCanvass.Checked mode pin code base)
    (state : Sig.Keccak.Shake256) (r : TallyLog.Row) where
  auth : Tally.Authenticated v.audit.timeline.start.checked.election.authorities code state r
  grouped : AmendedSum.Checked v auth.signed.body.contestId
    (auth.signed.body.groups.map CountRow.Group.group)
  combined : Tally.Groups (parameters v) grouped.contest.shape 0 auth.signed.body.groups grouped.outputs

inductive Rows (v : AmendedCanvass.Checked mode pin code base) :
    Sig.Keccak.Shake256 → List TallyLog.Row → List Tally.Result → Prop where
  | nil {state} : Rows v state [] []
  | cons {state r rs outs} (ok : Verified v state r)
      (tail : Rows v (TallyLog.advance state r) rs outs) :
      Rows v state (r::rs) (Tally.result ok.auth.signed.body ok.auth.unknown :: outs)

def row (v : AmendedCanvass.Checked mode pin code base) (state : Sig.Keccak.Shake256)
    (r : TallyLog.Row) : Check (Verified v state r) := do
  let auth ← Tally.authenticate _ v.valid code state r
  let b := auth.signed.body
  let grouped ← AmendedSum.verify v b.contestId (b.groups.map CountRow.Group.group)
  let opened ← Tally.groups (parameters v) grouped.contest.shape 0 b.groups grouped.outputs
  return ⟨auth,grouped,opened.down⟩

private def walk (v : AmendedCanvass.Checked mode pin code base) (state : Sig.Keccak.Shake256)
    (rows : List TallyLog.Row) : Check { results // Rows v state rows results } :=
  match rows with
  | [] => .ok ⟨[],.nil⟩
  | r :: rs => do
    let ok ← row v state r
    let rest ← walk v (TallyLog.advance state r) rs
    return ⟨Tally.result ok.auth.signed.body ok.auth.unknown :: rest.val,
      .cons ok rest.property⟩

structure Candidate (v : AmendedCanvass.Checked mode pin code base) (rs : List TallyLog.Row) where
  sumOnly : Definition.sumOnly v.audit.timeline.view.current.checked.election.contests = true
  results : List Tally.Result
  checked : Rows v (TallyLog.startWith v.schedule.canvass) rs results
  covered : TallyLog.Coverage (Tally.declared v.audit.timeline.view.current.checked)
    (results.map Tally.Result.contest)

def candidate (v : AmendedCanvass.Checked mode pin code base) (rs : List TallyLog.Row) :
    Check (Candidate v rs) := do
  let d := v.audit.timeline.view.current.checked
  let supported ← Definition.requireSumOnly d.election.contests
  require (rs.length == d.election.contests.length) "tally.rows"
  let outputs ← walk v (TallyLog.startWith v.schedule.canvass) rs
  let complete ← TallyLog.coverage (Tally.declared d) (outputs.val.map Tally.Result.contest)
  return ⟨supported.down,outputs.val,outputs.property,complete.down⟩

structure Checked (v : AmendedCanvass.Checked mode pin code base) (x : TallyLog.Input) where
  anchored : TallyLog.AnchoredWith v.audit.timeline.start.checked.election.authorities.trust
    base.lifecycle x
  results : List Tally.Result
  checked : Rows v (TallyLog.startWith v.schedule.canvass) x.rows results
  covered : TallyLog.Coverage (Tally.declared v.audit.timeline.view.current.checked)
    (results.map Tally.Result.contest)

def verify (v : AmendedCanvass.Checked mode pin code base) (x : TallyLog.Input) :
    Check (Checked v x) := do
  let anchored ← TallyLog.anchorWith v.audit.timeline.start.checked.election.authorities.trust
    base.lifecycle x
  let c ← candidate v x.rows
  return ⟨anchored,c.results,c.checked,c.covered⟩

theorem Checked.extends_prefix {v : AmendedCanvass.Checked mode pin code base} {suffix : TallyLog.Input}
    (a : Checked v suffix) :
    a.anchored.log.checkpoint.size = v.audit.timeline.checkpoint.checkpoint.size + suffix.rows.length ∧
      Log.mth ((suffix.entries base.lifecycle).take v.audit.timeline.checkpoint.checkpoint.size) =
        v.audit.timeline.checkpoint.checkpoint.root ∧
      (suffix.entries base.lifecycle)[v.schedule.canvass.position]? =
        some (LogEntry.codec.encode v.schedule.canvass.entry) := by
  have pins := DefinitionTimeline.verifyRows_pins v.audit.replayed
  exact a.anchored.extends_prefix v.certified.positioned pins.length pins.root

theorem Checked.once {v : AmendedCanvass.Checked mode pin code base} {suffix : TallyLog.Input}
    (a : Checked v suffix) (id : Token) :
    (a.results.map Tally.Result.contest).count id =
      if id ∈ Tally.declared v.audit.timeline.view.current.checked then 1 else 0 :=
  a.covered.once id

open PacketReader in
private def parse : Reader (AmendedCanvass.Input × TallyLog.Input) := do
  unless (← number) == 0x53565831 do throw "invalid-wire"
  let n ← count 256
  let base ← liftM (AmendedCanvass.read (← frame DefinitionWire.maxBytes))
  let note ← frame Log.maxNoteBytes
  let rows ← many n (do return TallyLog.Row.mk (← frame Log.maxEntryBytes) (← frame DefinitionWire.maxBytes))
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (base,⟨note,rows⟩)

structure View (mode : Definition.Mode) (pin code : Digest) where
  base : AmendedCanvass.Input
  suffix : TallyLog.Input
  closed : AmendedCanvass.Checked mode pin code base
  tally : Checked closed suffix

def read (mode : Definition.Mode) (pin code : Digest) (input : Bytes) :
    Check (View mode pin code) := do
  require (input.size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  let (base,suffix) := (← parse.run {input, remaining := DefinitionWire.maxBytes}).1
  let v ← AmendedCanvass.verify mode pin code base
  let t ← verify v suffix
  return ⟨base,suffix,v,t⟩

def report {mode pin code} (view : View mode pin code) : String :=
  let v := view.closed
  let t := view.tally
  TallyReport.report t.anchored.log.checkpoint v.certified.canvass.body.root
    v.selected.length v.certified.votingUnknown v.certified.canvassUnknown t.results

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let view ← read (if mode == 0 then .test else .live) pin code input
  return report view

@[export safevote_lean_amended_tally_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  DefinitionReport.respond check mode input

end SafeVote.Format2.AmendedTally

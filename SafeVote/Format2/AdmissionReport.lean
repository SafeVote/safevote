import SafeVote.Format2.AmendedScan
import SafeVote.Format2.DefinitionReport
import Lean.Data.Json

/-! # All-handle admission report for witnessed pre-close election histories

An accepted report authenticates the complete public roll and every
admission. Reported contest references reflect only definition effects.
A later canvass must separately select ballots and authenticate closes. -/
namespace SafeVote.Format2.AdmissionReport
open Profile DefinitionTimeline AmendedScan
open Lean (Json toJson)

private def config {mode : Definition.Mode} (r : Result mode) (x : AdmissionWire.Input)
    (code : Digest) (seed : Definition.Style) : LockedLog.Config :=
  r.start.checked.config ⟨ContestProof.digest x.rules.head, r.ceremony.digest, r.ceremony.keys,
    r.ceremony.entries, code⟩ seed

structure Checked (mode : Definition.Mode) (pin code : Digest) (x : AdmissionWire.Input) (closed : Bool := false) where
  timeline : Result mode
  replayed : verifyRows mode pin code x.rules x.rows closed = .ok timeline
  roster : Roll.Audited timeline.start.checked.election.units (ContestProof.digest x.rules.head)
    x.rules.head (x.roll.map Prod.fst)
  seed : Definition.Style
  index : Audit.AccountIndex (config timeline x code seed) timeline.start.checked.election.styles x.roll
  built : Audit.AccountIndex.build (config timeline x code seed) timeline.start.checked.election.styles x.roll = .ok index
  changes : List Roll.Change
  signed : RollAmendment.Authenticated 1 code timeline.start.checked.election.authorities.rowKeys
    timeline.projected changes
  final : Audit.Accounts (config timeline x code seed) timeline.start.checked.election.styles
  receipts : List AmendedScan.Receipt
  trace : Trace timeline index.table 0 [] x.rules.entries x.ballots changes final receipts

/-- The account table at the locked roll, indexed by the original
    configuration even after additional signed rows. -/
abbrev Checked.Table {mode pin code x closed}
    (v : Checked mode pin code x closed) :=
  Audit.Accounts (config v.timeline x code v.seed) v.timeline.start.checked.election.styles

def verify (mode : Definition.Mode) (pin code : Digest) (x : AdmissionWire.Input) (closed : Bool := false) :
    Check (Checked mode pin code x closed) := do
  require (x.roll.length ≤ 64 && x.rules.entries.length ≤ 256 && x.ballots.length ≤ 256)
    "limits.exceeded"
  match replayed : verifyRows mode pin code x.rules x.rows closed with
  | .error e => throw e
  | .ok r =>
    let locked := r.start.checked.election
    let roster ← Roll.audit locked.units (ContestProof.digest x.rules.head) x.rules.head
      (x.roll.map Prod.fst)
    let seed :: _ := locked.styles | throw "definition.invalid"
    let c := config r x code seed
    require (RollPrefix.rolesOK (c.context x.rules.entries.length 1) c.trust c.rowKeys)
      "definition.invalid"
    match built : Audit.AccountIndex.build c locked.styles x.roll with
    | .error e => throw e
    | .ok idx =>
      let changes ← RollAmendment.verifyAll 1 code locked.authorities.rowKeys r.projected
      let out ← AmendedScan.scan r idx.table x.rules.entries x.ballots changes.val
      return ⟨r,replayed,roster,seed,idx,built,changes.val,changes.property,
        out.val.1,out.val.2,out.property⟩

theorem Checked.index_root {mode pin code x closed} (v : Checked mode pin code x closed) :
    Log.mth (v.index.roster.map (fun r => r.pair.1)) = v.roster.head.root.val := by
  have ordered := congrArg (List.map Prod.fst) v.index.ordered
  rw [List.map_map] at ordered
  exact (congrArg Log.mth ordered).trans v.roster.root

def receipt (b : AmendedScan.Receipt) : Json :=
  Json.mkObj [("position",toJson b.position), ("tracker",toJson (Hash.Sha256.Hex.encode b.tracker.val)),
    ("state",toJson b.header.state.toNat), ("revision",toJson b.header.revision.toNat),
    ("parts",toJson (b.retained.map fun p => p.1.val))]

def report {mode pin code x closed} (v : Checked mode pin code x closed) : String :=
  let checkpoint := v.timeline.checkpoint.checkpoint
  (Json.mkObj [("root",toJson (Hash.Sha256.Hex.encode checkpoint.root)),
    ("size",toJson checkpoint.size), ("state",toJson v.timeline.view.ids.length),
    ("registrations",toJson v.index.roster.length), ("replacements",toJson v.changes.length),
    ("ballots",toJson (v.receipts.map receipt))]).compress

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let x ← AdmissionWire.read input
  let v ← verify (if mode == 0 then .test else .live) pin code x
  return report v

@[export safevote_lean_admissions_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  DefinitionReport.respond check mode input

end SafeVote.Format2.AdmissionReport

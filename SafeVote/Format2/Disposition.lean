import SafeVote.Format2.TallyReport
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.SumCollect
import SafeVote.Format2.AmendedTally
import SafeVote.Format2.ScheduleReview

/-! # Public ballot disposition in a fully verified synthetic SVT1

Selection is ballot-wide in this unamended profile. For each contest the
tally uses exactly those selected ballots whose registered style includes
it. A counted ballot may contain an abstention. No choices, credentials,
registration handles or voter identities are returned. -/
namespace SafeVote.Format2.Disposition
open Profile
open Lean (Json toJson)

structure Row where
  position : Nat
  tracker : Bytes
  revision : UInt64
  counted : Bool

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}

private def revision (rows : List RollPrefix.Row) (position : Nat) : Option UInt64 := do
  let row ← rows[position]?
  let entry ← (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ row.raw).toOption
  let [.bytes _,.bytes _,.uint _,.uint n] := entry.publicFields | none
  return n

private abbrev config (v : Lifecycle.Checked d code base) :=
  d.config (Audit.inputs base.snapshot code v.admitted.result) v.admitted.seed

/-- The bytes at this position identify the actual signed admission and
    the revision comes from its public header projection. -/
def Signed (v : Lifecycle.Checked d code base) (b : Canvass.Ballot) (n : UInt64) : Prop :=
  ∃ (entry : LogEntry) (item : LockedLog.Earlier) (h : BallotHeader)
    (old next : Audit.Account (config v) d.election.styles),
    (base.snapshot.rows.map RollPrefix.Row.raw)[b.position]? = some (LogEntry.codec.encode entry) ∧
    base.snapshot.ballots[Audit.headerIndex base.snapshot.rows b.position]? = some item ∧
    Audit.Ballot Audit.work entry item h old next ∧ h.revision = n ∧
    sha (BallotHeader.signingInput 1 code h) = b.tracker

private theorem admitted (v : Lifecycle.Checked d code base) {b : Canvass.Ballot}
    (mem : b ∈ v.record.ballots) :
    ∃ n, revision base.snapshot.rows b.position = some n ∧ Signed v b n := by
  obtain ⟨i,atBallot⟩ := List.mem_iff_getElem?.mp mem
  obtain ⟨row,entry,atRow,decoded,kind,_,tracker,index⟩ := v.ballot_at atBallot
  obtain ⟨hi,_⟩ := List.getElem?_eq_some_iff.mp atBallot
  rw [v.ballots_length] at hi
  have evidence : base.snapshot.ballots[Audit.headerIndex base.snapshot.rows b.position]? =
      some base.snapshot.ballots[i] := by rw [Audit.headerIndex,index,List.getElem?_eq_getElem hi]
  obtain ⟨h,old,next,_,_,accepted⟩ := v.admitted.scan.steps.atHeader atRow decoded kind evidence
  have bound := BallotHeader.bind_ok accepted.1
  refine ⟨h.revision, ?_,entry,_,h,old,next,?_,evidence,accepted,rfl,?_⟩
  · simp [revision,atRow,decoded,Except.toOption,bound.2.2.2.2.2.2.2,BallotHeader.publicFields]
  · rw [List.getElem?_map,atRow,Option.map_some,(LogEntry.decode_ok decoded).1]
  · rw [← v.admitted.pins.2.2]
    exact bound.2.2.2.2.2.2.1.symm.trans tracker

private def project (v : Lifecycle.Checked d code base) (selected : List Canvass.Ballot)
    (b : { b // b ∈ v.record.ballots }) : Row :=
  let n := (revision base.snapshot.rows b.val.position).get (by
    obtain ⟨_,h,_⟩ := admitted v b.property
    exact Option.isSome_iff_exists.mpr ⟨_,h⟩)
  ⟨b.val.position,b.val.tracker,n,selected.contains b.val⟩

def ballots (v : Lifecycle.Checked d code base) : List Row :=
  v.record.ballots.attach.map (project v v.counted)

/-- One result per admitted ballot, including previously replaced returns. -/
theorem coverage (v : Lifecycle.Checked d code base) :
    (ballots v).length = base.snapshot.ballots.length ∧
    (ballots v).map Row.position = v.record.ballots.map Canvass.Ballot.position ∧
    (ballots v).Pairwise (fun a b => a.position < b.position) := by
  have positions : (ballots v).map Row.position = v.record.ballots.map Canvass.Ballot.position := by
    rw [ballots,List.map_map]
    exact List.attach_map_val (l := v.record.ballots) (f := Canvass.Ballot.position)
  refine ⟨by simp [ballots,v.ballots_length],positions,?_⟩
  have ordered : ((ballots v).map Row.position).Pairwise (· < ·) := by
    rw [positions,List.pairwise_map]
    exact v.ballots_ordered
  exact List.pairwise_map.mp ordered

theorem source (v : Lifecycle.Checked d code base) {r : Row} (mem : r ∈ ballots v) :
    ∃ b ∈ v.record.ballots, r.position = b.position ∧ r.tracker = b.tracker ∧
      Signed v b r.revision ∧ (r.counted = true ↔ b ∈ v.counted) := by
  obtain ⟨b,_,rfl⟩ := List.mem_map.mp mem
  obtain ⟨n,read,ok⟩ := admitted v b.property
  refine ⟨b.val,b.property,rfl,rfl,?_,List.contains_iff_mem⟩
  have eq : (project v v.counted b).revision = n := Option.get_of_eq_some _ read
  rw [eq]
  exact ok

/-- For every authenticated tally row, the status bit and style membership
    together are equivalent to inclusion in the encrypted sum inputs. -/
theorem contributes {v : Lifecycle.Checked d code base} {x : TallyLog.Input}
    (t : Tally.Checked v x) {out : Tally.Result} (returned : out ∈ t.results)
    {r : Row} (mem : r ∈ ballots v) :
    ∃ b ∈ v.record.ballots, r.position = b.position ∧ r.tracker = b.tracker ∧
      ∃ inputs, SumInput.collect v out.contest = .ok inputs ∧
        (b ∈ inputs.map SumInput.Contribution.ballot ↔
          r.counted = true ∧ SumInput.participates v out.contest b = true) := by
  obtain ⟨b,listed,pos,tracker,_,selected⟩ := source v mem
  obtain ⟨_,_,_,ok,rfl⟩ := t.checked.authenticated returned
  refine ⟨b,listed,pos,tracker,ok.grouped.inputs,ok.grouped.derived,?_⟩
  rw [ok.grouped.ordered,List.mem_filter,selected]
  rfl

private def render (r : Row) : Json :=
  Json.mkObj [("position",toJson r.position),("tracker",toJson (Hash.Sha256.Hex.encode r.tracker)),
    ("revision",toJson r.revision.toNat),("counted",toJson r.counted)]

private def verified (mode : UInt32) (definitionPin electionCode input : Bytes)
    (renderView : ∀ {pin election}, TallyReport.View .test pin election → Check String) :
    Check String := do
  require (mode == 0) "invalid-arguments"
  let expected ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  renderView (← TallyReport.read .test expected code input)

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String :=
  verified mode definitionPin electionCode input fun view => do
    let closed := view.closed
    let fields := TallyReport.fields view.tally.anchored.log.checkpoint closed.canvass.body.root
      closed.counted.length closed.votingUnknown closed.canvassUnknown view.tally.results
    return (Json.mkObj (("ballots",toJson ((ballots closed).map render)) :: fields)).compress

/-- Both input formats use the same organizer display rules. In particular,
    a group must cover all selected ballots to present the single city total. -/
private def operationFields (contests : List Definition.Contest) (results : List Tally.Result)
    (counted : Nat) (prior : Close.Body) : Check String := do
  let [contest] := contests | throw "class.unsupported"
  require (contest.shape.id.val == "city" && contest.kind == "measure" &&
    contest.variation == "plurality" && contest.shape.votesAllowed == 1 &&
    contest.canonical.map (·.val) == ["yes", "no"] &&
    contest.labels.all (·.kind == "choice")) "class.unsupported"
  let [result] := results | throw "class.unsupported"
  require (result.contest == contest.shape.id) "class.unsupported"
  let totals ← match counted, result.groups with
    | 0, [] => pure [0, 0]
    | _ + 1, [(group, [yes, no])] => do
      let [cell] := group.cells | throw "class.unsupported"
      require (group.ballots == counted && cell.unitId.val == "ward" &&
        cell.category.val == "voter") "class.unsupported"
      pure [yes, no]
    | _, _ => throw "class.unsupported"
  return (Json.mkObj [("size",toJson prior.size.toNat),
    ("root",toJson (Hash.Sha256.Hex.encode prior.root.val)),
    ("counted",toJson counted), ("totals",toJson totals)]).compress

/-- Compare the signed prefix before either close with the organizer's reviewed head.
    An amended organizer record may change the closing time only. -/
def operation (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  if input.extract 0 4 == "SVX1".toUTF8 then
    let v ← AmendedTally.read .test pin code input
    ScheduleReview.singleExtension v.closed.audit
    return ← operationFields v.closed.audit.timeline.view.current.checked.election.contests
      v.tally.results v.closed.selected.length v.closed.certified.voting.body
  let v ← TallyReport.read .test pin code input
  operationFields v.definition.election.contests v.tally.results v.closed.counted.length v.closed.voting.body

@[export safevote_lean_disposition_v1]
def reply (mode : UInt32) (input : Bytes) : String := DefinitionReport.respond check mode input

end SafeVote.Format2.Disposition

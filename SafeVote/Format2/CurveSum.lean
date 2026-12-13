import SafeVote.Format2.CurveCeremony
import SafeVote.Format2.CurveParts
import SafeVote.Format2.CurveShares

/-! Single-group P-384 sum for an unamended election with one sum contest.
The caller supplies the authenticated selection, ceremony result and canvass
root. The signed count supplies the group, total and threshold openings. -/
namespace SafeVote.Format2.CurveSum
open Cbor Profile
open Sig.Ecdsa (Point)

structure Ballot where
  cell : SumGroups.Cell
  header : BallotHeader
  part : Bytes

abbrev Columns := List (Cipher Point)

/-- Read the exact part identified by this header, under the unamended ballot
binding. The signed definition determines the order of the mark columns. -/
def read (election : Definition.Election) (shape : ContestShape) (code : Digest)
    (key : Bytes) (ballot : Ballot) : Check Columns := do
  let h := ballot.header
  require (h.state == 0) "ballot.state"
  let some style := election.styles.find? (fun s => s.ballot.id == h.styleId) | throw "ballot.style"
  require (style.units.contains ballot.cell.unitId.val) "ballot.style"
  BallotPart.checkStyle style.ballot h
  let [(id,digest)] := h.parts.val | throw "ballot.part"
  require (id == shape.id) "ballot.part"
  CurveParts.verify shape ContestRandomness.profileBudget (BallotHeader.binding code h).digest
    key digest ballot.part
  let .ok (.array [_,.array columns,_,_,_]) := Cbor.decode ⟨16,BallotPart.maxBytes⟩ ballot.part
    | throw "ballot.shape"
  columns.mapM CurveParts.readColumn

/-- The identity ciphertext in each column is the neutral element for the
point-wise sum of the checked ballot ciphertexts. -/
def aggregate (width : Nat) (rows : List Columns) : Columns :=
  rows.foldl (List.zipWith P384.suite.times)
    (List.replicate width ⟨P384.suite.one,P384.suite.one⟩)

variable {pin : Digest} {definition : Bytes} {entry : LogEntry} {raw : Bytes}

structure Checked (d : Definition.CurveDraft pin definition) (ceremony : CurveCeremony.Result)
    (code root : Digest) (selected : List Ballot)
    (count : CountRow.Checked d.election.authorities 1 code entry raw) where
  contest : Definition.Contest
  declared : d.election.contests = [contest]
  supported : Definition.sumOnly d.election.contests = true
  sameContest : count.body.contestId = contest.shape.id
  group : CountRow.Group
  published : count.body.groups = [group]
  grouped : SumGroups.Checked d.election.units d.election.policy.minimumGroupSize
    (selected.map Ballot.cell) [group.group]
  rows : List Columns
  parts : selected.mapM (read d.election contest.shape code ceremony.joint) = .ok rows
  opened : CurveShares.Checked code root contest.shape 0 ceremony.shares
    d.election.authorities.threshold.toNat (aggregate contest.shape.columns rows) group

/-- Count-row signatures have been checked by the caller. The ballot list
contains every selected participant in this contest, with its signed header
and independently established roll cell. -/
def verify (d : Definition.CurveDraft pin definition) (ceremony : CurveCeremony.Result)
    (code root : Digest) (selected : List Ballot)
    (count : CountRow.Checked d.election.authorities 1 code entry raw) :
    Check (Checked d ceremony code root selected count) := do
  let supported ← Definition.requireSumOnly d.election.contests
  match h : d.election.contests with
  | [contest] =>
    if same : count.body.contestId = contest.shape.id then
      require (!selected.isEmpty) "tally.group"
      require (decide (selected.length ≤ d.election.policy.limits.roll)) "limits.exceeded"
      match g : count.body.groups with
      | [group] =>
        let grouped ← SumGroups.verify d.election.units d.election.policy.minimumGroupSize
          (selected.map Ballot.cell) [group.group]
        match parts : selected.mapM (read d.election contest.shape code ceremony.joint) with
        | .error reason => throw reason
        | .ok rows =>
          let opened ← CurveShares.verify code root contest.shape 0 ceremony.shares
            d.election.authorities.threshold.toNat (aggregate contest.shape.columns rows) group
          return ⟨contest,h,supported.down,same,group,g,grouped,rows,parts,opened⟩
      | _ => throw "tally.group"
    else throw "tally.rows"
  | _ => throw "class.unsupported"

/-- The ballot count signed for the group equals the length of the caller's
selection, including distinct voters in the same reporting cell. -/
theorem Checked.ballots {d : Definition.CurveDraft pin definition} {ceremony code root selected}
    {count : CountRow.Checked d.election.authorities 1 code entry raw}
    (ok : Checked d ceremony code root selected count) :
    ok.group.group.ballots = selected.length := by
  simpa using ok.grouped.total

end SafeVote.Format2.CurveSum

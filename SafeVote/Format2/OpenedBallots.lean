import SafeVote.Format2.OpenTally

/-! Public rows for §10.4 from the verified, post-shuffle openings.
A natural unit identifies a set of contests. A merged unit may include zero
padding for absent contests. Neither exposes an individual voter's source
ballot or position in the original log. -/
namespace SafeVote.Format2.OpenedBallots
open Cbor Profile

structure Selection where
  id : String
  title : String
  mark : Nat
  deriving DecidableEq, Repr

structure Contest where
  id : String
  title : String
  options : List Selection
  deriving DecidableEq, Repr

structure Ballot where
  auditId : Digest
  unit : Digest
  group : String
  merged : Bool
  contests : List Contest

structure Printable where
  auditId : Digest
  unit : Digest
  style : String
  contests : List Contest

private def contestMarks (c : Definition.Contest) (marks : List UInt64) : Check Contest := do
  require (marks.length == c.labels.length) "export.mismatch"
  let options := c.labels.zipWith (fun label mark => ⟨label.id.val, label.title, mark.toNat⟩) marks
  return ⟨c.shape.id.val, c.title, options⟩

private def unitBallots {a code root keys} (e : Definition.Election) :
    OpenTotals.UnitEvidence a code root keys → Check (List Ballot)
  | .unit (stage := stage) ids opened => do
    let contests ← ids.mapM fun id => do
      let some c := e.contests.find? (fun c => c.shape.id == id) | throw "export.mismatch"
      return c
    let some group := contests.head?.bind Definition.Contest.mixGroup? | throw "export.mismatch"
    require (contests.all (fun c => c.mixGroup? == some group)) "export.mismatch"
    let natural := MixUnits.digest code group ids false == stage.unit
    let merged := MixUnits.digest code group ids true == stage.unit
    require (natural != merged) "export.mismatch"
    let mut rows := #[]
    for chunk in opened.bodies do
      for row in chunk.ballots.val do
        require row.writeIns.val.isEmpty "class.unsupported"
        require (contests.length == row.marks.val.length) "export.mismatch"
        let marks ← (contests.zip row.marks.val).mapM (fun (c, ms) => contestMarks c ms.val)
        rows := rows.push ⟨row.auditId, stage.unit, group.val, merged, marks⟩
    return rows.toList

/-- The public audit ID, unit and marks come from the same checked opening.
    Only open contests have records. Units and their ballots retain signed
    report order. Option columns use the definition's canonical order. -/
def project {pin code x} (v : OpenTally.View pin code x) : Check (List Ballot) := do
  let election := v.closed.definition.election
  -- Both export layouts describe named options only, including for an empty poll.
  require (election.contests.all (fun c => c.writeIns.isNone)) "class.unsupported"
  let rows := (← v.tally.evidence.mapM (unitBallots election)).flatten
  let mut seen : Std.TreeSet Bytes := {}
  for row in rows do
    require (!seen.contains row.auditId.val) "export.mismatch"
    seen := seen.insert row.auditId.val
  return rows

private def displayContest (style : Definition.Style) (c : Contest) : Check Contest := do
  let some order := style.display.get? c.id | throw "export.mismatch"
  let options ← order.mapM fun id => do
    let some option := c.options.find? (fun item => item.id == id.val) | throw "export.mismatch"
    return option
  return { c with options }

/-- Print only a complete ballot whose unique signed style can be recovered
    from its public natural unit. Matching option order to marks is by ID. -/
def forPrint {pin code x} (v : OpenTally.View pin code x) : Check (List Printable) := do
  let election := v.closed.definition.election
  let some group := election.contests.head?.bind Definition.Contest.mixGroup?
    | throw "class.unsupported"
  require (election.contests.all (fun c => c.mixGroup? == some group)) "class.unsupported"
  let rows ← project v
  rows.mapM fun row => do
    require (!row.merged) "class.unsupported"
    let ids := row.contests.map Contest.id
    let [style] := election.styles.filter (fun s =>
      s.ballot.contests.map (fun c => c.id.val) == ids) | throw "class.unsupported"
    let contests ← style.order.mapM fun id => do
      let some c := row.contests.find? (fun item => item.id == id.val) | throw "export.mismatch"
      displayContest style c
    return ⟨row.auditId, row.unit, style.ballot.id.val, contests⟩

end SafeVote.Format2.OpenedBallots

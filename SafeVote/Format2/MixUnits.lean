import SafeVote.Format2.BallotHeader
import SafeVote.Log.Sound

/-! # Deriving an open tally's mix units (§10.2)

The caller supplies one mix group's contest IDs from the last definition and
one entry per counted ballot in log order. Each entry names the contests whose
parts count for that ballot. Its reference stays attached to those contests
when a short unit merges and other contests need identity padding. -/
namespace SafeVote.Format2.MixUnits
open Cbor Profile

structure Ballot (α : Type) where
  ref : α
  contests : List Token

structure Unit (α : Type) where
  id : Digest
  contests : List Token
  merged : Bool
  ballots : List (Ballot α)

/-- See the `mix-unit` domain in §3.6. The merged flag is a CBOR unsigned integer. -/
def digest (code : Digest) (group : Token) (contests : List Token) (merged : Bool) : Digest :=
  ⟨sha ("sv2/mix-unit".toUTF8.push 0 ++ Cbor.encode (.array [.bytes code.val, .text group.val,
    .array (contests.map fun c => .text c.val), .uint (if merged then 1 else 0)])), Log.sha_size _⟩

private abbrev Positions := Std.TreeMap Token Nat

private def positions (contests : List Token) : Check Positions := do
  let mut ranks : Positions := {}
  for id in contests do
    require (!ranks.contains id) "tally.unit"
    ranks := ranks.insert id ranks.size
  return ranks

private def canonical (ranks : Positions) (ids : List Token) : Check (List Token) := do
  let mut ordered : Std.TreeMap Nat Token := {}
  for id in ids do
    let some index := ranks.get? id | throw "tally.unit"
    require (!ordered.contains index) "tally.unit"
    ordered := ordered.insert index id
  return ordered.values

private structure NaturalUnit where
  contests : List Token
  ballots : Nat
  id : Digest

private def smaller (a b : NaturalUnit) : NaturalUnit :=
  if a.ballots < b.ballots || (a.ballots == b.ballots && a.id.val < b.id.val) then a else b

/-- A remaining unit already has at least the minimum. At most one needs
    to join the short units to reach it. -/
private def mergePlan (units : List NaturalUnit) (minimum : Nat) :
    List NaturalUnit × List NaturalUnit :=
  match units with
  | _ :: _ :: _ =>
    let (short, full) := units.partition fun u => u.ballots < minimum
    if short.isEmpty then (full, [])
    else if (short.map (·.ballots)).sum < minimum then
      match full with
      | [] => ([], short)
      | first :: tail =>
        let donor := tail.foldl smaller first
        (full.filter (fun u => u.contests != donor.contests), donor :: short)
    else (full, short)
  | _ => (units, [])

/-- Outputs list the unmerged units in contest-list order, then the merged
    unit if one exists. Every unit's ballots retain their source log order. -/
def derive (code : Digest) (group : Token) (orderedContests : List Token) (minimum : Nat)
    (counted : List (Ballot α)) : Check (List (Unit α)) := do
  let ranks ← positions orderedContests
  let mut eligible := #[]
  let mut counts : Std.TreeMap (List Token) Nat := {}
  for ballot in counted do
    unless ballot.contests.isEmpty do
      let ids ← canonical ranks ballot.contests
      eligible := eligible.push {ballot with contests := ids}
      counts := counts.insert ids (counts.getD ids 0 + 1)
  let natural := counts.toList.map fun (ids, size) =>
    NaturalUnit.mk ids size (digest code group ids false)
  let (unchanged, combined) := mergePlan natural minimum
  let mergedKeys := Std.TreeSet.ofList (combined.map (·.contests))
  let mut byContests : Std.TreeMap (List Token) (List (Ballot α)) := {}
  let mut mergedBallots := []
  for ballot in eligible do
    if mergedKeys.contains ballot.contests then
      mergedBallots := ballot :: mergedBallots
    else
      byContests := byContests.insert ballot.contests (ballot :: byContests.getD ballot.contests [])
  let units := unchanged.map fun u =>
    Unit.mk u.id u.contests false (byContests.getD u.contests []).reverse
  if combined.isEmpty then return units
  return units ++ [⟨digest code group orderedContests true, orderedContests, true,
    mergedBallots.reverse⟩]

end SafeVote.Format2.MixUnits

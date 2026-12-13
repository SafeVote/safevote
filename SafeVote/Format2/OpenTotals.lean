import SafeVote.Format2.OpenRanges
import SafeVote.Format2.OpenCountRow
import SafeVote.Format2.Lifecycle

/-! Unranked open counts (§10.2). Sum each column in the verified contest order,
    and add a slot's own mark to its decoded name. An undecodable slot retains
    its column's votes. The output uses unbounded natural numbers throughout. -/
namespace SafeVote.Format2.OpenTotals
open Cbor Profile

structure Totals where
  columns : List Nat
  writes : List (String × Nat)
  deriving DecidableEq, Repr

/-- A single occurrence of the contest in a unit's plaintext report, after
    the mix verifier has located the contest in that unit's distinct ID list. -/
structure Contribution where
  index : Nat
  width : Nat
  text : Option WriteInChunks.Layout
  chunks : Array BallotsRow.Body

private structure State where
  columns : List Nat
  names : Std.TreeMap String Nat

private def addBallot (s : State) (u : Contribution) (b : BallotsRow.Opened) :
    Check State := do
  let some ms := b.marks.val[u.index]? | throw "tally.totals"
  require (ms.val.length == u.width) "tally.totals"
  let marks := ms.val.toArray
  let mut names := s.names
  for (contest,slot,name) in b.writeIns.val do
    if contest.toNat == u.index then
      let some layout := u.text | throw "tally.totals"
      require (slot.toNat < layout.slots) "tally.totals"
      let some votes := marks[layout.options + slot.toNat]? | throw "tally.totals"
      if let some text := name then
        names := names.insert text.val (names.getD text.val 0 + votes.toNat)
  return ⟨s.columns.zipWith (fun total mark => total + mark.toNat) ms.val,names⟩

/-- A contest with no contributing units has its full vector of zeroes. -/
def recompute (width : Nat) (units : List Contribution) : Check Totals := do
  require (0 < width) "tally.totals"
  require (width ≤ CountRow.maxNodes) "limits.exceeded"
  let mut s : State := ⟨List.replicate width 0,{}⟩
  for u in units do
    require (u.width == width) "tally.totals"
    if let some l := u.text then
      require (l.options + l.slots == width) "tally.totals"
    for chunk in u.chunks do
      for ballot in chunk.ballots.val do
        s ← addBallot s u ballot
  -- State the wire order directly in terms of the signed UTF-8 octets.
  return ⟨s.columns,s.names.toList.mergeSort (fun a b => a.1.toUTF8 ≤ b.1.toUTF8)⟩

private def reported (b : CountPath.OpenBody) : Totals :=
  ⟨b.totals.val.map UInt64.toNat,b.writeIns.val.map fun (text,votes) => (text.val,votes.toNat)⟩

private def prints (b : CountPath.OpenBody) : List (Token × Bytes) :=
  b.prints.val.map fun (id,v) => (id,v.val)


/-- The election verifier provides contest IDs in the unit order derived from
    the closed selection. Each plaintext result uses the same election code,
    canvass root, authority keys and ceremony keys. -/
inductive UnitEvidence (a : Authorities.Block) (code root : Digest) (keys : ElectionContext.Keys) where
  | unit {stage layout openings ballots} (ids : List Token)
      (opened : OpenPlaintext.Verified a code root keys stage layout openings ballots)
  | ranges {stage layout openings reports} (ids : List Token)
      (opened : OpenRanges.Verified a code root keys stage layout openings reports)

/-- The plaintext fields consumed by recounts and exports from either verified reader. -/
structure OpenedUnit where
  unit : Digest
  ids : List Token
  layout : List OpenPlaintext.Contest
  bodies : Array BallotsRow.Body

def UnitEvidence.opened {a code root keys} : UnitEvidence a code root keys → OpenedUnit
  | .unit (stage := stage) (layout := layout) ids result =>
    ⟨stage.unit,ids,layout,result.bodies⟩
  | .ranges (stage := stage) (layout := layout) ids result =>
    ⟨stage.unit,ids,layout,result.bodies⟩

private def contribution {a code root keys} (target : Token)
    (evidence : UnitEvidence a code root keys) : Check (Digest × Option Contribution) := do
  let u := evidence.opened
  require (u.ids.length == u.layout.length) "tally.unit"
  let mut seen : Std.TreeSet String := {}
  let mut selected := none
  for ((id,c),i) in (u.ids.zip u.layout).zipIdx do
    require (!seen.contains id.val) "tally.unit"
    seen := seen.insert id.val
    if id.val == target.val then selected := some ⟨i,c.markColumns,c.text,u.bodies⟩
  return (u.unit,selected)

/-- Fold every occurrence of the contest across supplied units, once per
    distinct unit. Deriving the complete unit roster is the caller's job. -/
def count {a code root keys} (target : Token) (width : Nat)
    (units : List (UnitEvidence a code root keys)) : Check Totals := do
  let mut seen : Std.TreeSet Bytes := {}
  let mut contributions := []
  for u in units do
    let (unit,selected) ← contribution target u
    require (!seen.contains unit.val) "tally.unit"
    seen := seen.insert unit.val
    if let some selected := selected then contributions := selected :: contributions
  recompute width contributions.reverse

structure Recounted {a code root keys} (body : CountPath.OpenBody) (contest : Token)
    (width : Nat) (units : List (UnitEvidence a code root keys)) where
  totals : Totals
  counted : count contest width units = .ok totals
  id : body.contestId = contest
  unranked : body.certificate = none
  columns : body.totals.val.map UInt64.toNat = totals.columns
  names : (body.writeIns.val.map fun (text,votes) => (text.val,votes.toNat)) = totals.writes

/-- Numerical comparison for an unranked contest. Use this directly after a
    witnessed report reader has authenticated the count body and fingerprints. -/
def checkBody {a code root keys} (body : CountPath.OpenBody) (contest : Token) (width : Nat)
    (units : List (UnitEvidence a code root keys)) : Check (Recounted body contest width units) := do
  if id : body.contestId = contest then
    if cert : body.certificate = none then
      match computed : count contest width units with
      | .error why => throw why
      | .ok totals =>
        if equal : reported body = totals then
          return ⟨totals,computed,id,cert,congrArg Totals.columns equal,congrArg Totals.writes equal⟩
        throw "tally.totals"
    throw "tally.totals"
  throw "tally.rows"

structure Checked {a code root keys wire raw} (signed : OpenCountRow.Signed a code wire raw)
    (prior : Sig.Keccak.Shake256) (contest : Token) (width : Nat)
    (units : List (UnitEvidence a code root keys)) extends Recounted signed.body contest width units where
  unknown : List String
  fingerprints : Lifecycle.checkHashes (fun _ => prior.finish 48) (prints signed.body) = .ok unknown

/-- Check an already authenticated unranked count at its log position. Supply
    the fingerprint state immediately before this row, including all preceding
    named attachments. Unknown hash names are retained for the audit report. -/
def verifySigned {a code root keys wire raw} (signed : OpenCountRow.Signed a code wire raw)
    (prior : Sig.Keccak.Shake256) (contest : Token) (width : Nat)
    (units : List (UnitEvidence a code root keys)) : Check (Checked signed prior contest width units) := do
  match fp : Lifecycle.checkHashes (fun _ => prior.finish 48) (prints signed.body) with
  | .error why => throw why
  | .ok unknown => return ⟨← checkBody signed.body contest width units,unknown,fp⟩

/-- Standalone reader of the signed count. A witnessed reader can pass its
    signature evidence directly to verifySigned. -/
def verify (a : Authorities.Block) (code root : Digest) (keys : ElectionContext.Keys)
    (prior : Sig.Keccak.Shake256) (contest : Token) (width : Nat)
    (units : List (UnitEvidence a code root keys)) (wire raw : Bytes) :
    Check ((signed : OpenCountRow.Signed a code wire raw) × Checked signed prior contest width units) := do
  let signed ← OpenCountRow.authenticate a code wire raw
  return ⟨signed,← verifySigned signed prior contest width units⟩

end SafeVote.Format2.OpenTotals

import SafeVote.Format2.DefinitionTimeline
import SafeVote.Format2.DefinitionDiff
import Lean.Data.Json

/-! Public and voter projections of the same checked transition history. -/
namespace SafeVote.Format2.AmendmentReview
open Profile Cbor DefinitionTimeline
open Lean (Json toJson)

def version (n : UInt64) : Json :=
  if n.toNat < 2^53 then toJson n.toNat else toJson (toString n)

-- Rule rows have registered field types. For arbitrary definition edits preserve
-- the CBOR type as well: a text "1" may differ from the unsigned integer 1.
private def json (typed : Bool) : Nat → Value → Check Json
  | 0, _ => throw "limits.exceeded"
  | _ + 1, .uint n => pure (if typed then Json.mkObj [("uint", toJson (toString n))]
      else toJson (toString n))
  | _ + 1, .text s => pure (toJson s)
  | _ + 1, .bytes b => if typed then pure (Json.mkObj [("hex", toJson (Hash.Sha256.Hex.encode b))])
      else pure (toJson (Hash.Sha256.Hex.encode b))
  | k + 1, .array xs => return .arr (← xs.mapM (json typed k)).toArray

/-- Project the ordered rule list with the same decimal and hexadecimal
    encodings in both the definition review and the county report. -/
def ruleRows (rules : Value) : Check Json := json false 8 rules

-- Index each decoded tree once. Repeated path lookups then avoid linear
-- rescans of long option lists. CBOR has no null; it denotes a missing slot.
private inductive Indexed where
  | leaf (source : Value)
  | branch (source : Value) (children : Array Indexed)

private def index : Nat → Value → Check Indexed
  | 0, _ => throw "limits.exceeded"
  | k+1, v@(.array xs) => return .branch v (← xs.mapM (index k)).toArray
  | _+1, v => pure (.leaf v)

private def atPath (root : Indexed) (path : List Nat) : Option Value := do
  let mut node := root
  for i in path do
    let .branch _ xs := node | none
    node ← xs[i]?
  match node with
  | .branch v _ | .leaf v => return v

private def cell (tree : Indexed) (path : List Nat) : Check Json :=
  match atPath tree path with
  | some v => json true 18 v
  | none => pure .null

private def optionId (tree : Indexed) (contest slot : Nat) : Json :=
  match atPath tree [8, contest, 9, slot, 0] with
  | some (.text id) => toJson id
  | _ => .null

private def changes (trace : List Change) (votingClose : Option Nat) : Check Json := do
  let mut rows := #[]
  let mut n := 0
  for c in trace do
    let stage := match votingClose with
      | some close => if c.position < close then "pre-close" else "between-closes"
      | none => "pre-close"
    let paths := DefinitionDiff.changed c.before c.after
    n := n + paths.length
    require (n ≤ 8192) "limits.exceeded"
    let before ← index 18 c.before
    let after ← index 18 c.after
    let mut options := #[]
    let mut lastOption : Option (Nat × Nat) := none
    let mut values := #[]
    for path in paths do
      values := values.push (.arr #[← cell before path, ← cell after path])
      if let 8 :: contest :: 9 :: slot :: _ := path then
        if lastOption != some (contest, slot) then
          options := options.push (Json.arr #[toJson contest, toJson slot,
            optionId before contest slot, optionId after contest slot])
          lastOption := some (contest, slot)
    rows := rows.push (Json.mkObj [("position",toJson c.position),("state",toJson c.state),
      ("stateDigest",toJson (Hash.Sha256.Hex.encode c.digest.val)),("version",version c.version),
      ("definition",toJson (Hash.Sha256.Hex.encode c.definition.val)),("changed",toJson paths),
      ("options",Json.arr options), ("values",Json.arr values), ("effects",toJson (c.effects.map fun p => [p.1.val,p.2.val])),
      ("stage",toJson stage)])
  return .arr rows

/-- Mark each differing §4.13 position, including removed or appended contest
    rows. Per-amendment effects remain visible even if a later edit restores
    every locked rule. The amendment verifier has already checked each effect. -/
def fields {mode} (r : Result mode) (votingClose : Option Nat := none) : Check (List (String × Json)) := do
  let .arr locked ← ruleRows r.start.checked.election.rules | throw "encoding.shape"
  let .arr current ← ruleRows r.view.current.checked.election.rules | throw "encoding.shape"
  let mut diffs := #[]
  for i in [:max locked.size current.size] do
    if locked[i]? != current[i]? then
      diffs := diffs.push (.arr #[toJson i, (locked[i]?).getD .null, (current[i]?).getD .null])
  return [("rules", .arr current), ("ruleChanges", .arr diffs), ("lockedVersion", version r.start.number),
    ("amendments", ← changes r.view.changes votingClose)]

end SafeVote.Format2.AmendmentReview

import SafeVote.Format2.TallyWire
import SafeVote.Format2.Tally
import Lean.Data.Json

/-! # Public result for a bounded witnessed sum recount

Both the native executable and the host library call this verifier. Inputs
are public election evidence. The trusted pins are supplied out of band. -/
namespace SafeVote.Format2.TallyReport
open Lean (Json toJson)
open Profile

private def cell (c : SumGroups.Cell) : Json :=
  Json.mkObj [("unit", toJson c.unitId.val), ("category", toJson c.category.val)]

private def group (g : SumGroups.Group × List Nat) : Json :=
  Json.mkObj [("cells", toJson (g.1.cells.map cell)), ("ballots", toJson g.1.ballots),
    ("totals", toJson g.2)]

private def contest (c : Tally.Result) : Json :=
  Json.mkObj [("id", toJson c.contest.val), ("unknown", toJson c.unknown),
    ("groups", toJson (c.groups.map group))]

private def pin (bytes : Bytes) : Check Digest :=
  if h : bytes.size = 32 then .ok ⟨bytes,h⟩ else .error "invalid-arguments"

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let expected ← pin definitionPin
  let code ← pin electionCode
  let (raw,base,suffix) ← TallyWire.read input
  let d ← Definition.read ⟨256,1024,2048,4294967295,0,16384⟩
    (if mode == 0 then .test else .live) expected raw
  let closed ← Lifecycle.verify d code base
  let tally ← Tally.verify closed suffix
  let final := tally.anchored.log.checkpoint
  return (Json.mkObj [
    ("root", toJson (Hash.Sha256.Hex.encode final.root)), ("size", toJson final.size),
    ("canvassRoot", toJson (Hash.Sha256.Hex.encode closed.canvass.body.root.val)),
    ("counted", toJson closed.counted.length), ("votingUnknown", toJson closed.votingUnknown),
    ("canvassUnknown", toJson closed.canvassUnknown),
    ("contests", toJson (tally.results.map contest))]).compress

/-- The bridge prepends the two external pins to the public packet. -/
@[export safevote_lean_tally_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + TallyWire.maxBytes then "refuse limits.exceeded"
  else
    match check mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok result => result
    | .error reason => "refuse " ++ reason

end SafeVote.Format2.TallyReport

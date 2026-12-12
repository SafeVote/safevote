import SafeVote.Format2.DefinitionTimeline
import SafeVote.Format2.AmendmentReview
import SafeVote.Format2.DefinitionBallot
import Lean.Data.Json

/-! # Offline report of the versions and states in a witnessed prefix -/
namespace SafeVote.Format2.DefinitionReport
open Profile DefinitionTimeline
open Lean (Json toJson)

def digest (b : Bytes) : Check Digest :=
  if h : b.size = 32 then .ok ⟨b,h⟩ else .error "invalid-arguments"

private def hex (d : Digest) := Hash.Sha256.Hex.encode d.val

/-- Label only a report checked with an independently authenticated preset. -/
def presetFields : Definition.Mode → List (String × Json)
  | .testPreset t => [("preset", Json.mkObj [
      ("digest", toJson (hex t.pin)), ("name", toJson t.name.val),
      ("jurisdiction", toJson t.jurisdiction),
      ("openFields", toJson (t.openFields.map (·.val)))])]
  | _ => []

/-- Positions and fingerprint warnings from a verified canvass. -/
structure Closes where
  voting : Nat
  canvass : Nat
  votingUnknown : List String
  canvassUnknown : List String

def report {mode : Definition.Mode} (code : Digest) (r : Result mode)
    (closes : Option Closes := none) : Check String := do
  let current := r.view.current
  let final := r.checkpoint.checkpoint
  let boundaries := match closes with
    | none => []
    | some c => [("votingClose", toJson c.voting), ("canvassClose", toJson c.canvass),
      ("votingUnknown", toJson c.votingUnknown), ("canvassUnknown", toJson c.canvassUnknown)]
  let review ← AmendmentReview.fields r (closes.map Closes.voting)
  let text := (Json.mkObj (review ++ boundaries ++ presetFields mode ++ [
    ("version",AmendmentReview.version current.number),
    ("oldest",AmendmentReview.version r.oldest),
    ("state",toJson r.view.ids.length),
    ("stateDigest",toJson (hex (ElectionContext.state code r.view.ids))),
    ("definition",toJson (hex current.pin)), ("size",toJson final.size),
    ("root",toJson (Hash.Sha256.Hex.encode final.root))])).compress
  require (text.utf8ByteSize ≤ DefinitionWire.maxBytes) "limits.exceeded"
  return text

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← digest definitionPin
  let code ← digest electionCode
  let x ← DefinitionWire.read input
  let kind := if mode == 0 then Definition.Mode.test else Definition.Mode.live
  report code (← DefinitionTimeline.verify kind pin code x)


/-- The queried entry must end this witnessed prefix. Only the first
    revision of this handle is supported, with the original roll. -/
def ballot (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← digest definitionPin
  let code ← digest electionCode
  require (input.size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  require (input.size ≥ 16) "invalid-wire"
  let stop := 4 + HistoryWire.word input 0
  require (stop + 12 ≤ input.size) "invalid-wire"
  let index := HistoryWire.word input stop
  let depth := HistoryWire.word input (stop + 4)
  let count := HistoryWire.word input (stop + 8)
  require (depth ≤ 64 && count ≤ 256) "limits.exceeded"
  let (values, pos) ← HistoryWire.fields input (stop + 12) (3 + depth + count)
  require (pos == input.size) "invalid-wire"
  let leaf :: credential :: header :: rest := values | throw "invalid-wire"
  let (siblings, parts) := rest.splitAt depth
  let x ← DefinitionWire.read (input.extract 4 stop)
  let kind := if mode == 0 then Definition.Mode.test else Definition.Mode.live
  let r ← DefinitionTimeline.verify kind pin code x
  let some (position,entry) := r.view.headers.getLast? | throw "log.inclusion"
  require (position + 1 == x.entries.length) "log.inclusion"
  if fits : r.view.ids.length < 2^64 then
    let history : BallotContext.History :=
      ⟨pin,ContestProof.digest x.head,r.ceremony.digest,r.ceremony.keys,r.view.ids,fits⟩
    let current := r.view.current.checked.election
    let path : Roll.Path := ⟨x.head,leaf,index.toUInt64,siblings⟩
    let member ← Roll.checkPath current.units history.rollHeadDigest path
    for (i, row) in r.view.headers do
      let .bytes handle :: _ := row.publicFields | throw "row.public"
      require (i == position || handle != member.leaf.handle.val) "ballot.revision"
    let _ ← DefinitionBallot.verify current history member 1 ContestRandomness.profileBudget
      ⟨credential,entry,header,parts⟩
    let root := Hash.Sha256.Hex.encode r.checkpoint.checkpoint.root
    return s!"recorded {hex entry.id} {root} {position}"
  else throw "limits.exceeded"

/-- Pinned native requests carry the definition pin and election code in
    front of the packet. Each reader supplies its own packet limit. -/
def respondBounded (limit : Nat) (run : UInt32 → Bytes → Bytes → Bytes → Check String)
    (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + limit then "refuse limits.exceeded"
  else
    match run mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok result => result
    | .error reason => "refuse " ++ reason

def respond (run : UInt32 → Bytes → Bytes → Bytes → Check String)
    (mode : UInt32) (input : Bytes) : String :=
  respondBounded DefinitionWire.maxBytes run mode input

@[export safevote_lean_definition_v1]
def reply (mode : UInt32) (input : Bytes) : String := respond check mode input

@[export safevote_lean_amended_ballot_v1]
def ballotReply (mode : UInt32) (input : Bytes) : String := respond ballot mode input

end SafeVote.Format2.DefinitionReport

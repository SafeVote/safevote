import SafeVote.Format2.TallyWire
import SafeVote.Format2.Agreement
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

def limits : Definition.Caps := Definition.profileCaps

/-- Each view has one witnessed tally, derived from its own packet under
    the caller's mode and pins. No host-supplied intermediate verdicts. -/
structure View (mode : Definition.Mode) (expected code : Digest) where
  raw : Bytes
  base : Lifecycle.Input
  suffix : TallyLog.Input
  definition : Definition.Checked limits mode expected raw
  closed : Lifecycle.Checked definition code base
  tally : Tally.Checked closed suffix

def read (mode : Definition.Mode) (expected code : Digest) (input : Bytes) :
    Check (View mode expected code) := do
  let (raw,base,suffix) ← TallyWire.read input
  let d ← Definition.read limits mode expected raw
  let closed ← Lifecycle.verify d code base
  let tally ← Tally.verify closed suffix
  return ⟨raw,base,suffix,d,closed,tally⟩

def fields (final : Log.Checkpoint) (root : Digest) (counted : Nat)
    (votingUnknown canvassUnknown : List String) (results : List Tally.Result) : List (String × Json) :=
  [
    ("root", toJson (Hash.Sha256.Hex.encode final.root)), ("size", toJson final.size),
    ("canvassRoot", toJson (Hash.Sha256.Hex.encode root.val)),
    ("counted", toJson counted), ("votingUnknown", toJson votingUnknown),
    ("canvassUnknown", toJson canvassUnknown),
    ("contests", toJson (results.map contest))]

def report (final : Log.Checkpoint) (root : Digest) (counted : Nat)
    (votingUnknown canvassUnknown : List String) (results : List Tally.Result) : String :=
  (Json.mkObj (fields final root counted votingUnknown canvassUnknown results)).compress

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let expected ← pin definitionPin
  let code ← pin electionCode
  let view ← read (if mode == 0 then .test else .live) expected code input
  let closed := view.closed
  let tally := view.tally
  let final := tally.anchored.log.checkpoint
  return report final closed.canvass.body.root closed.counted.length closed.votingUnknown
    closed.canvassUnknown tally.results

/-- BE32 left length and exactly two nonempty packets. Check both bounds
    before copying either packet or running either verifier. -/
def pair (max : Nat) (input : Bytes) : Check (Bytes × Bytes) := do
  require (input.size ≤ 4 + 2 * max) "limits.exceeded"
  require (input.size ≥ 4) "invalid-wire"
  let length := HistoryWire.word input 0
  require (length > 0 && 4 + length < input.size) "invalid-wire"
  require (length ≤ max && input.size - (4 + length) ≤ max) "limits.exceeded"
  return (input.extract 4 (4 + length), input.extract (4 + length) input.size)

/-- Both public packets are verified independently. A comparison is
    meaningful only after every check succeeds under the same trust pins.
    Each input has its own SVT1 budget. -/
private def withVerifiedPair (compare : ∀ {m p c}, View m p c → View m p c → Check String)
    (mode : UInt32) (definitionPin electionCode input : Bytes) :
    Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let expected ← pin definitionPin
  let code ← pin electionCode
  let (a,b) ← pair TallyWire.maxBytes input
  let kind := if mode == 0 then Definition.Mode.test else Definition.Mode.live
  let left ← read kind expected code a
  let right ← read kind expected code b
  compare left right

def compareWith (render : ∀ {m p c}, View m p c → View m p c → String)
    (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String :=
  withVerifiedPair (fun left right => do
    let _ ← Agreement.verify left.tally right.tally
    return render left right) mode definitionPin electionCode input

variable {m : Definition.Mode} {definitionPin code : Digest}

/-- The complete version-one message authenticated by the selected close. -/
def closeStatement (canvass : Bool) (view : View m definitionPin code) : Bytes :=
  Close.signingInput 1 code (if canvass then view.closed.canvass.body else view.closed.voting.body)

/-- Compare one phase across two independently authenticated views. Signing
    the same close with a different valid quorum preserves this verdict. -/
def heldClose (canvass : Bool) (left right : View m definitionPin code) : Check String :=
  if left.raw = right.raw then
    if closeStatement canvass left = closeStatement canvass right then
      .ok (if canvass then "matched canvass" else "matched voting")
    else .error "close.conflict"
  else .error "log.definition-conflict"

theorem heldClose_ok_iff (canvass : Bool) (left right : View m definitionPin code) (result : String) :
    heldClose canvass left right = .ok result ↔
      left.raw = right.raw ∧ closeStatement canvass left = closeStatement canvass right ∧
      result = (if canvass then "matched canvass" else "matched voting") := by
  unfold heldClose
  split <;> (try split) <;> simp_all [eq_comm (a := result)]

theorem heldClose_error_iff (canvass : Bool) (left right : View m definitionPin code) (reason : String) :
    heldClose canvass left right = .error reason ↔
      (left.raw ≠ right.raw ∧ reason = "log.definition-conflict") ∨
      (left.raw = right.raw ∧ closeStatement canvass left ≠ closeStatement canvass right ∧
        reason = "close.conflict") := by
  unfold heldClose
  split <;> (try split) <;> simp_all [eq_comm (a := reason)]

def checkHeldClose (canvass : Bool) (mode : UInt32) (definitionPin electionCode input : Bytes) :
    Check String :=
  withVerifiedPair (heldClose canvass) mode definitionPin electionCode input

def agreement (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String :=
  compareWith (fun left _ =>
    let final := left.tally.anchored.log.checkpoint
    s!"agreed {Hash.Sha256.Hex.encode final.root} {final.size}") mode definitionPin electionCode input

/-- The bridge prepends the two external pins to the public packet. -/
@[export safevote_lean_tally_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + TallyWire.maxBytes then "refuse limits.exceeded"
  else
    match check mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok result => result
    | .error reason => "refuse " ++ reason

def respondPair (max : Nat) (run : UInt32 → Bytes → Bytes → Bytes → Check String)
    (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 68 + 2 * max then "refuse limits.exceeded"
  else
    match run mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok result => result
    | .error reason => "refuse " ++ reason

@[export safevote_lean_agreement_v1]
def compareReply (mode : UInt32) (input : Bytes) : String :=
  respondPair TallyWire.maxBytes agreement mode input

end SafeVote.Format2.TallyReport

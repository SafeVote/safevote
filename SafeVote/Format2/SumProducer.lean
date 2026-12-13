import SafeVote.Format2.AmendedTally
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.MixInput

/-! # Produce public integer tally statements from a verified close

The initial producer pools all occupied cells of a contest. A later grouping
policy can supply a different partition to SumInput.verify. Neither the host
nor the guardians supply a counted set, a group size or a claimed total.
The returned statements still need official signatures and a witnessed log.
-/
namespace SafeVote.Format2.SumProducer
open Profile Cbor SumGroups
open Lean (Json toJson)

abbrev Closed := TallyWire.Closed TallyReport.limits

variable {pin code : Digest} {caps : Definition.Caps}

/-- The producer supports the standard sum profile on a verified unamended close. -/
def read := TallyWire.readClosed TallyReport.limits

structure Prepared (e : TallyWire.Closed caps pin code) (id : Token) where
  groups : List Group
  checked : SumInput.Checked e.verified id groups

private def pooled (units : List Token) (inputs : List SumInput.Contribution) :=
  let order := ranks units
  let cells := (inputs.map SumInput.Contribution.cell).eraseDups.mergeSort
    (fun a b => decide (before order a b))
  if inputs.isEmpty then [] else [Group.mk cells inputs.length]

def prepare (e : TallyWire.Closed caps pin code) (id : Token) : Check (Prepared e id) := do
  let inputs ← SumInput.collect e.verified id
  let groups := pooled e.definition.election.units inputs
  let checked ← SumInput.verify e.verified id groups
  return ⟨groups,checked⟩

/-- Both input formats authenticate the original lock before deriving the
    contribution set. An amended canvass selects surviving signed parts. -/
inductive Source (pin code : Digest) where
  | ordinary {caps : Definition.Caps} (closed : TallyWire.Closed caps pin code)
  | amended {base : AmendedCanvass.Input} (closed : AmendedCanvass.Checked .test pin code base)

def isAmended (input : Bytes) := input.extract 0 4 == "SVC1".toUTF8

def Source.read (pin code : Digest) (input : Bytes) : Check (Source pin code) := do
  if isAmended input then
    return .amended (← AmendedCanvass.verify .test pin code (← AmendedCanvass.read input))
  return .ordinary (← SumProducer.read pin code input)

/-- The open count uses the same guardian sums for its cross-check. Its
    producer reads a closed SVT1 under the opt-in integer open profile. -/
def readOpen (pin code : Digest) (input : Bytes) :
    Check (TallyWire.Closed Definition.openPreviewCaps pin code) := do
  let closed ← TallyWire.readClosed Definition.openPreviewCaps pin code input
  require (!(MixInput.openContests closed.definition).isEmpty) "class.unsupported"
  return closed

def Source.readOpen (pin code : Digest) (input : Bytes) : Check (Source pin code) := do
  return .ordinary (← SumProducer.readOpen pin code input)

def Source.ids : Source pin code → List Token
  | .ordinary e => Tally.declared e.definition
  | .amended v => Tally.declared v.audit.timeline.view.current.checked

def Source.authorities : Source pin code → Authorities.Block
  | .ordinary e => e.definition.election.authorities
  | .amended v => v.audit.timeline.start.checked.election.authorities

def Source.parameters : Source pin code → Tally.Parameters
  | .ordinary e => Tally.parameters e.verified
  | .amended v => AmendedTally.parameters v

def Source.counted : Source pin code → Nat
  | .ordinary e => e.verified.counted.length
  | .amended v => v.selected.length

structure Columns where
  shape : ContestShape
  groups : List Group
  outputs : List (List Cipher)

/-- Retain the verified partition and products for the exact election and contest. -/
def Source.VerifiedColumns (s : Source pin code) (id : Token) (p : Columns) : Prop :=
  match s with
  | .ordinary e => ∃ checked : SumInput.Checked e.verified id p.groups,
      checked.contest.shape = p.shape ∧ checked.outputs = p.outputs
  | .amended v => ∃ checked : AmendedSum.Checked v id p.groups,
      checked.contest.shape = p.shape ∧ checked.outputs = p.outputs

def Source.prepare (s : Source pin code) (id : Token) :
    Check {p : Columns // s.VerifiedColumns id p} :=
  match s with
  | .ordinary e => do
    let p ← SumProducer.prepare e id
    return ⟨⟨p.checked.contest.shape,p.groups,p.checked.outputs⟩,p.checked,rfl,rfl⟩
  | .amended v => do
    let cs ← AmendedSum.collect v id v.selected (fun _ h => h)
    let groups := pooled (AmendedSum.election v).units cs.inputs
    let checked ← AmendedSum.verify v id groups
    return ⟨⟨checked.contest.shape,groups,checked.outputs⟩,checked,rfl,rfl⟩

private def pair (c : Cipher) : Json :=
  toJson [Hash.Sha256.Hex.encode (point c.a),Hash.Sha256.Hex.encode (point c.b)]

def Source.request (e : Source pin code) (id : Token) : Check Json := do
  let p ← e.prepare id
  let groups := (p.val.groups.zip p.val.outputs).map fun (g,cs) =>
    Json.mkObj [("ballots", toJson g.ballots), ("columns", toJson (cs.map pair))]
  return Json.mkObj [("id",toJson id.val),("groups",toJson groups)]

def Source.report (e : Source pin code) (name : String) (payload : Json) : String :=
  (Json.mkObj [("canvassRoot", toJson (Hash.Sha256.Hex.encode e.parameters.canvassRoot.val)),
    ("counted", toJson e.counted), (name,payload)]).compress

abbrev Responses := List (Token × List (List CountRow.Share))

private def share (s : CountRow.RawShare) : CountRow.Share :=
  (s.1,s.2.val.map fun (f,c,v) => (f.val,c.val,v.val))

/-- Exactly the share encoding used by the signed count row, in contest and
    group order. The outer frame contains no plaintext or ciphertext fields. -/
def responses (raw : Bytes) : Check Responses := do
  require (raw.size ≤ TallyWire.maxBytes && withinNodes raw CountRow.maxNodes 1 0) "limits.exceeded"
  let group := Codec.list CountRow.shareCodec 1 256
  let contest := Codec.record (.field .token (.field (.list group 0 64) .nil))
  match (Codec.list contest 0 256).decode ⟨16,TallyWire.maxBytes⟩ raw with
  | .error _ => throw "invalid-wire"
  | .ok rows => return rows.val.map fun (id,gs,()) =>
      (id,gs.val.map fun ss => ss.val.map share)

private def factorValue (f : CountRow.Factor) : Value :=
  .array [.bytes f.1,.array [.bytes f.2.1,.bytes f.2.2]]

private def shareValue (s : CountRow.Share) : Value :=
  .array [.uint s.1, .array (s.2.map factorValue)]

private def groupValue (g : Group) (totals : List Nat) (shares : List CountRow.Share) : Value :=
  .array [.array (g.cells.map fun c => .array [.text c.unitId.val,.text c.category.val]),
    .uint g.ballots.toUInt64, .array (totals.map fun n => .uint n.toUInt64),
    .array (shares.map shareValue)]

local instance : DecidableEq Group := by
  intro a b
  cases a; cases b
  simp only [Group.mk.injEq]
  infer_instance

/-- The very rows to be signed must represent the checked grouping, and
    every group must satisfy the same opening predicate as Tally.row. -/
structure Opened (params : Tally.Parameters) (shape : ContestShape) (i : Nat)
    (gs : List Group) (cols : List (List Cipher)) where
  rows : List CountRow.RawGroup
  partition : rows.map (fun r => r.view.group) = gs
  accepted : Tally.Groups params shape i (rows.map CountRow.RawGroup.view) cols

def openGroups (p : Tally.Parameters) (shape : ContestShape)
    (i : Nat) (gs : List Group) (cols : List (List Cipher)) (answers : List (List CountRow.Share)) :
    Check (Opened p shape i gs cols) :=
  match gs, cols, answers with
  | [], [], [] => .ok ⟨[],rfl,.nil⟩
  | g::more, cs::rest, ss::tail => do
    let r ← SumShares.recover p.code p.canvassRoot shape i p.keys p.threshold g.ballots cs ss
    let .ok row := CountRow.groupCodec.dec (groupValue g r.totals ss) | throw "encoding.shape"
    if exactRow : row.view.group = g ∧ row.view.totals = r.totals ∧ row.view.shares = ss then
      let next ← openGroups p shape (i+1) more rest tail
      have opened : Tally.Opened p shape i row.view cs := by
        unfold Tally.Opened
        rw [exactRow.1, exactRow.2.1, exactRow.2.2]
        exact r.checked
      return ⟨row::next.rows, by simp only [List.map_cons,exactRow.1,next.partition],
        .cons ⟨opened⟩ next.accepted⟩
    throw "encoding.shape"
  | _,_,_ => .error "tally.group"

def Source.finish (e : Source pin code) (id : Token) (p : {p : Columns // e.VerifiedColumns id p})
    (answers : List (List CountRow.Share)) : Check String := do
  let checked ← openGroups e.parameters p.val.shape 0
    p.val.groups p.val.outputs answers
  let raw := Cbor.encode (.array (CountRow.unsigned id checked.rows []))
  require (raw.size ≤ TallyWire.maxBytes) "limits.exceeded"
  let some encoded := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return encoded

def request (e : Closed pin code) := Source.request (.ordinary e)

def report (e : Closed pin code) := Source.report (.ordinary e)

def finish (e : Closed pin code) (id : Token) (p : Prepared e id) :=
  Source.finish (.ordinary e) id
    ⟨⟨p.checked.contest.shape,p.groups,p.checked.outputs⟩,p.checked,rfl,rfl⟩

end SafeVote.Format2.SumProducer

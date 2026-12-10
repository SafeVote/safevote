import SafeVote.Format2.TallyReport
import SafeVote.Format2.DefinitionReport

/-! # Produce public integer tally statements from a verified close

The initial producer pools all occupied cells of a contest. A later grouping
policy can supply a different partition to SumInput.verify. Neither the host
nor the guardians supply a counted set, a group size or a claimed total.
The returned statements still need official signatures and a witnessed log.
-/
namespace SafeVote.Format2.SumProducer
open Profile Cbor SumGroups
open Lean (Json toJson)

structure Closed (pin code : Digest) where
  raw : Bytes
  base : Lifecycle.Input
  definition : Definition.Checked TallyReport.limits .test pin raw
  verified : Lifecycle.Checked definition code base

variable {pin code : Digest}

/-- Use the existing SVT1 reader with an explicitly empty suffix. The
    repeated note must be byte-identical, so there is only one signed view. -/
def read (pin code : Digest) (input : Bytes) : Check (Closed pin code) := do
  let (raw, base, suffix) ← TallyWire.read input
  require (suffix.rows.isEmpty && suffix.note == base.snapshot.note) "tally.suffix"
  let d ← Definition.read TallyReport.limits .test pin raw
  let verified ← Lifecycle.verify d code base
  return ⟨raw,base,d,verified⟩

structure Prepared (e : Closed pin code) (id : Token) where
  groups : List Group
  checked : SumInput.Checked e.verified id groups

def prepare (e : Closed pin code) (id : Token) : Check (Prepared e id) := do
  let inputs ← SumInput.collect e.verified id
  let order := ranks e.definition.election.units
  let cells := (inputs.map SumInput.Contribution.cell).eraseDups.mergeSort
    (fun a b => decide (before order a b))
  let groups := if inputs.isEmpty then [] else [Group.mk cells inputs.length]
  let checked ← SumInput.verify e.verified id groups
  return ⟨groups,checked⟩

private def pair (c : Cipher) : Json :=
  toJson [Hash.Sha256.Hex.encode (point c.a),Hash.Sha256.Hex.encode (point c.b)]

def request (e : Closed pin code) (id : Token) : Check Json := do
  let p ← prepare e id
  let groups := (p.groups.zip p.checked.outputs).map fun (g,cs) =>
    Json.mkObj [("ballots", toJson g.ballots), ("columns", toJson (cs.map pair))]
  return Json.mkObj [("id",toJson id.val),("groups",toJson groups)]

def report (e : Closed pin code) (name : String) (payload : Json) : String :=
  (Json.mkObj [("canvassRoot", toJson (Hash.Sha256.Hex.encode e.verified.canvass.body.root.val)),
    ("counted", toJson e.verified.counted.length), (name,payload)]).compress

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

def finish (e : Closed pin code) (id : Token) (p : Prepared e id)
    (answers : List (List CountRow.Share)) : Check String := do
  let checked ← openGroups (Tally.parameters e.verified) p.checked.contest.shape 0
    p.groups p.checked.outputs answers
  let raw := Cbor.encode (.array (CountRow.unsigned id checked.rows []))
  require (raw.size ≤ TallyWire.maxBytes) "limits.exceeded"
  let some encoded := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return encoded

end SafeVote.Format2.SumProducer

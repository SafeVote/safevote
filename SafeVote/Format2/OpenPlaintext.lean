import SafeVote.Format2.BallotsRow

/-! Compare every reported plaintext with the threshold opening at its absolute
position in the final mix stage. The caller supplies the authenticated unit
layout, ceremony keys, canvass root and final stage. -/
namespace SafeVote.Format2.OpenPlaintext
open Profile

/-- Ordered contest layout in a unit. A counter-only contest can have text
ciphertexts and zero mark columns. When marks are present, the slots follow
the ordinary options in those mark columns. -/
structure Contest where
  markColumns : Nat
  bound : Nat
  text : Option WriteInChunks.Layout

def Contest.width (c : Contest) : Nat :=
  c.markColumns + (c.text.map (fun l => l.slots * l.width)).getD 0

private def Contest.valid (c : Contest) : Bool :=
  (c.markColumns == 0 || (0 < c.bound && c.bound < 2^64)) &&
  (match c.text with
   | none => true
   | some l => l.slots > 0 && l.maxBytes > 0 &&
       (c.markColumns == 0 || c.markColumns == l.options + l.slots))

/-- A bounded mark is checked directly, without searching through its allowed
range. The authenticated factor proofs and interpolation are shared with text. -/
def checkMark (scope : WriteInOpening.Scope) (keys : ElectionContext.Keys) (weights : List Nat)
    (row : WriteInOpening.Row) (guardians : List WriteInOpening.Guardian)
    (t bound : Nat) (claimed : UInt64) : Check Unit := do
  require (claimed.toNat ≤ bound) "tally.opened"
  let (mask,beta) ← WriteInOpening.checkedMask scope keys weights row guardians t
  require (mul mask (power g claimed.toNat) == beta) "tally.opened"

theorem checkMark_ok {scope keys weights row guardians t bound claimed}
    (ok : checkMark scope keys weights row guardians t bound claimed = .ok ()) :
    claimed.toNat ≤ bound ∧ ∃ mask beta,
      WriteInOpening.checkedMask scope keys weights row guardians t = .ok (mask,beta) ∧
      mul mask (power g claimed.toNat) = beta := by
  unfold checkMark at ok
  obtain ⟨_,bounded,rest⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨mask,beta⟩,checked,matched⟩ := Profile.Checked.bind_ok.mp rest
  exact ⟨of_decide_eq_true (Profile.Checked.require_ok.mp bounded),mask,beta,checked,
    eq_of_beq (Profile.Checked.require_ok.mp matched)⟩

abbrev Slot := Nat × Nat × Option String

/-- Empty decoded names contribute no entry. An undecodable slot contributes an
entry with absent text, so a failed opening cannot disappear as an empty name. -/
def reportedSlot (contest slot : Nat) (name : Option String) : Option Slot :=
  if name == some "" then none else some (contest,slot,name)

private def checkBallot (scope : WriteInOpening.Scope) (keys : ElectionContext.Keys)
    (weights : List Nat) (row : WriteInOpening.Row) (guardians : List WriteInOpening.Guardian)
    (layout : List Contest) (ballot : BallotsRow.Opened) : Check Unit := do
  require (ballot.marks.val.length == layout.length) "tally.opened"
  let mut writes : Array Slot := #[]
  let mut t := 0
  for c in layout, marks in ballot.marks.val, ci in [:layout.length] do
    require (marks.val.length == c.markColumns) "tally.opened"
    for claimed in marks.val do
      checkMark scope keys weights row guardians t c.bound claimed
      t := t + 1
    if let some l := c.text then
      for slot in [:l.slots] do
        let mut words := #[]
        for _ in [:l.width] do
          let (mask,beta) ← WriteInOpening.checkedMask scope keys weights row guardians t
          words := words.push ((WriteInOpening.word mask beta).map Nat.toUInt16)
          t := t + 1
        let name := WriteInChunks.decodeName l.maxBytes words.toList
        if let some item := reportedSlot ci slot name then writes := writes.push item
  require (t == row.size) "tally.opened"
  let reported := ballot.writeIns.val.map fun (ci,slot,name) =>
    (ci.toNat, slot.toNat, name.map Subtype.val)
  require (writes.toList == reported) "tally.opened"

/-- Check all rows of already authenticated ballots and guardian tables. Row
positions run across chunks; ciphertext positions restart at each row. -/
def checkBodies (code root : Digest) (keys : ElectionContext.Keys) (threshold : Nat)
    (stage : OpenRow.SuppliedStage) (layout : List Contest) (tables : List OpenRow.GuardianTable)
    (bodies : Array BallotsRow.Body) : Check Unit := do
  require (!layout.isEmpty && layout.all Contest.valid) "tally.opened"
  let width := layout.foldl (fun acc c => acc + c.width) 0
  require (width > 0 && width ≤ CountRow.maxBytes / 1024) "limits.exceeded"
  require (!stage.chunks.isEmpty && bodies.size == stage.chunks.size) "tally.rows"
  let indices := tables.map (fun t => t.guardian.toNat)
  require (2 ≤ threshold && threshold ≤ 64 && tables.length == threshold && indices.Nodup &&
    tables.all (fun t => 0 < t.guardian && t.guardian ≤ keys.count && t.chunks.size == bodies.size))
    "tally.quorum"
  let weights := int4096.weights indices
  let mut position := 0
  for rows in stage.chunks, body in bodies, ci in [:bodies.size] do
    require (body.unit == stage.unit && body.chunk.toNat == ci) "tally.input"
    require (!rows.isEmpty && body.ballots.val.length == rows.size) "tally.rows"
    let chunks : List (UInt64 × OpenRow.FactorChunk) ← tables.mapM fun table => do
      let some chunk := table.chunks[ci]? | throw "tally.quorum"
      require (chunk.size == rows.size) "tally.quorum"
      return (table.guardian,chunk)
    for row in rows, ballot in body.ballots.val, ri in [:rows.size] do
      require (row.size == width && position < 2^64) "tally.opened"
      let guardians ← chunks.mapM fun (id,chunk) => do
        let some cells := chunk[ri]? | throw "tally.quorum"
        require (cells.size == width) "tally.quorum"
        return (id,cells)
      checkBallot ⟨code,root,stage.unit,position.toUInt64⟩ keys weights row guardians layout ballot
      position := position + 1

structure Verified (a : Authorities.Block) (code root : Digest) (keys : ElectionContext.Keys)
    (stage : OpenRow.SuppliedStage) (layout : List Contest) (openings : List OpenRow.Attachment)
    (ballots : Array BallotsRow.Attachment) where
  bodies : Array BallotsRow.Body
  authenticated : BallotsRow.verify a code stage ballots = .ok bodies
  tables : List OpenRow.GuardianTable
  guardians : OpenRow.verifyTables a code stage openings = .ok tables
  plaintext : checkBodies code root keys a.threshold.toNat stage layout tables bodies = .ok ()

def verify (a : Authorities.Block) (code root : Digest) (keys : ElectionContext.Keys)
    (stage : OpenRow.SuppliedStage) (layout : List Contest) (openings : List OpenRow.Attachment)
    (ballots : Array BallotsRow.Attachment) : Check (Verified a code root keys stage layout openings ballots) := do
  let ⟨bodies,authenticated⟩ ← OpenRow.witness (BallotsRow.verify a code stage ballots)
  let ⟨tables,guardians⟩ ← OpenRow.witness (OpenRow.verifyTables a code stage openings)
  let ⟨(),plaintext⟩ ← OpenRow.witness (checkBodies code root keys a.threshold.toNat stage layout tables bodies)
  return ⟨bodies,authenticated,tables,guardians,plaintext⟩

end SafeVote.Format2.OpenPlaintext

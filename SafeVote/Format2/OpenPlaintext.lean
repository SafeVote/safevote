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

/-- Number of cells (or rows) before an index in its ordered layout. -/
def offset {α : Type} (size : α → Nat) (xs : List α) (n : Nat) : Nat :=
  ((xs.take n).map size).sum

private def walk {α σ : Type} (size : α → Nat) (f : Nat → Nat → α → σ → Check σ) :
    List α → Nat → Nat → σ → Check σ
  | [], _, _, state => .ok state
  | x :: xs, i, first, state => do
    let next ← f i first x state
    walk size f xs (i+1) (first + size x) next

private theorem walk_at {α σ : Type} {size : α → Nat} {f : Nat → Nat → α → σ → Check σ}
    {xs : List α} {i first : Nat} {initial final : σ} (ok : walk size f xs i first initial = .ok final)
    {j : Nat} {x : α} (found : xs[j]? = some x) :
    ∃ before after, f (i+j) (first + offset size xs j) x before = .ok after := by
  induction xs generalizing i first initial j with
  | nil => simp at found
  | cons y ys ih =>
    obtain ⟨middle,step,rest⟩ := Profile.Checked.bind_ok.mp ok
    cases j with
    | zero =>
      cases found
      exact ⟨initial,middle,by simpa [offset] using step⟩
    | succ j =>
      obtain ⟨a,b,h⟩ := ih rest found
      rw [show i+1+j = i+(j+1) by omega] at h
      exact ⟨a,b,by simpa [offset,List.take_succ_cons,Nat.add_assoc] using h⟩

private def visitContest (scope : WriteInOpening.Scope) (keys : ElectionContext.Keys)
    (weights : List Nat) (row : WriteInOpening.Row) (guardians : List WriteInOpening.Guardian)
    (marksByContest : Array (BallotsRow.Items UInt64 0)) (ci first : Nat) (c : Contest)
    (writes : Array Slot) : Check (Array Slot) := do
  let some marks := marksByContest[ci]? | throw "tally.opened"
  require (marks.val.length == c.markColumns) "tally.opened"
  let _ ← walk (fun _ => 0)
    (fun j _ m _ => checkMark scope keys weights row guardians (first+j) c.bound m) marks.val 0 0 ()
  let mut out := writes
  if let some l := c.text then
    let mut t := first + c.markColumns
    for slot in [:l.slots] do
      let mut words := #[]
      for _ in [:l.width] do
        let (mask,beta) ← WriteInOpening.checkedMask scope keys weights row guardians t
        words := words.push ((WriteInOpening.word mask beta).map Nat.toUInt16)
        t := t + 1
      let name := WriteInChunks.decodeName l.maxBytes words.toList
      if let some item := reportedSlot ci slot name then out := out.push item
  return out

private def checkBallot (scope : WriteInOpening.Scope) (keys : ElectionContext.Keys)
    (weights : List Nat) (row : WriteInOpening.Row) (guardians : List WriteInOpening.Guardian)
    (layout : List Contest) (ballot : BallotsRow.Opened) : Check Unit := do
  require (ballot.marks.val.length == layout.length) "tally.opened"
  let writes ← walk Contest.width
    (visitContest scope keys weights row guardians ballot.marks.val.toArray) layout 0 0 #[]
  let reported := ballot.writeIns.val.map fun (ci,slot,name) =>
    (ci.toNat, slot.toNat, name.map Subtype.val)
  require (writes.toList == reported) "tally.opened"

abbrev Chunks := List (UInt64 × OpenRow.FactorChunk)

def selectChunks (tables : List OpenRow.GuardianTable) (ci count : Nat) : Check Chunks :=
  tables.mapM fun table => do
    let some chunk := table.chunks[ci]? | throw "tally.quorum"
    require (chunk.size == count) "tally.quorum"
    return (table.guardian,chunk)

def selectCells (chunks : Chunks) (ri width : Nat) : Check (List WriteInOpening.Guardian) :=
  chunks.mapM fun (id,chunk) => do
    let some cells := chunk[ri]? | throw "tally.quorum"
    require (cells.size == width) "tally.quorum"
    return (id,cells)

private def visitRow (code root unit : Digest) (keys : ElectionContext.Keys)
    (weights : List Nat) (layout : List Contest) (width start : Nat)
    (rows : Array WriteInOpening.Row) (chunks : Chunks) (ri _ : Nat)
    (ballot : BallotsRow.Opened) (_ : Unit) : Check Unit := do
  let some row := rows[ri]? | throw "tally.rows"
  require (row.size == width && start+ri < 2^64) "tally.opened"
  let guardians ← selectCells chunks ri width
  checkBallot ⟨code,root,unit,(start+ri).toUInt64⟩ keys weights row guardians layout ballot

def unitWidth (layout : List Contest) := layout.foldl (fun acc c => acc + c.width) 0

def quorumWeights (tables : List OpenRow.GuardianTable) :=
  int4096.weights (tables.map (fun t => t.guardian.toNat))

private def visitRange (code root unit : Digest) (keys : ElectionContext.Keys)
    (layout : List Contest) (width : Nat) (weights : List Nat) (ci start : Nat)
    (rows : Array WriteInOpening.Row) (body : BallotsRow.Body)
    (select : Unit → Check Chunks) : Check Unit := do
  require (body.unit == unit && body.chunk.toNat == ci) "tally.input"
  require (!rows.isEmpty && body.ballots.val.length == rows.size) "tally.rows"
  let chunks ← select ()
  walk (fun _ => 0) (visitRow code root unit keys weights layout width start rows chunks)
    body.ballots.val 0 0 ()

private def visitChunk (code root unit : Digest) (keys : ElectionContext.Keys)
    (layout : List Contest) (width : Nat) (tables : List OpenRow.GuardianTable)
    (weights : List Nat) (bodies : Array BallotsRow.Body) (ci start : Nat)
    (rows : Array WriteInOpening.Row) (_ : Unit) : Check Unit := do
  let some body := bodies[ci]? | throw "tally.rows"
  visitRange code root unit keys layout width weights ci start rows body
    (fun _ => selectChunks tables ci rows.size)

/-- Verify the plaintexts of one signed ballots body using authenticated guardian chunks
for that range. The challenge for each factor uses its row position in the full stage. -/
def checkRange (code root : Digest) (keys : ElectionContext.Keys) (threshold : Nat)
    (stage : OpenRow.SuppliedStage) (layout : List Contest) (ci start : Nat)
    (chunks : Chunks) (body : BallotsRow.Body) : Check Unit := do
  require (!layout.isEmpty && layout.all Contest.valid) "tally.opened"
  let width := unitWidth layout
  require (width > 0 && width ≤ CountRow.maxBytes / 1024) "limits.exceeded"
  let some rows := stage.chunks[ci]? | throw "tally.rows"
  let indices := chunks.map (fun chunk => chunk.1.toNat)
  require (2 ≤ threshold && threshold ≤ 64 && chunks.length == threshold && indices.Nodup &&
    chunks.all (fun chunk => 0 < chunk.1 && chunk.1 ≤ keys.count)) "tally.quorum"
  require (start == stage.chunks.foldl (fun n c => n + c.size) 0 0 ci) "tally.input"
  visitRange code root stage.unit keys layout width (int4096.weights indices) ci start rows body fun _ => do
    require (chunks.all (fun chunk => chunk.2.size == rows.size)) "tally.quorum"
    return chunks

/-- Check all rows of already authenticated ballots and guardian tables. Row
positions run across chunks; ciphertext positions restart at each row. -/
def checkBodies (code root : Digest) (keys : ElectionContext.Keys) (threshold : Nat)
    (stage : OpenRow.SuppliedStage) (layout : List Contest) (tables : List OpenRow.GuardianTable)
    (bodies : Array BallotsRow.Body) : Check Unit := do
  require (!layout.isEmpty && layout.all Contest.valid) "tally.opened"
  let width := unitWidth layout
  require (width > 0 && width ≤ CountRow.maxBytes / 1024) "limits.exceeded"
  require (!stage.chunks.isEmpty && bodies.size == stage.chunks.size) "tally.rows"
  let indices := tables.map (fun t => t.guardian.toNat)
  require (2 ≤ threshold && threshold ≤ 64 && tables.length == threshold && indices.Nodup &&
    tables.all (fun t => 0 < t.guardian && t.guardian ≤ keys.count && t.chunks.size == bodies.size))
    "tally.quorum"
  walk Array.size (visitChunk code root stage.unit keys layout width tables (quorumWeights tables) bodies)
    stage.chunks.toList 0 0 ()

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

private theorem ballot_mark {scope keys weights row guardians layout ballot}
    (ok : checkBallot scope keys weights row guardians layout ballot = .ok ())
    {ci j : Nat} {c : Contest} {ms : BallotsRow.Items UInt64 0} {m : UInt64}
    (atContest : layout[ci]? = some c) (atMarks : ballot.marks.val[ci]? = some ms)
    (atValue : ms.val[j]? = some m) :
    checkMark scope keys weights row guardians (offset Contest.width layout ci + j) c.bound m = .ok () := by
  unfold checkBallot at ok
  obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_,allContests,_⟩ := Profile.Checked.bind_ok.mp tail
  obtain ⟨before,after,one⟩ := walk_at allContests atContest
  simp only [Nat.zero_add] at one
  unfold visitContest at one
  simp only [List.getElem?_toArray,atMarks] at one
  obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp one
  obtain ⟨_,allMarks,_⟩ := Profile.Checked.bind_ok.mp tail
  obtain ⟨_,u,cell⟩ := walk_at allMarks atValue
  cases u
  simpa only [Nat.zero_add] using cell

/-- Evidence for one reported mark of a unit, including the exact factor
selection and its signed-stage row and ciphertext positions. -/
structure MarkAt (code root : Digest) (keys : ElectionContext.Keys) (s : OpenRow.SuppliedStage)
    (layout : List Contest) (tables : List OpenRow.GuardianTable) (k r i j : Nat)
    (c : Contest) (m : UInt64) where
  distinct : (tables.map (fun t => t.guardian.toNat)).Nodup
  rows : Array WriteInOpening.Row
  chunkAt : s.chunks[k]? = some rows
  row : WriteInOpening.Row
  rowAt : rows[r]? = some row
  chunks : Chunks
  selectedChunk : selectChunks tables k rows.size = .ok chunks
  guardians : List WriteInOpening.Guardian
  selected : selectCells chunks r (unitWidth layout) = .ok guardians
  checked : checkMark ⟨code,root,s.unit,(offset Array.size s.chunks.toList k + r).toUInt64⟩
    keys (quorumWeights tables) row guardians (offset Contest.width layout i+j) c.bound m = .ok ()

/-- A complete row with its selected guardian vectors. -/
structure RowAt (code root : Digest) (keys : ElectionContext.Keys) (s : OpenRow.SuppliedStage)
    (layout : List Contest) (tables : List OpenRow.GuardianTable) (k r : Nat)
    (ballot : BallotsRow.Opened) where
  distinct : (tables.map (fun t => t.guardian.toNat)).Nodup
  rows : Array WriteInOpening.Row
  chunkAt : s.chunks[k]? = some rows
  row : WriteInOpening.Row
  rowAt : rows[r]? = some row
  width : row.size = unitWidth layout
  chunks : Chunks
  selectedChunk : selectChunks tables k rows.size = .ok chunks
  guardians : List WriteInOpening.Guardian
  selected : selectCells chunks r (unitWidth layout) = .ok guardians
  checked : checkBallot ⟨code,root,s.unit,(offset Array.size s.chunks.toList k+r).toUInt64⟩
    keys (quorumWeights tables) row guardians layout ballot = .ok ()

/-- A signed ballots body has exactly as many ballots as the corresponding
final-stage chunk has ciphertext rows. -/
theorem chunk_length {code root keys threshold stage layout tables bodies}
    (ok : checkBodies code root keys threshold stage layout tables bodies = .ok ())
    {k : Nat} {rows : Array WriteInOpening.Row} {b : BallotsRow.Body}
    (chunkAt : stage.chunks[k]? = some rows) (bodyAt : bodies[k]? = some b) :
    rows.size = b.ballots.val.length := by
  unfold checkBodies at ok
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨_,_,chunksOk⟩ := Profile.Checked.bind_ok.mp rest
  have inList : stage.chunks.toList[k]? = some rows := by simpa using chunkAt
  obtain ⟨_,_,chunk⟩ := walk_at chunksOk inList
  simp only [Nat.zero_add] at chunk
  unfold visitChunk at chunk
  rw [bodyAt] at chunk
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp chunk
  obtain ⟨_,shape,_⟩ := Profile.Checked.bind_ok.mp rest
  have counts := Profile.Checked.require_ok.mp shape
  simp only [Bool.and_eq_true,beq_iff_eq] at counts
  exact counts.2.symm

theorem row_at {code root keys threshold stage layout tables bodies}
    (ok : checkBodies code root keys threshold stage layout tables bodies = .ok ())
    {k r : Nat} {b : BallotsRow.Body} {ballot : BallotsRow.Opened}
    (bodyAt : bodies[k]? = some b) (ballotAt : b.ballots.val[r]? = some ballot) :
    Nonempty (RowAt code root keys stage layout tables k r ballot) := by
  unfold checkBodies at ok
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨_,shape,rest⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨_,guard, chunksOk⟩ := Profile.Checked.bind_ok.mp rest
  have quorum := Profile.Checked.require_ok.mp guard
  simp only [Bool.and_eq_true,decide_eq_true_eq] at quorum
  have counts := Profile.Checked.require_ok.mp shape
  simp only [Bool.and_eq_true,beq_iff_eq] at counts
  have dim : bodies.size = stage.chunks.size := counts.2
  have inside := (Array.getElem?_eq_some_iff.mp bodyAt).choose
  let rows := stage.chunks[k]'(by omega)
  have atChunk : stage.chunks[k]? = some rows := Array.getElem?_eq_getElem (by omega)
  have inList : stage.chunks.toList[k]? = some rows := by simpa using atChunk
  obtain ⟨_,_,chunk⟩ := walk_at chunksOk inList
  simp only [Nat.zero_add] at chunk
  unfold visitChunk at chunk
  rw [bodyAt] at chunk
  obtain ⟨_,_,rest⟩ := Profile.Checked.bind_ok.mp chunk
  obtain ⟨_,hrows,rest⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨chunks,selected,rowsOk⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨_,_,rowChecked⟩ := walk_at rowsOk ballotAt
  simp only [Nat.zero_add] at rowChecked
  unfold visitRow at rowChecked
  split at rowChecked
  next row atRow =>
    obtain ⟨_,hw,rest⟩ := Profile.Checked.bind_ok.mp rowChecked
    have wide := Profile.Checked.require_ok.mp hw
    simp only [Bool.and_eq_true,beq_iff_eq] at wide
    obtain ⟨guardians,hs,ballotOk⟩ := Profile.Checked.bind_ok.mp rest
    exact ⟨⟨quorum.1.2,rows,atChunk,row,atRow,wide.1,chunks,selected,guardians,hs,ballotOk⟩⟩
  next => cases rowChecked

private theorem ballot_markWidths {scope keys weights row guardians layout ballot}
    (ok : checkBallot scope keys weights row guardians layout ballot = .ok ()) :
    ballot.marks.val.map (fun ms => ms.val.length) = layout.map Contest.markColumns := by
  unfold checkBallot at ok
  obtain ⟨_,len,tail⟩ := Profile.Checked.bind_ok.mp ok
  have count := eq_of_beq (Profile.Checked.require_ok.mp len)
  obtain ⟨_,allContests,_⟩ := Profile.Checked.bind_ok.mp tail
  apply List.ext_getElem (by simpa using count)
  intro i left right
  simp only [List.length_map] at left right
  have here : layout[i]? = some layout[i] := List.getElem?_eq_getElem right
  obtain ⟨_,_,one⟩ := walk_at allContests here
  simp only [Nat.zero_add] at one
  unfold visitContest at one
  simp only [List.getElem?_toArray,List.getElem?_eq_getElem left] at one
  obtain ⟨_,width,_⟩ := Profile.Checked.bind_ok.mp one
  simpa only [List.getElem_map] using eq_of_beq (Profile.Checked.require_ok.mp width)

/-- The signed row reports all contests, with precisely the declared number
of mark columns for each. -/
theorem RowAt.markWidths {code root keys stage layout tables k r ballot}
    (e : RowAt code root keys stage layout tables k r ballot) :
    ballot.marks.val.map (fun ms => ms.val.length) = layout.map Contest.markColumns :=
  ballot_markWidths e.checked

def RowAt.mark {code root keys stage layout tables k r ballot}
    (e : RowAt code root keys stage layout tables k r ballot) {i j : Nat} {c : Contest}
    {marks : BallotsRow.Items UInt64 0} {m : UInt64} (contestAt : layout[i]? = some c)
    (marksAt : ballot.marks.val[i]? = some marks) (valueAt : marks.val[j]? = some m) :
    MarkAt code root keys stage layout tables k r i j c m :=
  ⟨e.distinct,e.rows,e.chunkAt,e.row,e.rowAt,e.chunks,e.selectedChunk,e.guardians,e.selected,
    ballot_mark e.checked contestAt marksAt valueAt⟩

/-- Select any reported mark in any chunk of a successfully checked unit. -/
theorem mark_at {code root keys threshold stage layout tables bodies}
    (ok : checkBodies code root keys threshold stage layout tables bodies = .ok ())
    {k r i j : Nat} {b : BallotsRow.Body} {ballot : BallotsRow.Opened} {c : Contest}
    {marks : BallotsRow.Items UInt64 0} {m : UInt64} (bodyAt : bodies[k]? = some b)
    (ballotAt : b.ballots.val[r]? = some ballot) (contestAt : layout[i]? = some c)
    (marksAt : ballot.marks.val[i]? = some marks) (valueAt : marks.val[j]? = some m) :
    Nonempty (MarkAt code root keys stage layout tables k r i j c m) := by
  obtain ⟨e⟩ := row_at ok bodyAt ballotAt
  exact ⟨e.mark contestAt marksAt valueAt⟩

private theorem mapM_labels {α β γ : Type} (f : α → Check β) (src : α → γ) (dst : β → γ)
    (preserves : ∀ x y, f x = .ok y → dst y = src x)
    {xs : List α} {ys : List β} (ok : xs.mapM f = .ok ys) : ys.map dst = xs.map src := by
  induction xs generalizing ys with
  | nil => cases ok; rfl
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨y,hy,rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨tail,ht,eq⟩ := Profile.Checked.bind_ok.mp rest
    cases eq
    simp only [List.map_cons,preserves x y hy,ih ht]

private theorem selectCells_indices {chunks r width guardians}
    (selected : selectCells chunks r width = .ok guardians) :
    WriteInOpening.indices guardians = chunks.map (fun v => v.1.toNat) := by
  unfold WriteInOpening.indices
  apply mapM_labels _ _ _ _ selected
  rintro ⟨id,ch⟩ v ok
  dsimp only at ok
  split at ok
  next =>
    obtain ⟨_,_,h⟩ := Profile.Checked.bind_ok.mp ok
    cases h; rfl
  next => cases ok

/-- The interpolation coefficients are assigned to the same guardians whose
proofs were checked, in the order of their authenticated opening statements. -/
theorem MarkAt.guardian_order {code root keys s layout tables k r i j c m}
    (e : MarkAt code root keys s layout tables k r i j c m) :
    WriteInOpening.indices e.guardians = tables.map (fun t => t.guardian.toNat) := by
  have one : e.chunks.map (fun v => v.1.toNat) = tables.map (fun t => t.guardian.toNat) := by
    apply mapM_labels _ _ _ _ e.selectedChunk
    intro t v ok
    try dsimp only at ok
    split at ok
    next =>
      obtain ⟨_,_,h⟩ := Profile.Checked.bind_ok.mp ok
      cases h; rfl
    next => cases ok
  exact (selectCells_indices e.selected).trans one

/-- A signed ballot at a checked range position exposes a checked opening for
every mark column in the unit layout, with the selected row and guardian factors. -/
theorem range_mark_at {code root keys threshold stage layout k start chunks b}
    (ok : checkRange code root keys threshold stage layout k start chunks b = .ok ())
    {r i j : Nat} {ballot : BallotsRow.Opened} {c : Contest}
    (ballotAt : b.ballots.val[r]? = some ballot) (contestAt : layout[i]? = some c)
    (hj : j < c.markColumns) :
    ∃ (rows : Array WriteInOpening.Row) (row : WriteInOpening.Row)
      (guardians : List WriteInOpening.Guardian) (marks : BallotsRow.Items UInt64 0) (m : UInt64),
      stage.chunks[k]? = some rows ∧ rows[r]? = some row ∧
      selectCells chunks r (unitWidth layout) = .ok guardians ∧
      ballot.marks.val[i]? = some marks ∧ marks.val[j]? = some m ∧
      checkMark ⟨code,root,stage.unit,(start+r).toUInt64⟩ keys
        (int4096.weights (WriteInOpening.indices guardians)) row guardians
        (offset Contest.width layout i + j) c.bound m = .ok () := by
  unfold checkRange at ok
  obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp tail
  split at tail
  next rows chunkAt =>
    obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp tail
    obtain ⟨_,_,rangeOk⟩ := Profile.Checked.bind_ok.mp tail
    unfold visitRange at rangeOk
    obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp rangeOk
    obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp tail
    obtain ⟨_,selected,walked⟩ := Profile.Checked.bind_ok.mp tail
    obtain ⟨_,_,same⟩ := Profile.Checked.bind_ok.mp selected
    cases same
    obtain ⟨_,_,rowChecked⟩ := walk_at walked ballotAt
    simp only [Nat.zero_add] at rowChecked
    unfold visitRow at rowChecked
    split at rowChecked
    next row rowAt =>
      obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp rowChecked
      obtain ⟨guardians,cells,ballotOk⟩ := Profile.Checked.bind_ok.mp tail
      have widths := congrArg (fun ws : List Nat => ws[i]?) (ballot_markWidths ballotOk)
      simp only [List.getElem?_map,contestAt,Option.map_some] at widths
      cases marksAt : ballot.marks.val[i]? with
      | none => simp [marksAt] at widths
      | some marks =>
        simp only [marksAt,Option.map_some,Option.some.injEq] at widths
        have inside : j < marks.val.length := widths.symm ▸ hj
        have valueAt := List.getElem?_eq_getElem inside
        exact ⟨rows,row,guardians,marks,marks.val[j],chunkAt,rowAt,cells,rfl,valueAt,
          selectCells_indices cells ▸ ballot_mark ballotOk contestAt marksAt valueAt⟩
    next => cases rowChecked
  next => cases tail

/-- Every mark yields both its checked equation and its position-indexed factors.
If the ciphertext is an encryption of a particular value and those factors are
honest polynomial shares, the signed mark equals that value. -/
theorem MarkAt.honest_mark {code root keys s layout tables k r i j c m}
    (e : MarkAt code root keys s layout tables k r i j c m) :
    let t := offset Contest.width layout i + j
    let ids := WriteInOpening.indices e.guardians
    let scope : WriteInOpening.Scope :=
      ⟨code,root,s.unit,(offset Array.size s.chunks.toList k+r).toUInt64⟩
    m.toNat ≤ c.bound ∧ ∃ (a b : Bytes) (ds : List Nat), e.row[t]? = some (a,b) ∧
      ds.length = ids.length ∧
      (∀ (gi : Nat) (guardian : WriteInOpening.Guardian), e.guardians[gi]? = some guardian → ∃ key f,
        keys.shareBytes[guardian.1.toNat - 1]? = some key ∧ guardian.2[t]? = some f ∧
        SumShares.valid f = true ∧ (SumShares.response f).c =
          WriteInOpening.challenge scope t.toUInt64 guardian.1 key ⟨num a,num b⟩ f ∧ ds[gi]? = some (num f.1)) ∧
      mul (int4096.recombine (int4096.weights ids) ds) (power g m.toNat) = num b ∧
      (∀ (rest : List Nat) (nonce value : Nat), (∀ x ∈ rest, member x = true) →
        rest.length < ids.length → value < q →
        (⟨num a,num b⟩ : Cipher) = int4096.lifted keys.joint nonce value →
        (∀ z ∈ ids.zip ds, int4096.HonestShare (keys.joint :: rest) z.1
          (int4096.lifted keys.joint nonce value) z.2) → m.toNat = value) := by
  dsimp only
  obtain ⟨bound,mask,beta,checked,eq⟩ := checkMark_ok e.checked
  obtain ⟨a,b,ds,hr,_,_,len,hm,hb,factors⟩ := WriteInOpening.checkedMask_cell checked
  unfold quorumWeights at hm
  rw [← e.guardian_order] at hm
  rw [hm,hb] at eq
  have count : ds.length = (WriteInOpening.indices e.guardians).length := by
    simpa only [WriteInOpening.indices,List.length_map] using len
  refine ⟨bound,a,b,ds,hr,count,factors,eq,?_⟩
  intro rest nonce value members degree small ct honest
  apply int4096_laws.honest_column keys.member members _ (e.guardian_order ▸ e.distinct) degree count honest small
    (Nat.lt_trans m.toNat_lt (by change 2^64 < q; rw [q_value]; decide))
  · exact eq.trans (congrArg Cipher.b ct)
  · intro id h
    obtain ⟨guardian,_,rfl⟩ := List.mem_map.mp h
    exact Nat.lt_trans guardian.1.toNat_lt (by change 2^64 < q; rw [q_value]; decide)

theorem Verified.mark_at {a code root keys stage layout openings ballots}
    (v : Verified a code root keys stage layout openings ballots)
    {k r i j : Nat} {b : BallotsRow.Body} {ballot : BallotsRow.Opened} {c : Contest}
    {marks : BallotsRow.Items UInt64 0} {m : UInt64} (bodyAt : v.bodies[k]? = some b)
    (ballotAt : b.ballots.val[r]? = some ballot) (contestAt : layout[i]? = some c)
    (marksAt : ballot.marks.val[i]? = some marks) (valueAt : marks.val[j]? = some m) :
    Nonempty (MarkAt code root keys stage layout v.tables k r i j c m) :=
  OpenPlaintext.mark_at v.plaintext bodyAt ballotAt contestAt marksAt valueAt

end SafeVote.Format2.OpenPlaintext

import SafeVote.Format2.OpenPlaintext
import SafeVote.Format2.TallyLog

/-! Verify the two detached guardian files one range at a time. Signed
    guardian headers are ordered like the file handles. A signed ballot
    report and its two verified factor chunks meet at the same final-stage
    position before moving on to the next range. -/
namespace SafeVote.Format2.OpenRanges
open Profile

def maxRanges := 64
def maxCells := Audit.AccountIndex.countyLimit * 5

private def budget (stage : OpenRow.SuppliedStage) (reports : List TallyLog.Row) : Check Unit := do
  require (stage.chunks.size ≤ maxRanges) "limits.exceeded"
  require (!stage.chunks.isEmpty && (reports.take (maxRanges+1)).length == stage.chunks.size)
    "tally.rows"
  let mut remaining := maxCells
  for chunk in stage.chunks do
    require (!chunk.isEmpty) "tally.rows"
    require (chunk.size ≤ remaining) "limits.exceeded"
    for row in chunk do
      require (!row.isEmpty) "tally.input"
      require (row.size ≤ remaining) "limits.exceeded"
      remaining := remaining - row.size

private def attachment (row : TallyLog.Row) : BallotsRow.Attachment := ⟨row.raw,row.body⟩

/-- The factor pairs have one entry, in order, for every authenticated
    header. Their raw source bytes are erased witnesses. -/
inductive Factors (stage : OpenRow.SuppliedStage) (ci : Nat) :
    List OpenRow.Body → OpenPlaintext.Chunks → Prop where
  | nil : Factors stage ci [] []
  | cons {header rest raw chunk chunks}
      (read : OpenRow.verifyFactor stage header ci raw = .ok chunk)
      (tail : Factors stage ci rest chunks) :
      Factors stage ci (header :: rest) ((header.guardian,chunk) :: chunks)

private def readFactors [Monad m] (stage : OpenRow.SuppliedStage) (ci : Nat)
    (files : Nat → m (Option Bytes)) (file : Nat) (headers : List OpenRow.Body) :
    ExceptT String m {chunks // Factors stage ci headers chunks} :=
  match headers with
  | [] => return ⟨[],.nil⟩
  | h :: rest => do
    let some raw ← ExceptT.lift (files file) | throw "row.missing"
    let ⟨chunk,read⟩ ← ofExcept (OpenRow.witness (OpenRow.verifyFactor stage h ci raw))
    let ⟨chunks,tail⟩ ← readFactors stage ci files (file+1) rest
    return ⟨(h.guardian,chunk) :: chunks,.cons read tail⟩

variable (a : Authorities.Block) (code root : Digest) (keys : ElectionContext.Keys)
  (stage : OpenRow.SuppliedStage) (layout : List OpenPlaintext.Contest) (headers : List OpenRow.Body)

structure RangeChecked (ci start : Nat) (row : TallyLog.Row) (body : BallotsRow.Body) : Prop where
  report : ∃ s : BallotsRow.Signed a code stage ci (attachment row),
    BallotsRow.verifyChunk a code stage ci (attachment row) = .ok s ∧ s.body = body
  plaintext : ∃ chunks, Factors stage ci headers chunks ∧
    OpenPlaintext.checkRange code root keys a.threshold.toNat stage layout ci start chunks body = .ok ()

/-- All reports from the given index and absolute row offset, including
    the exact final-stage range which determines the next offset. -/
inductive Ranges : Nat → Nat → List TallyLog.Row → List BallotsRow.Body → Prop where
  | done {ci start} (ended : ci = stage.chunks.size) :
      Ranges ci start [] []
  | cons {ci start row rows part body bodies} (atIndex : stage.chunks[ci]? = some part)
      (checked : RangeChecked a code root keys stage layout headers ci start row body)
      (tail : Ranges (ci+1) (start+part.size) rows bodies) :
      Ranges ci start (row::rows) (body::bodies)

private def readOne [Monad m] (ci start : Nat) (row : TallyLog.Row) (files : Nat → m (Option Bytes)) :
    ExceptT String m {b // RangeChecked a code root keys stage layout headers ci start row b} := do
  let ⟨signed,read⟩ ← ofExcept (OpenRow.witness (BallotsRow.verifyChunk a code stage ci (attachment row)))
  let ⟨chunks,factors⟩ ← readFactors stage ci files 0 headers
  let ⟨(),checked⟩ ← ofExcept (OpenRow.witness
    (OpenPlaintext.checkRange code root keys a.threshold.toNat stage layout ci start chunks signed.body))
  return ⟨signed.body,⟨⟨signed,read,rfl⟩,⟨chunks,factors,checked⟩⟩⟩

private def walk [Monad m] (ci start : Nat) (reports : List TallyLog.Row) (files : Nat → m (Option Bytes)) :
    ExceptT String m {bs // Ranges a code root keys stage layout headers ci start reports bs} :=
  match reports with
  | [] => do
    if ended : ci = stage.chunks.size then return ⟨[],.done ended⟩
    throw "tally.rows"
  | row :: rows =>
    match located : stage.chunks[ci]? with
    | none => throw "tally.rows"
    | some part => do
      let ⟨body,checked⟩ ← readOne a code root keys stage layout headers ci start row files
      let ⟨bs,tail⟩ ← walk (ci+1) (start+part.size) rows files
      return ⟨body::bs,.cons located checked tail⟩

structure Verified (openings reports : List TallyLog.Row) where
  headers : List OpenRow.Body
  bodies : Array BallotsRow.Body
  authenticated : OpenRow.verifyHeaders a code stage openings = .ok headers
  checked : Ranges a code root keys stage layout headers 0 0 reports bodies.toList

/-- Callers bound each source frame before allocating it. Each live file
    supplies one factor chunk per signed report followed by exactly EOF. -/
def verifyFrom [Monad m] (openings reports : List TallyLog.Row) (files : Nat → m (Option Bytes)) :
    ExceptT String m (Verified a code root keys stage layout openings reports) := do
  unless a.threshold.toNat == 2 && (openings.take 3).length == 2 do throw "tally.quorum"
  let _ ← ofExcept (budget stage reports)
  let ⟨headers,authenticated⟩ ← ofExcept (OpenRow.witness (OpenRow.verifyHeaders a code stage openings))
  let ⟨bs,checked⟩ ← walk a code root keys stage layout headers 0 0 reports files
  for file in [:2] do
    if (← ExceptT.lift (files file)).isSome then throw "invalid-wire"
  return ⟨headers,bs.toArray,authenticated,by simpa using checked⟩

end SafeVote.Format2.OpenRanges

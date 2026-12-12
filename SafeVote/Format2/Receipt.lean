import SafeVote.Format2.Disposition

/-! Look up one private receipt in a fully verified SVT1. The caller supplies the
    tracker and revision locally. The report discloses the signed checkpoint,
    one outcome and the verifier's existing unchecked fingerprint names. -/
namespace SafeVote.Format2.Receipt
open Profile
open Lean (Json toJson)

def maxBytes := 36 + DefinitionWire.maxBytes

structure Request where
  pin : Digest
  code : Digest
  tracker : Digest
  revision : UInt64
  record : Bytes

/-- Receipt profiles share the 32-byte tracker and unsigned big-endian four-byte
    revision. The caller fixes the maximum for the selector and record together. -/
def requestBounded (limit : Nat) (definitionPin electionCode input : Bytes) : Check Request := do
  require (input.size ≤ limit) "limits.exceeded"
  require (36 < input.size) "invalid-wire"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let tracker ← DefinitionReport.digest (input.extract 0 32)
  let revision := HistoryWire.word input 32
  require (0 < revision && revision ≤ 256) "invalid-wire"
  return ⟨pin,code,tracker,revision.toUInt64,input.extract 36 input.size⟩

def request (definitionPin electionCode input : Bytes) : Check Request :=
  requestBounded maxBytes definitionPin electionCode input

inductive Match (α : Type) where
  | found (row : α)
  | missing
  | mismatch

/-- A tracker must select exactly one row before examining the revision. -/
def locate (rows : List α) (key : α → Bytes) (number : α → UInt64)
    (tracker : Digest) (revision : UInt64) : Match α :=
  match rows.filter (fun r => key r == tracker.val) with
  | [] => .missing
  | [r] => if number r = revision then .found r else .mismatch
  | _ => .mismatch

theorem locate_found {rows : List α} {key : α → Bytes} {number : α → UInt64}
    {tracker : Digest} {revision : UInt64} {r : α} :
    locate rows key number tracker revision = .found r ↔
      rows.filter (fun r => key r == tracker.val) = [r] ∧ number r = revision := by
  unfold locate
  generalize rows.filter (fun r => key r == tracker.val) = xs
  cases xs with
  | nil => simp
  | cons x xs =>
    cases xs with
    | nil =>
      by_cases eq : number x = revision
      · simp [eq]; rintro rfl; exact eq
      · simp [eq]; rintro rfl; exact eq
    | cons => simp

theorem found_mem {rows : List α} {key : α → Bytes} {number : α → UInt64}
    {tracker : Digest} {revision : UInt64} {r : α}
    (found : locate rows key number tracker revision = .found r) :
    r ∈ rows ∧ key r = tracker.val ∧ number r = revision := by
  obtain ⟨only,rev⟩ := locate_found.mp found
  have inside : r ∈ rows.filter (fun r => key r == tracker.val) := by rw [only]; simp
  exact ⟨(List.mem_filter.mp inside).1,beq_iff_eq.mp (List.mem_filter.mp inside).2,rev⟩

def status (rows : List Disposition.Row) (tracker : Digest) (revision : UInt64) : String :=
  match locate rows Disposition.Row.tracker Disposition.Row.revision tracker revision with
  | .missing => "missing"
  | .mismatch => "mismatch"
  | .found r => if r.counted then "counted" else "excluded"

/-- A matched row has the exact signed header revision and tracker of an
    admitted ballot. Its outcome follows counted-set membership at the close. -/
theorem signed_outcome {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    (v : Lifecycle.Checked d code base) {tracker revision r}
    (found : locate (Disposition.ballots v) Disposition.Row.tracker Disposition.Row.revision tracker revision =
      .found r) :
    ∃ b ∈ v.record.ballots, b.position = r.position ∧ b.tracker = tracker.val ∧
      Disposition.Signed v b revision ∧
      (status (Disposition.ballots v) tracker revision = "counted" ↔ b ∈ v.counted) ∧
      (status (Disposition.ballots v) tracker revision = "excluded" ↔ b ∉ v.counted) := by
  obtain ⟨inside,key,rev⟩ := found_mem found
  obtain ⟨b,listed,pos,track,signed,selected⟩ := Disposition.source v inside
  refine ⟨b,listed,pos.symm,track.symm.trans key,rev ▸ signed,?_⟩
  cases bit : r.counted <;> simp_all [status]

def report (cp : Log.Checkpoint) (result : String) (unknown : List String) : String :=
  (Json.mkObj [("root",toJson (Hash.Sha256.Hex.encode cp.root)),("size",toJson cp.size),
    ("status",toJson result),("unchecked",toJson unknown)]).compress

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let q ← request definitionPin electionCode input
  let view ← TallyReport.read .test q.pin q.code q.record
  let cp := view.tally.anchored.log.checkpoint
  let unknown := view.closed.votingUnknown ++ view.closed.canvassUnknown ++
    view.tally.results.flatMap Tally.Result.unknown
  return report cp (status (Disposition.ballots view.closed) q.tracker q.revision) unknown

def respond (run : UInt32 → Bytes → Bytes → Bytes → Check String) (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + maxBytes then "refuse limits.exceeded"
  else match run mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok report => report
    | .error why => "refuse " ++ why

@[export safevote_lean_receipt_lookup_v1]
def reply (mode : UInt32) (input : Bytes) : String := respond check mode input

end SafeVote.Format2.Receipt

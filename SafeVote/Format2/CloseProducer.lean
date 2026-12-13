import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.Close
import SafeVote.Format2.ClockCommand
import SafeVote.Format2.OpenAdmission
import SafeVote.Format2.ScheduleReview

/-! # Synthetic, automatic closes for the unamended integer profile and a cited closing extension

Each stage starts from the same verified, witnessed SVA1 prefix. Signers
receive canonical statement CBOR. They must use the existing close-row
signing domain and append their signatures to form the body. The last
stage returns unsigned checkpoint text, never a witnessed close. -/
namespace SafeVote.Format2.CloseProducer
open Profile Cbor

variable {pin code : Digest} {x : AdmissionWire.Input}

/-- Both authorities come from the admission reader selected by the caller. -/
inductive Source (pin code : Digest) (x : AdmissionWire.Input) where
  | ordinary (v : AdmissionReport.Checked .test pin code x)
  | opened (v : OpenAdmission.Checked pin code x)

def Source.authorities : Source pin code x → Authorities.Block
  | .ordinary v => v.timeline.start.checked.election.authorities
  | .opened v => v.definition.election.authorities

private def Source.head : Source pin code x → Log.Checkpoint
  | .ordinary v => v.timeline.checkpoint.checkpoint
  | .opened v => v.verified.view.witnessed.log.checkpoint

private def Source.ceremonySize : Source pin code x → Nat
  | .ordinary v => v.timeline.ceremony.entries.length
  | .opened v => v.verified.result.entries.length

private def profile (source : Source pin code x)
    (suffix : List (Bytes × Bytes)) : Check Unit := do
  let r := x.rules
  match source with
  | .ordinary v =>
    require (v.timeline.start.checked.election.policy.acceptance == .auto &&
      r.prior.isEmpty) "class.unsupported"
    unless r.changes.isEmpty do ScheduleReview.singleExtension v
  | .opened v =>
    require (v.definition.election.policy.acceptance == .auto &&
      (← ClockCommand.manualValue v.definition.value)) "class.unsupported"
  let old := source.head
  require old.extensions.isEmpty "log.checkpoint"
  require (r.entries.length + 2 ≤ 256) "limits.exceeded"
  let rows := x.rows ++ suffix.map fun p => RollPrefix.Row.mk p.1 none
  let snapshot : Audit.Input := ⟨rows,r.ceremony,r.note,r.lock,r.head,x.roll,x.ballots⟩
  require (Audit.fits snapshot (suffix.foldl (fun n p => n + p.2.size) 0)) "limits.exceeded"
  -- Admission can skip unknown noncritical rows. Lifecycle.schedule
  -- cannot account for them in a closed record.
  for raw in r.entries.drop (source.ceremonySize + 1) do
    let e ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw
    require (e.rowType.val == "ballot-header" || e.rowType.val == "roll-amend" ||
      (!r.changes.isEmpty && e.rowType.val == "definition-amend"))
      "class.unsupported"

private def statement (kind : String) (prior : List Bytes) : Bytes :=
  Cbor.encode (.array [.text kind, .uint prior.length.toUInt64, .bytes (Log.mth prior), .array []])

/-- A signature accepted here is on the exact statement produced by
    the previous stage, including the deliberately empty fingerprint list. -/
private theorem exactStatement {a : Authorities.Block} {kind : String} {prior : List Bytes}
    {entry : LogEntry} {body : Bytes} (c : Close.Checked a 1 code kind prior entry body)
    (empty : c.body.prints.val = []) :
    Cbor.encode (.array (Close.statement c.body)) = statement kind prior := by
  simp only [statement, Close.statement, Close.publicFields, c.expected, c.rooted, empty,
    ← c.position, Nat.toUInt64, UInt64.ofNat_toNat, List.map_nil, List.cons_append, List.nil_append]

private def signed (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (election : Digest) (kind : String) (prior : List Bytes) (pair : Bytes × Bytes) :
    Check (PLift (∃ entry, LogEntry.decode ⟨16,Log.maxEntryBytes⟩ pair.1 = .ok entry ∧
      ∃ c : Close.Checked a 1 election kind prior entry pair.2,
        Cbor.encode (.array (Close.statement c.body)) = statement kind prior)) := do
  match decoded : LogEntry.decode ⟨16,Log.maxEntryBytes⟩ pair.1 with
  | .error e => throw e
  | .ok entry =>
    let c ← Close.verifyWith a valid 1 election kind prior entry pair.2
    if empty : c.body.prints.val = [] then
      return ⟨entry,decoded,c,exactStatement c empty⟩
    throw "class.unsupported"

def Source.voting (v : Source pin code x) : Check Bytes := do
  profile v []
  return statement "voting" x.rules.entries

def Source.canvass (v : Source pin code x) (vote : Bytes × Bytes) :
    Check Bytes := do
  profile v [vote]
  let a := v.authorities
  match valid : Authorities.validate a with
  | .error e => throw e
  | .ok () =>
    let _ ← signed a valid code "voting" x.rules.entries vote
    return statement "canvass" (x.rules.entries ++ [vote.1])

def Source.checkpoint (v : Source pin code x) (vote close : Bytes × Bytes) :
    Check Bytes := do
  profile v [vote,close]
  let a := v.authorities
  match valid : Authorities.validate a with
  | .error e => throw e
  | .ok () =>
    let _ ← signed a valid code "voting" x.rules.entries vote
    let prior := x.rules.entries ++ [vote.1]
    let _ ← signed a valid code "canvass" prior close
    let entries := prior ++ [close.1]
    let origin := v.head.origin
    let some text := Log.printCheckpoint ⟨origin,entries.length,Log.mth entries,[]⟩
      | throw "log.checkpoint"
    return text

def voting (v : AdmissionReport.Checked .test pin code x) : Check Bytes :=
  (Source.ordinary v).voting

def canvass (v : AdmissionReport.Checked .test pin code x) (vote : Bytes × Bytes) : Check Bytes :=
  (Source.ordinary v).canvass vote

def checkpoint (v : AdmissionReport.Checked .test pin code x) (vote close : Bytes × Bytes) :
    Check Bytes :=
  (Source.ordinary v).checkpoint vote close

end SafeVote.Format2.CloseProducer

import SafeVote.Format2.AdmissionAppend
import SafeVote.Format2.TimelineAppend
import SafeVote.Format2.ClockCommand

/-! # One witnessed append in a synthetic election

Start with the exact SVA1 history and an SVB1 submission. Preserve the old
attachments and append only the submitted entry and its ballot. Re-read the
new packet and require equality with that extension. Verify the new signed
timeline under both original pins. For a plain ballot append, the prior
scan and validated candidate give the exact result of a full replay. The caller
supplies the signed note, never a new trust policy. This offline operation neither stores nor publishes a record. -/
namespace SafeVote.Format2.Recording
open Profile
open Lean (Json toJson)

def maxBytes : Nat := 8 + DefinitionWire.maxBytes + SubmissionWire.maxBytes + Log.maxNoteBytes

open PacketReader in
private def parse : Reader (Bytes × Bytes × Bytes) := do
  let history ← frame DefinitionWire.maxBytes
  let ballot ← frame SubmissionWire.maxBytes
  let s ← get
  unless s.pos < s.input.size do throw "invalid-wire"
  unless s.input.size - s.pos ≤ Log.maxNoteBytes do throw "limits.exceeded"
  return (history, ballot, s.input.extract s.pos s.input.size)

abbrev extend := AdmissionAppend.next

private def put (out field : Bytes) : Bytes := out ++ fixed 4 field.size ++ field

private def pair (out : Bytes) (fields : Bytes × Bytes) : Bytes :=
  put (put out fields.1) fields.2

private def encodeRules (x : DefinitionWire.Input) : Bytes :=
  let counts := [x.prior.length, x.entries.length, x.ceremony.length, x.changes.length]
  let head := counts.foldl (fun out n => out ++ fixed 4 n) "SVD1".toUTF8
  let fields := [x.locked, x.head, x.lock, x.note] ++ x.prior ++ x.entries ++ x.ceremony
  x.changes.foldl pair (fields.foldl put head)

def encode (x : AdmissionWire.Input) : Bytes :=
  let changes := Attachments.extract x.rows
  let head := "SVA1".toUTF8 ++ fixed 4 x.roll.length ++ fixed 4 changes.length ++
    fixed 4 x.ballots.length
  let roll := x.roll.foldl pair (put head (encodeRules x.rules))
  let rows := changes.foldl (fun out c => pair (out ++ fixed 4 c.1) c.2) roll
  x.ballots.foldl (fun out b =>
    b.parts.foldl put (put (put out b.header) b.credential ++ fixed 4 b.parts.length)) rows

-- Compare the entire decoded packet, including the exact ordered attachment
-- bytes. Nothing here depends on a collision-resistance assumption.
local instance : DecidableEq RollPrefix.Row := by
  intro x y
  cases x; cases y
  simp only [RollPrefix.Row.mk.injEq]
  infer_instance

local instance : DecidableEq LockedLog.Earlier := by
  intro x y
  cases x; cases y
  simp only [LockedLog.Earlier.mk.injEq]
  infer_instance

local instance : DecidableEq DefinitionWire.Input := by
  intro x y
  cases x; cases y
  simp only [DefinitionWire.Input.mk.injEq]
  infer_instance

local instance : DecidableEq AdmissionWire.Input := by
  intro x y
  cases x; cases y
  simp only [AdmissionWire.Input.mk.injEq]
  infer_instance

variable {pin code : Digest} {x : AdmissionWire.Input} {s : SubmissionWire.Input} {note : Bytes}

/-- A witnessed append checks the same packet that it returns to the host.
    Ballots and credential changes supply different attachments but share
    the exact same replay, origin and signed checkpoint checks. -/
structure Witnessed (v : AdmissionReport.Checked .test pin code x false)
    (entry : Bytes) (next : AdmissionWire.Input) where
  extension : next.rules.entries = x.rules.entries ++ [entry]
  history : Bytes
  exactBytes : AdmissionWire.read history = .ok next
  replay : AdmissionReport.Checked .test pin code next false
  verified : AdmissionReport.verify .test pin code next = .ok replay
  signed : Log.Note
  parsed : Log.readNote next.rules.note = some signed
  proposed : Submission.proposalFor x entry v.timeline.checkpoint.checkpoint = .ok signed.text
  origin : replay.timeline.checkpoint.checkpoint.origin = v.timeline.checkpoint.checkpoint.origin

/-- The clock report computed during confirmation is the one a fresh
    verify-window request would obtain from the exact returned bytes. -/
theorem Witnessed.readHead_eq {v : AdmissionReport.Checked .test pin code x false}
    {entry next} (r : Witnessed v entry next) :
    ClockCommand.readHead pin code r.history = ClockCommand.report r.replay := by
  rw [ClockCommand.readHead, r.exactBytes]
  simp only [Bind.bind, Except.bind, r.verified]

/-- A signed append remains independently checkable even if its schedule
    cannot be used by the rehearsal server. Only a full report can be reused. -/
def Witnessed.windowHead {v : AdmissionReport.Checked .test pin code x false}
    {entry next} (r : Witnessed v entry next) : Json :=
  match ClockCommand.report r.replay with
  | .ok result => result
  | .error _ => .null

structure Recorded (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (note : Bytes)
    extends Witnessed v s.entry (extend x s note) where
  candidate : Submission.Candidate v s

/-- The replayed root commits to exactly the prior entries followed by
    the submitted canonical entry at the prior witnessed size. -/
theorem Recorded.appended {v : AdmissionReport.Checked .test pin code x false}
    (r : Recorded v s note) :
    r.replay.timeline.checkpoint.checkpoint.size = v.timeline.checkpoint.checkpoint.size + 1 ∧
    Log.mth (x.rules.entries ++ [LogEntry.codec.encode s.decoded]) =
      r.replay.timeline.checkpoint.checkpoint.root := by
  have prior := DefinitionTimeline.verifyRows_pins v.replayed
  have next := DefinitionTimeline.verifyRows_pins r.replay.replayed
  constructor
  · rw [← next.length, ← prior.length]
    simp [extend, AdmissionAppend.next]
  · rw [← next.root, next.entries, ← s.canonical]
    rfl

/-- At the reported position, the decoded history has exactly the submitted
    entry and every earlier entry still contributes to the prior signed root. -/
theorem Recorded.prefix {v : AdmissionReport.Checked .test pin code x false}
    (r : Recorded v s note) {history : AdmissionWire.Input}
    (read : AdmissionWire.read r.history = .ok history) :
    Log.mth (history.rules.entries.take v.timeline.checkpoint.checkpoint.size) =
      v.timeline.checkpoint.checkpoint.root ∧
    history.rules.entries[v.timeline.checkpoint.checkpoint.size]? =
      some (LogEntry.codec.encode s.decoded) := by
  have same := Except.ok.inj (read.symm.trans r.exactBytes)
  subst history
  have prior := DefinitionTimeline.verifyRows_pins v.replayed
  have size : v.timeline.checkpoint.checkpoint.size = x.rules.entries.length := by
    rw [← prior.length, ← prior.entries, List.length_map]
  rw [size, ← s.canonical]
  have root := prior.root
  rw [prior.entries] at root
  simp [extend, AdmissionAppend.next, root]

/-- A replay strategy can return only the exact result of the ordinary
    checked verifier, including the refusal code. Delay the work until
    after the extended packet has round-tripped. -/
abbrev Replay (pin code : Digest) (y : AdmissionWire.Input) :=
  Unit → { result : Check (AdmissionReport.Checked .test pin code y false) //
    result = AdmissionReport.verify .test pin code y false }

private def complete (pin code : Digest) (y : AdmissionWire.Input) : Replay pin code y :=
  fun _ => ⟨AdmissionReport.verify .test pin code y false, rfl⟩

private def certified {α : Type} (op : Check α) : Check { v // op = .ok v } :=
  match op with
  | .error e => .error e
  | .ok value => .ok ⟨value, rfl⟩

def confirm (v : AdmissionReport.Checked .test pin code x false)
    (entry : Bytes) (next : AdmissionWire.Input)
    (extension : next.rules.entries = x.rules.entries ++ [entry])
    (run : Replay pin code next := complete pin code next) :
    Check (Witnessed v entry next) := do
  let history := encode next
  match parsed : AdmissionWire.read history with
  | .error e => throw e
  | .ok recovered =>
    if eq : recovered = next then
      match verified : (run ()).val with
      | .error e => throw e
      | .ok replay =>
        let old := v.timeline.checkpoint.checkpoint
        if origin : replay.timeline.checkpoint.checkpoint.origin = old.origin then
          match read : Log.readNote next.rules.note, proposed : Submission.proposalFor x entry old with
          | some signed, .ok text =>
            if exactText : text = signed.text then
              return ⟨extension, history, parsed.trans (congrArg Except.ok eq), replay,
                (run ()).property.symm.trans verified, signed, read,
                proposed.trans (congrArg Except.ok exactText), origin⟩
            else throw "log.checkpoint"
          | _, _ => throw "log.checkpoint"
        else throw "log.origin"
    else throw "invalid-wire"

def record (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (note : Bytes)
    (strategy : ∀ c : Submission.Candidate v s, Submission.validate v s = .ok c →
      Replay pin code (extend x s note) := fun _ _ => complete pin code (extend x s note)) :
    Check (Recorded v s note) := do
  let candidate ← certified (Submission.validate v s)
  return ⟨← confirm v s.entry (extend x s note) rfl (strategy candidate.val candidate.property),
    candidate.val⟩

/-- Verify the next signed timeline independently. Reuse is confined to
    the verified prefix and candidate of this one request. -/
def afterBallot (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (note : Bytes)
    (prior : AdmissionReport.verify .test pin code x false = .ok v)
    (c : Submission.Candidate v s) (accepted : Submission.validate v s = .ok c) :
    Replay pin code (extend x s note) := fun _ =>
  let y := extend x s note
  if fixed : x.rules.changes = [] then
    if unchanged : v.changes.isEmpty then
      match checked : DefinitionTimeline.verifyRows .test pin code y.rules y.rows false with
      | .error _ => complete pin code y ()
      | .ok later =>
        have stable := DefinitionTimeline.same_rules v s c note fixed checked
        match AdmissionAppend.reuse v s c note later prior accepted
            (List.isEmpty_iff.mp unchanged) checked stable.1 stable.2.1 stable.2.2 with
        | some replay => ⟨.ok replay.val, replay.property.symm⟩
        | none => complete pin code y ()
    else complete pin code y ()
  else complete pin code y ()

theorem record_eq_full (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (note : Bytes)
    (prior : AdmissionReport.verify .test pin code x false = .ok v) :
    record v s note (afterBallot v s note prior) = record v s note := by
  have same : afterBallot v s note prior =
      fun _ _ => complete pin code (extend x s note) := by
    funext c ok u
    exact Subtype.ext (afterBallot v s note prior c ok u).property
  rw [same]

def check (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  require (input.size ≤ maxBytes) "limits.exceeded"
  let ((prefixBytes, ballotBytes, note), _) ← parse.run {input, remaining := maxBytes}
  let ballot ← SubmissionWire.read ballotBytes
  let x ← AdmissionWire.read prefixBytes
  -- Three changes of fixed-width counters cost no extra bytes. Drop the
  -- SVB1 marker and replace the previous note before allocating the packet.
  require (prefixBytes.size - x.rules.note.size + note.size + (ballotBytes.size - 4) ≤
    DefinitionWire.maxBytes) "limits.exceeded"
  let checked ← certified (AdmissionReport.verify .test pin code x)
  let v := checked.val
  let r ← record v ballot note (afterBallot v ballot note checked.property)
  let some history := String.fromUTF8? (Log.base64 r.history) | throw "invalid-wire"
  let hex := Hash.Sha256.Hex.encode
  return (Json.mkObj [("check", toJson "recorded"),
    ("position", toJson v.timeline.checkpoint.checkpoint.size),
    ("tracker", toJson (hex ballot.decoded.id.val)),
    ("root", toJson (hex r.replay.timeline.checkpoint.checkpoint.root)),
    ("revision", toJson r.candidate.header.revision.toNat),
    ("history", toJson history), ("windowHead", r.toWitnessed.windowHead)]).compress

end SafeVote.Format2.Recording

import SafeVote.Format2.AdmissionAppend
import SafeVote.Format2.TimelineAppend
import SafeVote.Format2.ClockCommand

/-! # One witnessed append in a synthetic election

Start with the exact SVA1 history and an SVB1 submission. Preserve the old
attachments and append only the submitted entry and its ballot. Re-read the
new packet and require equality with that extension. Verify the new signed
timeline under both original pins. For a ballot append, the prior
scan and validated candidate give the exact result of a full replay. The caller
supplies the signed note, never a new trust policy. This offline operation neither stores nor publishes a record. -/
namespace SafeVote.Format2.Recording
open Profile
open Lean (Json toJson)

def maxBytes : Nat := 8 + DefinitionWire.maxBytes + SubmissionWire.maxBytes + Log.maxNoteBytes

open PacketReader in
def parse : Reader (Bytes × Bytes × Bytes) := do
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

def encodeRules (x : DefinitionWire.Input) : Bytes :=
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

local instance inputDecEq : DecidableEq AdmissionWire.Input := by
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
    checked verifier, including the refusal code. Pass it the packet
    already round-tripped by the caller, so it need not rebuild it. -/
abbrev Replay (pin code : Digest) (y : AdmissionWire.Input) :=
  (packet : AdmissionWire.Input) → packet = y →
    { result : Check (AdmissionReport.Checked .test pin code packet false) //
      result = AdmissionReport.verify .test pin code packet false }

private def complete (pin code : Digest) {y : AdmissionWire.Input} : Replay pin code y :=
  fun packet _ => ⟨AdmissionReport.verify .test pin code packet false, rfl⟩

abbrev certified {α : Type} (op : Check α) := Submission.certified op

def confirm (v : AdmissionReport.Checked .test pin code x false)
    (entry : Bytes) (next : AdmissionWire.Input)
    (extension : next.rules.entries = x.rules.entries ++ [entry])
    (run : Replay pin code next := complete pin code) :
    Check (Witnessed v entry next) := do
  let history := encode next
  match parsed : AdmissionWire.read history with
  | .error e => throw e
  | .ok recovered =>
    if eq : recovered = next then
      match verified : (run next rfl).val with
      | .error e => throw e
      | .ok replay =>
        let old := v.timeline.checkpoint.checkpoint
        if origin : replay.timeline.checkpoint.checkpoint.origin = old.origin then
          match read : Log.readNote next.rules.note, proposed : Submission.proposalFor x entry old with
          | some signed, .ok text =>
            if exactText : text = signed.text then
              return ⟨extension, history, parsed.trans (congrArg Except.ok eq), replay,
                (run next rfl).property.symm.trans verified, signed, read,
                proposed.trans (congrArg Except.ok exactText), origin⟩
            else throw "log.checkpoint"
          | _, _ => throw "log.checkpoint"
        else throw "log.origin"
    else throw "invalid-wire"

def recordCandidate (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (note : Bytes) (c : Submission.Candidate v s)
    (run : Replay pin code (extend x s note)) : Check (Recorded v s note) := do
  return ⟨← confirm v s.entry (extend x s note) rfl run, c⟩

def record (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (note : Bytes)
    (strategy : ∀ c : Submission.Candidate v s, Submission.validate v s = .ok c →
      Replay pin code (extend x s note) := fun _ _ => complete pin code) :
    Check (Recorded v s note) := do
  let candidate ← certified (Submission.validate v s)
  recordCandidate v s note candidate.val (strategy candidate.val candidate.property)

/-- Both append commands authenticate the extended packet in full replay
    order. The locked bytes, authority inputs and exact earlier rows
    come from this request's already authenticated prefix. -/
def withTimeline {y : AdmissionWire.Input} (v : AdmissionReport.Checked .test pin code x false)
    (extension : DefinitionTimeline.AppendInputs x.rules x.rows y.rules y.rows)
    (resume : ∀ later, AdmissionAppend.fits y = true →
      DefinitionTimeline.verifyRows .test pin code y.rules y.rows false = .ok later →
      { w : AdmissionReport.Checked .test pin code y false //
        AdmissionReport.verify .test pin code y false = .ok w }) :
    Replay pin code y := fun packet same =>
  if bounded : AdmissionAppend.fits packet then
    have appended : DefinitionTimeline.AppendInputs x.rules x.rows packet.rules packet.rows :=
      same ▸ extension
    have eq := DefinitionTimeline.verifyAppend_eq v.timeline packet.rules packet.rows
      v.replayed appended
    match checked : DefinitionTimeline.verifyAppend v.timeline packet.rules packet.rows
        v.replayed appended with
    | .error e => ⟨.error e, (AdmissionAppend.rows_error bounded (eq.symm.trans checked)).symm⟩
    | .ok later => by
      subst packet
      let replay := resume later bounded (eq.symm.trans checked)
      exact ⟨.ok replay.val, replay.property.symm⟩
  else ⟨.error "limits.exceeded", (AdmissionAppend.over_limit bounded).symm⟩

theorem confirm_eq_full (v : AdmissionReport.Checked .test pin code x false)
    (entry : Bytes) (next : AdmissionWire.Input)
    (extension : next.rules.entries = x.rules.entries ++ [entry])
    (run : Replay pin code next) :
    confirm v entry next extension run = confirm v entry next extension := by
  have same : run = complete pin code := by
    funext packet eq
    exact Subtype.ext (run packet eq).property
  rw [same]

def afterBallot (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (note : Bytes)
    (prior : AdmissionReport.verify .test pin code x false = .ok v)
    (c : Submission.Candidate v s) (accepted : Submission.validate v s = .ok c) :
    Replay pin code (extend x s note) :=
  withTimeline v ⟨rfl, rfl, rfl, rfl, rfl, _, rfl, rfl⟩ fun later bounded checked =>
    have stable := DefinitionTimeline.same_rules v s c note checked
    AdmissionAppend.reuse v s c note later prior accepted
      bounded checked stable.1 stable.2.1 stable.2.2

theorem record_eq_full (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (note : Bytes)
    (prior : AdmissionReport.verify .test pin code x false = .ok v) :
    record v s note (afterBallot v s note prior) = record v s note := by
  have same : afterBallot v s note prior =
      fun _ _ => complete pin code := by
    funext c ok packet eq
    exact Subtype.ext (afterBallot v s note prior c ok packet eq).property
  rw [same]

-- Three changes of fixed-width counters cost no extra bytes. Drop the
-- SVB1 marker and replace the previous note before allocating the packet.
def checkSize (prefixSize ballotSize : Nat) (x : AdmissionWire.Input) (note : Bytes) :
    Check Unit :=
  require (prefixSize - x.rules.note.size + note.size + (ballotSize - 4) ≤
    DefinitionWire.maxBytes) "limits.exceeded"

def report {v : AdmissionReport.Checked .test pin code x false}
    {ballot : SubmissionWire.Input} (r : Recorded v ballot note) : Check String := do
  let some history := String.fromUTF8? (Log.base64 r.history) | throw "invalid-wire"
  let hex := Hash.Sha256.Hex.encode
  return (Json.mkObj [("check", toJson "recorded"),
    ("position", toJson v.timeline.checkpoint.checkpoint.size),
    ("tracker", toJson (hex ballot.decoded.id.val)),
    ("root", toJson (hex r.replay.timeline.checkpoint.checkpoint.root)),
    ("revision", toJson r.candidate.header.revision.toNat),
    ("history", toJson history), ("windowHead", r.toWitnessed.windowHead)]).compress

def check (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  require (input.size ≤ maxBytes) "limits.exceeded"
  let ((prefixBytes, ballotBytes, note), _) ← parse.run {input, remaining := maxBytes}
  let ballot ← SubmissionWire.read ballotBytes
  let x ← AdmissionWire.read prefixBytes
  checkSize prefixBytes.size ballotBytes.size x note
  let checked ← certified (AdmissionReport.verify .test pin code x)
  let v := checked.val
  let r ← record v ballot note (afterBallot v ballot note checked.property)
  report r

end SafeVote.Format2.Recording

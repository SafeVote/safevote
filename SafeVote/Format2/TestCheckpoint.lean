import SafeVote.Format2.PacketReader
import SafeVote.Log.Quorum
import SafeVote.Profile.Checked
import Lean.Data.Json

/-! Synthetic checkpoint signing for a caller-supplied roster. The operator
    authenticates the election and proposed history separately. Only public
    keys, times, checkpoint text and signatures enter this exchange. -/
namespace SafeVote.Format2.TestCheckpoint
open Profile PacketReader
open Lean (Json toJson)

structure Participant where
  name : Bytes
  key : Bytes
  time : Nat

/-- Three LF-terminated lines: origin, decimal size, base64 root. -/
private def textLimit := 255 + 16 + 44 + 3

private def rosterLimit := 4 + textLimit + 4 + Log.maxSignatures *
  (4 + 255 + 4 + Log.checkpointScheme.keySize + 4 + 8)

def maxBytes := rosterLimit + Log.maxSignatures * (4 + Log.checkpointScheme.signatureSize)
def partLimit := rosterLimit + 4 + 4 + Log.checkpointScheme.signatureSize

private def roster : Reader (Bytes × List Participant) := do
  let text ← frame textLimit
  let n ← count Log.maxSignatures
  let participants ← many n do
    let name ← frame 255
    let key ← frame Log.checkpointScheme.keySize
    let some time := Log.stamp (← frame 8) | throw "invalid-wire"
    pure (Participant.mk name key time)
  return (text, participants)

private def signature : Reader Bytes := do
  let sig ← frame Log.checkpointScheme.signatureSize
  unless sig.size == Log.checkpointScheme.signatureSize do throw "invalid-wire"
  return sig

private def endPacket : Reader Unit := do
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"

private def parse (finish : Bool) : Reader (Bytes × List Participant × List Bytes) := do
  let (text, participants) ← roster
  let signatures ← if finish then many participants.length signature else pure []
  endPacket
  return (text, participants, signatures)

/-- The exact prepare packet followed by the zero-based roster position
    (intake first) and a single untimed signature frame. -/
def parsePart : Reader (Bytes × List Participant × Nat × Bytes) := do
  let (text, participants) ← roster
  let index ← number
  let sig ← signature
  endPacket
  return (text, participants, index, sig)

private def bytes (raw : Bytes) : Check Json := do
  let some s := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return toJson s

/-- The exact printed bytes must verify for intake and every requested witness. -/
private def assemble (t : Log.CheckpointTrust) (text : Bytes) (participants : List Participant)
    (signatures : List Bytes) : Check {raw : Bytes // ∃ v, t.verify raw = .ok v} := do
  let lines := participants.zipWith (fun p sig =>
    Log.Line.mk p.name (Log.keyId p.name Log.checkpointType p.key)
      (Log.bigEndian 8 p.time ++ sig)) signatures
  let some note := Log.printNote ⟨text, lines⟩ | throw Log.Refusal.checkpoint
  match h : t.verify note with
  | .error reason => throw reason
  | .ok v => return ⟨note, v, h⟩

/-- All three operations validate the whole roster and the same canonical text. -/
def prepare (text : Bytes) (participants : List Participant) :
    Check (Log.CheckpointTrust × Log.Checkpoint) := do
  let intake :: witnesses := participants | throw Log.Refusal.definition
  let trust : Log.CheckpointTrust := ⟨intake.name, intake.key,
    witnesses.map (fun w => (w.name, w.key)), witnesses.length⟩
  require trust.ok Log.Refusal.definition
  let some c := Log.readCheckpoint text | throw Log.Refusal.checkpoint
  require (c.extensions.isEmpty && Log.printCheckpoint c == some text) Log.Refusal.checkpoint
  require (c.origin == trust.origin) Log.Refusal.origin
  return (trust, c)

def Participant.message (p : Participant) (c : Log.Checkpoint) (text : Bytes) : Bytes :=
  Log.message Log.checkpointType.form p.name p.time c text

def check (finish : Bool) (input : Bytes) : Check String := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  let ((text, participants, signatures), _) ← (parse finish).run {input}
  let (trust, c) ← prepare text participants
  if finish then
    let note ← assemble trust text participants signatures
    return (Json.mkObj [("note", ← bytes note.val)]).compress
  let messages ← participants.mapM fun p => bytes (p.message c text)
  return (Json.mkObj [("messages", toJson messages)]).compress

/-- A partial response authenticates just the selected line, never a quorum.
    The caller must pin the roster independently, as for prepare and finish. -/
def checkPart (input : Bytes) : Check String := do
  require (input.size ≤ partLimit) "limits.exceeded"
  let ((text, participants, index, sig), _) ← parsePart.run {input}
  let (_, c) ← prepare text participants
  let some p := participants[index]? | throw "invalid-wire"
  require (Log.partsOK Log.checkpointType p.key (p.message c text) sig) Log.Refusal.signature
  return (Json.mkObj [("verified", toJson true)]).compress

theorem prepare_ok {text : Bytes} {participants : List Participant}
    {t : Log.CheckpointTrust} {c : Log.Checkpoint} (ok : prepare text participants = .ok (t,c)) :
    t.ok = true ∧ Log.readCheckpoint text = some c ∧ c.extensions.isEmpty = true ∧
    Log.printCheckpoint c = some text ∧ c.origin = t.origin ∧
    ∃ intake witnesses, participants = intake :: witnesses ∧
      t = ⟨intake.name, intake.key, witnesses.map (fun w => (w.name, w.key)), witnesses.length⟩ := by
  unfold prepare at ok
  split at ok
  next =>
    obtain ⟨_,valid,ok⟩ := Checked.bind_ok.mp ok
    split at ok
    next cp read =>
      obtain ⟨_,canonical,ok⟩ := Checked.bind_ok.mp ok
      obtain ⟨_,origin,ok⟩ := Checked.bind_ok.mp ok
      obtain ⟨rfl,rfl⟩ := Prod.mk.inj (Checked.pure_ok.mp ok)
      obtain ⟨empty,printed⟩ := Bool.and_eq_true_iff.mp (Checked.require_ok.mp canonical)
      exact ⟨Checked.require_ok.mp valid, read, empty, eq_of_beq printed,
        eq_of_beq (Checked.require_ok.mp origin), _, _, rfl, rfl⟩
    next => cases ok
  next => cases ok

/-- A successful partial check selects the indexed participant in the
    prepared roster. Its exact key verifies the composite signature over
    its own name and time, the origin, and the complete tree from zero. -/
theorem checkPart_ok {input : Bytes} {reply : String} (ok : checkPart input = .ok reply) :
    input.size ≤ partLimit ∧ reply = (Json.mkObj [("verified", toJson true)]).compress ∧
    ∃ text participants index sig cursor t c, ∃ p : Participant,
      parsePart.run {input} = .ok ((text, participants, index, sig), cursor) ∧
      prepare text participants = .ok (t,c) ∧ participants[index]? = some p ∧
      Sig.verify (.composite Log.checkpointAlgorithm) p.key
        (Log.subtreeMessage p.name p.time c.origin 0 c.size c.root) sig Log.checkpointContext = true := by
  unfold checkPart at ok
  obtain ⟨_,bounded,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨⟨text,participants,index,sig⟩,cursor⟩,read,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨t,c⟩,ready,ok⟩ := Checked.bind_ok.mp ok
  dsimp only at ok
  split at ok
  next p selected =>
    obtain ⟨_,valid,ok⟩ := Checked.bind_ok.mp ok
    exact ⟨of_decide_eq_true (Checked.require_ok.mp bounded), (Checked.pure_ok.mp ok).symm,
      text, participants, index, sig, cursor, t, c, p, read, ready, selected,
      Log.checkpoint_verified (Checked.require_ok.mp valid)⟩
  next => cases ok

end SafeVote.Format2.TestCheckpoint

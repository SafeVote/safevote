import SafeVote.Format2.PacketReader
import SafeVote.Format2.DefinitionWire

/-! # SVB1 signed ballot candidate

The local signer returns one framed log entry followed by the same header,
credential and ordered parts as a ballot in SVA1. This reader checks framing
and canonical entry bytes. Admission must still bind those bytes to the body
and authenticate the ballot under the current witnessed election state. -/
namespace SafeVote.Format2.SubmissionWire
open Profile PacketReader

def maxBytes : Nat := DefinitionWire.maxBytes

structure Input where
  entry : Bytes
  body : LockedLog.Earlier
  decoded : LogEntry
  parsed : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ entry = .ok decoded

theorem Input.canonical (x : Input) : x.entry = LogEntry.codec.encode x.decoded :=
  (LogEntry.decode_ok x.parsed).1

private def parse : Reader Input := do
  unless (← number) == 0x53564231 do throw "invalid-wire"
  let entry ← frame Log.maxEntryBytes
  match parsed : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ entry with
  | .error code => throw code
  | .ok decoded =>
    let body ← ballot
    let s ← get
    unless s.pos == s.input.size do throw "invalid-wire"
    return ⟨entry, body, decoded, parsed⟩

def read (bytes : Bytes) : Check Input := do
  require (bytes.size ≤ maxBytes) "limits.exceeded"
  return (← parse.run {input := bytes, remaining := maxBytes}).1

private theorem parse_bind {α β : Type} (a : α) (f : α → Check β) :
    ((Except.ok a : Check α) >>= f) = f a := rfl

private theorem match_ok {x : Check LogEntry} {entry : LogEntry}
    {fail : ∀ msg, x = .error msg → Reader Input}
    {pass : ∀ candidate, x = .ok candidate → Reader Input}
    {start : Cursor} {result : Input × Cursor}
    (ok : x = .ok entry) (next : (pass entry ok).run start = .ok result) :
    (match (generalizing := false) h : x with
     | .error msg => fail msg h
     | .ok value => pass value h).run start = .ok result := by
  subst x
  exact next

private theorem read_ok (input : Bytes) (result : Input) (t : Cursor)
    (small : input.size ≤ maxBytes)
    (ok : parse.run {input, remaining := maxBytes} = .ok (result, t)) :
    read input = .ok result := by
  simp only [read, require, decide_eq_true small, ok, parse_bind, ↓reduceIte]
  rfl

-- Keep each continuation opaque during kernel replay. Simplifying every bind
-- together makes the independent checker normalize the much larger parser.
private theorem step {α β : Type} {first : Reader α} {a : α} {s t : Cursor}
    {k : α → Reader β} {goal : β × Cursor} (h : first.run s = .ok (a, t))
    (next : (k a).run t = .ok goal) : (first >>= k).run s = .ok goal := by
  rw [StateT.run_bind, h]
  exact next

/-- Compose successful reader steps, including the final EOF check. -/
theorem read_result (input e : Bytes) (ballotEntry : LogEntry) (b : LockedLog.Earlier)
    (u v t : Cursor) (small : input.size ≤ maxBytes)
    (magic : number.run {input, remaining := maxBytes} = .ok (0x53564231, u))
    (row : (frame Log.maxEntryBytes).run u = .ok (e, v))
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ e = .ok ballotEntry)
    (body : ballot.run v = .ok (b, t)) (done : t.pos = t.input.size) :
    read input = .ok ⟨e, b, ballotEntry, decoded⟩ := by
  apply read_ok input _ t small
  unfold parse
  apply step magic
  rw [ite_eq_left (beq_self_eq_true _)]
  apply step row
  apply match_ok decoded
  apply step body
  simp only [StateT.run_bind, StateT.run_get, pure_bind, done, beq_self_eq_true, ↓reduceIte]
  rfl

end SafeVote.Format2.SubmissionWire

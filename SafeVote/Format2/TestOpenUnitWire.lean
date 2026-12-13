import SafeVote.Format2.OpenCountDraft
import SafeVote.Format2.OpenTallyWire

/-! # One mixed unit in the integer open-tally rehearsal

The unit follows the SVU1 reader's three section counts. Adding it to a
prefix preserves the original closed history and signed sums. Replay must
produce an open-count statement under the caller's two election pins. -/
namespace SafeVote.Format2.TestOpenUnitWire
open Profile

private def frame (out field : Bytes) : Bytes := out ++ fixed 4 field.size ++ field

private def attachment (out : Bytes) (row : OpenRow.Attachment) : Bytes :=
  row.chunks.foldl frame (frame (frame out row.entry) row.body ++ fixed 4 row.chunks.size)

def encode (mix openings : List OpenRow.Attachment) (reports : Array BallotsRow.Attachment) : Bytes :=
  let header := fixed 4 mix.length ++ fixed 4 openings.length ++ fixed 4 reports.size
  let rows := openings.foldl attachment (mix.foldl attachment header)
  reports.foldl (fun out r => frame (frame out r.entry) r.body) rows

/-- Change the four-byte unit count, preserving all the other original bytes. -/
def withUnit (prior unit : Bytes) : Bytes :=
  prior.extract 0 8 ++ fixed 4 1 ++ prior.extract 12 prior.size ++ unit

private def unsigned (x : OpenTally.Input) : Bool := x.counts.isEmpty && x.note.isEmpty

local instance : DecidableEq TallyLog.Row := by
  intro x y
  cases x; cases y
  simp only [TallyLog.Row.mk.injEq]
  infer_instance

/-- Read the actual packet before and after insertion. The witness checkpoint
    and count signatures are obtained later, after the open count is reviewed. -/
def append (pin code : Digest) (prior unit : Bytes) : Check Bytes := do
  require (prior.size + unit.size ≤ OpenTallyWire.maxBytes) "limits.exceeded"
  let (closed, before) ← OpenTallyWire.unpack prior
  require (before.units.isEmpty && unsigned before) "tally.suffix"
  let packet := withUnit prior unit
  let (history, x) ← OpenTallyWire.unpack packet
  require (history == closed && decide (x.sums = before.sums) &&
    x.units.length == 1 && unsigned x) "invalid-wire"
  let .statement _ ← OpenCountDraft.next pin code history x | throw "tally.rows"
  return packet

/-- The exact returned bytes contain one unit with the original signed sums and
    closed history. The ordinary count-draft verifier accepts them and produces
    a signing statement under the supplied pins. -/
theorem append_ok {pin code prior unit packet} (ok : append pin code prior unit = .ok packet) :
    packet = withUnit prior unit ∧
    ∃ history before x statement,
      OpenTallyWire.unpack prior = .ok (history, before) ∧
      before.units.isEmpty = true ∧ before.counts.isEmpty = true ∧ before.note.isEmpty = true ∧
      OpenTallyWire.unpack packet = .ok (history, x) ∧ x.sums = before.sums ∧
      x.units.length = 1 ∧ x.counts.isEmpty = true ∧ x.note.isEmpty = true ∧
      OpenCountDraft.next pin code history x = .ok (.statement statement) := by
  unfold append at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨history, before⟩, priorRead, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, shape, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨actual, x⟩, packetRead, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, same, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨step, verified, ok⟩ := Checked.bind_ok.mp ok
  have a := Checked.require_ok.mp shape
  have b := Checked.require_ok.mp same
  simp only [unsigned, Bool.and_eq_true, beq_iff_eq, decide_eq_true_eq] at a b
  obtain ⟨⟨⟨rfl, sums⟩, one⟩, counts, note⟩ := b
  cases step with
  | checkpoint _ => contradiction
  | statement statement =>
    cases Checked.pure_ok.mp ok
    exact ⟨rfl, actual, before, x, statement, priorRead, a.1, a.2.1, a.2.2,
      packetRead, sums, one, counts, note, verified⟩

end SafeVote.Format2.TestOpenUnitWire

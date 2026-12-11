import SafeVote.Format2.AdmissionReadback
import SafeVote.Format2.AmendedTally
import SafeVote.Format2.OpeningReport

/-! # Producer readback for the framed public reports

Each encoder uses the recorder's SVA1 encoder for its nested history. Packet
bounds suffice for framing. Authentication still runs under the caller's pins. -/
namespace SafeVote.Format2
open Profile PacketReader

namespace ReportBytes

def field (b tail : Bytes) : Bytes := fixed 4 b.size ++ (b ++ tail)

def envelope (tag count : Nat) (first rest : Bytes) : Bytes :=
  fixed 4 tag ++ (fixed 4 count ++ field first rest)

private theorem step {α β : Type} {r : Reader α} {a : α} {s t : Cursor}
    {k : α → Reader β} {goal : β × Cursor} (h : r.run s = .ok (a,t))
    (next : (k a).run t = .ok goal) : (r >>= k).run s = .ok goal := by
  rw [StateT.run_bind, h]
  exact next

private theorem lift_ok {α : Type} {c : Check α} {a : α} (h : c = .ok a) (s : Cursor) :
    (liftM c : Reader α).run s = .ok (a,s) := by subst c; rfl

private theorem envelope_start {tag n cap : Nat} {first rest : Bytes}
    (size : (envelope tag n first rest).size ≤ DefinitionWire.maxBytes)
    (validTag : tag < 256^4) (countFit : cap < 256^4) (countOk : n ≤ cap)
    (firstOk : first.size ≤ DefinitionWire.maxBytes) :
    let s : Cursor := {input := envelope tag n first rest, remaining := DefinitionWire.maxBytes}
    ∃ a b t, number.run s = .ok (tag,a) ∧ (count cap).run a = .ok (n,b) ∧
      (frame DefinitionWire.maxBytes).run b = .ok (first,t) ∧ Remaining t rest := by
  intro s
  have h : Remaining s (envelope tag n first rest) :=
    ⟨⟨.empty, by simp [s], rfl⟩, size, Nat.le_refl _⟩
  unfold envelope at h
  obtain ⟨a, ra, ha, _⟩ := read_number h validTag
  obtain ⟨b, rb, hb, _⟩ := read_count ha (by omega) countOk
  obtain ⟨t, rt, ht, _⟩ := read_frame hb firstOk
  exact ⟨a,b,t,ra,rb,rt,ht⟩

private theorem fields {s : Cursor} {bodies : List Bytes}
    (h : Remaining s (bodies.foldr field .empty))
    (small : ∀ b ∈ bodies, b.size ≤ headerLimit) :
    ∃ t, (many bodies.length (frame headerLimit)).run s = .ok (bodies,t) ∧
      t.pos = t.input.size := by
  obtain ⟨t, r, done, _⟩ := read_uncharged h (r := frame headerLimit)
    (fun b hb _ _ left _ => read_frame left (small b hb))
  exact ⟨t,r,done.done⟩

end ReportBytes

namespace OpeningReport

def encode (x : AdmissionWire.Input) (bodies : List Bytes) : Bytes :=
  ReportBytes.envelope 0x53564f31 bodies.length (Recording.encode x)
    (bodies.foldr ReportBytes.field .empty)

theorem read_encode {x : AdmissionWire.Input} {bodies : List Bytes}
    (history : Recording.AdmissionBounded x) (size : (encode x bodies).size ≤ DefinitionWire.maxBytes)
    (countOk : bodies.length ≤ 128) (small : ∀ b ∈ bodies, b.size ≤ headerLimit) :
    read (encode x bodies) = .ok (x,bodies) := by
  obtain ⟨a,b,c,magic,num,first,rest⟩ := ReportBytes.envelope_start size (by decide) (by decide) countOk history.size
  obtain ⟨t,last,done⟩ := ReportBytes.fields rest small
  unfold read
  apply Checked.bind_ok.mpr
  refine ⟨(), Checked.require_ok.mpr (decide_eq_true size), ?_⟩
  refine Checked.bind_ok.mpr ⟨((Recording.encode x,bodies),t), ?_, ?_⟩
  · apply ReportBytes.step magic
    rw [ite_eq_left (beq_self_eq_true _)]
    apply ReportBytes.step num
    apply ReportBytes.step first
    apply ReportBytes.step last
    apply ReportBytes.step (show (get : Reader Cursor).run t = .ok (t,t) from rfl)
    rw [ite_eq_left (beq_iff_eq.mpr done)]
    rfl
  · simp [Recording.read_encode history, bind, Except.bind]
    rfl

/-- The actual verifier and reporter receive every body in the supplied order,
    including the empty or subthreshold cases. Their refusals are preserved. -/
theorem check_encode {x : AdmissionWire.Input} {bodies : List Bytes}
    {mode : UInt32} (pin code : Digest) (valid : mode ≤ 1)
    (history : Recording.AdmissionBounded x) (size : (encode x bodies).size ≤ DefinitionWire.maxBytes)
    (countOk : bodies.length ≤ 128) (small : ∀ b ∈ bodies, b.size ≤ headerLimit) :
    check mode pin.val code.val (encode x bodies) =
      (verify (if mode == 0 then .test else .live) pin code x bodies >>= report) := by
  simp [check, DefinitionReport.digest, pin.property, code.property, read_encode history size countOk small,
    require, valid, bind, Except.bind]

end OpeningReport

namespace AmendedCanvass

def encode (x : Input) : Bytes :=
  ReportBytes.envelope 0x53564331 x.bodies.length (Recording.encode x.admission)
    (x.bodies.foldr ReportBytes.field .empty)

structure Bounded (x : Input) : Prop where
  admission : Recording.AdmissionBounded x.admission
  size : (encode x).size ≤ DefinitionWire.maxBytes
  count : x.bodies.length ≤ 256
  fields : ∀ b ∈ x.bodies, b.size ≤ headerLimit

theorem read_encode {x : Input} (h : Bounded x) : read (encode x) = .ok x := by
  obtain ⟨a,b,c,magic,num,first,rest⟩ := ReportBytes.envelope_start h.size
    (by decide) (by decide) h.count h.admission.size
  obtain ⟨t,last,done⟩ := ReportBytes.fields rest h.fields
  unfold read
  refine Checked.bind_ok.mpr ⟨(), Checked.require_ok.mpr (decide_eq_true h.size), ?_⟩
  refine Checked.bind_ok.mpr ⟨(x,t), ?_, rfl⟩
  apply ReportBytes.step magic
  rw [ite_eq_left (beq_self_eq_true _)]
  apply ReportBytes.step num
  apply ReportBytes.step first
  apply ReportBytes.step (ReportBytes.lift_ok (Recording.read_encode h.admission) c)
  apply ReportBytes.step last
  apply ReportBytes.step (show (get : Reader Cursor).run t = .ok (t,t) from rfl)
  rw [ite_eq_left (beq_iff_eq.mpr done)]
  rfl

/-- Checking the produced bytes returns the report of the authorized canvass,
    or the same refusal as direct verification of these exact inputs. -/
theorem check_encode {x : Input} {mode : UInt32} (pin code : Digest) (valid : mode ≤ 1)
    (h : Bounded x) : check mode pin.val code.val (encode x) =
      (verify (if mode == 0 then .test else .live) pin code x >>= fun v => pure (report v)) := by
  simp [check, DefinitionReport.digest, pin.property, code.property, read_encode h, require,
    valid, bind, Except.bind]

end AmendedCanvass

namespace AmendedTally

private def rowBytes (r : TallyLog.Row) (tail : Bytes) : Bytes :=
  ReportBytes.field r.raw (ReportBytes.field r.body tail)

def encode (base : AmendedCanvass.Input) (s : TallyLog.Input) : Bytes :=
  ReportBytes.envelope 0x53565831 s.rows.length (AmendedCanvass.encode base)
    (ReportBytes.field s.note (s.rows.foldr rowBytes .empty))

private theorem read_row (r : TallyLog.Row) (small : r.raw.size ≤ Log.maxEntryBytes ∧
    r.body.size ≤ DefinitionWire.maxBytes) :
    Reads (do return TallyLog.Row.mk (← frame Log.maxEntryBytes) (← frame DefinitionWire.maxBytes))
      rowBytes (fun _ => 0) r := by
  intro s tail h _
  obtain ⟨u,a,rest,pu⟩ := read_frame (tail := ReportBytes.field r.body tail) h small.1
  obtain ⟨v,b,done,pv⟩ := read_frame (tail := tail) rest small.2
  refine ⟨v,?_,done,pv.trans pu⟩
  apply ReportBytes.step a
  apply ReportBytes.step b
  rfl

/-- The real checked reader verifies the original canvass and tally in order,
    with the original note and every count entry/body pair. -/
theorem read_encode (mode : Definition.Mode) (pin code : Digest)
    (base : AmendedCanvass.Input) (s : TallyLog.Input) (closed : AmendedCanvass.Bounded base)
    (size : (encode base s).size ≤ DefinitionWire.maxBytes) (countOk : s.rows.length ≤ 256)
    (noteOk : s.note.size ≤ Log.maxNoteBytes) (small : ∀ r ∈ s.rows,
      r.raw.size ≤ Log.maxEntryBytes ∧ r.body.size ≤ DefinitionWire.maxBytes) :
    read mode pin code (encode base s) = (do
      let v ← AmendedCanvass.verify mode pin code base
      let t ← verify v s
      return ⟨base,s,v,t⟩) := by
  obtain ⟨a,b,c,magic,num,first,rest⟩ := ReportBytes.envelope_start size
    (by decide) (by decide) countOk closed.size
  obtain ⟨d,note,hr,_⟩ := read_frame (tail := s.rows.foldr rowBytes .empty) rest noteOk
  obtain ⟨t,rows,done,_⟩ := read_uncharged hr (fun r hr => read_row r (small r hr))
  have parsed : _ := ReportBytes.lift_ok (AmendedCanvass.read_encode closed) c
  unfold read
  generalize eq : StateT.run (_ : Reader (AmendedCanvass.Input × TallyLog.Input)) {input := encode base s, remaining := DefinitionWire.maxBytes} = out
  have wire : out = .ok ((base,s),t) := by
    rw [← eq]
    apply ReportBytes.step magic
    rw [ite_eq_left (beq_self_eq_true _)]
    apply ReportBytes.step num
    apply ReportBytes.step first
    apply ReportBytes.step parsed
    apply ReportBytes.step note
    apply ReportBytes.step rows
    apply ReportBytes.step (show (get : Reader Cursor).run t = .ok (t,t) from rfl)
    rw [ite_eq_left (beq_iff_eq.mpr done.done)]
    rfl
  rw [wire, require, ite_eq_left (decide_eq_true size)]
  rfl

end AmendedTally

end SafeVote.Format2

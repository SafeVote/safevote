import SafeVote.Profile.FixedDecode
import SafeVote.Format2.PacketReader
import SafeVote.Format2.DefinitionWire

/-! # Reading consecutive counted frames in SVA1 and SVB1

Track the untouched byte suffix and the independent aggregate part budget
through each item. The byte layouts are proof-only views of existing encoders. -/
namespace SafeVote.Format2.PacketReader
open Profile

private theorem ok_bind {α β : Type} (a : α) (f : α → Check β) :
    ((Except.ok a : Check α) >>= f) = f a := rfl

/-- The cursor points immediately after a consumed prefix. The byte budget
    covers the entire suffix, even though length words are not charged. -/
def Remaining (s : Cursor) (tail : Bytes) : Prop :=
  (∃ pre : Bytes, s.input = pre ++ tail ∧ s.pos = pre.size) ∧
  tail.size ≤ s.remaining ∧ s.remaining ≤ DefinitionWire.maxBytes

private theorem Remaining.cut {s : Cursor} {field tail : Bytes}
    (h : Remaining s (field ++ tail)) :
    s.input.extract s.pos (s.pos + field.size) = field ∧
    s.pos + field.size ≤ s.input.size ∧ field.size ≤ s.remaining ∧
    (∃ pre : Bytes, s.input = pre ++ tail ∧ s.pos + field.size = pre.size) := by
  obtain ⟨⟨pre, data, pos⟩, small, _⟩ := h
  rw [ByteArray.size_append] at small
  rw [data, pos]
  refine ⟨?_, by rw [ByteArray.size_append, ByteArray.size_append]; omega, by omega, pre ++ field,
    ByteArray.append_assoc.symm, ByteArray.size_append.symm⟩
  have split := ByteArray.extract_append_size_add (a := pre) (b := field ++ tail)
    (i := 0) (j := field.size)
  rw [Nat.add_zero, ByteArray.extract_append_eq_left rfl] at split
  exact split

theorem read_number {s : Cursor} {n : Nat} {tail : Bytes}
    (h : Remaining s (fixed 4 n ++ tail)) (fit : n < 256^4) :
    ∃ t, number.run s = .ok (n, t) ∧ Remaining t tail ∧ t.parts = s.parts := by
  obtain ⟨word, avail, _, left⟩ := h.cut
  rw [fixed_size] at word avail left
  refine ⟨{s with pos := s.pos + 4}, ?_, ⟨left, ?_, h.2.2⟩, rfl⟩
  · simp only [number, StateT.run_bind, StateT.run_get, pure_bind, ite_eq_left avail,
      StateT.run_set, StateT.run_pure, HistoryWire.word, word, num_fixed fit]
    rfl
  · exact Nat.le_trans (by rw [ByteArray.size_append]; omega) h.2.1

theorem read_count {s : Cursor} {n cap : Nat} {tail : Bytes}
    (h : Remaining s (fixed 4 n ++ tail)) (fit : n < 256^4) (small : n ≤ cap) :
    ∃ t, (count cap).run s = .ok (n, t) ∧ Remaining t tail ∧ t.parts = s.parts := by
  obtain ⟨t, read, rest, ps⟩ := read_number h fit
  refine ⟨t, ?_, rest, ps⟩
  simp only [count, StateT.run_bind, read, ok_bind, ite_eq_left small]
  rfl

theorem read_frame {s : Cursor} {field tail : Bytes} {cap : Nat}
    (h : Remaining s (fixed 4 field.size ++ (field ++ tail))) (small : field.size ≤ cap) :
    ∃ t, (frame cap).run s = .ok (field, t) ∧ Remaining t tail ∧ t.parts = s.parts := by
  have size := Nat.le_trans h.2.1 h.2.2
  rw [ByteArray.size_append, ByteArray.size_append] at size
  have fit : field.size < 256 ^ 4 := by
    have : DefinitionWire.maxBytes < 256 ^ 4 := by decide
    omega
  obtain ⟨t, read, rest, ps⟩ := read_count h fit small
  obtain ⟨value, avail, budget, left⟩ := rest.cut
  refine ⟨{t with pos := t.pos + field.size, remaining := t.remaining - field.size},
    ?_, ⟨left, ?_, ?_⟩, ps⟩
  · simp only [frame, StateT.run_bind, read, StateT.run_get, StateT.run_set, StateT.run_pure,
      ok_bind, pure_bind, ↓reduceIte, budget, avail, value]
    rfl
  · have enough := rest.2.1
    rw [ByteArray.size_append] at enough
    exact Nat.le_sub_of_add_le (by omega)
  · exact Nat.le_trans (Nat.sub_le ..) rest.2.2

theorem Remaining.done {s : Cursor} (h : Remaining s .empty) : s.pos = s.input.size := by
  obtain ⟨⟨_, input, pos⟩, _⟩ := h
  simp [input, pos]

noncomputable abbrev framed (b tail : Bytes) : Bytes := fixed 4 b.size ++ (b ++ tail)

/-- One read consumes its encoded item and exactly its share of the part budget. -/
def Reads {α : Type} (r : Reader α) (write : α → Bytes → Bytes)
    (cost : α → Nat) (a : α) : Prop :=
  ∀ {s : Cursor} {tail : Bytes}, Remaining s (write a tail) → cost a ≤ s.parts →
    ∃ t, r.run s = .ok (a, t) ∧ Remaining t tail ∧ t.parts + cost a = s.parts

private theorem read_loop {α : Type} {r : Reader α} {write : α → Bytes → Bytes}
    {cost : α → Nat} {xs : List α} {s : Cursor} {tail : Bytes}
    (h : Remaining s (xs.foldr write tail)) (item : ∀ a ∈ xs, Reads r write cost a)
    (room : (xs.map cost).sum ≤ s.parts) (start : Nat) (acc : List α) :
    ∃ t, (forIn (List.range' start xs.length) acc (fun _ old => do
      let next ← r
      pure (ForInStep.yield (next :: old)))).run s = .ok (xs.reverse ++ acc, t) ∧
      Remaining t tail ∧ t.parts + (xs.map cost).sum = s.parts := by
  induction xs generalizing start s acc with
  | nil => exact ⟨s, rfl, h, rfl⟩
  | cons x xs ih =>
    simp only [List.map_cons, List.sum_cons] at room ⊢
    obtain ⟨u, read, left, used⟩ := item x (by simp) (tail := xs.foldr write tail) h (by omega)
    obtain ⟨t, run, rest, parts⟩ := ih left (fun a mem => item a (List.mem_cons_of_mem _ mem))
      (by omega) (start + 1) (x :: acc)
    refine ⟨t, ?_, rest, by omega⟩
    simp only [List.length_cons, List.range'_succ, List.forIn_cons, StateT.run_bind, read,
      ok_bind, StateT.run_pure, pure_bind, List.reverse_cons, List.append_assoc,
      List.singleton_append]
    exact run

theorem read_many {α : Type} {r : Reader α} {write : α → Bytes → Bytes}
    {cost : α → Nat} {xs : List α} {s : Cursor} {tail : Bytes}
    (h : Remaining s (xs.foldr write tail)) (item : ∀ a ∈ xs, Reads r write cost a)
    (room : (xs.map cost).sum ≤ s.parts) :
    ∃ t, (many xs.length r).run s = .ok (xs, t) ∧
      Remaining t tail ∧ t.parts + (xs.map cost).sum = s.parts := by
  obtain ⟨t, run, rest, used⟩ := read_loop h item room 0 []
  refine ⟨t, ?_, rest, used⟩
  simp only [many, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one, StateT.run_bind, run, ok_bind,
    List.append_nil, List.reverse_reverse]
  rfl

theorem read_uncharged {α : Type} {r : Reader α} {write : α → Bytes → Bytes}
    {xs : List α} {s : Cursor} {tail : Bytes} (h : Remaining s (xs.foldr write tail))
    (item : ∀ a ∈ xs, Reads r write (fun _ => 0) a) :
    ∃ t, (many xs.length r).run s = .ok (xs, t) ∧ Remaining t tail ∧ t.parts = s.parts := by
  have zero : (xs.map (fun _ => 0 : α → Nat)).sum = 0 := by
    clear h item
    induction xs <;> simp_all
  simpa only [zero, Nat.add_zero] using read_many h item (by rw [zero]; omega)

noncomputable abbrev framedBallot (b : LockedLog.Earlier) (tail : Bytes) : Bytes :=
  framed b.header (framed b.credential (fixed 4 b.parts.length ++ b.parts.foldr framed tail))

theorem read_ballot (b : LockedLog.Earlier) (header : b.header.size ≤ headerLimit)
    (credential : b.credential.size ≤ headerLimit) (count : b.parts.length ≤ 256)
    (small : ∀ p ∈ b.parts, p.size ≤ BallotPart.maxBytes) :
    Reads ballot framedBallot (fun x => x.parts.length) b := by
  intro s tail h room
  change b.parts.length ≤ s.parts at room
  obtain ⟨u, hu, a, pa⟩ := read_frame (field := b.header)
    (tail := framed b.credential (fixed 4 b.parts.length ++ b.parts.foldr framed tail)) h header
  obtain ⟨v, hv, d, pd⟩ := read_frame (field := b.credential)
    (tail := fixed 4 b.parts.length ++ b.parts.foldr framed tail) a credential
  obtain ⟨w, hw, rest, pw⟩ := read_count d (by omega) count
  have fits : b.parts.length ≤ w.parts := by omega
  let next := {w with parts := w.parts - b.parts.length}
  obtain ⟨t, read, done, used⟩ := read_uncharged (s := next)
    (r := frame BallotPart.maxBytes) rest (fun p hp _ _ left _ => read_frame left (small p hp))
  refine ⟨t, ?_, done, ?_⟩
  · unfold next at read
    simp only [ballot, StateT.run_bind, hu, hv, hw, ok_bind, StateT.run_get, pure_bind,
      ite_eq_left fits, StateT.run_set, read]
    rfl
  · change t.parts + b.parts.length = s.parts
    dsimp [next] at used
    omega

end SafeVote.Format2.PacketReader

import SafeVote.Format2.PacketReader
import SafeVote.Profile.Checked

/-! # Extending a bounded reader's input

A successful step reads exactly the same value on a longer input. The
cursor still points at the end of the same field with the same remaining
byte and part budgets. This is a property of the shared reader steps,
before a packet-specific EOF check. -/
namespace SafeVote.Format2.PacketReader
open Profile

noncomputable abbrev Cursor.extend (s : Cursor) (tail : Bytes) : Cursor :=
  {s with input := s.input ++ tail}

def Stable {α : Type} (r : Reader α) : Prop :=
  ∀ {s t : Cursor} {a : α}, r.run s = .ok (a, t) →
    t.input = s.input ∧ s.pos ≤ t.pos ∧
    ∀ tail : Bytes, r.run (s.extend tail) = .ok (a, t.extend tail)

variable {α β : Type} {r : Reader α}

theorem Stable.bind (hr : Stable r) {k : α → Reader β} (hk : ∀ a, Stable (k a)) :
    Stable (r >>= k) := by
  intro s t a ok
  rw [StateT.run_bind] at ok
  obtain ⟨⟨b, u⟩, first, last⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨input, pos, left⟩ := hr first
  obtain ⟨input', pos', right⟩ := hk b last
  refine ⟨input'.trans input, Nat.le_trans pos pos', fun tail => ?_⟩
  rw [StateT.run_bind, left tail]
  exact right tail

theorem Stable.pure (a : α) : Stable (pure a) := by
  intro s t b ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  exact ⟨rfl, Nat.le_refl _, fun _ => rfl⟩

private theorem cut (b tail : Bytes) (i j : Nat) (ok : j ≤ b.size) :
    (b ++ tail).extract i j = b.extract i j := by
  rw [ByteArray.extract_append, Nat.sub_eq_zero_of_le ok]
  rw [(ByteArray.extract_eq_empty_iff (b := tail) (j := 0)).mpr (by simp), ByteArray.append_empty]

theorem stable_number : Stable number := by
  intro s t n ok
  simp only [number, StateT.run_bind, StateT.run_get, pure_bind] at ok
  split at ok <;> try contradiction
  rename_i room
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  refine ⟨rfl, Nat.le_add_right .., fun tail => ?_⟩
  have enough := Nat.le_trans room (Nat.le_add_right _ tail.size)
  simp only [number, StateT.run_bind, StateT.run_get, pure_bind, Cursor.extend, ByteArray.size_append,
    enough, ↓reduceIte, HistoryWire.word, cut _ _ _ _ room]
  rfl

theorem stable_count (cap : Nat) : Stable (count cap) := by
  unfold count
  refine stable_number.bind fun n => ?_
  split
  · exact Stable.pure n
  · intro _ _ _ ok; contradiction

theorem stable_frame (cap : Nat) (budgeted := true) : Stable (frame cap budgeted) := by
  unfold frame
  refine Stable.bind (stable_count cap) fun n => ?_
  intro s t b ok
  simp only [StateT.run_bind, StateT.run_get, pure_bind] at ok
  generalize cost : (if budgeted then n else 0) = charge at ok
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  rename_i budget room
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  refine ⟨rfl, Nat.le_add_right .., fun tail => ?_⟩
  have enough := Nat.le_trans room (Nat.le_add_right _ tail.size)
  simp only [StateT.run_bind, StateT.run_get, pure_bind, Cursor.extend, ByteArray.size_append,
    budget, enough, ↓reduceIte, cut _ _ _ _ room]
  rfl

private theorem stable_loop (hr : Stable r) (xs : List Nat) (acc : List α) :
    Stable (forIn xs acc fun _ old => do
      let a ← r
      pure (ForInStep.yield (a :: old))) := by
  induction xs generalizing acc with
  | nil => exact Stable.pure acc
  | cons _ _ ih =>
    rw [List.forIn_cons, bind_assoc]
    refine hr.bind fun a => ?_
    rw [pure_bind]
    exact ih (a :: acc)

theorem Stable.many (hr : Stable r) (n : Nat) : Stable (PacketReader.many n r) := by
  simp only [PacketReader.many, Std.Legacy.Range.forIn_eq_forIn_range']
  exact Stable.bind (stable_loop hr _ []) fun _ => Stable.pure _

theorem stable_ballot : Stable ballot := by
  unfold ballot
  refine Stable.bind (stable_frame headerLimit) fun _ =>
    Stable.bind (stable_frame headerLimit) fun _ => Stable.bind (stable_count 256) fun n => ?_
  intro s t b ok
  simp only [StateT.run_bind, StateT.run_get, pure_bind] at ok
  split at ok <;> try contradiction
  rename_i budget
  simp only [StateT.run_bind, StateT.run_set, pure_bind] at ok
  obtain ⟨⟨parts, u⟩, first, last⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj last)
  obtain ⟨input, pos, more⟩ := Stable.many (stable_frame BallotPart.maxBytes) n first
  refine ⟨input, pos, fun tail => ?_⟩
  simp only [StateT.run_bind, StateT.run_get, pure_bind, Cursor.extend, budget, ↓reduceIte,
    StateT.run_set]
  unfold Cursor.extend at more
  rw [more tail]
  rfl

/-- A successful complete reader leaves the cursor at the original EOF.
    Any nonempty suffix is refused, even when the new input also fits. -/
def Exact (r : Reader α) : Prop :=
  ∀ {s t : Cursor} {a : α}, r.run s = .ok (a, t) →
    t.input = s.input ∧ t.pos = s.input.size ∧
    ∀ tail : Bytes, 0 < tail.size → r.run (s.extend tail) = .error "invalid-wire"

theorem Stable.exact_bind (hr : Stable r) {k : α → Reader β} (hk : ∀ a, Exact (k a)) :
    Exact (r >>= k) := by
  intro s t a ok
  rw [StateT.run_bind] at ok
  obtain ⟨⟨b, u⟩, first, last⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨input, _, left⟩ := hr first
  obtain ⟨input', pos, right⟩ := hk b last
  refine ⟨input'.trans input, by rw [pos, input], fun tail nonempty => ?_⟩
  rw [StateT.run_bind, left tail]
  exact right tail nonempty

theorem exact_eof (a : α) :
    Exact (do
      let s ← get
      unless s.pos == s.input.size do throw "invalid-wire"
      return a) := by
  intro s t b ok
  simp only [StateT.run_bind, StateT.run_get, pure_bind] at ok
  split at ok <;> try contradiction
  rename_i done
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  have pos := eq_of_beq done
  refine ⟨rfl, pos, fun tail nonempty => ?_⟩
  have extra : (s.pos == s.input.size + tail.size) = false := by
    rw [beq_eq_false_iff_ne]; omega
  simp only [StateT.run_bind, StateT.run_get, pure_bind, Cursor.extend,
    ByteArray.size_append, extra, Bool.false_eq_true, ↓reduceIte]
  rfl

end SafeVote.Format2.PacketReader

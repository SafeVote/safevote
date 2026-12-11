import SafeVote.Format2.PacketReader
import SafeVote.Profile.Checked

/-! # Bounds recovered from successful counted reads

The independent part allowance is neither reset at the start of a ballot
nor charged for other fields. Track its exact consumption through the
reader loop, including a loop of ballots and each nested loop of parts. -/

namespace SafeVote.Format2.PacketReader
open Profile

variable {α β : Type} {r : Reader α} {s t : Cursor} {a : α} {b : β}

theorem unbind {k : α → Reader β} (ok : (r >>= k).run s = .ok (b, t)) :
    ∃ x u, r.run s = .ok (x, u) ∧ (k x).run u = .ok (b, t) := by
  rw [StateT.run_bind] at ok
  obtain ⟨⟨x,u⟩, first, last⟩ := Checked.bind_ok.mp ok
  exact ⟨x, u, first, last⟩

theorem number_parts {n : Nat} (ok : number.run s = .ok (n, t)) : t.parts = s.parts := by
  simp only [number, StateT.run_bind, StateT.run_get, pure_bind] at ok
  split at ok <;> try contradiction
  obtain ⟨_, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  rfl

theorem count_bounds {n cap : Nat} (ok : (count cap).run s = .ok (n, t)) :
    n ≤ cap ∧ t.parts = s.parts := by
  unfold count at ok
  obtain ⟨m, u, first, ok⟩ := unbind ok
  split at ok <;> try contradiction
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  exact ⟨by assumption, number_parts first⟩

theorem frame_bounds {field : Bytes} {cap : Nat} (ok : (frame cap).run s = .ok (field, t)) :
    field.size ≤ cap ∧ t.parts = s.parts := by
  unfold frame at ok
  obtain ⟨n, u, first, ok⟩ := unbind ok
  have bounds := count_bounds first
  simp only [StateT.run_bind, StateT.run_get, pure_bind, ↓reduceIte] at ok
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  exact ⟨by rw [ByteArray.size_extract]; omega, bounds.2⟩

def Measures (r : Reader α) (P : α → Prop) (cost : α → Nat) : Prop :=
  ∀ {s t : Cursor} {a}, r.run s = .ok (a, t) → P a ∧ t.parts + cost a = s.parts

variable {P : α → Prop} {cost : α → Nat}

private theorem loop_bounds (step : Measures r P cost) (xs : List Nat) (acc : List α)
    {out : List α} (items : ∀ x ∈ acc, P x)
    (ok : (forIn xs acc fun _ old => do
      let next ← r
      pure (ForInStep.yield (next :: old))).run s = .ok (out, t)) :
    out.length = xs.length + acc.length ∧ (∀ a ∈ out, P a) ∧
      t.parts + (out.map cost).sum = s.parts + (acc.map cost).sum := by
  induction xs generalizing acc s with
  | nil =>
    obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
    exact ⟨by simp, items, rfl⟩
  | cons i xs ih =>
    rw [List.forIn_cons, bind_assoc] at ok
    obtain ⟨x, u, first, rest⟩ := unbind ok
    rw [pure_bind] at rest
    obtain ⟨px, used⟩ := step first
    obtain ⟨len, each, parts⟩ := ih (x :: acc) (by simp [px]; exact items) rest
    simp only [List.map_cons, List.sum_cons, List.length_cons] at len parts ⊢
    exact ⟨by omega, each, by omega⟩

theorem Measures.many {n : Nat} {xs : List α} (step : Measures r P cost)
    (ok : (PacketReader.many n r).run s = .ok (xs, t)) :
    xs.length = n ∧ (∀ a ∈ xs, P a) ∧ t.parts + (xs.map cost).sum = s.parts := by
  simp only [PacketReader.many, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one] at ok
  obtain ⟨out, u, loop, done⟩ := unbind ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj done)
  simpa using loop_bounds step _ _ (by simp) loop

theorem Measures.uncharged {n : Nat} {xs : List α} (step : Measures r P (fun _ => 0))
    (ok : (PacketReader.many n r).run s = .ok (xs, t)) :
    xs.length = n ∧ (∀ a ∈ xs, P a) ∧ t.parts = s.parts := by
  have zero (l : List α) : (l.map (fun _ => 0 : α → Nat)).sum = 0 := by
    induction l <;> simp_all
  simpa only [zero, Nat.add_zero] using step.many ok

def FitsBallot (b : LockedLog.Earlier) : Prop :=
  b.header.size ≤ headerLimit ∧ b.credential.size ≤ headerLimit ∧
  b.parts.length ≤ 256 ∧ ∀ p ∈ b.parts, p.size ≤ BallotPart.maxBytes

theorem ballot_bounds : Measures ballot FitsBallot (fun b => b.parts.length) := by
  intro s t b ok
  unfold ballot at ok
  obtain ⟨header, u, first, ok⟩ := unbind ok
  obtain ⟨credential, v, second, ok⟩ := unbind ok
  obtain ⟨n, w, third, ok⟩ := unbind ok
  simp only [StateT.run_bind, StateT.run_get, pure_bind] at ok
  split at ok <;> try contradiction
  simp only [StateT.run_bind, StateT.run_set, pure_bind] at ok
  obtain ⟨⟨parts, z⟩, fields, done⟩ := Checked.bind_ok.mp ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj done)
  have step : Measures (frame BallotPart.maxBytes) (fun b => b.size ≤ BallotPart.maxBytes)
      (fun _ => 0) := fun h => frame_bounds h
  obtain ⟨length, each, used⟩ := step.uncharged fields
  obtain ⟨hh, pu⟩ := frame_bounds first
  obtain ⟨cc, pv⟩ := frame_bounds second
  obtain ⟨nn, pw⟩ := count_bounds third
  refine ⟨⟨hh, cc, by simpa only [length] using nn, each⟩, ?_⟩
  dsimp only at used ⊢
  omega

end SafeVote.Format2.PacketReader

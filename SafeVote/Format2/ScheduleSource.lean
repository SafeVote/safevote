import SafeVote.Format2.SumCollect

/-! # Ballot indices in the signed schedule

Only ballot headers advance the evidence index. Every log row advances the
public position. The two counters agree through the header projection of
the preceding rows, even when decisions or replacements intervene. -/

namespace SafeVote.Format2.Lifecycle
open Profile

private def Located (rows : List RollPrefix.Row) (i : Nat) (b : Canvass.Ballot) : Prop :=
  ∃ row entry, rows[b.position]? = some row ∧
    LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry ∧
    entry.rowType.val = "ballot-header" ∧ Audit.subject entry = b.handle ∧
    entry.id.val = b.tracker ∧
    (LockedLog.publicHeaders ((rows.take b.position).map RollPrefix.Row.raw)).length = i

private def Aligned (rows prior : List RollPrefix.Row) (bs : List Canvass.Ballot) : Prop :=
  bs.length = (LockedLog.publicHeaders (prior.map RollPrefix.Row.raw)).length ∧
  ∀ i b, bs[i]? = some b → Located rows i b

variable {rows prior rest : List RollPrefix.Row} {row : RollPrefix.Row} {e : LogEntry}
  {bs : List Canvass.Ballot}

private theorem Aligned.skip (h : Aligned rows prior bs)
    (read : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok e)
    (other : e.rowType.val ≠ "ballot-header") :
    Aligned rows (prior ++ [row]) bs := by
  exact ⟨by simpa [LockedLog.publicHeaders, read, other] using h.1, h.2⟩

private theorem Aligned.push (h : Aligned rows prior bs) (all : rows = prior ++ row :: rest)
    (read : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok e)
    (kind : e.rowType.val = "ballot-header") :
    Aligned rows (prior ++ [row]) (bs ++ [⟨Audit.subject e, e.id.val, prior.length⟩]) := by
  refine ⟨by simpa [LockedLog.publicHeaders, read, kind] using h.1, ?_⟩
  intro i b hit
  by_cases lt : i < bs.length
  · rw [List.getElem?_append_left lt] at hit
    exact h.2 i b hit
  have lim := (List.getElem?_eq_some_iff.mp hit).choose
  simp only [List.length_append, List.length_cons, List.length_nil] at lim
  have eq : i = bs.length := by omega
  subst i
  rw [List.getElem?_append_right (Nat.le_refl _), Nat.sub_self, List.getElem?_cons_zero] at hit
  cases hit
  refine ⟨row, e, ?_, read, kind, rfl, rfl, ?_⟩
  · simp [all]
  · simpa [all] using h.1.symm

private abbrev State := List Bytes × List LockedLog.Earlier × List Bytes × Option Boundary ×
  Option Boundary × List Canvass.Ballot × List Canvass.Ruling × List Bytes × Std.Legacy.Range

private def Inv (rows rest : List RollPrefix.Row) (s : State) : Prop :=
  let rg := s.2.2.2.2.2.2.2.2
  rg.stop = rows.length ∧ rg.step = 1 ∧
    ∃ prior, rows = prior ++ rest ∧ prior.length = rg.start ∧
      Aligned rows prior s.2.2.2.2.2.1.reverse

private theorem schedule_aligned {a : Authorities.Block} {valid : Authorities.validate a = .ok ()}
    {raw : Bytes} {code : Digest} {hs : List Bytes} {x : Input} {record : Schedule}
    (read : schedule a valid raw code hs x = .ok record) :
    Aligned x.snapshot.rows x.snapshot.rows record.ballots := by
  unfold schedule at read
  obtain ⟨s, loop, finish⟩ := Box.bind_ok.mp read
  have aligned := Box.forIn_ok (inv := Inv x.snapshot.rows)
    (post := fun out => Aligned x.snapshot.rows x.snapshot.rows out.2.2.2.2.2.1.reverse)
    ?_ ?_ x.snapshot.rows _ s ?_ loop
  · dsimp only at finish
    split at finish
    next =>
      split at finish
      next =>
        obtain ⟨_, _, finish⟩ := Box.bind_ok.mp finish
        rw [← Box.pure_ok.mp finish]
        exact aligned
      next => contradiction
    next => contradiction
  · intro row rest state result inv step
    obtain ⟨ceremony, ballots, remaining, voting, canvass, seen, rulings, chunks, rg⟩ := state
    obtain ⟨stop, stride, prior, all, pos, before⟩ := inv
    dsimp only at stop stride pos before step
    have next : Std.Stream.next? rg = some (rg.start, { rg with start := rg.start + rg.step }) :=
      ite_eq_left (by rw [stop, all, List.length_append, List.length_cons, pos]; omega)
    rw [next] at step
    dsimp only at step
    obtain ⟨_, _, step⟩ := Box.bind_ok.mp step
    obtain ⟨entry, decoded, step⟩ := Box.bind_ok.mp step
    have advance : x.snapshot.rows = (prior ++ [row]) ++ rest := by simpa using all
    have shifted : (prior ++ [row]).length = rg.start + rg.step := by simp [pos, stride]
    split at step
    next first =>
      have other : entry.rowType.val ≠ "ballot-header" := by
        intro eq
        simp [eq] at first
      have keep := before.skip decoded other
      split at step
      next =>
        split at step
        next =>
          split at step <;> rw [← Box.pure_ok.mp step] <;>
            exact ⟨stop, stride, prior ++ [row], advance, shifted, keep⟩
        next =>
          obtain ⟨_, _, step⟩ := Box.bind_ok.mp step
          obtain ⟨_, _, step⟩ := Box.bind_ok.mp step
          rw [← Box.pure_ok.mp step]
          exact ⟨stop, stride, prior ++ [row], advance, shifted, keep⟩
      next => contradiction
    next =>
      split at step
      next header =>
        obtain ⟨_, _, step⟩ := Box.bind_ok.mp step
        split at step
        next =>
          rw [← Box.pure_ok.mp step]
          refine ⟨stop, stride, prior ++ [row], advance, shifted, ?_⟩
          simpa only [List.reverse_cons, pos] using before.push all decoded (eq_of_beq header)
        next => contradiction
      next other =>
        have keep := before.skip decoded (fun eq => other (by simp [eq]))
        split at step
        next =>
          split at step
          next =>
            rw [← Box.pure_ok.mp step]
            exact ⟨stop, stride, prior ++ [row], advance, shifted, keep⟩
          next => contradiction
        next =>
          split at step
          next =>
            obtain ⟨_, _, step⟩ := Box.bind_ok.mp step
            rw [← Box.pure_ok.mp step]
            exact ⟨stop, stride, prior ++ [row], advance, shifted, keep⟩
          next =>
            split at step
            next =>
              split at step
              next =>
                rw [← Box.pure_ok.mp step]
                exact ⟨stop, stride, prior ++ [row], advance, shifted, keep⟩
              next => contradiction
            next => contradiction
  · intro state inv
    obtain ⟨_, _, prior, all, _, ok⟩ := inv
    rw [List.append_nil] at all
    exact all.symm ▸ ok
  · exact ⟨rfl, rfl, [], rfl, rfl, by simp [Aligned, LockedLog.publicHeaders]⟩


variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest} {raw : Bytes}
  {d : Definition.Checked caps mode pin raw} {x : Input}

/-- The position is an index in the original log. The evidence index counts
    only ballot headers strictly before that position. -/
theorem Checked.ballot_at (v : Checked d code x) {i : Nat} {b : Canvass.Ballot}
    (atBallot : v.record.ballots[i]? = some b) :
    ∃ row entry, x.snapshot.rows[b.position]? = some row ∧
      LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry ∧
      entry.rowType.val = "ballot-header" ∧ Audit.subject entry = b.handle ∧
      entry.id.val = b.tracker ∧
      (LockedLog.publicHeaders ((x.snapshot.rows.take b.position).map RollPrefix.Row.raw)).length = i :=
  (schedule_aligned v.read).2 i b atBallot

/-- Admission and scheduling consume exactly the same number of ballots. -/
theorem Checked.ballots_length (v : Checked d code x) :
    v.record.ballots.length = x.snapshot.ballots.length := by
  rw [(schedule_aligned v.read).1]
  simpa only [List.length_map] using
    (congrArg List.length v.admitted.scan.steps.consumed.2).symm

/-- Repeated row bytes would still have distinct positions. No collision
    resistance assumption is needed for uniqueness of the evidence index. -/
theorem Checked.index_of_position (v : Checked d code x) {i j : Nat} {b c : Canvass.Ballot}
    (left : v.record.ballots[i]? = some b) (right : v.record.ballots[j]? = some c)
    (same : b.position = c.position) : i = j := by
  obtain ⟨_, _, _, _, _, _, _, pi⟩ := v.ballot_at left
  obtain ⟨_, _, _, _, _, _, _, pj⟩ := v.ballot_at right
  rw [same] at pi
  exact pi.symm.trans pj

end SafeVote.Format2.Lifecycle

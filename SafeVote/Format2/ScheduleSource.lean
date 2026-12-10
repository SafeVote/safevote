import SafeVote.Profile.Checked
import SafeVote.Format2.Lifecycle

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

/-- Before voting closes, the next log position bounds all earlier ballots.
    At the first close the bound freezes, even as the log keeps growing. -/
private def Timed (bs : List Canvass.Ballot) (voting : Option Boundary) (next : Nat) : Prop :=
  bs.Pairwise (fun a b => a.position < b.position) ∧
    ∀ b ∈ bs, b.position < (voting.map Boundary.position).getD next

private theorem Timed.advance {voting : Option Boundary} {n : Nat}
    (ok : Timed bs voting n) : Timed bs voting (n + 1) := by
  refine ⟨ok.1, fun b member => ?_⟩
  have lt := ok.2 b member
  cases voting with
  | none => exact Nat.lt_succ_of_lt lt
  | some _ => exact lt

private theorem Timed.close {voting : Option Boundary} {n : Nat} (ok : Timed bs voting n)
    (openNow : voting.isNone = true) (entry : LogEntry) (body : Bytes) (chunks : List Bytes) :
    Timed bs (some ⟨n, entry, body, chunks⟩) (n + 1) := by
  rw [Option.isNone_iff_eq_none.mp openNow] at ok
  exact ⟨ok.1, ok.2⟩

private theorem Timed.push {n : Nat} (ok : Timed bs none n) (handle tracker : Bytes) :
    Timed (bs ++ [⟨handle, tracker, n⟩]) none (n + 1) := by
  refine ⟨List.pairwise_append.mpr ⟨ok.1, by simp, ?_⟩, ?_⟩
  · intro b member c last
    obtain rfl := List.mem_singleton.mp last
    exact ok.2 b member
  · intro b member
    rcases List.mem_append.mp member with old | last
    · exact Nat.lt_succ_of_lt (ok.2 b old)
    · obtain rfl := List.mem_singleton.mp last
      exact Nat.lt_succ_self _

private abbrev State := List Bytes × List LockedLog.Earlier × List Bytes × Option Boundary ×
  Option Boundary × List Canvass.Ballot × List Canvass.Ruling × List Bytes ×
  List (Bytes × Bytes) × Std.Legacy.Range

private def State.timed (s : State) : Prop :=
  Timed s.2.2.2.2.2.1.reverse s.2.2.2.1 s.2.2.2.2.2.2.2.2.2.start

private def Inv (rows rest : List RollPrefix.Row) (s : State) : Prop :=
  let rg := s.2.2.2.2.2.2.2.2.2
  rg.stop = rows.length ∧ rg.step = 1 ∧
    ∃ prior, rows = prior ++ rest ∧ prior.length = rg.start ∧
      Aligned rows prior s.2.2.2.2.2.1.reverse ∧ s.timed

private theorem schedule_aligned {a : Authorities.Block} {valid : Authorities.validate a = .ok ()}
    {raw : Bytes} {code : Digest} {hs : List Bytes} {x : Input} {record : Schedule}
    {amendments : List (Bytes × Bytes)}
    (read : schedule a valid raw code hs x amendments = .ok record) :
    Aligned x.snapshot.rows x.snapshot.rows record.ballots ∧
    record.ballots.Pairwise (fun a b => a.position < b.position) ∧
    ∀ b ∈ record.ballots, b.position < record.voting.position := by
  unfold schedule at read
  obtain ⟨s, loop, finish⟩ := Profile.Checked.bind_ok.mp read
  have aligned := Profile.Checked.forIn_ok (inv := Inv x.snapshot.rows)
    (post := fun out => Aligned x.snapshot.rows x.snapshot.rows out.2.2.2.2.2.1.reverse ∧ out.timed)
    ?_ ?_ x.snapshot.rows _ s ?_ loop
  · dsimp only at finish
    split at finish
    next v voted =>
      split at finish
      next =>
        obtain ⟨_, _, finish⟩ := Profile.Checked.bind_ok.mp finish
        rw [← Profile.Checked.pure_ok.mp finish]
        have timed := aligned.2
        unfold State.timed at timed
        rw [voted] at timed
        exact ⟨aligned.1, timed.1, timed.2⟩
      next => contradiction
    next => contradiction
  · intro row rest state result inv step
    obtain ⟨ceremony, ballots, remaining, voting, canvass, seen, rulings, chunks, changes, rg⟩ := state
    obtain ⟨stop, stride, prior, all, pos, before, timed⟩ := inv
    change Timed seen.reverse voting rg.start at timed
    dsimp only at stop stride pos before step
    have next : Std.Stream.next? rg = some (rg.start, { rg with start := rg.start + rg.step }) :=
      ite_eq_left (by rw [stop, all, List.length_append, List.length_cons, pos]; omega)
    rw [next] at step
    dsimp only at step
    obtain ⟨_, _, step⟩ := Profile.Checked.bind_ok.mp step
    obtain ⟨entry, decoded, step⟩ := Profile.Checked.bind_ok.mp step
    have advance : x.snapshot.rows = (prior ++ [row]) ++ rest := by simpa using all
    have shifted : (prior ++ [row]).length = rg.start + rg.step := by simp [pos, stride]
    have later : Timed seen.reverse voting (rg.start + rg.step) := by
      rw [stride]
      exact timed.advance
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
          split at step
          next openNow =>
            rw [← Profile.Checked.pure_ok.mp step]
            refine ⟨stop, stride, prior ++ [row], advance, shifted, keep, ?_⟩
            simp only [State.timed, stride]
            exact timed.close openNow _ _ _
          next =>
            rw [← Profile.Checked.pure_ok.mp step]
            refine ⟨stop, stride, prior ++ [row], advance, shifted, keep, ?_⟩
            exact later
        next =>
          obtain ⟨_, _, step⟩ := Profile.Checked.bind_ok.mp step
          obtain ⟨_, _, step⟩ := Profile.Checked.bind_ok.mp step
          rw [← Profile.Checked.pure_ok.mp step]
          exact ⟨stop, stride, prior ++ [row], advance, shifted, keep, later⟩
      next => contradiction
    next =>
      split at step
      next header =>
        obtain ⟨_, openNow, step⟩ := Profile.Checked.bind_ok.mp step
        split at step
        next =>
          rw [← Profile.Checked.pure_ok.mp step]
          refine ⟨stop, stride, prior ++ [row], advance, shifted, ?_, ?_⟩
          · simpa only [List.reverse_cons, pos] using before.push all decoded (eq_of_beq header)
          · have openAt := Option.isNone_iff_eq_none.mp (Profile.Checked.require_ok.mp openNow)
            rw [openAt] at timed
            simp only [State.timed, List.reverse_cons, openAt, stride]
            exact timed.push _ _
        next => contradiction
      next other =>
        have keep := before.skip decoded (fun eq => other (by simp [eq]))
        split at step
        next =>
          split at step
          next =>
            rw [← Profile.Checked.pure_ok.mp step]
            exact ⟨stop, stride, prior ++ [row], advance, shifted, keep, later⟩
          next => contradiction
        next =>
          split at step
          next =>
            split at step
            next =>
              rw [← Profile.Checked.pure_ok.mp step]
              exact ⟨stop, stride, prior ++ [row], advance, shifted, keep, later⟩
            next => contradiction
          next =>
            split at step
            next =>
              obtain ⟨_, _, step⟩ := Profile.Checked.bind_ok.mp step
              rw [← Profile.Checked.pure_ok.mp step]
              exact ⟨stop, stride, prior ++ [row], advance, shifted, keep, later⟩
            next =>
              split at step
              next =>
                split at step
                next =>
                  rw [← Profile.Checked.pure_ok.mp step]
                  exact ⟨stop, stride, prior ++ [row], advance, shifted, keep, later⟩
                next => contradiction
              next => contradiction
  · intro state inv
    obtain ⟨_, _, prior, all, _, ok, timed⟩ := inv
    rw [List.append_nil] at all
    exact ⟨all.symm ▸ ok, timed⟩
  · exact ⟨rfl, rfl, [], rfl, rfl, by simp [Aligned, LockedLog.publicHeaders],
      by simp [State.timed, Timed]⟩

/-- These two conclusions follow from scheduling alone, before relying on
    either close signature or the replay of the voter roll. -/
theorem schedule_ordered {a : Authorities.Block} {valid : Authorities.validate a = .ok ()}
    {raw : Bytes} {code : Digest} {hs : List Bytes} {x : Input} {record : Schedule}
    {amendments : List (Bytes × Bytes)}
    (read : schedule a valid raw code hs x amendments = .ok record) :
    record.ballots.Pairwise (fun a b => a.position < b.position) ∧
    ∀ b ∈ record.ballots, b.position < record.voting.position :=
  (schedule_aligned read).2

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest} {raw : Bytes}
  {d : Definition.Checked caps mode pin raw} {x : Input}

theorem Checked.ballots_ordered (v : Checked d code x) :
    v.record.ballots.Pairwise (fun a b => a.position < b.position) :=
  (schedule_ordered v.read).1

theorem Checked.counted_before_close (v : Checked d code x) {b : Canvass.Ballot}
    (selected : b ∈ v.counted) : b.position < v.record.voting.position :=
  (schedule_ordered v.read).2 b (Canvass.counted_selected selected).1

/-- The result list is in roster order. Within each handle the selected
    ballot has the greatest eligible log position, with no tie. -/
theorem Checked.counted_latest (v : Checked d code x) {b c : Canvass.Ballot}
    (selected : b ∈ v.counted) (candidate : c ∈ v.record.ballots)
    (eligible : v.eligible c = true) (sameHandle : c.handle = b.handle) :
    c = b ∨ c.position < b.position := by
  obtain ⟨_, _, before, after, split, last⟩ := (v.counted_iff_last b).mp selected
  have inside := List.mem_filter.mpr (And.intro candidate eligible)
  have ordered := v.ballots_ordered.filter v.eligible
  rw [split] at inside ordered
  rcases List.mem_append.mp inside with earlier | tail
  · exact .inr ((List.pairwise_append.mp ordered).2.2 c earlier b (.head _))
  rcases List.mem_cons.mp tail with eq | later
  · exact .inl eq
  have no := last c later
  simp [sameHandle] at no

/-- Selection can equivalently be specified by comparing public log
    positions, without mentioning any list reversal or suffix search. -/
theorem Checked.counted_iff_greatest (v : Checked d code x) (b : Canvass.Ballot) :
    b ∈ v.counted ↔ b.handle ∈ handles v.admitted ∧ b ∈ v.record.ballots ∧ v.eligible b ∧
      ∀ c ∈ v.record.ballots, v.eligible c → c.handle = b.handle → c.position ≤ b.position := by
  constructor
  · intro selected
    obtain ⟨inside, ok⟩ := Canvass.counted_selected selected
    refine ⟨((v.counted_iff_last b).mp selected).1, inside, ok, ?_⟩
    intro c member eligible same
    rcases v.counted_latest selected member eligible same with rfl | earlier
    · exact Nat.le_refl _
    · exact Nat.le_of_lt earlier
  · rintro ⟨listed, inside, ok, greatest⟩
    obtain ⟨before, after, split⟩ := List.append_of_mem
      (List.mem_filter.mpr (And.intro inside ok))
    refine (v.counted_iff_last b).mpr ⟨listed, by simp, before, after, split, ?_⟩
    intro c later
    have ordered := v.ballots_ordered.filter v.eligible
    rw [split] at ordered
    have lt := (List.pairwise_cons.mp (List.pairwise_append.mp ordered).2.1).1 c later
    have member : c ∈ v.record.ballots.filter v.eligible := by rw [split]; simp [later]
    obtain ⟨present, eligible⟩ := List.mem_filter.mp member
    have different : c.handle ≠ b.handle := fun same =>
      Nat.not_le_of_lt lt (greatest c present eligible same)
    simp [different]

/-- The position is an index in the original log. The evidence index counts
    only ballot headers strictly before that position. -/
theorem schedule_ballot_at {a : Authorities.Block} {valid : Authorities.validate a = .ok ()}
    {hs : List Bytes} {record : Schedule} {amendments : List (Bytes × Bytes)}
    (read : schedule a valid raw code hs x amendments = .ok record) {i : Nat} {b : Canvass.Ballot}
    (atBallot : record.ballots[i]? = some b) :
    ∃ row entry, x.snapshot.rows[b.position]? = some row ∧
      LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry ∧
      entry.rowType.val = "ballot-header" ∧ Audit.subject entry = b.handle ∧
      entry.id.val = b.tracker ∧
      (LockedLog.publicHeaders ((x.snapshot.rows.take b.position).map RollPrefix.Row.raw)).length = i :=
  (schedule_aligned read).1.2 i b atBallot

theorem schedule_ballots_length {a : Authorities.Block} {valid : Authorities.validate a = .ok ()}
    {hs : List Bytes} {record : Schedule} {amendments : List (Bytes × Bytes)}
    (read : schedule a valid raw code hs x amendments = .ok record) :
    record.ballots.length =
      (LockedLog.publicHeaders (x.snapshot.rows.map RollPrefix.Row.raw)).length :=
  (schedule_aligned read).1.1

theorem Checked.ballot_at (v : Checked d code x) {i : Nat} {b : Canvass.Ballot}
    (atBallot : v.record.ballots[i]? = some b) :
    ∃ row entry, x.snapshot.rows[b.position]? = some row ∧
      LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry ∧
      entry.rowType.val = "ballot-header" ∧ Audit.subject entry = b.handle ∧
      entry.id.val = b.tracker ∧
      (LockedLog.publicHeaders ((x.snapshot.rows.take b.position).map RollPrefix.Row.raw)).length = i :=
  schedule_ballot_at v.read atBallot

/-- Admission and scheduling consume exactly the same number of ballots. -/
theorem Checked.ballots_length (v : Checked d code x) :
    v.record.ballots.length = x.snapshot.ballots.length := by
  rw [schedule_ballots_length v.read]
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

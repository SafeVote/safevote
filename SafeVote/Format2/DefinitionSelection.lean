import SafeVote.Format2.DefinitionTimeline

/-! # Which parts of a counted ballot survive definition changes (§4.9)

The caller authenticates the timeline, admits the ballot under its own
definition and selects the ballot under the final replacement policy. This
filter only removes parts. A contest may disappear from a style temporarily,
but a contest-level void is permanent for ballots from strictly earlier states. -/

namespace SafeVote.Format2.DefinitionSelection
open Cbor DefinitionTimeline DefinitionEffects Profile

def voided (state : Nat) (changes : List Change) : List Token :=
  (changes.filter fun c => state < c.state).flatMap fun c =>
    (c.effects.filter fun e => e.2.val == "void").map Prod.fst

theorem mem_voided {id : Token} {state : Nat} {changes : List Change} :
    id ∈ voided state changes ↔
      ∃ c ∈ changes, state < c.state ∧ ∃ action, (id, action) ∈ c.effects ∧ action.val = "void" := by
  simp only [voided, List.mem_flatMap, List.mem_map, List.mem_filter, decide_eq_true_eq,
    beq_iff_eq, and_assoc]
  constructor
  · rintro ⟨c, mem, later, ⟨k, action⟩, inside, eq, rfl⟩
    exact ⟨c, mem, later, action, inside, eq⟩
  · rintro ⟨c, mem, later, action, inside, eq⟩
    exact ⟨c, mem, later, (id, action), inside, eq, rfl⟩

private def names (ids : List Token) : Std.TreeSet String :=
  Std.TreeSet.ofList (ids.map Subtype.val)

private theorem contains_names {ids : List Token} {id : Token} :
    (names ids).contains id.val = true ↔ id ∈ ids := by
  rw [names, Std.TreeSet.contains_iff_mem, Std.TreeSet.mem_ofList, List.contains_iff_mem,
    List.mem_map]
  exact ⟨fun ⟨_, mem, eq⟩ => Subtype.ext eq ▸ mem, fun mem => ⟨id, mem, rfl⟩⟩

variable {α : Type}

/-- Index the three sets once per ballot, preserving the original part order
    even if the final definition reordered the style. -/
def retain (final style : List Token) (state : Nat) (changes : List Change)
    (parts : List (Token × α)) : List (Token × α) :=
  let contests := names final
  let listed := names style
  let excluded := names (voided state changes)
  parts.filter fun p =>
    contests.contains p.1.val && listed.contains p.1.val && !excluded.contains p.1.val

variable {final style : List Token} {state : Nat} {changes : List Change}
  {parts : List (Token × α)} {p : Token × α}

theorem mem_retain :
    p ∈ retain final style state changes parts ↔
      p ∈ parts ∧ p.1 ∈ final ∧ p.1 ∈ style ∧ p.1 ∉ voided state changes := by
  simp only [retain, List.mem_filter, Bool.and_eq_true, Bool.not_eq_true',
    Bool.eq_false_iff, ne_eq, contains_names, and_assoc]

theorem ordered : (retain final style state changes parts).Sublist parts :=
  List.filter_sublist

theorem unique (h : (parts.map Prod.fst).Nodup) :
    ((retain final style state changes parts).map Prod.fst).Nodup :=
  h.sublist (ordered.map Prod.fst)

/-- No suffix, including a new contest with the same id and a subsequent
    count instruction, can reinstate a voided earlier part. -/
theorem no_resurrection (excluded : p.1 ∈ voided state changes) (later : List Change) :
    p ∉ retain final style state (changes ++ later) parts := by
  intro kept
  obtain ⟨c, mem, h⟩ := mem_voided.mp excluded
  exact (mem_retain.mp kept).2.2.2 (mem_voided.mpr ⟨c, List.mem_append_left _ mem, h⟩)

/-- Use the roll style in the final definition, never a caller's replacement
    style. A part retains its original signed digest. -/
def select {mode : Definition.Mode} (view : View mode) (leaf : Roll.Leaf)
    (header : BallotHeader) : Check (List (Token × Digest)) := do
  require (header.state.toNat ≤ view.ids.length) "ballot.state"
  require (header.handle == leaf.handle) "ballot.handle"
  require (header.styleId == leaf.styleId) "ballot.style"
  let election := view.current.checked.election
  let some s := election.styles.find? (fun x => x.ballot.id == leaf.styleId)
    | throw "ballot.style"
  return retain (election.contests.map fun c => c.shape.id)
    (s.ballot.contests.map ContestShape.id) header.state.toNat view.changes header.parts.val

/-- Selection preserves the source order and is exact for the final roll
    style, even when the ballot predates several definition changes. -/
theorem select_ok {mode : Definition.Mode} {view : View mode} {leaf : Roll.Leaf}
    {header : BallotHeader} {kept : List (Token × Digest)}
    (ok : select view leaf header = .ok kept) :
    kept.Sublist header.parts.val ∧ header.state.toNat ≤ view.ids.length ∧
    header.handle = leaf.handle ∧ header.styleId = leaf.styleId ∧
    ∃ s ∈ view.current.checked.election.styles, s.ballot.id = leaf.styleId ∧
      ∀ part, part ∈ kept ↔ part ∈ header.parts.val ∧
        part.1 ∈ view.current.checked.election.contests.map (fun c => c.shape.id) ∧
        part.1 ∈ s.ballot.contests.map ContestShape.id ∧
        part.1 ∉ voided header.state.toNat view.changes := by
  unfold select at ok
  obtain ⟨_, state, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, handle, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, style, ok⟩ := Profile.Checked.bind_ok.mp ok
  dsimp only at ok
  split at ok
  · rename_i s found
    rw [← Profile.Checked.pure_ok.mp ok]
    exact ⟨ordered, of_decide_eq_true (Profile.Checked.require_ok.mp state),
      eq_of_beq (Profile.Checked.require_ok.mp handle), eq_of_beq (Profile.Checked.require_ok.mp style),
      s, List.mem_of_find?_eq_some found,
      eq_of_beq (List.find?_some (p := fun x : Definition.Style => x.ballot.id == leaf.styleId) found),
      fun _ => mem_retain⟩
  · cases ok

private theorem mandatory {next : Index} {cs : List Contest} {es : Effects}
    (ok : Covers next cs es) {c : Contest} (inside : c ∈ cs)
    (must : requirement c (next.get? c.id.val) = .mustVoid) :
    ∃ action, (c.id, action) ∈ es ∧ action.val = "void" := by
  induction ok with
  | nil => simp at inside
  | same eq _ ih =>
    rcases List.mem_cons.mp inside with rfl | more
    · rw [must] at eq
      contradiction
    · exact ih more
  | @changed old cs es action _ safe _ ih =>
    rcases List.mem_cons.mp inside with rfl | more
    · refine ⟨action, List.mem_cons_self .., ?_⟩
      rw [must] at safe
      exact safe.resolve_right (by simp)
    · obtain ⟨a, mem, eq⟩ := ih more
      exact ⟨a, List.mem_cons_of_mem _ mem, eq⟩

private theorem effects_at {mode : Definition.Mode} {a code first} {start last : Epoch mode}
    {ids entries bodies out report headers successors}
    (t : Trace a code first start ids entries bodies last out report headers successors)
    {change : Change} (mem : change ∈ report) :
    ∃ old next, fields change.before = .ok old ∧ fields change.after = .ok next ∧
      Checked old next change.effects := by
  induction t with
  | done => simp at mem
  | @amend _ old _ _ _ _ _ _ _ _ _ _ _ _ _ _ step _ ih =>
    rcases List.mem_cons.mp mem with rfl | tail
    · exact ⟨_, _, old.projected, step.current.projected, step.effects⟩
    · exact ih tail
  | header _ _ _ _ _ _ ih | skip _ _ _ _ ih => exact ih mem

/-- A dropped contest or incompatible change in any later signed transition
    rules out the old part, independently of the final contest and style. -/
theorem mandatory_excluded {mode : Definition.Mode} {start : Epoch mode} {view : View mode}
    {code first entries bodies withRoll throughCanvass}
    (ok : scan start code first entries bodies withRoll throughCanvass = .ok view)
    {change : Change} (mem : change ∈ view.changes) (later : state < change.state)
    {old next : Fields} (before : fields change.before = .ok old)
    (after : fields change.after = .ok next) {c : Contest} (inside : c ∈ old.contests)
    (must : requirement c ((index next.contests).get? c.id.val) = .mustVoid)
    (payload : α) :
    (c.id, payload) ∉ retain final style state view.changes parts := by
  obtain ⟨_, _, a, b, checked⟩ := effects_at (scan_trace ok) mem
  cases Except.ok.inj (a.symm.trans before)
  cases Except.ok.inj (b.symm.trans after)
  intro kept
  exact (mem_retain.mp kept).2.2.2 (mem_voided.mpr
    ⟨change, mem, later, mandatory checked.covered inside must⟩)

end SafeVote.Format2.DefinitionSelection

import SafeVote.Box.Record

/-! # The receipt verdict

`Board.status` reads three fields of the final board. This file says what each
of its five answers means in terms of the requested ticket and the admitted
rows alone. -/

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

/-- `Board.status` as a decision tree. -/
theorem status_eq (b : Board) :
    b.status = match b.target with
      | none => "not-requested"
      | some t =>
        if b.count ≤ t.position then "outside-close"
        else match b.found with
          | none => "slot-conflict"
          | some k =>
            if (b.effective.get? k).any (·.tracker == t.tracker) then "counted"
            else "superseded" := by
  unfold Board.status
  cases b.target with
  | none => rfl
  | some t =>
    cases b.found with
    | none => rfl
    | some k => rfl

theorem Ticket.eq_of_fields {x y : Ticket} (h1 : x.position = y.position)
    (h2 : x.time = y.time) (h3 : x.tracker = y.tracker) : x = y := by
  cases x
  cases y
  simp_all

/-- The voter of the admitted row that carries exactly the requested ticket.
    Only the row at the ticket's own position can carry it. -/
def holder (t : Ticket) (casts : List Admission) : Option Nat :=
  casts[t.position]?.bind fun c =>
    if t.time = c.ticket.time ∧ t.tracker = c.ticket.tracker then some c.envelope.voter else none

/-- The five receipt verdicts. -/
inductive Verdict where
  | notRequested
  | outsideClose
  | slotConflict
  | counted
  | superseded

/-- The string each verdict is reported as. -/
def Verdict.code : Verdict → String
  | .notRequested => "not-requested"
  | .outsideClose => "outside-close"
  | .slotConflict => "slot-conflict"
  | .counted => "counted"
  | .superseded => "superseded"

theorem Verdict.code_injective {v v' : Verdict} (h : v.code = v'.code) : v = v' := by
  cases v <;> cases v' <;> first | rfl | exact absurd h (by decide)

/-- What each verdict means, in terms of the requested ticket and the admitted
    rows. `ballotsOf voter casts` lists that voter's admitted envelopes in order. -/
def Verdict.Holds (target : Option Ticket) (casts : List Admission) : Verdict → Prop
  | .notRequested => target = none
  | .outsideClose => ∃ t, target = some t ∧ casts.length ≤ t.position
  | .slotConflict => ∃ t c, target = some t ∧ casts[t.position]? = some c ∧ c.ticket ≠ t
  | .counted => ∃ t c last, target = some t ∧ casts[t.position]? = some c ∧ c.ticket = t ∧
      (ballotsOf c.envelope.voter casts).getLast? = some last ∧ last.tracker = t.tracker
  | .superseded => ∃ t c last, target = some t ∧ casts[t.position]? = some c ∧ c.ticket = t ∧
      (ballotsOf c.envelope.voter casts).getLast? = some last ∧ last.tracker ≠ t.tracker

private theorem last_exists {casts : List Admission} {i : Nat} {c : Admission}
    (hc : casts[i]? = some c) : ∃ last, (ballotsOf c.envelope.voter casts).getLast? = some last := by
  have hmem : c.envelope ∈ ballotsOf c.envelope.voter casts := by
    simp only [ballotsOf, List.mem_filter, List.mem_map, beq_self_eq_true, and_true]
    exact ⟨c, List.mem_of_getElem? hc, rfl⟩
  cases hl : (ballotsOf c.envelope.voter casts).getLast? with
  | some last => exact ⟨last, rfl⟩
  | none =>
    rw [List.getLast?_eq_none_iff] at hl
    rw [hl] at hmem
    cases hmem

/-- Exactly one verdict's condition holds: at least one. -/
theorem Verdict.holds_exhaustive (target : Option Ticket) (casts : List Admission) :
    ∃ v : Verdict, v.Holds target casts := by
  cases target with
  | none => exact ⟨.notRequested, rfl⟩
  | some t =>
    cases hc : casts[t.position]? with
    | none => exact ⟨.outsideClose, t, rfl, List.getElem?_eq_none_iff.mp hc⟩
    | some c =>
      by_cases hticket : c.ticket = t
      · obtain ⟨last, hlast⟩ := last_exists hc
        by_cases htracker : last.tracker = t.tracker
        · exact ⟨.counted, t, c, last, rfl, hc, hticket, hlast, htracker⟩
        · exact ⟨.superseded, t, c, last, rfl, hc, hticket, hlast, htracker⟩
      · exact ⟨.slotConflict, t, c, rfl, hc, hticket⟩

section
variable {pin : Bytes} {wanted : Option Json} {header : Json} {rows : List Json} {b : Board}
  {keys : List Bytes} {casts : List Admission}

/-- `found` is the voter of the row that carries the requested ticket. -/
theorem found_eq (h : Reached pin wanted header rows b keys casts) :
    b.found = b.target.bind (holder · casts) := by
  induction h with
  | start h0 =>
    obtain ⟨config, e, target, hheader, he, ht, rfl⟩ := beginBoard_ok h0
    cases target <;> simp [holder]
  | register _ _ hb ih =>
    obtain ⟨_, _, _, _, _, _, _, rfl⟩ := register_ok hb
    exact ih
  | @admit rows b b' keys casts packet receipt r a hreach hr ha hb ih =>
    obtain ⟨r', a', updated, hr', ha', _, _, hpos, _, _, _, _, rfl⟩ := admit_ok hb
    cases hr.symm.trans hr'
    cases ha.symm.trans ha'
    have hcount := (admissions_counted hreach).1
    show (if b.target.any (fun t =>
        t.position == r.position && t.time == r.time && t.tracker == r.tracker)
      then some a.voter else b.found) = b.target.bind (holder · (casts ++ [⟨r, a⟩]))
    cases htarget : b.target with
    | none =>
      rw [htarget] at ih
      simpa using ih
    | some t =>
      rw [htarget] at ih
      simp only [Option.bind_some] at ih
      simp only [Option.any_some, Option.bind_some, Bool.and_eq_true, beq_iff_eq, ih]
      by_cases hp : t.position = casts.length
      · simp [holder, hp, hpos, hcount]
      · have hget : (casts ++ [(⟨r, a⟩ : Admission)])[t.position]? = casts[t.position]? := by
          by_cases hlt : t.position < casts.length
          · exact List.getElem?_append_left hlt
          · rw [List.getElem?_eq_none (Nat.le_of_not_lt hlt), List.getElem?_eq_none]
            simp only [List.length_append, List.length_singleton]
            omega
        have hne : ¬ t.position = r.position := by omega
        simp [holder, hget, hne]

/-- If a verdict's condition holds, that verdict is the one reported. -/
theorem status_of_holds (h : Reached pin wanted header rows b keys casts) {v : Verdict}
    (hv : v.Holds b.target casts) : b.status = v.code := by
  have hcount := (admissions_counted h).1
  have hfound := found_eq h
  rw [status_eq]
  cases v with
  | notRequested =>
    have : b.target = none := hv
    rw [this]
    rfl
  | outsideClose =>
    obtain ⟨t, ht, hle⟩ := hv
    rw [ht]
    simp [hcount, hle, Verdict.code]
  | slotConflict =>
    obtain ⟨t, c, ht, hc, hne⟩ := hv
    have hlt : t.position < casts.length := (List.getElem?_eq_some_iff.mp hc).1
    have hnone : b.found = none := by
      rw [hfound, ht]
      simp only [Option.bind_some, holder, hc]
      have : ¬ (t.time = c.ticket.time ∧ t.tracker = c.ticket.tracker) := fun ⟨h1, h2⟩ =>
        hne (Ticket.eq_of_fields (admission_positions h hc) h1.symm h2.symm)
      simp [this]
    rw [ht, hnone]
    simp [hcount, Nat.not_le.mpr hlt, Verdict.code]
  | counted =>
    obtain ⟨t, c, last, ht, hc, hticket, hlast, htracker⟩ := hv
    have hlt : t.position < casts.length := (List.getElem?_eq_some_iff.mp hc).1
    have hsome : b.found = some c.envelope.voter := by
      rw [hfound, ht]
      simp [holder, hc, hticket]
    rw [ht, hsome]
    simp only [effective_is_last h, hlast, Option.any_some]
    simp [hcount, Nat.not_le.mpr hlt, Verdict.code, htracker]
  | superseded =>
    obtain ⟨t, c, last, ht, hc, hticket, hlast, htracker⟩ := hv
    have hlt : t.position < casts.length := (List.getElem?_eq_some_iff.mp hc).1
    have hsome : b.found = some c.envelope.voter := by
      rw [hfound, ht]
      simp [holder, hc, hticket]
    rw [ht, hsome]
    simp only [effective_is_last h, hlast, Option.any_some]
    simp [hcount, Nat.not_le.mpr hlt, Verdict.code, htracker]

/-- The receipt verdict. `Board.status` reports a verdict exactly when that
    verdict's condition holds of the requested ticket and the admitted rows. -/
theorem status_iff (h : Reached pin wanted header rows b keys casts) (v : Verdict) :
    b.status = v.code ↔ v.Holds b.target casts := by
  constructor
  · intro hs
    obtain ⟨v', hv'⟩ := Verdict.holds_exhaustive b.target casts
    have := Verdict.code_injective ((status_of_holds h hv').symm.trans hs)
    exact this ▸ hv'
  · exact status_of_holds h

/-- The answer is always one of the five verdicts. -/
theorem status_exhaustive (h : Reached pin wanted header rows b keys casts) :
    ∃ v : Verdict, v.Holds b.target casts ∧ b.status = v.code := by
  obtain ⟨v, hv⟩ := Verdict.holds_exhaustive b.target casts
  exact ⟨v, hv, status_of_holds h hv⟩

/-- No two verdicts' conditions hold of the same accepted record. -/
theorem verdicts_exclusive (h : Reached pin wanted header rows b keys casts) {v v' : Verdict}
    (hv : v.Holds b.target casts) (hv' : v'.Holds b.target casts) : v = v' :=
  Verdict.code_injective ((status_of_holds h hv).symm.trans (status_of_holds h hv'))

/-! ## Counted means last

`Board.status` compares trackers, not rows. The two statements that need no
assumption come first. The converses need one voter's revisions to carry
different trackers, which is stated as a hypothesis: it rests on SHA-256 and on
the JSON encoder, and neither is modelled here. -/

private theorem ballots_split {casts : List Admission} {i : Nat} {c : Admission}
    (hc : casts[i]? = some c) :
    ballotsOf c.envelope.voter casts = ballotsOf c.envelope.voter (casts.take i) ++
      c.envelope :: ballotsOf c.envelope.voter (casts.drop (i + 1)) := by
  obtain ⟨hlt, hget⟩ := List.getElem?_eq_some_iff.mp hc
  have hsplit : casts.take i ++ c :: casts.drop (i + 1) = casts := by
    rw [← hget, List.getElem_cons_drop hlt, List.take_append_drop]
  rw [← congrArg (ballotsOf c.envelope.voter) hsplit]
  simp [ballotsOf]

/-- Row `i` against its voter's last envelope: they are the same when no later
    row is from that voter, and otherwise the last has a higher revision. -/
private theorem last_of_row (h : Reached pin wanted header rows b keys casts) {i : Nat}
    {c : Admission} (hc : casts[i]? = some c) {last : Envelope}
    (hlast : (ballotsOf c.envelope.voter casts).getLast? = some last) :
    (ballotsOf c.envelope.voter (casts.drop (i + 1)) = [] → last = c.envelope) ∧
    (ballotsOf c.envelope.voter (casts.drop (i + 1)) ≠ [] →
      c.envelope.revision < last.revision) := by
  have hinc := revisions_increasing h c.envelope.voter
  rw [ballots_split hc] at hlast hinc
  constructor
  · intro hnil
    rw [hnil, List.getLast?_concat] at hlast
    exact (Option.some.inj hlast).symm
  · intro hne
    obtain ⟨x, rest, hrest⟩ := List.exists_cons_of_ne_nil hne
    rw [hrest] at hlast hinc
    rw [List.getLast?_append, List.getLast?_cons_cons] at hlast
    cases hy : (x :: rest).getLast? with
    | none => exact absurd (List.getLast?_eq_none_iff.mp hy) (List.cons_ne_nil x rest)
    | some y =>
      rw [hy] at hlast
      cases hlast
      exact (List.pairwise_cons.mp (List.pairwise_append.mp hinc).2.1).1 _
        (List.mem_of_getLast? hy)

private theorem later_ne_nil {casts : List Admission} {i : Nat} {c c' : Admission}
    (hc' : c' ∈ casts.drop (i + 1)) (hvoter : c'.envelope.voter = c.envelope.voter) :
    ballotsOf c.envelope.voter (casts.drop (i + 1)) ≠ [] :=
  List.ne_nil_of_mem (mem_ballotsOf.mpr ⟨hvoter, c', hc', rfl⟩)

/-- A requested ticket whose row is the last one admitted for its voter is
    reported as counted. -/
theorem counted_of_last (h : Reached pin wanted header rows b keys casts) {t : Ticket}
    {c : Admission} (ht : b.target = some t) (hc : casts[t.position]? = some c)
    (hticket : c.ticket = t)
    (hfinal : ∀ c' ∈ casts.drop (t.position + 1), c'.envelope.voter ≠ c.envelope.voter) :
    b.status = "counted" := by
  obtain ⟨last, hlast⟩ := last_exists hc
  have hnil : ballotsOf c.envelope.voter (casts.drop (t.position + 1)) = [] := by
    simp only [ballotsOf, List.filter_eq_nil_iff, List.mem_map, beq_iff_eq]
    rintro a ⟨c', hc', rfl⟩
    exact hfinal c' hc'
  have heq := (last_of_row h hc hlast).1 hnil
  have htracker := (admission_checked h (List.mem_of_getElem? hc)).2.2.1
  exact status_of_holds h (v := .counted)
    ⟨t, c, last, ht, hc, hticket, hlast, by rw [heq, ← htracker, hticket]⟩

/-- A ticket reported as superseded matches its row, and a later row from the
    same voter was admitted with a higher revision. -/
theorem later_of_superseded (h : Reached pin wanted header rows b keys casts)
    (hs : b.status = "superseded") :
    ∃ t c c', b.target = some t ∧ casts[t.position]? = some c ∧ c.ticket = t ∧
      c' ∈ casts.drop (t.position + 1) ∧ c'.envelope.voter = c.envelope.voter ∧
      c.envelope.revision < c'.envelope.revision := by
  obtain ⟨t, c, last, ht, hc, hticket, hlast, hne⟩ := (status_iff h .superseded).mp hs
  have htracker := (admission_checked h (List.mem_of_getElem? hc)).2.2.1
  have hlater : ballotsOf c.envelope.voter (casts.drop (t.position + 1)) ≠ [] := by
    intro hnil
    have heq := (last_of_row h hc hlast).1 hnil
    exact hne (by rw [heq, ← htracker, hticket])
  obtain ⟨x, rest, hrest⟩ := List.exists_cons_of_ne_nil hlater
  have hx : x ∈ ballotsOf c.envelope.voter (casts.drop (t.position + 1)) :=
    hrest ▸ List.mem_cons_self ..
  obtain ⟨hvoter, c', hc', rfl⟩ := mem_ballotsOf.mp hx
  refine ⟨t, c, c', ht, hc, hticket, hc', hvoter, ?_⟩
  have hinc := revisions_increasing h c.envelope.voter
  rw [ballots_split hc] at hinc
  exact (List.pairwise_cons.mp (List.pairwise_append.mp hinc).2.1).1 _ hx

/-- If one voter's admitted revisions carry different trackers, counted means
    exactly that the ticket's row is the last one admitted for its voter. -/
theorem counted_iff_last (h : Reached pin wanted header rows b keys casts)
    (hdistinct : ∀ x ∈ casts, ∀ y ∈ casts, x.envelope.voter = y.envelope.voter →
      x.envelope.tracker = y.envelope.tracker → x.envelope.revision = y.envelope.revision) :
    b.status = "counted" ↔
      ∃ t c, b.target = some t ∧ casts[t.position]? = some c ∧ c.ticket = t ∧
        ∀ c' ∈ casts.drop (t.position + 1), c'.envelope.voter ≠ c.envelope.voter := by
  constructor
  · intro hs
    obtain ⟨t, c, last, ht, hc, hticket, hlast, heq⟩ := (status_iff h .counted).mp hs
    refine ⟨t, c, ht, hc, hticket, fun c' hc' hvoter => ?_⟩
    have hmem := List.mem_of_getElem? hc
    have htracker := (admission_checked h hmem).2.2.1
    obtain ⟨hlv, c₂, hc₂, hc₂eq⟩ := mem_ballotsOf.mp (List.mem_of_getLast? hlast)
    have hrev := hdistinct c₂ hc₂ c hmem (by rw [hc₂eq]; exact hlv)
      (by rw [hc₂eq, heq, ← hticket, htracker])
    have hlt := (last_of_row h hc hlast).2 (later_ne_nil hc' hvoter)
    rw [hc₂eq] at hrev
    omega
  · rintro ⟨t, c, ht, hc, hticket, hfinal⟩
    exact counted_of_last h ht hc hticket hfinal

/-- Under the same hypothesis, superseded means exactly that the ticket matches
    its row and a later row from the same voter was admitted. -/
theorem superseded_iff_later (h : Reached pin wanted header rows b keys casts)
    (hdistinct : ∀ x ∈ casts, ∀ y ∈ casts, x.envelope.voter = y.envelope.voter →
      x.envelope.tracker = y.envelope.tracker → x.envelope.revision = y.envelope.revision) :
    b.status = "superseded" ↔
      ∃ t c c', b.target = some t ∧ casts[t.position]? = some c ∧ c.ticket = t ∧
        c' ∈ casts.drop (t.position + 1) ∧ c'.envelope.voter = c.envelope.voter := by
  constructor
  · intro hs
    obtain ⟨t, c, c', ht, hc, hticket, hc', hvoter, _⟩ := later_of_superseded h hs
    exact ⟨t, c, c', ht, hc, hticket, hc', hvoter⟩
  · rintro ⟨t, c, c', ht, hc, hticket, hc', hvoter⟩
    obtain ⟨last, hlast⟩ := last_exists hc
    have hmem := List.mem_of_getElem? hc
    have htracker := (admission_checked h hmem).2.2.1
    have hlt := (last_of_row h hc hlast).2 (later_ne_nil hc' hvoter)
    obtain ⟨hlv, c₂, hc₂, hc₂eq⟩ := mem_ballotsOf.mp (List.mem_of_getLast? hlast)
    refine status_of_holds h (v := .superseded) ⟨t, c, last, ht, hc, hticket, hlast, ?_⟩
    intro heq
    have hrev := hdistinct c₂ hc₂ c hmem (by rw [hc₂eq]; exact hlv)
      (by rw [hc₂eq, heq, ← hticket, htracker])
    rw [hc₂eq] at hrev
    omega

end

end SafeVote.Box

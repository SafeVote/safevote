import SafeVote.Box.Recount

/-! # The accepted record as a whole

`Board.register` and `Board.admit` are checked one row at a time. This file
states what holds for every board that a sequence of accepted rows can reach,
and ties that sequence to `step`, the function both readers execute. -/

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

/-! ## What one accepted row does -/

private theorem header_elim {α : Sort u} {P : α → Prop} (j : Json) (hit miss : Json → α)
    (onHit : ∀ config, j = .arr #[.str "sv-box-1", config] → P (hit config))
    (onMiss : P (miss j)) : P (beginBoard.match_1 (fun _ => α) j hit miss) := by
  cases j with
  | arr elems =>
    obtain ⟨l⟩ := elems
    match l with
    | [tag, config] =>
      cases tag with
      | str s =>
        by_cases hs : s = "sv-box-1"
        · subst hs
          exact onHit config rfl
        · have : beginBoard.match_1 (fun _ => α) (.arr #[.str s, config]) hit miss =
              miss (.arr #[.str s, config]) := by
            delta beginBoard.match_1
            exact dite_eq_right hs
          rw [this]
          exact onMiss
      | _ => exact onMiss
    | [] | [_] | _ :: _ :: _ :: _ => exact onMiss
  | _ => exact onMiss

/-- An accepted header names a configuration that `election` accepts under the
    supplied pin. The board starts with an empty roll and no admissions. -/
theorem beginBoard_ok {pin : Bytes} {wanted : Option Json} {header : Json} {b : Board}
    (h : beginBoard pin wanted header = .ok b) :
    ∃ config e target, header = .arr #[.str "sv-box-1", config] ∧ election pin config = .ok e ∧
      wanted.mapM (ticket e) = .ok target ∧
      b = { e, rollHash := hash "roll" ByteArray.empty, head := hash "start" pin, target } := by
  revert h
  unfold beginBoard
  refine header_elim (α := Check Board) (P := fun res => res = .ok b → _) header _ _ ?_
    (fun h => nomatch h)
  intro config hheader h
  simp only [bind_ok, pure_ok] at h
  obtain ⟨e, he, target, ht, rfl⟩ := h
  exact ⟨config, e, target, hheader, he, ht, rfl⟩

/-- An accepted registration adds one new key above every earlier key, below the
    declared roll size, and distinct from every authority key. The last key must
    complete the committed roll hash. -/
theorem register_ok {b b' : Board} {j : Json} (h : b.register j = .ok b') :
    ∃ k, rsa j = .ok k ∧ b.roll.size < b.e.eligible ∧ rsaKey k = true ∧ b.previous < num k ∧
      (b.e.intake :: b.e.witnesses ++ b.e.transport).contains k = false ∧
      (b.roll.size + 1 = b.e.eligible → hash "key" (b.rollHash ++ k) = b.e.roll) ∧
      b' = { b with previous := num k, rollHash := hash "key" (b.rollHash ++ k),
                    roll := b.roll.insert (num k) } := by
  unfold Board.register at h
  simp only [bind_ok, require_ok] at h
  obtain ⟨k, hk, _, hreq, h⟩ := h
  refine ⟨k, hk, ?_⟩
  simp only [Bool.and_eq_true, decide_eq_true_eq, Bool.not_eq_true'] at hreq
  obtain ⟨⟨⟨h1, h2⟩, h3⟩, h4⟩ := hreq
  refine ⟨h1, h2, h3, h4, ?_⟩
  split at h
  · simp only [bind_ok, require_ok, pure_ok] at h
    obtain ⟨_, hh, rfl⟩ := h
    exact ⟨fun _ => by simpa using hh, rfl⟩
  · rename_i hne
    simp only [pure_ok] at h
    subst h
    exact ⟨fun heq => absurd (by simpa using heq) hne, rfl⟩

/-- An accepted admission needs a complete roll, a ticket for the next position
    at a time no earlier than the last, an envelope from a registered voter with
    the ticket's tracker, and the voter's next revision. -/
theorem admit_ok {b b' : Board} {packet receipt : Json} (h : b.admit packet receipt = .ok b') :
    ∃ r a updated, ticket b.e receipt = .ok r ∧ envelope b.e packet = .ok a ∧
      b.complete = true ∧ b.count < 2^32 - 1 ∧ r.position = b.count ∧ b.lastTime ≤ r.time ∧
      r.tracker = a.tracker ∧ b.roll.contains a.voter = true ∧
      replace b.effective a = .ok updated ∧
      b' = { b with effective := updated, head := hash "link" (b.head ++ r.message b.e),
                    count := b.count + 1, lastTime := r.time,
                    found := if b.target.any (fun t =>
                      t.position == r.position && t.time == r.time && t.tracker == r.tracker)
                      then some a.voter else b.found } := by
  unfold Board.admit at h
  simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at h
  obtain ⟨_, ⟨h1, h2⟩, r, hr, _, ⟨h3, h4⟩, a, ha, _, ⟨h5, h6⟩, updated, hu, rfl⟩ := h
  exact ⟨r, a, updated, hr, ha, h1, h2, h3, h4, h5, h6, hu, rfl⟩

/-- The four kinds of row after the header. -/
def keyRow (key : Json) : Json := .arr #[.str "key", key]
def castRow (packet receipt : Json) : Json := .arr #[.str "cast", packet, receipt]
def closeRow (signatures : Json) : Json := .arr #[.str "close", signatures]
def tallyRow (shares counts : Json) : Json := .arr #[.str "tally", shares, counts]

private theorem step_elim {α : Sort u} {P : α → Prop} (stage : Stage) (row : Json)
    (key : Json → α) (cast : Json → Json → α) (close : Json → α) (tally : Json → Json → α)
    (other : Stage → Json → α)
    (onKey : ∀ k, stage = .rows → row = keyRow k → P (key k))
    (onCast : ∀ p r, stage = .rows → row = castRow p r → P (cast p r))
    (onClose : ∀ g, stage = .rows → row = closeRow g → P (close g))
    (onTally : ∀ x y, stage = .sealedBoard → row = tallyRow x y → P (tally x y))
    (onOther : P (other stage row)) :
    P (step.match_1 (fun _ _ => α) stage row key cast close tally other) := by
  cases stage with
  | rows =>
    cases row with
    | arr elems =>
      obtain ⟨l⟩ := elems
      match l with
      | [tag, x] =>
        cases tag with
        | str s =>
          by_cases hk : s = "key"
          · subst hk
            exact onKey x rfl rfl
          · by_cases hc : s = "close"
            · subst hc
              exact onClose x rfl rfl
            · have : step.match_1 (fun _ _ => α) .rows (.arr #[.str s, x]) key cast close tally
                  other = other .rows (.arr #[.str s, x]) := by
                delta step.match_1
                exact (dite_eq_right hk).trans (dite_eq_right hc)
              rw [this]
              exact onOther
        | _ => exact onOther
      | [tag, x, y] =>
        cases tag with
        | str s =>
          by_cases hc : s = "cast"
          · subst hc
            exact onCast x y rfl rfl
          · have : step.match_1 (fun _ _ => α) .rows (.arr #[.str s, x, y]) key cast close tally
                other = other .rows (.arr #[.str s, x, y]) := by
              delta step.match_1
              exact dite_eq_right hc
            rw [this]
            exact onOther
        | _ => exact onOther
      | [] | [_] | _ :: _ :: _ :: _ :: _ => exact onOther
    | _ => exact onOther
  | sealedBoard =>
    cases row with
    | arr elems =>
      obtain ⟨l⟩ := elems
      match l with
      | [tag, x, y] =>
        cases tag with
        | str s =>
          by_cases ht : s = "tally"
          · subst ht
            exact onTally x y rfl rfl
          · have : step.match_1 (fun _ _ => α) .sealedBoard (.arr #[.str s, x, y]) key cast close
                tally other = other .sealedBoard (.arr #[.str s, x, y]) := by
              delta step.match_1
              exact dite_eq_right ht
            rw [this]
            exact onOther
        | _ => exact onOther
      | [] | [_] | [_, _] | _ :: _ :: _ :: _ :: _ => exact onOther
    | _ => exact onOther
  | result totals => exact onOther

/-- The transitions `step` can make, one per kind of row. -/
inductive Step : Recount → Json → Recount → Prop
  | key {b b' : Board} {k : Json} : b.register k = .ok b' →
      Step ⟨b, .rows⟩ (keyRow k) ⟨b', .rows⟩
  | cast {b b' : Board} {packet receipt : Json} : b.admit packet receipt = .ok b' →
      Step ⟨b, .rows⟩ (castRow packet receipt) ⟨b', .rows⟩
  | close {b : Board} {signatures : Json} {sigs : List Signature} :
      items signatures 4 signer = .ok sigs → b.complete = true →
      quorum b.e.witnesses b.close sigs = true →
      Step ⟨b, .rows⟩ (closeRow signatures) ⟨b, .sealedBoard⟩
  | tally {b : Board} {shares counts : Json} {totals : List Nat} :
      verifyTotals b shares counts = .ok totals →
      Step ⟨b, .sealedBoard⟩ (tallyRow shares counts) ⟨b, .result totals⟩

/-- `step` accepts a row exactly when one of the four transitions applies.
    Keys and casts are accepted only before the close, the close only on a
    complete roll with a witness quorum, and the tally only after the close.
    Nothing is accepted after the tally. -/
theorem step_ok {s s' : Recount} {row : Json} : step s row = .ok s' ↔ Step s row s' := by
  constructor
  · obtain ⟨b, stage⟩ := s
    unfold step
    refine step_elim (α := Check Recount) (P := fun res => res = .ok s' → _) stage row
      _ _ _ _ _ ?_ ?_ ?_ ?_ (fun h => absurd h throw_ne_ok)
    · intro k hstage hrow h
      subst hstage hrow
      simp only [bind_ok, pure_ok] at h
      obtain ⟨b', hb, rfl⟩ := h
      exact .key hb
    · intro p r hstage hrow h
      subst hstage hrow
      simp only [bind_ok, pure_ok] at h
      obtain ⟨b', hb, rfl⟩ := h
      exact .cast hb
    · intro g hstage hrow h
      subst hstage hrow
      simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true] at h
      obtain ⟨sigs, hsigs, _, ⟨hc, hq⟩, rfl⟩ := h
      exact .close hsigs hc hq
    · intro x y hstage hrow h
      subst hstage hrow
      simp only [bind_ok, pure_ok] at h
      obtain ⟨totals, ht, rfl⟩ := h
      exact .tally ht
  · intro h
    cases h with
    | @key b b' k hb =>
      have : step ⟨b, .rows⟩ (keyRow k) = (b.register k >>= fun x => pure ⟨x, .rows⟩) := rfl
      rw [this, hb]
      rfl
    | @cast b b' p r hb =>
      have : step ⟨b, .rows⟩ (castRow p r) = (b.admit p r >>= fun x => pure ⟨x, .rows⟩) := rfl
      rw [this, hb]
      rfl
    | @close b g sigs hsigs hc hq =>
      have : step ⟨b, .rows⟩ (closeRow g) = (items g 4 signer >>= fun sigs =>
          require (b.complete && quorum b.e.witnesses b.close sigs) "invalid-quorum" >>= fun _ =>
          pure ⟨b, .sealedBoard⟩) := rfl
      rw [this, hsigs]
      simp only [bind, Except.bind, hc, hq, Bool.and_self, require]
      rfl
    | @tally b x y totals ht =>
      have : step ⟨b, .sealedBoard⟩ (tallyRow x y) =
          (verifyTotals b x y >>= fun t => pure ⟨b, .result t⟩) := rfl
      rw [this, ht]
      rfl

/-! ## Boards reachable by accepted rows -/

/-- One admitted cast: the intake ticket and the envelope it admitted. -/
structure Admission where
  ticket : Ticket
  envelope : Envelope

/-- `Reached pin wanted header rows b keys casts` holds when the header was
    accepted under `pin`, every row in `rows` was then accepted by
    `Board.register` or `Board.admit`, and `b` is the resulting board. `keys` are
    the registered keys and `casts` the admitted casts, each in record order. -/
inductive Reached (pin : Bytes) (wanted : Option Json) (header : Json) :
    List Json → Board → List Bytes → List Admission → Prop
  | start {b : Board} : beginBoard pin wanted header = .ok b →
      Reached pin wanted header [] b [] []
  | register {rows : List Json} {b b' : Board} {keys : List Bytes} {casts : List Admission}
      {j : Json} {k : Bytes} : Reached pin wanted header rows b keys casts →
      rsa j = .ok k → b.register j = .ok b' →
      Reached pin wanted header (rows ++ [keyRow j]) b' (keys ++ [k]) casts
  | admit {rows : List Json} {b b' : Board} {keys : List Bytes} {casts : List Admission}
      {packet receipt : Json} {r : Ticket} {a : Envelope} :
      Reached pin wanted header rows b keys casts →
      ticket b.e receipt = .ok r → envelope b.e packet = .ok a →
      b.admit packet receipt = .ok b' →
      Reached pin wanted header (rows ++ [castRow packet receipt]) b' keys (casts ++ [⟨r, a⟩])

/-- The header, then every row through `step`. `batch` runs this fold and the
    streaming reader applies the same two functions line by line. -/
def replay (pin : Bytes) (wanted : Option Json) (header : Json) (rows : List Json) :
    Check Recount := do
  let b ← beginBoard pin wanted header
  rows.foldlM step { board := b }

theorem replay_append (pin : Bytes) (wanted : Option Json) (header : Json) (rows : List Json)
    (row : Json) : replay pin wanted header (rows ++ [row]) =
      replay pin wanted header rows >>= fun s => step s row := by
  simp only [replay, List.foldlM_append, List.foldlM_cons, List.foldlM_nil, bind_assoc, bind_pure]

theorem snoc_induction {α : Type} {P : List α → Prop} (nil : P [])
    (snoc : ∀ l a, P l → P (l ++ [a])) : ∀ l, P l := by
  intro l
  rw [← List.reverse_reverse l]
  induction l.reverse with
  | nil => exact nil
  | cons a t ih =>
    rw [List.reverse_cons]
    exact snoc _ _ ih

/-- A record that `step` leaves open is exactly a reachable board: `Reached`
    describes the executed state machine and nothing else. -/
theorem reached_iff_replay {pin : Bytes} {wanted : Option Json} {header : Json}
    {rows : List Json} {b : Board} :
    (∃ keys casts, Reached pin wanted header rows b keys casts) ↔
      replay pin wanted header rows = .ok ⟨b, .rows⟩ := by
  constructor
  · rintro ⟨keys, casts, h⟩
    induction h with
    | start h0 => simp [replay, h0, bind, Except.bind, pure, Except.pure]
    | register _ _ hb ih =>
      rw [replay_append, ih]
      exact step_ok.mpr (.key hb)
    | admit _ _ _ hb ih =>
      rw [replay_append, ih]
      exact step_ok.mpr (.cast hb)
  · intro h
    induction rows using snoc_induction generalizing b with
    | nil =>
      simp only [replay, List.foldlM_nil, bind_ok, pure_ok] at h
      obtain ⟨b0, hb0, heq⟩ := h
      cases heq
      exact ⟨[], [], .start hb0⟩
    | snoc rows row ih =>
      rw [replay_append, bind_ok] at h
      obtain ⟨s, hs, hstep⟩ := h
      cases step_ok.mp hstep with
      | key hb =>
        obtain ⟨keys, casts, hr⟩ := ih hs
        obtain ⟨k, hk, _⟩ := register_ok hb
        exact ⟨_, _, .register hr hk hb⟩
      | cast hb =>
        obtain ⟨keys, casts, hr⟩ := ih hs
        obtain ⟨r, a, _, hr', ha, _⟩ := admit_ok hb
        exact ⟨_, _, .admit hr hr' ha hb⟩

/-- The envelopes admitted for one voter, in admission order. -/
def ballotsOf (voter : Nat) (casts : List Admission) : List Envelope :=
  (casts.map (·.envelope)).filter (·.voter == voter)

theorem ballotsOf_append (voter : Nat) (casts : List Admission) (c : Admission) :
    ballotsOf voter (casts ++ [c]) =
      ballotsOf voter casts ++ if c.envelope.voter = voter then [c.envelope] else [] := by
  by_cases h : c.envelope.voter = voter <;> simp [ballotsOf, h]

theorem mem_ballotsOf {voter : Nat} {casts : List Admission} {a : Envelope} :
    a ∈ ballotsOf voter casts ↔ a.voter = voter ∧ ∃ c ∈ casts, c.envelope = a := by
  simp only [ballotsOf, List.mem_filter, List.mem_map, beq_iff_eq]
  exact And.comm

private theorem range'_last (n : Nat) : ((List.range' 1 n).getLast?).getD 0 = n := by
  cases n with
  | zero => rfl
  | succ n => simp [List.range'_1_concat, Nat.add_comm]

/-- A complete roll has the declared number of keys and the committed hash. -/
theorem complete_iff (b : Board) :
    b.complete = true ↔ b.roll.size = b.e.eligible ∧ b.rollHash = b.e.roll := by
  simp [Board.complete]

/-- Everything the row checks maintain, proved by one induction. The named
    theorems below restate each part. -/
private structure Invariant (pin : Bytes) (wanted : Option Json) (header : Json) (b : Board)
    (keys : List Bytes) (casts : List Admission) : Prop where
  config : ∃ config, header = .arr #[.str "sv-box-1", config] ∧ election pin config = .ok b.e
  target : wanted.mapM (ticket b.e) = .ok b.target
  rollMem : ∀ n, b.roll.contains n = true ↔ n ∈ keys.map num
  rollSize : b.roll.size = keys.length
  previous : ∀ n ∈ keys.map num, n ≤ b.previous
  sorted : (keys.map num).Pairwise (· < ·)
  rollHash : b.rollHash =
    keys.foldl (fun acc k => hash "key" (acc ++ k)) (hash "roll" ByteArray.empty)
  bound : keys.length ≤ b.e.eligible
  keyShape : ∀ k ∈ keys, rsaKey k = true ∧ k.size = 256 ∧
    (b.e.intake :: b.e.witnesses ++ b.e.transport).contains k = false
  count : b.count = casts.length
  small : casts.length < 2^32
  position : ∀ (i : Nat) (c : Admission), casts[i]? = some c → c.ticket.position = i
  lastTime : ∀ c ∈ casts, c.ticket.time ≤ b.lastTime
  times : (casts.map (·.ticket.time)).Pairwise (· ≤ ·)
  head : b.head =
    casts.foldl (fun acc c => hash "link" (acc ++ c.ticket.message b.e)) (hash "start" pin)
  sealed : casts ≠ [] → b.complete = true
  admitted : ∀ c ∈ casts, (∃ receipt, ticket b.e receipt = .ok c.ticket) ∧
    (∃ packet, envelope b.e packet = .ok c.envelope) ∧
    c.ticket.tracker = c.envelope.tracker ∧ b.roll.contains c.envelope.voter = true
  effective : ∀ v, b.effective.get? v = (ballotsOf v casts).getLast?
  revisions : ∀ v, (ballotsOf v casts).map Envelope.revision =
    List.range' 1 (ballotsOf v casts).length

private theorem invariant {pin : Bytes} {wanted : Option Json} {header : Json}
    {rows : List Json} {b : Board} {keys : List Bytes} {casts : List Admission}
    (h : Reached pin wanted header rows b keys casts) :
    Invariant pin wanted header b keys casts := by
  induction h with
  | start h0 =>
    obtain ⟨config, e, target, hheader, he, ht, rfl⟩ := beginBoard_ok h0
    exact {
      config := ⟨config, hheader, he⟩
      target := ht
      rollMem := fun n => by simp
      rollSize := by simp
      previous := fun n hn => by simp at hn
      sorted := by simp
      rollHash := rfl
      bound := Nat.zero_le _
      keyShape := fun k hk => by simp at hk
      count := rfl
      small := Nat.two_pow_pos 32
      position := fun i c hc => by simp at hc
      lastTime := fun c hc => by simp at hc
      times := by simp
      head := rfl
      sealed := fun hne => absurd rfl hne
      admitted := fun c hc => by simp at hc
      effective := fun v => by simp [ballotsOf]
      revisions := fun v => by simp [ballotsOf] }
  | @register rows b b' keys casts j k hreach hk hb ih =>
    obtain ⟨k', hk', hsize, hrsa, hprev, hauth, hroll, rfl⟩ := register_ok hb
    cases hk.symm.trans hk'
    have hcasts : casts = [] := by
      cases casts with
      | nil => rfl
      | cons c cs =>
        have := (complete_iff b).mp (ih.sealed (List.cons_ne_nil c cs))
        omega
    subst hcasts
    have hfresh : b.roll.contains (num k) = false := by
      cases hc : b.roll.contains (num k) with
      | false => rfl
      | true =>
        have := ih.previous _ ((ih.rollMem _).mp hc)
        omega
    exact {
      config := ih.config
      target := ih.target
      rollMem := fun n => by
        simp only [Std.TreeSet.contains_insert, Bool.or_eq_true, beq_iff_eq, Nat.compare_eq_eq,
          ih.rollMem, List.map_append, List.mem_append, List.map_cons, List.map_nil,
          List.mem_singleton]
        constructor
        · rintro (h | h)
          · exact .inr h.symm
          · exact .inl h
        · rintro (h | h)
          · exact .inr h
          · exact .inl h.symm
      rollSize := by simp [Std.TreeSet.size_insert, hfresh, ih.rollSize]
      previous := fun n hn => by
        simp only [List.map_append, List.mem_append, List.map_cons, List.map_nil,
          List.mem_singleton] at hn
        rcases hn with hn | rfl
        · exact Nat.le_of_lt (Nat.lt_of_le_of_lt (ih.previous n hn) hprev)
        · exact Nat.le_refl _
      sorted := by
        rw [List.map_append, List.pairwise_append]
        refine ⟨ih.sorted, by simp, fun x hx y hy => ?_⟩
        simp only [List.map_cons, List.map_nil, List.mem_singleton] at hy
        subst hy
        exact Nat.lt_of_le_of_lt (ih.previous x hx) hprev
      rollHash := by simp [List.foldl_append, ih.rollHash]
      bound := by
        have := ih.rollSize
        simp only [List.length_append, List.length_singleton]
        omega
      keyShape := fun x hx => by
        simp only [List.mem_append, List.mem_singleton] at hx
        rcases hx with hx | rfl
        · exact ih.keyShape x hx
        · exact ⟨hrsa, rsa_size hk, hauth⟩
      count := ih.count
      small := ih.small
      position := ih.position
      lastTime := ih.lastTime
      times := ih.times
      head := ih.head
      sealed := fun hne => absurd rfl hne
      admitted := fun c hc => by simp at hc
      effective := ih.effective
      revisions := ih.revisions }
  | @admit rows b b' keys casts packet receipt r a hreach hr ha hb ih =>
    obtain ⟨r', a', updated, hr', ha', hcomplete, hcount, hpos, htime, htracker, hvoter,
      hupdated, rfl⟩ := admit_ok hb
    cases hr.symm.trans hr'
    cases ha.symm.trans ha'
    obtain ⟨hrev, hself, hother⟩ := replaced hupdated
    have hballots : ∀ v, ballotsOf v (casts ++ [⟨r, a⟩]) =
        ballotsOf v casts ++ if a.voter = v then [a] else [] :=
      fun v => ballotsOf_append v casts ⟨r, a⟩
    exact {
      config := ih.config
      target := ih.target
      rollMem := ih.rollMem
      rollSize := ih.rollSize
      previous := ih.previous
      sorted := ih.sorted
      rollHash := ih.rollHash
      bound := ih.bound
      keyShape := ih.keyShape
      count := by simp [ih.count]
      small := by
        have := ih.count
        simp only [List.length_append, List.length_singleton]
        omega
      position := fun i c hc => by
        rw [List.getElem?_append] at hc
        split at hc
        · exact ih.position i c hc
        · have hi : i - casts.length = 0 := by
            cases hidx : i - casts.length with
            | zero => rfl
            | succ m =>
              rw [hidx] at hc
              simp at hc
          rw [hi] at hc
          simp only [List.getElem?_cons_zero, Option.some.injEq] at hc
          subst hc
          have := ih.count
          show r.position = i
          omega
      lastTime := fun c hc => by
        simp only [List.mem_append, List.mem_singleton] at hc
        rcases hc with hc | rfl
        · exact Nat.le_trans (ih.lastTime c hc) htime
        · exact Nat.le_refl _
      times := by
        rw [List.map_append, List.pairwise_append]
        refine ⟨ih.times, by simp, fun x hx y hy => ?_⟩
        simp only [List.map_cons, List.map_nil, List.mem_singleton] at hy
        subst hy
        obtain ⟨c, hc, rfl⟩ := List.mem_map.mp hx
        exact Nat.le_trans (ih.lastTime c hc) htime
      head := by simp [List.foldl_append, ih.head]
      sealed := fun _ => hcomplete
      admitted := fun c hc => by
        simp only [List.mem_append, List.mem_singleton] at hc
        rcases hc with hc | rfl
        · exact ih.admitted c hc
        · exact ⟨⟨receipt, hr⟩, ⟨packet, ha⟩, htracker, hvoter⟩
      effective := fun v => by
        by_cases hv : a.voter = v
        · rw [hballots, ite_eq_left hv, List.getLast?_concat, ← hv]
          exact hself
        · rw [hballots, ite_eq_right hv, List.append_nil, ← ih.effective]
          exact hother v (Ne.symm hv)
      revisions := fun v => by
        by_cases hv : a.voter = v
        · have hnext : a.revision = (ballotsOf a.voter casts).length + 1 := by
            rw [hrev, nextRevision, ih.effective, ← List.getLast?_map, ih.revisions, range'_last]
          rw [hballots, ite_eq_left hv, ← hv, List.map_append, List.length_append,
            List.length_singleton, ih.revisions, List.range'_1_concat, List.map_cons,
            List.map_nil, hnext, Nat.add_comm 1]
        · rw [hballots, ite_eq_right hv, List.append_nil]
          exact ih.revisions v }

section
variable {pin : Bytes} {wanted : Option Json} {header : Json} {rows : List Json} {b : Board}
  {keys : List Bytes} {casts : List Admission}

/-! ## The roll -/

/-- The election never changes. It is the one the header configures, and its
    configuration hashes to the supplied pin. -/
theorem reached_election (h : Reached pin wanted header rows b keys casts) :
    ∃ config, header = .arr #[.str "sv-box-1", config] ∧ election pin config = .ok b.e ∧
      digest "config" config = pin ∧ b.e.pin = pin := by
  obtain ⟨config, hheader, he⟩ := (invariant h).config
  exact ⟨config, hheader, he, (election_ok he).1, (election_ok he).2.1⟩

/-- Registered keys strictly increase in registration order. -/
theorem roll_increasing (h : Reached pin wanted header rows b keys casts) :
    (keys.map num).Pairwise (· < ·) :=
  (invariant h).sorted

/-- No key is registered twice. -/
theorem roll_distinct (h : Reached pin wanted header rows b keys casts) : keys.Nodup := by
  have := (invariant h).sorted
  rw [List.pairwise_map] at this
  exact List.nodup_iff_pairwise_ne.mpr
    (this.imp fun hlt heq => by subst heq; exact Nat.lt_irrefl _ hlt)

/-- The roll holds exactly the registered keys. -/
theorem roll_members (h : Reached pin wanted header rows b keys casts) (n : Nat) :
    b.roll.contains n = true ↔ n ∈ keys.map num :=
  (invariant h).rollMem n

/-- The roll never exceeds the declared number of eligible voters. -/
theorem roll_size (h : Reached pin wanted header rows b keys casts) :
    b.roll.size = keys.length ∧ keys.length ≤ b.e.eligible :=
  ⟨(invariant h).rollSize, (invariant h).bound⟩

/-- The roll hash chains every registered key in order. -/
theorem roll_hash (h : Reached pin wanted header rows b keys casts) :
    b.rollHash = keys.foldl (fun acc k => hash "key" (acc ++ k)) (hash "roll" ByteArray.empty) :=
  (invariant h).rollHash

/-- Registered keys are well-formed and differ from every authority key. -/
theorem roll_keys (h : Reached pin wanted header rows b keys casts) {k : Bytes} (hk : k ∈ keys) :
    rsaKey k = true ∧ k.size = 256 ∧
      (b.e.intake :: b.e.witnesses ++ b.e.transport).contains k = false :=
  (invariant h).keyShape k hk

/-- A complete roll has exactly the declared number of keys, and their chained
    hash is the roll commitment in the configuration. -/
theorem roll_complete (h : Reached pin wanted header rows b keys casts)
    (hc : b.complete = true) : keys.length = b.e.eligible ∧
      keys.foldl (fun acc k => hash "key" (acc ++ k)) (hash "roll" ByteArray.empty) = b.e.roll := by
  obtain ⟨hsize, hhash⟩ := (complete_iff b).mp hc
  exact ⟨(invariant h).rollSize ▸ hsize, (invariant h).rollHash ▸ hhash⟩

/-- No admission is accepted before the roll is complete. -/
theorem admit_needs_roll {b b' : Board} {packet receipt : Json}
    (h : b.admit packet receipt = .ok b') : b.complete = true := by
  obtain ⟨_, _, _, _, _, hc, _⟩ := admit_ok h
  exact hc

/-- No registration is accepted once the roll is complete. -/
theorem register_needs_room {b b' : Board} {j : Json} (h : b.register j = .ok b') :
    b.complete = false := by
  obtain ⟨_, _, hsize, _⟩ := register_ok h
  cases hc : b.complete with
  | false => rfl
  | true =>
    have := (complete_iff b).mp hc
    omega

/-- Once a cast is admitted the roll is complete. -/
theorem roll_sealed (h : Reached pin wanted header rows b keys casts) (hne : casts ≠ []) :
    b.complete = true :=
  (invariant h).sealed hne

/-- After the first admission no registration is accepted. -/
theorem no_key_after_cast (h : Reached pin wanted header rows b keys casts) (hne : casts ≠ [])
    (j : Json) (b' : Board) : b.register j ≠ .ok b' := by
  intro hb
  have := register_needs_room hb
  rw [roll_sealed h hne] at this
  cases this

/-- Every key row precedes every cast row, and the rows parse to exactly the
    listed keys and admissions. -/
theorem keys_then_casts (h : Reached pin wanted header rows b keys casts) :
    ∃ (ks : List Json) (cs : List (Json × Json)),
      rows = ks.map keyRow ++ cs.map (fun c => castRow c.1 c.2) ∧
      ks.map rsa = keys.map .ok ∧
      cs.map (fun c => ticket b.e c.2) = casts.map (fun a => .ok a.ticket) ∧
      cs.map (fun c => envelope b.e c.1) = casts.map (fun a => .ok a.envelope) := by
  induction h with
  | start _ => exact ⟨[], [], rfl, rfl, rfl, rfl⟩
  | @register rows b b' keys casts j k hreach hk hb ih =>
    obtain ⟨ks, cs, hrows, hks, hts, hes⟩ := ih
    have hcasts : casts = [] := by
      cases casts with
      | nil => rfl
      | cons c rest =>
        have h1 := (invariant hreach).sealed (List.cons_ne_nil c rest)
        rw [register_needs_room hb] at h1
        cases h1
    subst hcasts
    have hcs : cs = [] := by simpa using hts
    subst hcs
    obtain ⟨_, _, _, _, _, _, _, rfl⟩ := register_ok hb
    exact ⟨ks ++ [j], [], by simp [hrows], by simp [hks, hk], rfl, rfl⟩
  | @admit rows b b' keys casts packet receipt r a hreach hr ha hb ih =>
    obtain ⟨ks, cs, hrows, hks, hts, hes⟩ := ih
    obtain ⟨_, _, _, _, _, _, _, _, _, _, _, _, rfl⟩ := admit_ok hb
    exact ⟨ks, cs ++ [(packet, receipt)], by simp [hrows], hks, by simp [hts, hr],
      by simp [hes, ha]⟩

/-! ## Admissions -/

/-- The count is the number of admitted casts, and it fits the four-byte field
    of the close. -/
theorem admissions_counted (h : Reached pin wanted header rows b keys casts) :
    b.count = casts.length ∧ casts.length < 2^32 :=
  ⟨(invariant h).count, (invariant h).small⟩

/-- The i-th admitted receipt carries position i. -/
theorem admission_positions (h : Reached pin wanted header rows b keys casts) {i : Nat}
    {c : Admission} (hc : casts[i]? = some c) : c.ticket.position = i :=
  (invariant h).position i c hc

/-- Receipt times never decrease along the record. -/
theorem admission_times (h : Reached pin wanted header rows b keys casts) :
    (casts.map (·.ticket.time)).Pairwise (· ≤ ·) :=
  (invariant h).times

/-- The chain head commits to every admitted receipt, in order, starting from a
    value that names the pin. -/
theorem chain_head (h : Reached pin wanted header rows b keys casts) :
    b.head =
      casts.foldl (fun acc c => hash "link" (acc ++ c.ticket.message b.e)) (hash "start" pin) :=
  (invariant h).head

/-- Every admitted cast passed `ticket` and `envelope` for this election, pairs
    the receipt with the envelope's own tracker and comes from a key on the roll. -/
theorem admission_checked (h : Reached pin wanted header rows b keys casts) {c : Admission}
    (hc : c ∈ casts) : (∃ receipt, ticket b.e receipt = .ok c.ticket) ∧
      (∃ packet, envelope b.e packet = .ok c.envelope) ∧
      c.ticket.tracker = c.envelope.tracker ∧ b.roll.contains c.envelope.voter = true :=
  (invariant h).admitted c hc

/-- Every voter with an effective ballot is on the roll. -/
theorem effective_registered (h : Reached pin wanted header rows b keys casts) {v : Nat}
    (hv : v ∈ b.effective) : b.roll.contains v = true := by
  rw [Std.TreeMap.mem_iff_isSome_getElem?, ← Std.TreeMap.get?_eq_getElem?,
    (invariant h).effective] at hv
  obtain ⟨a, ha⟩ := Option.isSome_iff_exists.mp hv
  have hmem := List.mem_of_getLast? ha
  simp only [ballotsOf, List.mem_filter, List.mem_map, beq_iff_eq] at hmem
  obtain ⟨⟨c, hc, rfl⟩, rfl⟩ := hmem
  exact ((invariant h).admitted c hc).2.2.2

/-- Turnout is at most the roll, which is at most the declared number of
    eligible voters. -/
theorem turnout_bound (h : Reached pin wanted header rows b keys casts) :
    b.effective.size ≤ b.roll.size ∧ b.roll.size ≤ b.e.eligible := by
  refine ⟨?_, (invariant h).rollSize ▸ (invariant h).bound⟩
  rw [← Std.TreeMap.length_keys, ← Std.TreeSet.length_toList]
  refine List.Nodup.length_le_of_subset Std.TreeMap.nodup_keys ?_
  intro v hv
  rw [Std.TreeSet.mem_toList, Std.TreeSet.mem_iff_contains]
  exact effective_registered h (Std.TreeMap.mem_keys.mp hv)

/-! ## One effective ballot per voter -/

/-- One voter's admitted revisions, in admission order, are exactly 1, 2, …, m. -/
theorem revisions_consecutive (h : Reached pin wanted header rows b keys casts) (voter : Nat) :
    (ballotsOf voter casts).map Envelope.revision =
      List.range' 1 (ballotsOf voter casts).length :=
  (invariant h).revisions voter

/-- A voter's effective ballot is the last envelope admitted for that voter.
    This lifts `replaced` from one step to the whole record. -/
theorem effective_is_last (h : Reached pin wanted header rows b keys casts) (voter : Nat) :
    b.effective.get? voter = (ballotsOf voter casts).getLast? :=
  (invariant h).effective voter

/-- A voter with no admitted envelope has no effective ballot. -/
theorem effective_absent (h : Reached pin wanted header rows b keys casts) {voter : Nat}
    (hnone : ∀ c ∈ casts, c.envelope.voter ≠ voter) : b.effective.get? voter = none := by
  have : ballotsOf voter casts = [] := by
    simp only [ballotsOf, List.filter_eq_nil_iff, List.mem_map, beq_iff_eq]
    rintro a ⟨c, hc, rfl⟩
    exact hnone c hc
  rw [effective_is_last h, this]
  rfl

/-- The effective ballot carries the highest revision: the number of envelopes
    admitted for that voter. -/
theorem effective_revision (h : Reached pin wanted header rows b keys casts) {voter : Nat}
    {a : Envelope} (ha : b.effective.get? voter = some a) :
    a.voter = voter ∧ a.revision = (ballotsOf voter casts).length := by
  rw [effective_is_last h] at ha
  have hmem := List.mem_of_getLast? ha
  simp only [ballotsOf, List.mem_filter, beq_iff_eq] at hmem
  refine ⟨hmem.2, ?_⟩
  have hlast := congrArg (Option.map Envelope.revision) ha
  rw [← List.getLast?_map, revisions_consecutive h] at hlast
  have := range'_last (ballotsOf voter casts).length
  rw [hlast] at this
  exact this

/-- One voter's revisions strictly increase in admission order. -/
theorem revisions_increasing (h : Reached pin wanted header rows b keys casts) (voter : Nat) :
    (ballotsOf voter casts).Pairwise (fun x y => x.revision < y.revision) := by
  have hrange : (List.range' 1 (ballotsOf voter casts).length).Pairwise (· < ·) :=
    List.pairwise_lt_range'
  rw [← revisions_consecutive h voter] at hrange
  exact List.pairwise_map.mp hrange

end

end SafeVote.Box

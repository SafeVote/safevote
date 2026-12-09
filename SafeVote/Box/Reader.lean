import SafeVote.Box.Stream
import SafeVote.Box.Accept

/-! # The streaming reader

`stream` reads chunks and hands them to `Reader.feed`. Everything else is the
pure `Reader`. This file shows that chunk boundaries cannot matter, that
complete lines go through `consume` exactly as rows go through `replay`, and
that an accepted line has only one spelling. The loop that reads from the
operating system is not modelled. -/

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire

/-! ## Lines -/

theorem lexicalCheck_limit {bytes : Bytes} (h : bytes.size > maxBytes) :
    lexicalCheck bytes = .error "request-limit" := by
  unfold lexicalCheck
  simp only [h, ↓reduceIte]
  rfl

/-- An accepted line is within the size limit and is exactly the compact
    encoding of the value it parses to. -/
theorem parse_ok {bytes : Bytes} {j : Json} (h : parse bytes = .ok j) :
    bytes.size ≤ maxBytes ∧ bytes = j.compress.toUTF8 ∧ Json.parse j.compress = .ok j := by
  have hsize : bytes.size ≤ maxBytes := by
    apply Nat.le_of_not_lt
    intro hlt
    unfold parse at h
    rw [lexicalCheck_limit hlt] at h
    cases h
  unfold parse at h
  rw [bind_ok] at h
  obtain ⟨_, _, h⟩ := h
  split at h
  · rename_i input hinput
    simp only [bind_ok, require_ok, pure_ok, beq_iff_eq] at h
    obtain ⟨j', hj', _, hcanon, rfl⟩ := h
    have hbytes : input.toUTF8 = bytes := by
      unfold String.fromUTF8? at hinput
      split at hinput
      · cases hinput
        rfl
      · cases hinput
    have hparse : Json.parse input = .ok j' := by
      cases hp : Json.parse input with
      | error e => rw [hp] at hj'; cases hj'
      | ok v => rw [hp] at hj'; cases hj'; rfl
    exact ⟨hsize, by rw [← hbytes, hcanon], by rw [← hcanon]; exact hparse⟩
  · exact absurd h throw_ne_ok

/-- Canonical lines are unique: two accepted lines that hold the same value
    are the same bytes. -/
theorem parse_unique {l₁ l₂ : Bytes} {j : Json} (h₁ : parse l₁ = .ok j) (h₂ : parse l₂ = .ok j) :
    l₁ = l₂ := by
  rw [(parse_ok h₁).2.1, (parse_ok h₂).2.1]

/-! ## Chunks -/

theorem feed_eq (r : Reader) (chunk : Bytes) :
    r.feed chunk = chunk.data.toList.foldlM Reader.byte r :=
  Array.foldlM_toList.symm

/-- Chunk boundaries do not matter: feeding two chunks in turn is feeding their
    concatenation. -/
theorem feed_append (r : Reader) (c₁ c₂ : Bytes) :
    r.feed (c₁ ++ c₂) = r.feed c₁ >>= fun r' => r'.feed c₂ := by
  simp only [feed_eq, ByteArray.data_append, Array.toList_append, List.foldlM_append]

theorem feed_empty (r : Reader) : r.feed ByteArray.empty = .ok r := rfl

private theorem foldl_append (acc : Bytes) (chunks : List Bytes) :
    chunks.foldl (· ++ ·) acc = acc ++ join chunks := by
  unfold join
  induction chunks generalizing acc with
  | nil => exact ByteArray.append_empty.symm
  | cons c cs ih =>
    rw [List.foldl_cons, List.foldl_cons, ih, ih (ByteArray.empty ++ c),
      ByteArray.empty_append, ByteArray.append_assoc]

theorem join_cons (c : Bytes) (cs : List Bytes) : join (c :: cs) = c ++ join cs := by
  rw [join, List.foldl_cons, foldl_append, ByteArray.empty_append]

theorem join_append (xs ys : List Bytes) : join (xs ++ ys) = join xs ++ join ys := by
  induction xs with
  | nil => exact ByteArray.empty_append.symm
  | cons x xs ih => rw [List.cons_append, join_cons, join_cons, ih, ByteArray.append_assoc]

/-- Any way of cutting the same bytes into chunks leaves the reader in the same
    state, or fails with the same error. -/
theorem feed_chunks (r : Reader) (chunks : List Bytes) :
    chunks.foldlM Reader.feed r = r.feed (join chunks) := by
  induction chunks generalizing r with
  | nil => rfl
  | cons c cs ih =>
    rw [List.foldlM_cons, join_cons, feed_append]
    cases r.feed c with
    | error e => rfl
    | ok r' => exact ih r'

/-- The answer for an input that arrives as these chunks. `stream` computes
    this with the chunks it reads. -/
def Reader.run (mode expected : String) (receipt : Option String) (chunks : List Bytes) :
    Check Json := do
  let start ← Reader.start mode expected receipt
  let final ← chunks.foldlM Reader.feed start
  final.finish mode

/-- The answer depends on the bytes of the input and not on how they were cut
    into chunks. -/
theorem run_chunks (mode expected : String) (receipt : Option String) {xs ys : List Bytes}
    (h : join xs = join ys) :
    Reader.run mode expected receipt xs = Reader.run mode expected receipt ys := by
  simp only [Reader.run, feed_chunks, h]

/-! ## Complete lines -/

/-- Lines joined with a newline after each. -/
def frame (lines : List Bytes) : Bytes := join (lines.map (·.push 10))

theorem frame_cons (l : Bytes) (ls : List Bytes) : frame (l :: ls) = l.push 10 ++ frame ls :=
  join_cons _ _

theorem frame_append (xs ys : List Bytes) : frame (xs ++ ys) = frame xs ++ frame ys := by
  rw [frame, List.map_append, join_append]
  rfl

private theorem push_fold (acc : Bytes) (l : List UInt8) :
    (l.foldl ByteArray.push acc).data = acc.data ++ l.toArray := by
  induction l generalizing acc with
  | nil => simp
  | cons b l ih =>
    rw [List.foldl_cons, ih, ByteArray.data_push]
    simp

private theorem fold_clean (l : List UInt8) (r : Reader) (hclean : (10 : UInt8) ∉ l)
    (hsize : r.line.size ≤ maxBytes) :
    l.foldlM Reader.byte r =
      if r.line.size + l.length ≤ maxBytes then
        .ok { r with line := l.foldl ByteArray.push r.line }
      else .error "request-limit" := by
  induction l generalizing r with
  | nil => simp [hsize, pure, Except.pure]
  | cons b l ih =>
    have hb : ¬ b = 10 := fun h => hclean (h ▸ List.mem_cons_self ..)
    have hrest : (10 : UInt8) ∉ l := fun h => hclean (List.mem_cons_of_mem _ h)
    rw [List.foldlM_cons]
    by_cases hfull : maxBytes ≤ r.line.size
    · have hbyte : r.byte b = .error "request-limit" := by simp [Reader.byte, hb, hfull]
      have hover : ¬ r.line.size + (b :: l).length ≤ maxBytes := by
        simp only [List.length_cons]
        omega
      rw [hbyte, ite_eq_right hover]
      rfl
    · have hbyte : r.byte b = .ok { r with line := r.line.push b } := by
        simp [Reader.byte, hb, hfull]
      rw [hbyte]
      show l.foldlM Reader.byte { r with line := r.line.push b } = _
      rw [ih _ hrest (by simp only [ByteArray.size_push]; omega)]
      simp only [ByteArray.size_push, List.length_cons, List.foldl_cons,
        show r.line.size + 1 + l.length = r.line.size + (l.length + 1) by omega]

/-- Bytes without a newline only extend the line in progress, up to the limit. -/
theorem feed_clean (r : Reader) (bytes : Bytes) (hclean : (10 : UInt8) ∉ bytes.data)
    (hsize : r.line.size ≤ maxBytes) :
    r.feed bytes =
      if r.line.size + bytes.size ≤ maxBytes then .ok { r with line := r.line ++ bytes }
      else .error "request-limit" := by
  have hlen : bytes.data.toList.length = bytes.size := by simp [ByteArray.size_data]
  have hline : bytes.data.toList.foldl ByteArray.push r.line = r.line ++ bytes :=
    ByteArray.ext (by rw [push_fold, ByteArray.data_append])
  rw [feed_eq, fold_clean _ r (fun h => hclean (Array.mem_def.mpr h)) hsize, hlen, hline]

theorem feed_push_newline (r : Reader) (l : Bytes) :
    r.feed (l.push 10) = r.feed l >>= Reader.newline := by
  have hnewline : ∀ r' : Reader, r'.byte 10 = r'.newline := fun _ => rfl
  simp only [feed_eq, ByteArray.data_push, Array.toList_push, List.foldlM_append,
    List.foldlM_cons, List.foldlM_nil, bind_pure, hnewline]

/-- What one complete line does to a reader that is between lines. -/
def Reader.record (r : Reader) (l : Bytes) : Check Reader :=
  if l.size ≤ maxBytes then { r with line := l }.newline else .error "request-limit"

/-- A line and its newline, fed to a reader that is between lines. -/
theorem feed_line (r : Reader) (l : Bytes) (hline : r.line = ByteArray.empty)
    (hclean : (10 : UInt8) ∉ l.data) : r.feed (l.push 10) = r.record l := by
  rw [feed_push_newline, feed_clean r l hclean (by rw [hline]; exact Nat.zero_le _), hline]
  simp only [ByteArray.size_empty, Nat.zero_add, ByteArray.empty_append, Reader.record]
  split <;> rfl

/-- What a complete line can do: accept the receipt, or pass one record line
    to `consume`. Either way the reader is between lines again. -/
theorem newline_ok {r r' : Reader} (h : r.newline = .ok r') :
    (r.needsReceipt = true ∧ ∃ ticket, parse r.line = .ok ticket ∧
      r' = { r with wanted := some ticket, needsReceipt := false, line := ByteArray.empty }) ∨
    (r.needsReceipt = false ∧ ∃ s, consume r.pin r.wanted r.state r.line = .ok s ∧
      r' = { r with state := some s, line := ByteArray.empty }) := by
  unfold Reader.newline at h
  split at h
  · rename_i hneeds
    split at h
    · cases h
    · rename_i ticket hticket
      cases h
      exact .inl ⟨hneeds, ticket, hticket, rfl⟩
  · rename_i hneeds
    split at h
    · cases h
    · rename_i s hs
      cases h
      exact .inr ⟨by simpa using hneeds, s, hs, rfl⟩

theorem record_line {r r' : Reader} {l : Bytes} (h : r.record l = .ok r') :
    r'.line = ByteArray.empty := by
  unfold Reader.record at h
  split at h
  · rcases newline_ok h with ⟨_, _, _, rfl⟩ | ⟨_, _, _, rfl⟩ <;> rfl
  · cases h

/-- Complete lines, fed to a reader that is between lines, are handled one
    line at a time. -/
theorem feed_frame (r : Reader) (lines : List Bytes) (hline : r.line = ByteArray.empty)
    (hclean : ∀ l ∈ lines, (10 : UInt8) ∉ l.data) :
    r.feed (frame lines) = lines.foldlM Reader.record r := by
  induction lines generalizing r with
  | nil => rfl
  | cons l ls ih =>
    rw [frame_cons, feed_append, feed_line r l hline (hclean l (List.mem_cons_self ..)),
      List.foldlM_cons]
    cases h : r.record l with
    | error e => rfl
    | ok r' => exact ih r' (record_line h) (fun l' hl' => hclean l' (List.mem_cons_of_mem _ hl'))

private theorem record_consume (r : Reader) (l : Bytes) (hreceipt : r.needsReceipt = false)
    (hline : r.line = ByteArray.empty) :
    r.record l = (consume r.pin r.wanted r.state l >>= fun s => pure { r with state := some s }) := by
  obtain ⟨pin, needs, wanted, state, line⟩ := r
  simp only at hreceipt hline
  subst hreceipt hline
  unfold Reader.record
  by_cases hsize : l.size ≤ maxBytes
  · rw [ite_eq_left hsize]
    simp only [Reader.newline, Bool.false_eq_true, ↓reduceIte]
    cases consume pin wanted state l with
    | error e => rfl
    | ok s => rfl
  · have hlimit : consume pin wanted state l = .error "request-limit" := by
      unfold consume parse
      rw [lexicalCheck_limit (Nat.lt_of_not_le hsize)]
      rfl
    rw [ite_eq_right hsize, hlimit]
    rfl

private theorem fold_record_consume (r : Reader) (lines : List Bytes)
    (hreceipt : r.needsReceipt = false) (hline : r.line = ByteArray.empty) :
    lines.foldlM Reader.record r = (do
      let state ← lines.foldlM (fun st l => some <$> consume r.pin r.wanted st l) r.state
      pure { r with state }) := by
  induction lines generalizing r with
  | nil => rfl
  | cons l ls ih =>
    rw [List.foldlM_cons, List.foldlM_cons, record_consume r l hreceipt hline]
    cases consume r.pin r.wanted r.state l with
    | error e => rfl
    | ok s => exact ih { r with state := some s } hreceipt hline

/-- After the receipt prefix, feeding complete lines is folding `consume` over
    them: the header first, then one `step` per line. -/
theorem feed_lines (r : Reader) (lines : List Bytes) (hreceipt : r.needsReceipt = false)
    (hline : r.line = ByteArray.empty) (hclean : ∀ l ∈ lines, (10 : UInt8) ∉ l.data) :
    r.feed (frame lines) = (do
      let state ← lines.foldlM (fun st l => some <$> consume r.pin r.wanted st l) r.state
      pure { r with state }) := by
  rw [feed_frame r lines hline hclean, fold_record_consume r lines hreceipt hline]

private theorem consume_steps (pin : Bytes) (wanted : Option Json) (lines : List Bytes)
    (rows : List Json) (x : Recount) (hparse : lines.map parse = rows.map .ok) :
    lines.foldlM (fun st l => some <$> consume pin wanted st l) (some x) =
      some <$> rows.foldlM step x := by
  induction lines generalizing rows x with
  | nil =>
    cases rows with
    | nil => rfl
    | cons _ _ => simp at hparse
  | cons l ls ih =>
    cases rows with
    | nil => simp at hparse
    | cons j rows =>
      simp only [List.map_cons, List.cons.injEq] at hparse
      obtain ⟨hl, hrest⟩ := hparse
      have hconsume : consume pin wanted (some x) l = step x j := by
        unfold consume
        rw [hl]
        rfl
      rw [List.foldlM_cons, List.foldlM_cons, hconsume]
      cases step x j with
      | error e => rfl
      | ok x' => exact ih rows x' hrest

/-- Lines that parse to a header and rows go through `consume` exactly as the
    rows go through `replay`. The streaming reader and `batch` run one state
    machine. -/
theorem consume_replay (pin : Bytes) (wanted : Option Json) {lines : List Bytes} {header : Json}
    {rows : List Json} (hparse : lines.map parse = (header :: rows).map .ok) :
    lines.foldlM (fun st l => some <$> consume pin wanted st l) none =
      some <$> replay pin wanted header rows := by
  cases lines with
  | nil => simp at hparse
  | cons l ls =>
    simp only [List.map_cons, List.cons.injEq] at hparse
    obtain ⟨hl, hrest⟩ := hparse
    have hconsume : consume pin wanted none l =
        (beginBoard pin wanted header >>= fun b => pure { board := b }) := by
      unfold consume
      rw [hl]
      rfl
    rw [List.foldlM_cons, hconsume, replay]
    cases beginBoard pin wanted header with
    | error e => rfl
    | ok b => exact consume_steps pin wanted ls rows ⟨b, .rows⟩ hrest

private theorem consume_steps_ok (pin : Bytes) (wanted : Option Json) (lines : List Bytes)
    (x : Recount) (st : Option Recount)
    (h : lines.foldlM (fun st l => some <$> consume pin wanted st l) (some x) = .ok st) :
    ∃ (rows : List Json) (s : Recount), st = some s ∧ lines.map parse = rows.map Except.ok ∧
      rows.foldlM step x = .ok s := by
  induction lines generalizing x with
  | nil =>
    cases h
    exact ⟨[], x, rfl, rfl, rfl⟩
  | cons l ls ih =>
    rw [List.foldlM_cons] at h
    cases hc : consume pin wanted (some x) l with
    | error e =>
      rw [hc] at h
      cases h
    | ok x' =>
      rw [hc] at h
      obtain ⟨rows, s, hst, hparse, hfold⟩ := ih x' h
      unfold consume at hc
      rw [bind_ok] at hc
      obtain ⟨j, hj, hstep⟩ := hc
      refine ⟨j :: rows, s, hst, by rw [List.map_cons, List.map_cons, hj, hparse], ?_⟩
      rw [List.foldlM_cons]
      have hstep' : step x j = .ok x' := hstep
      rw [hstep']
      exact hfold

private theorem consume_fold_ok (pin : Bytes) (wanted : Option Json) (lines : List Bytes)
    (s : Recount)
    (h : lines.foldlM (fun st l => some <$> consume pin wanted st l) none = .ok (some s)) :
    ∃ header rows, lines.map parse = (header :: rows).map .ok ∧
      replay pin wanted header rows = .ok s := by
  cases lines with
  | nil => cases h
  | cons l ls =>
    rw [List.foldlM_cons] at h
    cases hc : consume pin wanted none l with
    | error e =>
      rw [hc] at h
      cases h
    | ok x =>
      rw [hc] at h
      obtain ⟨rows, s', hst, hparse, hfold⟩ := consume_steps_ok pin wanted ls x _ h
      cases hst
      unfold consume at hc
      rw [bind_ok] at hc
      obtain ⟨header, hheader, hbegin⟩ := hc
      have hbegin' : (beginBoard pin wanted header >>= fun b => pure { board := b }) =
          Except.ok x := hbegin
      rw [bind_ok] at hbegin'
      obtain ⟨b, hb, hx⟩ := hbegin'
      cases hx
      refine ⟨header, rows, by rw [List.map_cons, List.map_cons, hheader, hparse], ?_⟩
      rw [replay, hb]
      exact hfold

/-! ## Any input -/

private theorem push_append (x y : Bytes) (b : UInt8) : (x ++ y).push b = x ++ y.push b :=
  ByteArray.ext (by simp [ByteArray.data_push, ByteArray.data_append])

/-- Every byte string is some complete lines followed by a rest with no newline. -/
theorem split_lines (bytes : Bytes) :
    ∃ lines rest, bytes = frame lines ++ rest ∧ (∀ l ∈ lines, (10 : UInt8) ∉ l.data) ∧
      (10 : UInt8) ∉ rest.data := by
  obtain ⟨⟨l⟩⟩ := bytes
  induction l using snoc_induction with
  | nil =>
    exact ⟨[], ByteArray.empty, ByteArray.append_empty.symm, fun _ h => absurd h List.not_mem_nil,
      by simp [ByteArray.data_empty]⟩
  | snoc l b ih =>
    obtain ⟨lines, rest, hsplit, hclean, hrest⟩ := ih
    have hpush : (⟨⟨l ++ [b]⟩⟩ : Bytes) = (⟨⟨l⟩⟩ : Bytes).push b := ByteArray.ext (by simp)
    rw [hpush, hsplit, push_append]
    by_cases hb : b = 10
    · subst hb
      refine ⟨lines ++ [rest], ByteArray.empty, ?_, ?_, by simp [ByteArray.data_empty]⟩
      · rw [frame_append, ByteArray.append_empty, frame_cons]
        exact congrArg _ ByteArray.append_empty.symm
      · intro l' hl'
        rcases List.mem_append.mp hl' with h | h
        · exact hclean l' h
        · rw [List.mem_singleton.mp h]
          exact hrest
    · refine ⟨lines, rest.push b, rfl, hclean, ?_⟩
      rw [ByteArray.data_push, Array.mem_push]
      rintro (h | h)
      · exact hrest h
      · exact hb h.symm

theorem start_ok {mode expected : String} {receipt : Option String} {r : Reader}
    (h : Reader.start mode expected receipt = .ok r) :
    ∃ pin wanted, hex32 (.str expected) = .ok pin ∧
      receipt.mapM (fun s => parse s.toUTF8) = .ok wanted ∧
      ¬ (mode = "recount-with-receipt" ∧ receipt.isSome = true) ∧
      r = { pin, needsReceipt := mode == "recount-with-receipt", wanted } := by
  unfold Reader.start at h
  split at h
  · cases h
  · rename_i pin hpin
    dsimp only at h
    split at h
    · cases h
    · rename_i hargs
      split at h
      · cases h
      · rename_i wanted hwanted
        cases h
        exact ⟨pin, wanted, hpin, hwanted, by simpa using hargs, rfl⟩

theorem finish_ok {r : Reader} {mode : String} {out : Json} (h : r.finish mode = .ok out) :
    r.needsReceipt = false ∧ r.line = ByteArray.empty ∧ ∃ s, r.state = some s ∧
      summary s (if mode == "recount-with-receipt" then "recount" else mode) = .ok out := by
  unfold Reader.finish at h
  split at h
  · cases h
  · rename_i hneeds
    split at h
    · cases h
    · rename_i s hs
      split at h
      · cases h
      · rename_i hempty
        refine ⟨by simpa using hneeds, ?_, s, hs, h⟩
        apply ByteArray.size_eq_zero_iff.mp
        simpa [ByteArray.isEmpty] using hempty

private theorem fold_record_line (lines : List Bytes) (r r' : Reader)
    (hline : r.line = ByteArray.empty) (h : lines.foldlM Reader.record r = .ok r') :
    r'.line = ByteArray.empty := by
  induction lines generalizing r with
  | nil =>
    cases h
    exact hline
  | cons l ls ih =>
    rw [List.foldlM_cons, bind_ok] at h
    obtain ⟨r₁, h₁, h₂⟩ := h
    exact ih r₁ (record_line h₁) h₂

private theorem fold_record_ok (r r' : Reader) (lines : List Bytes) (s : Recount)
    (hreceipt : r.needsReceipt = false) (hline : r.line = ByteArray.empty)
    (hstate : r.state = none) (h : lines.foldlM Reader.record r = .ok r')
    (hs : r'.state = some s) :
    ∃ header rows, lines.map parse = (header :: rows).map .ok ∧
      replay r.pin r.wanted header rows = .ok s := by
  rw [fold_record_consume r lines hreceipt hline] at h
  simp only [bind_ok, pure_ok] at h
  obtain ⟨st, hfold, rfl⟩ := h
  rw [hstate] at hfold
  have hst : st = some s := hs
  subst hst
  exact consume_fold_ok r.pin r.wanted lines s hfold

/-- What an answer from the streaming reader rests on. If the reader accepts
    an input, however it was cut into chunks, then all of the following hold.

    * The input is complete lines and nothing else: the receipt line when the
      mode asks for one, then the record.
    * Every record line is the one canonical encoding of its row, and the rows
      are a header followed by the rows that `replay` accepted.
    * The answer is `summary` of the state `replay` ended in.

    For the mode "recount" this is the hypothesis of `verified_recount`. -/
theorem run_ok {mode expected : String} {receipt : Option String} {chunks : List Bytes}
    {out : Json} (h : Reader.run mode expected receipt chunks = .ok out) :
    ∃ (pin : Bytes) (wanted : Option Json) (header : Json) (rows : List Json) (s : Recount)
      (receiptLines recordLines : List Bytes),
      hex32 (.str expected) = .ok pin ∧
      join chunks = frame (receiptLines ++ recordLines) ∧
      (∀ l ∈ receiptLines ++ recordLines, (10 : UInt8) ∉ l.data) ∧
      (mode = "recount-with-receipt" ∧ receipt = none ∧
          (∃ l ticket, receiptLines = [l] ∧ parse l = .ok ticket ∧ wanted = some ticket) ∨
        mode ≠ "recount-with-receipt" ∧ receiptLines = [] ∧
          receipt.mapM (fun s => parse s.toUTF8) = .ok wanted) ∧
      recordLines.map parse = (header :: rows).map .ok ∧
      replay pin wanted header rows = .ok s ∧
      summary s (if mode == "recount-with-receipt" then "recount" else mode) = .ok out := by
  simp only [Reader.run, bind_ok] at h
  obtain ⟨r₀, hstart, r₁, hfeed, hfinish⟩ := h
  obtain ⟨pin, wanted₀, hpin, hwanted₀, hargs, hr₀⟩ := start_ok hstart
  have hline₀ : r₀.line = ByteArray.empty := by rw [hr₀]
  have hstate₀ : r₀.state = none := by rw [hr₀]
  have hneeds₀ : r₀.needsReceipt = (mode == "recount-with-receipt") := by rw [hr₀]
  have hpin₀ : r₀.pin = pin := by rw [hr₀]
  have hwant₀ : r₀.wanted = wanted₀ := by rw [hr₀]
  clear hr₀ hstart
  obtain ⟨hneeds₁, hline₁, s, hstate₁, hsummary⟩ := finish_ok hfinish
  rw [feed_chunks] at hfeed
  obtain ⟨lines, rest, hsplit, hclean, hrest⟩ := split_lines (join chunks)
  rw [hsplit, feed_append, bind_ok] at hfeed
  obtain ⟨r', hlines, hfeedrest⟩ := hfeed
  rw [feed_frame r₀ lines hline₀ hclean] at hlines
  have hline' : r'.line = ByteArray.empty := fold_record_line lines r₀ r' hline₀ hlines
  rw [feed_clean r' rest hrest (by rw [hline']; exact Nat.zero_le _)] at hfeedrest
  split at hfeedrest
  · cases hfeedrest
    have hrestEmpty : rest = ByteArray.empty := by
      have hcat : r'.line ++ rest = ByteArray.empty := hline₁
      rwa [hline', ByteArray.empty_append] at hcat
    subst hrestEmpty
    rw [ByteArray.append_empty] at hsplit
    have hneeds' : r'.needsReceipt = false := hneeds₁
    have hstate' : r'.state = some s := hstate₁
    by_cases hmode : mode = "recount-with-receipt"
    · have hreceipt : receipt = none := by
        cases receipt with
        | none => rfl
        | some x => exact absurd ⟨hmode, rfl⟩ hargs
      subst hreceipt
      cases lines with
      | nil =>
        cases hlines
        rw [hneeds₀] at hneeds'
        simp [hmode] at hneeds'
      | cons l ls =>
        rw [List.foldlM_cons, bind_ok] at hlines
        obtain ⟨r, hrecord, htail⟩ := hlines
        unfold Reader.record at hrecord
        split at hrecord
        · rcases newline_ok hrecord with ⟨_, ticket, hticket, hr⟩ | ⟨hno, _⟩
          · have hrneeds : r.needsReceipt = false := by rw [hr]
            have hrline : r.line = ByteArray.empty := by rw [hr]
            have hrstate : r.state = none := by rw [hr]; exact hstate₀
            have hrpin : r.pin = pin := by rw [hr]; exact hpin₀
            have hrwanted : r.wanted = some ticket := by rw [hr]
            obtain ⟨header, rows, hparse, hreplay⟩ :=
              fold_record_ok r r' ls s hrneeds hrline hrstate htail hstate'
            rw [hrpin, hrwanted] at hreplay
            exact ⟨pin, some ticket, header, rows, s, [l], ls, hpin, hsplit, hclean,
              .inl ⟨hmode, rfl, l, ticket, rfl, hticket, rfl⟩, hparse, hreplay, hsummary⟩
          · have hno' : r₀.needsReceipt = false := hno
            rw [hneeds₀] at hno'
            simp [hmode] at hno'
        · cases hrecord
    · have hno : r₀.needsReceipt = false := by
        rw [hneeds₀]
        simpa using hmode
      obtain ⟨header, rows, hparse, hreplay⟩ :=
        fold_record_ok r₀ r' lines s hno hline₀ hstate₀ hlines hstate'
      rw [hpin₀, hwant₀] at hreplay
      exact ⟨pin, wanted₀, header, rows, s, [], lines, hpin, hsplit, hclean,
        .inr ⟨hmode, rfl, hwanted₀⟩, hparse, hreplay, hsummary⟩
  · cases hfeedrest

/-! ## The same answer as the list of rows -/

theorem start_plain {mode expected : String} {receipt : Option String} {pin : Bytes}
    {wanted : Option Json} (hmode : mode ≠ "recount-with-receipt")
    (hpin : hex32 (.str expected) = .ok pin)
    (hwanted : receipt.mapM (fun s => parse s.toUTF8) = .ok wanted) :
    Reader.start mode expected receipt = .ok { pin, needsReceipt := false, wanted } := by
  have hneeds : (mode == "recount-with-receipt") = false := by simpa using hmode
  unfold Reader.start
  rw [hpin]
  simp only [hneeds, Bool.false_and, Bool.false_eq_true, ↓reduceIte]
  rw [hwanted]

theorem start_receipt {expected : String} {pin : Bytes} (hpin : hex32 (.str expected) = .ok pin) :
    Reader.start "recount-with-receipt" expected none =
      .ok { pin, needsReceipt := true, wanted := none } := by
  unfold Reader.start
  rw [hpin]
  simp [Option.mapM]
  rfl

private theorem finish_record (pin : Bytes) (wanted : Option Json) (s : Recount) (mode : String) :
    Reader.finish { pin, needsReceipt := false, wanted, state := some s } mode =
      summary s (if mode == "recount-with-receipt" then "recount" else mode) := by
  simp [Reader.finish, ByteArray.isEmpty]

private theorem run_tail (r : Reader) (mode : String) (lines : List Bytes) (header : Json)
    (rows : List Json) (hreceipt : r.needsReceipt = false) (hline : r.line = ByteArray.empty)
    (hstate : r.state = none) (hclean : ∀ l ∈ lines, (10 : UInt8) ∉ l.data)
    (hparse : lines.map parse = (header :: rows).map .ok) :
    (r.feed (frame lines) >>= fun final => final.finish mode) =
      (replay r.pin r.wanted header rows >>= fun s =>
        summary s (if mode == "recount-with-receipt" then "recount" else mode)) := by
  obtain ⟨pin, needs, wanted, state, line⟩ := r
  simp only at hreceipt hline hstate
  subst hreceipt hline hstate
  rw [feed_lines _ lines rfl rfl hclean]
  show ((lines.foldlM (fun st l => some <$> consume pin wanted st l) none >>= fun state =>
    pure _) >>= fun final => Reader.finish final mode) = _
  rw [consume_replay pin wanted hparse]
  cases replay pin wanted header rows with
  | error e => rfl
  | ok s => exact finish_record pin wanted s mode

/-- A record of complete canonical lines gets the answer that `replay` and
    `summary` give its rows, however the bytes are cut into chunks. `batch`
    computes the same `replay` and `summary` from the list of rows. -/
theorem run_record {mode expected : String} {receipt : Option String} {pin : Bytes}
    {wanted : Option Json} {lines : List Bytes} {header : Json} {rows : List Json}
    {chunks : List Bytes} (hmode : mode ≠ "recount-with-receipt")
    (hpin : hex32 (.str expected) = .ok pin)
    (hwanted : receipt.mapM (fun s => parse s.toUTF8) = .ok wanted)
    (hclean : ∀ l ∈ lines, (10 : UInt8) ∉ l.data)
    (hparse : lines.map parse = (header :: rows).map .ok)
    (hchunks : join chunks = frame lines) :
    Reader.run mode expected receipt chunks =
      (replay pin wanted header rows >>= fun s => summary s mode) := by
  have hneeds : (mode == "recount-with-receipt") = false := by simpa using hmode
  unfold Reader.run
  rw [start_plain hmode hpin hwanted]
  show (List.foldlM Reader.feed _ chunks >>= fun final => final.finish mode) = _
  rw [feed_chunks, hchunks, run_tail _ mode lines header rows rfl rfl rfl hclean hparse]
  simp only [hneeds, Bool.false_eq_true, ↓reduceIte]

/-- The same with the receipt as the first line. -/
theorem run_record_receipt {expected : String} {pin l : Bytes} {ticket : Json}
    {lines : List Bytes} {header : Json} {rows : List Json} {chunks : List Bytes}
    (hpin : hex32 (.str expected) = .ok pin) (hticket : parse l = .ok ticket)
    (hclean : ∀ x ∈ l :: lines, (10 : UInt8) ∉ x.data)
    (hparse : lines.map parse = (header :: rows).map .ok)
    (hchunks : join chunks = frame (l :: lines)) :
    Reader.run "recount-with-receipt" expected none chunks =
      (replay pin (some ticket) header rows >>= fun s => summary s "recount") := by
  unfold Reader.run
  rw [start_receipt hpin]
  show (List.foldlM Reader.feed _ chunks >>= fun final =>
    final.finish "recount-with-receipt") = _
  have hrecord : Reader.record { pin, needsReceipt := true, wanted := none } l =
      .ok { pin, needsReceipt := false, wanted := some ticket } := by
    unfold Reader.record
    rw [ite_eq_left (parse_ok hticket).1]
    simp only [Reader.newline, ↓reduceIte]
    rw [hticket]
  rw [feed_chunks, hchunks, frame_cons, feed_append,
    feed_line _ l rfl (hclean l (List.mem_cons_self ..)), hrecord]
  show (Reader.feed _ (frame lines) >>= fun final => final.finish "recount-with-receipt") = _
  rw [run_tail _ _ lines header rows rfl rfl rfl
    (fun x hx => hclean x (List.mem_cons_of_mem _ hx)) hparse]
  rfl

end SafeVote.Box

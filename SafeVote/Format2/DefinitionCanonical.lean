import SafeVote.Format2.DefinitionReadback
import SafeVote.Profile.FixedDecode

/-! # Every successfully read SVD1 already has the recorder's encoding

Recover the original count words, then account for each field through the
reader's last consumed byte. No trusted election or producer is assumed. -/

namespace SafeVote.Format2.HistoryWire
open Profile

theorem word_prefix {raw : Bytes} {i : Nat} (room : i + 4 ≤ raw.size) :
    raw.extract 0 i ++ fixed 4 (word raw i) = raw.extract 0 (i + 4) := by
  have size : (raw.extract i (i + 4)).size = 4 := by rw [ByteArray.size_extract]; omega
  have exactWord := fixed_num (raw.extract i (i + 4))
  rw [size] at exactWord
  rw [word, exactWord]
  exact (ByteArray.extract_eq_extract_append_extract i (by omega) (by omega)).symm

private noncomputable abbrev put (out b : Bytes) := out ++ fixed 4 b.size ++ b

private theorem fields_loop (raw base : Bytes)
    (f : Nat → Nat × List Bytes → Check (ForInStep (Nat × List Bytes)))
    (step : ∀ i pos acc out, f i (pos, acc) = .ok out →
      ∃ next b, out = .yield (next, b :: acc) ∧
        put (raw.extract 0 pos) b = raw.extract 0 next)
    (xs : List Nat) {pos stop : Nat} {acc out : List Bytes}
    (initial : acc.reverse.foldl put base = raw.extract 0 pos)
    (ok : forIn xs (pos, acc) f = .ok (stop, out)) :
    out.length = xs.length + acc.length ∧ out.reverse.foldl put base = raw.extract 0 stop := by
  induction xs generalizing pos acc with
  | nil =>
    rw [List.forIn_nil, Checked.pure_ok] at ok
    cases ok
    exact ⟨by simp, initial⟩
  | cons i xs ih =>
    rw [List.forIn_cons, Checked.bind_ok] at ok
    obtain ⟨result, first, rest⟩ := ok
    obtain ⟨next, b, rfl, field⟩ := step i pos acc result first
    have extended : (b :: acc).reverse.foldl put base = raw.extract 0 next := by
      rw [List.reverse_cons, List.foldl_append, initial]
      exact field
    obtain ⟨len, bytes⟩ := ih extended rest
    simp only [List.length_cons] at len ⊢
    exact ⟨by omega, bytes⟩

/-- A successful field loop returns exactly the requested number of values.
    Re-emitting them after the starting prefix recovers the final prefix. -/
theorem fields_canonical {raw : Bytes} {start count pos : Nat} {values : List Bytes}
    (ok : fields raw start count = .ok (values, pos)) :
    values.length = count ∧
    values.foldl (fun out b => out ++ fixed 4 b.size ++ b) (raw.extract 0 start) =
      raw.extract 0 pos := by
  simp only [fields, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one] at ok
  obtain ⟨⟨stop, acc⟩, loop, done⟩ := Checked.bind_ok.mp ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Checked.pure_ok.mp done)
  suffices acc.length = (List.range' 0 count).length + ([] : List Bytes).length ∧
      acc.reverse.foldl put (raw.extract 0 start) = raw.extract 0 stop by
    simpa [put] using this
  refine fields_loop raw (raw.extract 0 start) _ ?_ _ (pos := start) (acc := []) rfl loop
  intro i p old out step
  obtain ⟨_, field, done⟩ := Checked.bind_ok.mp step
  obtain ⟨n, number, field⟩ := Checked.bind_ok.mp field
  obtain ⟨_, room, size⟩ := Checked.bind_ok.mp number
  obtain ⟨_, enough, returned⟩ := Checked.bind_ok.mp field
  rw [← Checked.pure_ok.mp returned] at done
  have hw := of_decide_eq_true (Checked.require_ok.mp room)
  have hb := of_decide_eq_true (Checked.require_ok.mp enough)
  refine ⟨p + 4 + n, raw.extract (p + 4) (p + 4 + n), (Checked.pure_ok.mp done).symm, ?_⟩
  have length : (raw.extract (p + 4) (p + 4 + n)).size = n := by
    rw [ByteArray.size_extract]
    omega
  rw [put, length, ← Checked.pure_ok.mp size, word_prefix hw]
  exact (ByteArray.extract_eq_extract_append_extract (p + 4) (by omega) (by omega)).symm

end SafeVote.Format2.HistoryWire

namespace SafeVote.Format2.Recording
open Profile

private theorem canonical_header {raw : Bytes} (room : 20 ≤ raw.size)
    (magic : raw.extract 0 4 = "SVD1".toUTF8) :
    "SVD1".toUTF8 ++ fixed 4 (HistoryWire.word raw 4) ++ fixed 4 (HistoryWire.word raw 8) ++
      fixed 4 (HistoryWire.word raw 12) ++ fixed 4 (HistoryWire.word raw 16) = raw.extract 0 20 := by
  rw [← magic, HistoryWire.word_prefix (by omega), HistoryWire.word_prefix (i := 8) (by omega),
    HistoryWire.word_prefix (i := 12) (by omega), HistoryWire.word_prefix (i := 16) (by omega)]

private theorem sections {raw : Bytes} {a b c d : Nat}
    {locked head lock note : Bytes} {rest : List Bytes} {changes : List (Bytes × Bytes)}
    (length : rest.length = a + b + c + 2 * d)
    (paired : changes.flatMap (fun p => [p.1,p.2]) = ((rest.drop a).drop b).drop c)
    (consumed : (((rest.drop a).drop b).drop c).length = 2 * changes.length)
    (header : "SVD1".toUTF8 ++ fixed 4 a ++ fixed 4 b ++ fixed 4 c ++ fixed 4 d = raw.extract 0 20)
    (body : (locked :: head :: lock :: note :: rest).foldl
      (fun out field => out ++ fixed 4 field.size ++ field) (raw.extract 0 20) = raw)
    (small : raw.size ≤ DefinitionWire.maxBytes)
    (caps : a ≤ 64 ∧ b ≤ 4096 ∧ c ≤ 256 ∧ d ≤ 64) :
    let x : DefinitionWire.Input := ⟨locked, head, lock, note, rest.take a, (rest.drop a).take b,
      ((rest.drop a).drop b).take c, changes⟩
    encodeRules x = raw ∧ RulesBounded x := by
  simp only [List.length_drop] at consumed
  have ha : (rest.take a).length = a := by rw [List.length_take]; omega
  have hb : ((rest.drop a).take b).length = b := by rw [List.length_take, List.length_drop]; omega
  have hc : (((rest.drop a).drop b).take c).length = c := by
    rw [List.length_take, List.length_drop, List.length_drop]; omega
  have hd : changes.length = d := by omega
  intro x
  have fields : [locked, head, lock, note] ++ x.prior ++ x.entries ++ x.ceremony ++
      x.changes.flatMap (fun p => [p.1,p.2]) = locked :: head :: lock :: note :: rest := by
    simp only [x, paired, List.append_assoc, List.take_append_drop]
    rfl
  have exactBytes : encodeRules x = raw := by
    rw [← fields, List.foldl_append, List.foldl_flatMap] at body
    rw [← header, ← ha, ← hb, ← hc, ← hd] at body
    exact body
  refine ⟨exactBytes, by rw [exactBytes]; exact small, ?_, ?_, ?_, ?_⟩
  · exact ha.symm ▸ caps.1
  · exact hb.symm ▸ caps.2.1
  · exact hc.symm ▸ caps.2.2.1
  · exact hd.symm ▸ caps.2.2.2

/-- There is just one SVD1 byte string for each successfully decoded
    history, and its count and size limits need no external witnesses. -/
theorem encodeRules_read {raw : Bytes} {x : DefinitionWire.Input}
    (ok : DefinitionWire.read raw = .ok x) : encodeRules x = raw ∧ RulesBounded x := by
  unfold DefinitionWire.read at ok
  obtain ⟨_, small, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, header, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, caps, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨values, pos⟩, parsed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, eof, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨room, magic⟩ := Bool.and_eq_true_iff.mp (Checked.require_ok.mp header)
  obtain ⟨length, bytes⟩ := HistoryWire.fields_canonical parsed
  rw [eq_of_beq (Checked.require_ok.mp eof), ByteArray.extract_zero_size] at bytes
  have limits := Checked.require_ok.mp caps
  simp only [Bool.and_eq_true, decide_eq_true_eq, and_assoc] at limits
  simp only [List.splitAt_eq] at ok
  split at ok <;> try contradiction
  obtain ⟨_, pairs, done⟩ := Checked.bind_ok.mp ok
  obtain ⟨paired, consumed⟩ := DefinitionWire.pairs_ok pairs
  rw [← Checked.pure_ok.mp done]
  simp only [List.length_cons] at length
  exact sections (by omega) paired consumed (canonical_header (of_decide_eq_true room)
    (eq_of_beq magic)) bytes (of_decide_eq_true (Checked.require_ok.mp small)) limits

/-- Characterize exactly the domain and image of the SVD1 reader. -/
theorem read_rules_iff {raw : Bytes} {x : DefinitionWire.Input} :
    DefinitionWire.read raw = .ok x ↔ encodeRules x = raw ∧ RulesBounded x := by
  refine ⟨encodeRules_read, ?_⟩
  rintro ⟨rfl, bounds⟩
  exact read_encodeRules bounds

end SafeVote.Format2.Recording

namespace SafeVote.Format2.DefinitionReport
open Profile

/-- The reported timeline was verified against exactly these encoded
    bytes, with the pins and mode used in the successful command. -/
theorem check_canonical {mode : UInt32} {definition election raw : Bytes} {text : String}
    (ok : check mode definition election raw = .ok text) :
    let kind := if mode == 0 then Definition.Mode.test else Definition.Mode.live
    ∃ pin code x, ∃ r : DefinitionTimeline.Result kind,
      digest definition = .ok pin ∧ digest election = .ok code ∧
      Recording.encodeRules x = raw ∧ Recording.RulesBounded x ∧
      DefinitionTimeline.verify kind pin code x = .ok r ∧ report code r = .ok text := by
  unfold check at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, pinOk, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, codeOk, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨x, parsed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨r, verified, output⟩ := Checked.bind_ok.mp ok
  obtain ⟨bytes, bounds⟩ := Recording.encodeRules_read parsed
  exact ⟨pin, code, x, r, pinOk, codeOk, bytes, bounds, verified, output⟩

end SafeVote.Format2.DefinitionReport

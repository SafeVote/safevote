import SafeVote.Profile.Checked
import SafeVote.Format2.Definition
import SafeVote.Format2.ContestProof

/-! # Canonical option names and dimensions in a signed definition

The definition parser checks the canonical names for duplicates. Together
with alignment this makes the number of one bits exactly the number of
selected names, regardless of display order. -/

namespace SafeVote.Format2.Definition
open Profile Cbor

private theorem loop_unique {ids : List Token} {seen final : Ids}
    (ok : (forIn ids seen fun id acc => do
      require (!acc.contains id.val) "definition.invalid"
      pure (ForInStep.yield (acc.insert id.val))) = (Except.ok final : Check Ids)) :
    ids.Nodup ∧ ∀ id ∈ ids, id.val ∉ seen := by
  induction ids generalizing seen with
  | nil => simp
  | cons a rest ih =>
    rw [List.forIn_cons] at ok
    obtain ⟨step, first, tail⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, fresh, made⟩ := Profile.Checked.bind_ok.mp first
    cases Profile.Checked.pure_ok.mp made
    obtain ⟨distinct, absent⟩ := ih tail
    have free : a.val ∉ seen := by
      intro h
      have no := Profile.Checked.require_ok.mp fresh
      rw [Std.TreeSet.contains_iff_mem.mpr h] at no
      cases no
    refine ⟨List.nodup_cons.mpr ⟨?_, distinct⟩, ?_⟩
    · intro h
      exact absent a h (Std.TreeSet.mem_insert.mpr (.inl (by simp)))
    · intro b hb
      rcases List.mem_cons.mp hb with rfl | h
      · exact free
      · exact fun inSeen => absent b h (Std.TreeSet.mem_insert.mpr (.inr inSeen))

theorem uniqueIds_nodup {ids : List Token} {seen : Ids}
    (ok : uniqueIds ids = .ok seen) : ids.Nodup := by
  unfold uniqueIds at ok
  obtain ⟨_, loop, _⟩ := Profile.Checked.bind_ok.mp ok
  exact (loop_unique loop).1

structure IntegerShape (limit : Nat) (s : ContestShape) (allowText := false) : Prop where
  text : if allowText then True else s.textCiphertexts = 0
  columns : 0 < s.columns
  binary : s.bound = 1
  positive : 0 < s.votesAllowed
  votesFit : s.votesAllowed < 2^64
  unranked : s.ranked = false
  width : s.columns ≤ limit

theorem contest_shape {caps : Caps} {units candidates : Ids} {v : Value} {c : Contest} {allowText allowRegistered : Bool}
    (ok : contest caps units candidates v allowText allowRegistered = .ok c) :
    c.canonical.Nodup ∧ IntegerShape caps.markLimit c.shape caps.openBinary := by
  unfold contest at ok
  split at ok
  · iterate 4 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, dimensions, ok⟩ := Profile.Checked.bind_ok.mp ok
    iterate 4 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, limits, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, unique, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    have dims := Profile.Checked.require_ok.mp dimensions
    simp only [Bool.and_eq_true, decide_eq_true_eq] at dims
    have cap := Profile.Checked.require_ok.mp limits
    simp only [Bool.and_eq_true, decide_eq_true_eq] at cap
    refine ⟨uniqueIds_nodup unique, ?_, ?_, rfl, UInt64.le_iff_toNat_le.mp dims.2,
      UInt64.toNat_lt _, rfl, cap.1.1.1.1.2⟩
    · split <;> rename_i h
      · trivial
      · simpa [h] using cap.1.1.2
    · exact Nat.lt_of_lt_of_le (List.length_pos_iff.mpr (by simpa using dims.1.2)) (Nat.le_add_right ..)
  · cases ok

theorem contest_canonical {caps : Caps} {units candidates : Ids} {v : Value} {c : Contest} {allowText allowRegistered : Bool}
    (ok : contest caps units candidates v allowText allowRegistered = .ok c) :
    c.canonical.Nodup ∧ c.shape.bound = 1 :=
  ⟨(contest_shape ok).1, (contest_shape ok).2.binary⟩

/-- The dimensions consumed by the open-row verifier are the exact integers in the
    signed contest descriptor. The accepted policy enabled those text slots. -/
theorem contest_writeIn_fields {caps : Caps} {units candidates : Ids} {v : Value}
    {allowText allowRegistered : Bool} {c : Contest} {l : WriteInChunks.Layout}
    (ok : contest caps units candidates v allowText allowRegistered = .ok c) (has : c.writeIns = some l) :
    caps.openBinary = true ∧ allowText = true ∧ l.options = c.labels.length ∧
    0 < l.slots ∧ 0 < l.maxBytes ∧ l.maxBytes ≤ caps.writeInBytes ∧
    c.shape.columns = l.options + l.slots ∧ c.shape.textCiphertexts = l.slots * l.width ∧
    ∃ fields, v = .array fields ∧ fields[12]? = some (.text "open") ∧
      fields[10]? = some (.array [.array [.uint l.slots.toUInt64, .text "open", .uint l.maxBytes.toUInt64]]) := by
  unfold contest at ok
  split at ok
  · iterate 8 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨text, read, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨labels, named, ok⟩ := Profile.Checked.bind_ok.mp ok
    iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    change text = some l at has
    subst text
    unfold readOpenText at read
    split at read
    · cases read
    · obtain ⟨_, _, read⟩ := Profile.Checked.bind_ok.mp read
      cases Profile.Checked.pure_ok.mp read
    · obtain ⟨_, enabled, read⟩ := Profile.Checked.bind_ok.mp read
      obtain ⟨_, bounds, read⟩ := Profile.Checked.bind_ok.mp read
      cases Option.some.inj (Profile.Checked.pure_ok.mp read).symm
      have spec := Profile.Checked.require_ok.mp bounds
      simp only [Bool.and_eq_true, beq_iff_eq, decide_eq_true_eq] at spec
      obtain ⟨⟨⟨⟨allowed, path⟩, slots⟩, size⟩, cap⟩ := spec
      have length := (ContestProof.traversal named).1
      exact ⟨Profile.Checked.require_ok.mp enabled, allowed, length.symm,
        UInt64.lt_iff_toNat_lt.mp slots, UInt64.lt_iff_toNat_lt.mp size, cap, rfl, rfl,
        _, rfl, by simp [path], by simp⟩
    · cases read
  · cases ok

/-- A filed write-in occupies an ordinary option column. The signed registered declaration
    adds neither mark slots nor ciphertexts for text. -/
theorem contest_registered_fields {caps : Caps} {units candidates : Ids} {fields : List Value}
    {allowText allowRegistered : Bool} {c : Contest}
    (ok : contest caps units candidates (.array fields) allowText allowRegistered = .ok c)
    (declared : fields[10]? = some (.array [.array [.uint 0, .text "registered", .uint 0]])) :
    allowRegistered = true ∧ c.writeIns = none ∧ c.shape.textCiphertexts = 0 ∧
      c.shape.columns = c.labels.length := by
  unfold contest at ok
  split at ok
  · rename_i descriptor
    cases Value.array.inj descriptor
    simp at declared
    subst_vars
    iterate 8 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨text, read, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨labels, named, ok⟩ := Profile.Checked.bind_ok.mp ok
    iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    simp only [readOpenText] at read
    obtain ⟨_, enabled, read⟩ := Profile.Checked.bind_ok.mp read
    cases Profile.Checked.pure_ok.mp read
    exact ⟨by simpa using Profile.Checked.require_ok.mp enabled, rfl, rfl,
      (ContestProof.traversal named).1.symm⟩
  · cases ok

private theorem style_forall {P : ContestShape → Prop} {caps : Caps} {units : Ids} {cs : List Contest}
    {lookup : Std.TreeMap String Contest} {v : Value} {s : Style}
    (ok : style caps units cs lookup v = .ok s)
    (holds : ∀ c ∈ cs, P c.shape) :
    ∀ shape ∈ s.ballot.contests, P shape := by
  unfold style at ok
  split at ok
  · iterate 8 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    split at ok
    · cases Profile.Checked.pure_ok.mp ok
      intro shape h
      obtain ⟨c, hc, rfl⟩ := List.mem_map.mp h
      exact holds c (List.mem_filter.mp hc).1
    · cases ok
  · cases ok

theorem style_binary {caps : Caps} {units : Ids} {cs : List Contest}
    {lookup : Std.TreeMap String Contest} {v : Value} {s : Style}
    (ok : style caps units cs lookup v = .ok s)
    (binary : ∀ c ∈ cs, c.shape.bound = 1) :
    ∀ shape ∈ s.ballot.contests, shape.bound = 1 :=
  style_forall (P := fun s => s.bound = 1) ok binary

private theorem parsed_member {α β : Type} {xs : List α} {ys : List β} {f : α → Check β}
    (ok : xs.mapM f = .ok ys) {y : β} (mem : y ∈ ys) : ∃ x, f x = .ok y := by
  obtain ⟨i, atY⟩ := List.mem_iff_getElem?.mp mem
  obtain ⟨size, atIndex⟩ := ContestProof.traversal ok
  obtain ⟨lt, _⟩ := List.getElem?_eq_some_iff.mp atY
  rw [size] at lt
  obtain ⟨_, same, done⟩ := atIndex (List.getElem?_eq_getElem lt)
  cases Option.some.inj (same.symm.trans atY)
  exact ⟨_, done⟩

private theorem policy_options {caps : Caps} {stop : UInt64} {value : Value} {p : Policy}
    {allowPlatform : Bool} {mode : Mode}
    (ok : policy caps stop value allowPlatform mode = .ok p) : p.limits.openBinary = caps.openBinary ∧
      p.limits.markLimit ≤ caps.markLimit := by
  unfold policy at ok
  split at ok
  · dsimp only at ok
    iterate 5 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    split at ok <;> obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    all_goals
      split at ok <;> obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    all_goals
      iterate 5 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
      obtain ⟨_, limits, ok⟩ := Profile.Checked.bind_ok.mp ok
      cases Profile.Checked.pure_ok.mp ok
      have bounds := Profile.Checked.require_ok.mp limits
      simp only [Bool.and_eq_true, decide_eq_true_eq] at bounds
      refine ⟨rfl, ?_⟩
      cases e : caps.openBinary <;> simp only [Caps.markLimit, e, Bool.false_eq_true, ↓reduceIte]
      · exact bounds.1.1.1.2
      · exact bounds.1.1.2
  · cases ok

/-- Every ballot-style shape is an actual member of the declaration,
    including its id and dimensions, regardless of the display order. -/
theorem parse_shape_sources {caps : Caps} {mode : Mode} {value : Value} {e : Election}
    (ok : parse caps mode value = .ok e) :
    (∀ c ∈ e.contests, c.canonical.Nodup ∧ IntegerShape caps.markLimit c.shape caps.openBinary) ∧
      ∀ s ∈ e.styles, ∀ shape ∈ s.ballot.contests, ∃ c ∈ e.contests, c.shape = shape := by
  unfold parse at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  conv at ok => lhs; whnf
  split at ok
  · iterate 6 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨⟨_, _, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, settings, ok⟩ := Profile.Checked.bind_ok.mp ok
    iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨⟨_, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨⟨_, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨cs, contests, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨ss, styles, ok⟩ := Profile.Checked.bind_ok.mp ok
    iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    have valid : ∀ c ∈ cs, c.canonical.Nodup ∧ IntegerShape caps.markLimit c.shape caps.openBinary := by
      intro c hc
      obtain ⟨_, found⟩ := parsed_member contests hc
      obtain ⟨names, dims⟩ := contest_shape found
      obtain ⟨same, larger⟩ := policy_options settings
      exact ⟨names, ⟨same ▸ dims.text, dims.columns, dims.binary, dims.positive, dims.votesFit,
        dims.unranked, Nat.le_trans dims.width larger⟩⟩
    refine ⟨valid, ?_⟩
    intro s hs
    obtain ⟨_, found⟩ := parsed_member styles hs
    exact style_forall (P := fun shape => ∃ c ∈ cs, c.shape = shape) found
      fun c hc => ⟨c, hc, rfl⟩
  · cases ok

theorem parse_shapes {caps : Caps} {mode : Mode} {value : Value} {e : Election}
    (ok : parse caps mode value = .ok e) :
    (∀ c ∈ e.contests, c.canonical.Nodup) ∧
      ∀ s ∈ e.styles, ∀ shape ∈ s.ballot.contests, IntegerShape caps.markLimit shape caps.openBinary := by
  obtain ⟨valid, sources⟩ := parse_shape_sources ok
  refine ⟨fun c hc => (valid c hc).1, ?_⟩
  intro s hs shape present
  obtain ⟨c, hc, rfl⟩ := sources s hs shape present
  exact (valid c hc).2

theorem parse_marks {caps : Caps} {mode : Mode} {value : Value} {e : Election}
    (ok : parse caps mode value = .ok e) :
    (∀ c ∈ e.contests, c.canonical.Nodup) ∧
      ∀ s ∈ e.styles, ∀ shape ∈ s.ballot.contests, shape.bound = 1 :=
  ⟨(parse_shapes ok).1, fun s hs shape h => ((parse_shapes ok).2 s hs shape h).binary⟩

/-- Every ballot style accepted by the ordinary reader still has no text ciphertexts. -/
theorem parse_ordinary_no_text {mode : Mode} {value : Value} {e : Election}
    (ok : parse profileCaps mode value = .ok e) :
    ∀ s ∈ e.styles, ∀ shape ∈ s.ballot.contests, shape.textCiphertexts = 0 :=
  fun s hs shape h => ((parse_shapes ok).2 s hs shape h).text

theorem parse_width {mode : Mode} {value : Value} {e : Election}
    (ok : parse profileCaps mode value = .ok e) :
    ∀ s ∈ e.styles, ∀ shape ∈ s.ballot.contests, shape.columns ≤ 1024 :=
  fun s hs c hc => ((parse_shapes ok).2 s hs c hc).width

/-- A preset applies to the policy at index 11 of the pinned definition.
    Its reference and closed fields are checked on the same wire values. -/
theorem Checked.preset_field {caps : Caps} {t : PolicyPreset.Template} {pin : Digest} {raw : Bytes}
    (d : Checked caps (.testPreset t) pin raw) {name : String} {i : Nat}
    (field : (name, i) ∈ PolicyPreset.fieldNames.zipIdx)
    (closed : t.openFields.any (fun f => f.val == name) = false) :
    ∃ fields proposed : List Value,
      d.value = .array fields ∧ raw = Cbor.encode (.array fields) ∧
      fields[11]? = some (.array proposed) ∧
      proposed[12]? = some (.array [.bytes t.pin.val]) ∧
      t.baseline[i]?.map Cbor.encode = proposed[i]?.map Cbor.encode := by
  have ok := d.parsed
  generalize source : d.value = value at ok
  unfold parse at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  conv at ok => lhs; whnf
  split at ok
  · iterate 6 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨⟨_, _, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, settings, _⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨proposed, atPolicy, ref, fixed⟩ := policy_preset settings
    have agreed := (List.all_eq_true.mp fixed) _ field
    exact ⟨_, proposed, rfl, d.canonical.trans (congrArg Cbor.encode source),
      congrArg some atPolicy, ref, by simpa [closed] using agreed⟩
  · cases ok

end SafeVote.Format2.Definition

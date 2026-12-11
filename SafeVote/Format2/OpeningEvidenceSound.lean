import SafeVote.Format2.OpeningEvidence

/-! # Coverage of the opening evidence in a supplied log (§9.5)

The reference projection below reads only log entries, without using a body
or trusting a reported count. A successful scan pairs that projection with
the entire list of bodies. The enclosing reader authenticates the log. -/
namespace SafeVote.Format2.OpeningEvidence
open Profile

/-- Keep the original positions, including gaps for unrelated entries.
    This projection describes a successful scan, not a parser for untrusted input. -/
def reports (entries : List Bytes) (start : Nat := 0) : List (Nat × LogEntry) :=
  (entries.zipIdx start).filterMap fun (raw, i) =>
    match LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ raw with
    | .error _ => none
    | .ok e => if supported e then some (i, e) else none

variable {a : Authorities.Block} {code : Digest} {keys : ElectionContext.Keys}
  {all entries bodies : List Bytes} {i : Nat} {zeros : List Nat} {rows : ReadinessQuorum.Rows}

def zeroPosition (p : Nat × LogEntry) : Option Nat :=
  if p.2.rowType.val = "zero-report" then some p.1 else none

def readiness (p : (Nat × LogEntry) × Bytes) : Option (LogEntry × Bytes) :=
  if p.1.2.rowType.val = "readiness" then some (p.1.2, p.2) else none

/-- Each supported entry consumes exactly one body, even when the two
    kinds alternate. The two separate outputs preserve their log order. -/
theorem Trace.coverage (t : Trace a code all i entries bodies zeros rows) :
    (reports entries i).length = bodies.length ∧
    (reports entries i).filterMap zeroPosition = zeros ∧
    ((reports entries i).zip bodies).filterMap readiness = rows := by
  induction t with
  | nil => exact ⟨rfl, rfl, rfl⟩
  | zero decoded kind version _ _ _ ih | ready decoded kind version _ _ ih =>
    simp [reports, decoded, supported, kind, version, zeroPosition, readiness,
      show "zero-report" ≠ "readiness" by decide, show "readiness" ≠ "zero-report" by decide] at ih ⊢
    exact ih
  | other decoded skip _ ih =>
    simpa only [reports, List.zipIdx_cons, List.filterMap_cons, decoded, skip, Bool.false_eq_true,
      ↓reduceIte] using ih

/-- Neither projection of this zip loses even one element. -/
theorem Checked.paired (c : Checked a code keys entries bodies) :
    ((reports entries).zip bodies).map Prod.fst = reports entries ∧
    ((reports entries).zip bodies).map Prod.snd = bodies := by
  have same := c.trace.coverage.1
  exact ⟨List.map_fst_zip (Nat.le_of_eq same), List.map_snd_zip (Nat.le_of_eq same.symm)⟩

/-- Every reported guardian index is the sole public field of its
    authenticated readiness entry, in precisely the order supplied. -/
theorem Checked.public_indices (c : Checked a code keys entries bodies) :
    c.rows.map (fun row => row.1.publicFields) =
      c.ready.indices.map (fun index => [Cbor.Value.uint index]) := by
  suffices ∀ {rs ids}, ReadinessQuorum.Trace a code keys rs ids →
      rs.map (fun row => row.1.publicFields) = ids.map (fun index => [Cbor.Value.uint index])
    from this c.ready.trace
  intro rs ids trace
  induction trace with
  | nil => rfl
  | cons row _ ih => rw [List.map_cons, List.map_cons, ih, row.authenticated.1, row.position]

/-- Evidence for one pair in the ordered projection. The zero report must
    describe the entry at this very position in the original log. -/
def Bound (a : Authorities.Block) (code : Digest) (keys : ElectionContext.Keys)
    (all : List Bytes) (p : (Nat × LogEntry) × Bytes) : Prop :=
  let ((position, e), body) := p
  e.critical = false ∧ e.bodyDigest.val = sha body ∧
    ((∃ r : ZeroReport.Located a 1 code all position body, r.entry = e) ∨
      Nonempty (ReadinessRow.Checked a 1 code keys e body))

private theorem Trace.bound (t : Trace a code all i entries bodies zeros rows)
    (suffix : all.drop i = entries) {indices : List UInt64}
    (verified : ReadinessQuorum.Trace a code keys rows indices) :
    ∀ p ∈ (reports entries i).zip bodies, Bound a code keys all p := by
  induction t generalizing indices with
  | nil => simp
  | @zero i raw e body es bs zs rs decoded kind version skippable report _ ih =>
    have here : all[i]? = some raw := by rw [← List.head?_drop, suffix, List.head?_cons]
    have same : report.encoded = raw := Option.some.inj (report.found.symm.trans here)
    have eq : report.entry = e := by
      have read := report.decoded
      rw [same, decoded] at read
      exact (Except.ok.inj read).symm
    have digest := (ZeroReport.bind_ok report.checked.bound).2.2.2.2.1
    rw [eq] at digest
    have next := ih (by rw [← List.tail_drop, suffix]; rfl) verified
    simp [reports, decoded, supported, kind, version] at next ⊢
    exact ⟨⟨skippable, digest, .inl ⟨report, eq⟩⟩, next⟩
  | ready decoded kind version skippable _ ih =>
    cases verified with
    | cons row rest =>
      have digest := (ReadinessRow.bind_ok row.bound).2.2.2.2.1
      have next := ih (by rw [← List.tail_drop, suffix]; rfl) rest
      simp [reports, decoded, supported, kind, version] at next ⊢
      exact ⟨⟨skippable, digest, .inr ⟨row⟩⟩, next⟩
  | other decoded skip _ ih =>
    have next := ih (by rw [← List.tail_drop, suffix]; rfl) verified
    simpa [reports, decoded, skip] using next

/-- Every pair, including those after the readiness threshold, carries
    a matching body digest and the corresponding signed evidence. -/
theorem Checked.authenticated (c : Checked a code keys entries bodies) :
    ∀ p ∈ (reports entries).zip bodies, Bound a code keys entries p :=
  c.trace.bound (List.drop_zero ..) c.ready.trace

/-- Each returned position selects a real signed zero report. Its public
    size counts only earlier entries, even when the report was posted later. -/
theorem Checked.zero_at (c : Checked a code keys entries bodies) (member : i ∈ c.zeros) :
    ∃ body ∈ bodies, ∃ r : ZeroReport.Located a 1 code entries i body,
      r.entry.publicFields = [.uint r.checked.body.size] ∧
      r.checked.body.size.toNat ≤ i ∧ i < entries.length := by
  rw [← c.trace.coverage.2.1] at member
  obtain ⟨⟨j,e⟩, found, pick⟩ := List.mem_filterMap.mp member
  simp [zeroPosition] at pick
  obtain ⟨kind, rfl⟩ := pick
  rw [← c.paired.1] at found
  obtain ⟨⟨p,body⟩, paired, rfl⟩ := List.mem_map.mp found
  have used : body ∈ bodies := by
    rw [← c.paired.2]
    exact List.mem_map.mpr ⟨_, paired, rfl⟩
  rcases (c.authenticated _ paired).2.2 with ⟨r, _⟩ | checked
  · exact ⟨body, used, r, (ZeroReport.bind_ok r.checked.bound).2.2.2.2.2.2,
      Nat.le_trans (Nat.le_of_eq r.boundary.1) r.earlier, r.boundary.2.2⟩
  · obtain ⟨row⟩ := checked
    have ready := (ReadinessRow.bind_ok row.bound).2.1
    simp [kind] at ready

end SafeVote.Format2.OpeningEvidence

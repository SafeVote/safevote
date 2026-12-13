import SafeVote.Format2.AccountIndex

/-! Contiguous, zero-based row ranges for a county file with authenticated
dimensions. Planning allocates one descriptor per chunk. -/
namespace SafeVote.Format2.CountyRanges

structure Range where
  start : Nat
  length : Nat
  deriving Repr, DecidableEq

def maxRows := Audit.AccountIndex.countyLimit
def maxChunkRows := 2048

/-- Row indices of a half-open range, for stating coverage. -/
def Range.indices (r : Range) := List.range' r.start r.length

private def full (start width count : Nat) : List Range :=
  (List.range' start count width).map fun offset => ⟨offset,width⟩

private def ranges (rows width : Nat) : List Range :=
  full 0 width (rows / width) ++
    if rows % width = 0 then [] else [⟨width * (rows / width), rows % width⟩]

/-- Fill each chunk to its limit, except for a possible final partial chunk.
    Zero dimensions are malformed. Positive dimensions can exceed the local budget. -/
def plan (rows chunkRows : Nat) : Except String (List Range) :=
  if rows = 0 ∨ chunkRows = 0 then .error "invalid-arguments"
  else if rows ≤ maxRows ∧ chunkRows ≤ maxChunkRows then .ok (ranges rows chunkRows)
  else .error "limits.exceeded"

private theorem full_indices (start width count : Nat) :
    (full start width count).flatMap Range.indices = List.range' start (width * count) := by
  induction count generalizing start with
  | zero => simp [full]
  | succ n ih =>
    change ((List.range' start (n+1) width).map _).flatMap _ = _
    rw [List.range'_succ, List.map_cons, List.flatMap_cons]
    change List.range' start width ++ (full (start+width) width n).flatMap _ = _
    rw [ih, List.range'_append_1, Nat.mul_succ, Nat.add_comm width]

/-- Exactly the admitted dimensions have a plan. -/
theorem admissible {rows width : Nat} :
    (∃ rs, plan rows width = .ok rs) ↔
      0 < rows ∧ rows ≤ maxRows ∧ 0 < width ∧ width ≤ maxChunkRows := by
  unfold plan
  split
  · simp_all <;> omega
  · split <;> simp_all <;> omega

private theorem plan_eq {rows width rs} (ok : plan rows width = .ok rs) :
    0 < width ∧ rs = ranges rows width := by
  unfold plan at ok
  split at ok
  · cases ok
  · split at ok
    · cases ok; exact ⟨by omega,rfl⟩
    · cases ok

/-- Reading the ranges in order visits exactly row 0 through row rows−1. -/
theorem coverage {rows width rs} (ok : plan rows width = .ok rs) :
    rs.flatMap Range.indices = List.range rows := by
  rw [(plan_eq ok).2, ranges, List.flatMap_append, full_indices, List.range_eq_range']
  have total := Nat.div_add_mod rows width
  split
  · simp_all
  · simp only [List.flatMap_cons, List.flatMap_nil, List.append_nil, Range.indices]
    simpa [total] using (List.range'_append_1 (s := 0) (m := width * (rows / width))
      (n := rows % width))

theorem no_overlap {rows width rs} (ok : plan rows width = .ok rs) :
    (rs.flatMap Range.indices).Nodup := by
  rw [coverage ok]
  exact List.nodup_range

theorem lengths {rows width rs} (ok : plan rows width = .ok rs) {r : Range} (mem : r ∈ rs) :
    0 < r.length ∧ r.length ≤ width := by
  obtain ⟨positive,rfl⟩ := plan_eq ok
  rcases List.mem_append.mp mem with h | h
  · obtain ⟨_,_,rfl⟩ := List.mem_map.mp h
    exact ⟨positive,Nat.le_refl _⟩
  · split at h
    · cases h
    · obtain rfl := List.mem_singleton.mp h
      have bound := Nat.mod_lt rows positive
      change 0 < rows % width ∧ rows % width ≤ width
      omega

example : plan 65 16 = .ok [⟨0,16⟩,⟨16,16⟩,⟨32,16⟩,⟨48,16⟩,⟨64,1⟩] := by rfl

example : (plan 48898 2048).map (fun rs => (rs.length, rs.getLast?)) =
    .ok (24, some ⟨47104,1794⟩) := by rfl

end SafeVote.Format2.CountyRanges

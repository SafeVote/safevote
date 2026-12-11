import SafeVote.Format2.ReceiptExperiment

/-! A finite random oracle for the review certificate, with explicit table
    lookups and a probability for the ideal experiment. -/
namespace SafeVote.Format2.ChallengeCount
open Profile

def oracleEntries (ask : List Bytes → Bytes) : List Bytes → List (Bytes × Bytes)
  | [] => []
  | d :: past => (ask past,d) :: oracleEntries ask past

/-- Each step records a previously unseen query. Cached reads between steps
    use the same table. The schedule may inspect every earlier answer. -/
structure FirstQueries where
  next : List Bytes → Bytes
  fresh : ∀ ds, next ds ∉ (oracleEntries next ds).map Prod.fst

/-- The table is indexed by complete byte strings, including domain tags. -/
def oracle (s : FirstQueries) (ds : List Bytes) (x : Bytes) : Option Bytes :=
  ((oracleEntries s.next ds).find? (fun a => a.1 == x)).map (·.2)

theorem oracle_first (s : FirstQueries) (ds : List Bytes) (d : Bytes) :
    oracle s (d :: ds) (s.next ds) = some d := by simp [oracle,oracleEntries]

private theorem table_entry (s : FirstQueries) {x d : Bytes} {ds : List Bytes}
    (read : oracle s ds x = some d) : (x,d) ∈ oracleEntries s.next ds := by
  obtain ⟨a,found,eq⟩ := Option.map_eq_some_iff.mp read
  have ok : (a.1 == x) = true := List.find?_some (p := fun z : Bytes × Bytes => z.1 == x) found
  have arg := beq_iff_eq.mp ok
  have same : a = (x,d) := Prod.ext arg eq
  exact same ▸ List.mem_of_find?_eq_some found

private theorem assigned (key : Nat) (s : FirstQueries) {x d : Bytes} {ds : List Bytes}
    (read : oracle s ds x = some d) :
    ((x,wireTarget key x),d) ∈ assignments (wireQueries key s.next) ds := by
  have member := table_entry s read
  clear read
  induction ds with
  | nil => cases member
  | cons a past ih =>
    rcases List.mem_cons.mp member with now | old
    · cases now; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih old)

/-- Uniform answers are sampled only on a first visit. A future assignment
    preserves every previous lookup, even when future queries are adaptive. -/
theorem oracle_preserves (s : FirstQueries) {ds : List Bytes} {x d : Bytes}
    (read : oracle s ds x = some d) (fresh : Bytes) : oracle s (fresh :: ds) x = some d := by
  have present := table_entry s read
  have ne : s.next ds ≠ x := by
    rintro eq
    exact s.fresh ds (eq ▸ List.mem_map_of_mem (f := Prod.fst) present)
  have different := beq_eq_false_iff_ne.mpr ne
  simpa only [oracle,oracleEntries,List.find?_cons,different] using read

/-- The ideal bad event contains a hit at a queried target or full-digest
    equality on two distinct queried strings. It does not use SHA-256. -/
def OracleBad (key : Nat) (s : FirstQueries) (ds : List Bytes) : Prop :=
  (∃ x d, oracle s ds x = some d ∧ num d % q = (wireTarget key x).val) ∨
  ∃ x y d, x ≠ y ∧ oracle s ds x = some d ∧ oracle s ds y = some d

theorem oracle_bad_count (key n : Nat) (s : FirstQueries) :
    occurrences (freshTranscripts n) (OracleBad key s) * 2^256 ≤
      (2*n + pairs n) * (freshTranscripts n).length := by
  apply memoized_count_bound n (wireQueries key s.next)
  intro ds _ bad
  rcases bad with ⟨x,d,read,hit⟩ | ⟨x,y,d,ne,read,read'⟩
  · exact .inl ⟨_,_,_,assigned key s read,hit⟩
  · exact .inr ⟨_,_,_,_,_,ne,assigned key s read,assigned key s read'⟩

/-- Finite probability as an exact rational. All parties' first queries count
    toward n; cached reads are free, including retrospective proof checks. -/
theorem oracle_bad_probability (key n : Nat) (s : FirstQueries) :
    (occurrences (freshTranscripts n) (OracleBad key s) : Rat) / (freshTranscripts n).length ≤
      ((2*n + pairs n : Nat) : Rat) / (2^256 : Nat) := by
  have population : 0 < ((freshTranscripts n).length : Rat) :=
    Rat.natCast_pos.mpr (by rw [transcript_count]; exact Nat.pow_pos (by decide))
  have domain : 0 < ((2^256 : Nat) : Rat) := Rat.natCast_pos.mpr (by decide)
  apply Rat.le_of_mul_le_mul_right _ domain
  apply Rat.le_of_mul_le_mul_right _ population
  rw [Rat.mul_assoc, Rat.mul_comm (((2^256 : Nat) : Rat)) _, ← Rat.mul_assoc,
    Rat.div_mul_cancel (Rat.ne_of_gt population), Rat.div_mul_cancel (Rat.ne_of_gt domain),
    ← Rat.natCast_mul, ← Rat.natCast_mul]
  exact Rat.natCast_le_natCast.mpr (oracle_bad_count key n s)

/-- Instantiates both receipt certificates. The transfer premise describes
    agreement on the enumerated call sites of that particular review. -/
theorem review_oracle_bad {key : Nat} (s : FirstQueries) (ds : List Bytes) (r : Review key)
    (wrong : ¬r.correct) (complete : ∀ x, r.uses x → oracle s ds x = some (sha x)) :
    OracleBad key s ds := by
  obtain ⟨x,m,hit⟩ | ⟨x,y,mx,my,ne,eq⟩ := r.explains.resolve_left wrong
  · exact .inl ⟨x,_,complete x m,hit⟩
  · exact .inr ⟨x,y,_,ne,eq ▸ complete x mx,complete y my⟩

end SafeVote.Format2.ChallengeCount

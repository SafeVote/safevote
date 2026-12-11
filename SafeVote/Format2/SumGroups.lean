import SafeVote.Cbor.Codec
import SafeVote.Profile.Crypto

/-! # Sum-row cell partition (§10.1, step 1)

The record reader supplies one cell per counted ballot participating in
this contest. Repeated cells represent distinct ballots. This module checks
the grouping only, before any aggregation, decryption or totals checks. -/
namespace SafeVote.Format2.SumGroups
open Cbor Profile

structure Cell where
  unitId : Token
  category : Token
  deriving DecidableEq

structure Group where
  cells : List Cell
  ballots : Nat

/-- Lookup uses both tokens independently. Never join their text with a
    delimiter, or assume the internal tree order is the publication order. -/
private abbrev cmp : Cell → Cell → Ordering :=
  compareLex (compareOn (·.unitId.val)) (compareOn (·.category.val))

private instance : Std.LawfulEqCmp cmp where
  eq_of_compare := by
    intro a b
    cases a; cases b
    simp [cmp, compareLex, compareOn, Ordering.then_eq_eq, Subtype.ext_iff]

private abbrev Counts := Std.TreeMap Cell Nat cmp

private def count (m : Counts) (c : Cell) : Counts := m.insert c (m.getD c 0 + 1)

private theorem count_ok (xs : List Cell) (c : Cell) (m : Counts) :
    (xs.foldl count m).getD c 0 = m.getD c 0 + xs.count c := by
  induction xs generalizing m with
  | nil => simp
  | cons x xs ih =>
    rw [List.foldl_cons, ih, count, Std.TreeMap.getD_insert, List.count_cons]
    by_cases same : x = c
    · subst x
      simp [cmp, compareLex, compareOn, Nat.add_assoc, Nat.add_comm]
    · have diff : cmp x c ≠ .eq := fun h => same (Std.LawfulEqCmp.eq_of_compare h)
      simp [diff, same]

private def unique {α : Type} {ord : α → α → Ordering} (seen : Std.TreeSet α ord) :
    List α → Bool
  | [] => true
  | x :: xs => if x ∈ seen then false else unique (seen.insert x) xs

private theorem unique_ok {α : Type} {ord : α → α → Ordering} [Std.TransCmp ord]
    {seen : Std.TreeSet α ord} {xs : List α} (ok : unique seen xs = true) :
    xs.Nodup ∧ ∀ x ∈ xs, x ∉ seen := by
  induction xs generalizing seen with
  | nil => simp
  | cons x xs ih =>
    rw [unique] at ok
    split at ok
    · cases ok
    · rename_i fresh
      obtain ⟨distinct, rest⟩ := ih ok
      refine ⟨List.nodup_cons.mpr ⟨fun h => rest x h Std.TreeSet.mem_insert_self, distinct⟩, ?_⟩
      intro a mem
      rcases List.mem_cons.mp mem with rfl | later
      · exact fresh
      · exact fun h => rest a later (Std.TreeSet.mem_insert.mpr (.inr h))

def ranks (units : List Token) : Std.TreeMap String Nat :=
  .ofList (units.map Subtype.val).zipIdx

/-- Definition order first, then bytewise category within the unit. -/
def before (order : Std.TreeMap String Nat) (a b : Cell) : Prop :=
  let i := order.getD a.unitId.val 0
  let j := order.getD b.unitId.val 0
  i < j ∨ (i = j ∧ a.category.val.toUTF8 < b.category.val.toUTF8)

instance (order : Std.TreeMap String Nat) : DecidableRel (before order) :=
  fun a b => by unfold before; infer_instance

private theorem trans {order : Std.TreeMap String Nat} {a b c : Cell}
    (ab : before order a b) (bc : before order b c) : before order a c := by
  unfold before at *
  dsimp only at *
  rcases ab with h | ⟨h,p⟩ <;> rcases bc with k | ⟨k,q⟩
  · exact .inl (Nat.lt_trans h k)
  · exact .inl (by omega)
  · exact .inl (by omega)
  · exact .inr ⟨h.trans k, Trans.trans p q⟩

private def increasing (order : Std.TreeMap String Nat) : List Cell → Bool
  | a :: b :: tail => decide (before order a b) && increasing order (b :: tail)
  | _ => true

private theorem increasing_ok {order : Std.TreeMap String Nat} {xs : List Cell}
    (ok : increasing order xs = true) : xs.Pairwise (before order) := by
  induction xs with
  | nil => exact .nil
  | cons a xs ih =>
    cases xs with
    | nil => simp
    | cons b tail =>
      simp only [increasing, Bool.and_eq_true, decide_eq_true_eq] at ok
      have rest := ih ok.2
      refine List.pairwise_cons.mpr ⟨?_, rest⟩
      intro c hc
      rcases List.mem_cons.mp hc with eq | mem
      · exact eq.symm ▸ ok.1
      · exact trans ok.1 ((List.pairwise_cons.mp rest).1 c mem)

/-- Each occupied cell occurs once across all groups. Its multiplicity
    contributes to the ballot count of that group. Different groups may
    interleave in unit order, so compare their first cells only. -/
structure Checked (units : List Token) (minimumGroupSize : Nat)
    (counted : List Cell) (groups : List Group) : Type where
  unambiguous : (units.map Subtype.val).Nodup
  declared : ∀ c ∈ counted, c.unitId.val ∈ units.map Subtype.val
  disjoint : (groups.flatMap Group.cells).Nodup
  exactCells : ∀ c, c ∈ groups.flatMap Group.cells ↔ c ∈ counted
  ordered : (groups.filterMap (·.cells.head?)).Pairwise (before (ranks units))
  valid : ∀ g ∈ groups, g.cells ≠ [] ∧ g.cells.Pairwise (before (ranks units)) ∧
    g.ballots = (g.cells.map fun c => counted.count c).sum ∧
    (groups.length = 1 ∨ minimumGroupSize ≤ g.ballots)

/-- Build one histogram, then do indexed lookups for membership and counts.
    No search through the entire ballot list for each group. -/
def verify (units : List Token) (minimumGroupSize : Nat)
    (counted : List Cell) (groups : List Group) :
    Check (Checked units minimumGroupSize counted groups) := do
  let order := ranks units
  let counts := counted.foldl count (∅ : Counts)
  let listed := groups.flatMap Group.cells
  let covered := Std.TreeSet.ofList listed cmp
  let single := groups.length == 1
  if ok : unique (∅ : Std.TreeSet String) (units.map Subtype.val) = true ∧
      counted.all (fun c => order.contains c.unitId.val) = true ∧
      unique (∅ : Std.TreeSet Cell cmp) listed = true ∧
      listed.all (fun c => 0 < counts.getD c 0) = true ∧
      counted.all covered.contains = true ∧
      increasing order (groups.filterMap (·.cells.head?)) = true ∧
      groups.all (fun g => !g.cells.isEmpty && increasing order g.cells &&
        g.ballots == (g.cells.map fun c => counts.getD c 0).sum &&
        (single || minimumGroupSize ≤ g.ballots)) = true then
    return ⟨(unique_ok ok.1).1, by
      intro c hc
      have known := List.all_eq_true.mp ok.2.1 c hc
      simpa [order, ranks, Std.TreeMap.contains_iff_mem, Std.TreeMap.mem_ofList,
        List.zipIdx_map_fst] using known,
      (unique_ok ok.2.2.1).1, by
        intro c
        constructor
        · intro hc
          have pos := List.all_eq_true.mp ok.2.2.2.1 c hc
          simpa [counts, count_ok, List.count_pos_iff] using pos
        · intro hc
          have mem := List.all_eq_true.mp ok.2.2.2.2.1 c hc
          simpa [covered, listed, Std.TreeSet.contains_iff_mem, Std.TreeSet.mem_ofList] using mem,
      increasing_ok ok.2.2.2.2.2.1, by
        intro g hg
        have good := List.all_eq_true.mp ok.2.2.2.2.2.2 g hg
        simp [single, counts, count_ok] at good
        exact ⟨good.1.1.1, increasing_ok good.1.1.2, good.1.2, good.2⟩⟩
  throw "tally.group"

variable {units : List Token} {minimum : Nat} {counted : List Cell} {groups : List Group}

private theorem guard_accepted {α : Type} (p : Prop) [Decidable p] (mk : p → α) :
    (if h : p then (pure (mk h) : Check α) else throw "tally.group").isOk = true ↔ p := by
  split
  · rename_i h
    exact ⟨fun _ => h, fun _ => rfl⟩
  · rename_i hn
    exact ⟨fun h => by contradiction, fun h => False.elim (hn h)⟩

/-- Holding the counted ballots and their partition fixed, the signed minimum acts
    only on multi-group publications. Every other grouping check is shared with zero. -/
theorem verify_minimum_iff (m : Nat) :
    (verify units m counted groups).isOk = true ↔
      (verify units 0 counted groups).isOk = true ∧
      ∀ g ∈ groups, groups.length = 1 ∨ m ≤ g.ballots := by
  simp only [verify, guard_accepted, List.all_eq_true, Bool.and_eq_true, Bool.or_eq_true,
    decide_eq_true_eq, Nat.zero_le, or_true, and_true, beq_iff_eq]
  grind

/-- The order used by both checks is the original zero-based unit position. -/
theorem Checked.rank (v : Checked units minimum counted groups) {i : Nat} {u : Token}
    (atUnit : units[i]? = some u) : (ranks units)[u.val]? = some i := by
  have distinct : ((units.map Subtype.val).zipIdx.map Prod.fst).Nodup := by
    rw [List.zipIdx_map_fst]
    exact v.unambiguous
  rw [List.nodup_iff_pairwise_ne, List.pairwise_map] at distinct
  apply Std.TreeMap.getElem?_ofList_of_mem (k := u.val) (by simp)
  · simpa using distinct
  · rw [List.mem_zipIdx_iff_getElem?]
    simp [atUnit]

theorem Checked.occurrences (v : Checked units minimum counted groups) (c : Cell) :
    (groups.flatMap Group.cells).count c = if c ∈ counted then 1 else 0 := by
  rw [v.disjoint.count]
  simp only [v.exactCells]

theorem Checked.empty (v : Checked units minimum counted groups) : groups = [] ↔ counted = [] := by
  constructor
  · intro h
    apply List.eq_nil_iff_forall_not_mem.mpr
    intro c hc
    have := (v.exactCells c).mpr hc
    simp [h] at this
  · intro h
    apply List.eq_nil_iff_forall_not_mem.mpr
    intro g hg
    apply (v.valid g hg).1
    apply List.eq_nil_iff_forall_not_mem.mpr
    intro c hc
    have := (v.exactCells c).mp (List.mem_flatMap.mpr ⟨g, hg, hc⟩)
    simp [h] at this

private theorem add_one (xs ys : List Cell) (x : Cell) :
    (ys.map fun c => (x :: xs).count c).sum =
    (ys.map fun c => xs.count c).sum + ys.count x := by
  induction ys with
  | nil => simp
  | cons y ys ih =>
    rw [List.map_cons, List.sum_cons, ih, List.map_cons, List.sum_cons, List.count_cons,
      List.count_cons]
    simp only [beq_iff_eq]
    simp only [eq_comm (a := x) (b := y)]
    omega

private theorem sum_counts (xs ys : List Cell) (once : ∀ x ∈ xs, ys.count x = 1) :
    (ys.map fun c => xs.count c).sum = xs.length := by
  induction xs with
  | nil => induction ys <;> simp_all
  | cons x xs ih =>
    rw [add_one, once x (by simp), ih (fun c h => once c (by simp [h])), List.length_cons]

/-- Summing all published group sizes recovers exactly the number of
    participating ballots, even when many ballots occupy the same cell. -/
theorem Checked.total (v : Checked units minimum counted groups) :
    (groups.map Group.ballots).sum = counted.length := by
  have collapse (gs : List Group) (valid : ∀ g ∈ gs,
      g.ballots = (g.cells.map fun c => counted.count c).sum) :
      (gs.map Group.ballots).sum =
      ((gs.flatMap Group.cells).map fun c => counted.count c).sum := by
    induction gs with
    | nil => rfl
    | cons g gs ih =>
      rw [List.map_cons, List.sum_cons, valid g (by simp), ih (fun a h => valid a (by simp [h])),
        List.flatMap_cons, List.map_append, List.sum_append]
  rw [collapse groups (fun g h => (v.valid g h).2.2.1)]
  exact sum_counts _ _ (fun x h => by simp [v.occurrences, h])

end SafeVote.Format2.SumGroups

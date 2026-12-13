import SafeVote.Format2.BallotHeader
import SafeVote.Log.Sound
import SafeVote.Profile.Checked

/-! # Deriving an open tally's mix units (§10.2)

The caller supplies one mix group's contest IDs from the last definition and
one entry per counted ballot in log order. Each entry names the contests whose
parts count for that ballot. Its reference stays attached to those contests
when a short unit merges and other contests need identity padding. -/
namespace SafeVote.Format2.MixUnits
open Cbor Profile

local instance : Std.TransOrd Token :=
  inferInstanceAs (Std.TransCmp (compareOn (fun id : Token => id.val)))

local instance : Std.LawfulEqOrd Token where
  eq_of_compare := by
    intro a b h
    exact Subtype.ext (Std.LawfulEqCmp.eq_of_compare (α := String) (cmp := compare) h)

structure Ballot (α : Type) where
  ref : α
  contests : List Token

structure Unit (α : Type) where
  id : Digest
  contests : List Token
  merged : Bool
  ballots : List (Ballot α)

/-- See the `mix-unit` domain in §3.6. The merged flag is a CBOR unsigned integer. -/
def digest (code : Digest) (group : Token) (contests : List Token) (merged : Bool) : Digest :=
  ⟨sha ("sv2/mix-unit".toUTF8.push 0 ++ Cbor.encode (.array [.bytes code.val, .text group.val,
    .array (contests.map fun c => .text c.val), .uint (if merged then 1 else 0)])), Log.sha_size _⟩

private abbrev Positions := Std.TreeMap Token Nat

private def positions (contests : List Token) : Check Positions := do
  let mut ranks : Positions := {}
  for id in contests do
    require (!ranks.contains id) "tally.unit"
    ranks := ranks.insert id ranks.size
  return ranks

private def canonical (ranks : Positions) (ids : List Token) : Check (List Token) := do
  let mut ordered : Std.TreeMap Nat Token := {}
  for id in ids do
    let some index := ranks.get? id | throw "tally.unit"
    require (!ordered.contains index) "tally.unit"
    ordered := ordered.insert index id
  return ordered.values

private structure NaturalUnit where
  contests : List Token
  ballots : Nat
  id : Digest

private def smaller (a b : NaturalUnit) : NaturalUnit :=
  if a.ballots < b.ballots || (a.ballots == b.ballots && a.id.val < b.id.val) then a else b

/-- A remaining unit already has at least the minimum. At most one needs
    to join the short units to reach it. -/
private def joinedUnits (units : List NaturalUnit) (minimum : Nat) : List NaturalUnit :=
  match units with
  | _ :: _ :: _ =>
    let (short, full) := units.partition fun u => u.ballots < minimum
    if short.isEmpty then []
    else if (short.map (·.ballots)).sum < minimum then
      match full with
      | [] => short
      | first :: tail =>
        let donor := tail.foldl smaller first
        donor :: short
    else short
  | _ => []

private def normalize (ranks : Positions) (ballot : Ballot α) : Check (Ballot α) := do
  let ids ← canonical ranks ballot.contests
  return {ballot with contests := ids}

/-- Keep participating ballots in source order and put each ballot's contest IDs in
    definition order. Empty selections never enter an open tally for this group. -/
def participating (orderedContests : List Token) (counted : List (Ballot α)) :
    Check (List (Ballot α)) := do
  let ranks ← positions orderedContests
  (counted.filter fun b => !b.contests.isEmpty).mapM (normalize ranks)

structure Plan where
  ordinary : List (Digest × List Token)
  mergedSources : Std.TreeSet (List Token)

private abbrev Counts := Std.TreeMap (List Token) Nat

private def count (counts : Counts) (b : Ballot α) : Counts :=
  counts.insert b.contests (counts.getD b.contests 0 + 1)

private def naturalUnits (code : Digest) (group : Token) (counts : Counts) :=
  counts.toList.map fun (ids, size) => NaturalUnit.mk ids size (digest code group ids false)

private def schedule (units : List NaturalUnit) (merged : Std.TreeSet (List Token)) : Plan :=
  ⟨(units.filter (fun u => !merged.contains u.contests)).map (fun u => (u.id, u.contests)), merged⟩

/-- Group sizes come from the participating ballots. Every distinct nonempty
    contest list contributes one natural unit before the short-unit rule applies. -/
def plan (code : Digest) (group : Token) (minimum : Nat) (eligible : List (Ballot α)) : Plan :=
  let natural := naturalUnits code group (eligible.foldl count {})
  let merged := Std.TreeSet.ofList ((joinedUnits natural minimum).map (·.contests))
  schedule natural merged

/-- `none` denotes the merged bucket. A natural bucket is keyed by its contest list. -/
def Plan.bucket (p : Plan) (ids : List Token) : Option (List Token) :=
  if p.mergedSources.contains ids then none else some ids

private abbrev Bins (α : Type) := Std.TreeMap (Option (List Token)) (List (Ballot α))

private def add (p : Plan) (bins : Bins α) (b : Ballot α) : Bins α :=
  let key := p.bucket b.contests
  bins.insert key (b :: bins.getD key [])

private def output (code : Digest) (group : Token) (ids : List Token) (p : Plan)
    (eligible : List (Ballot α)) : List (Unit α) :=
  let bins := eligible.foldl (add p) {}
  let natural := p.ordinary.map fun (id, contests) =>
    Unit.mk id contests false (bins.getD (some contests) []).reverse
  natural ++ (if p.mergedSources.isEmpty then [] else
    [⟨digest code group ids true, ids, true, (bins.getD none []).reverse⟩])

/-- Outputs list the unmerged units in contest-list order, then the merged
    unit if one exists. Every unit's ballots retain their source log order. -/
def derive (code : Digest) (group : Token) (orderedContests : List Token) (minimum : Nat)
    (counted : List (Ballot α)) : Check (List (Unit α)) := do
  let eligible ← participating orderedContests counted
  return output code group orderedContests (plan code group minimum eligible) eligible

private theorem normalized_refs {r : Positions} {xs ys : List (Ballot α)}
    (h : xs.mapM (normalize r) = .ok ys) : ys.map Ballot.ref = xs.map Ballot.ref := by
  induction xs generalizing ys with
  | nil => cases h; rfl
  | cons x xs ih =>
    rw [List.mapM_cons] at h
    obtain ⟨y, hy, rest⟩ := Checked.bind_ok.mp h
    obtain ⟨tail, ht, done⟩ := Checked.bind_ok.mp rest
    obtain ⟨ids, _, formed⟩ := Checked.bind_ok.mp hy
    cases done
    cases formed
    simp [ih ht]

theorem participating_refs {ids : List Token} {counted eligible : List (Ballot α)}
    (ok : participating ids counted = .ok eligible) :
    eligible.map Ballot.ref = (counted.filter fun b => !b.contests.isEmpty).map Ballot.ref := by
  obtain ⟨_, _, kept⟩ := Checked.bind_ok.mp ok
  exact normalized_refs kept

private theorem bucket_filter (p : Plan) (key : Option (List Token)) (xs : List (Ballot α))
    (bins : Bins α) :
    ((xs.foldl (add p) bins).getD key []).reverse =
      (bins.getD key []).reverse ++ xs.filter (fun b => p.bucket b.contests == key) := by
  induction xs generalizing bins with
  | nil => simp
  | cons b bs ih =>
    rw [List.foldl_cons, ih, add, Std.TreeMap.getD_insert]
    by_cases same : p.bucket b.contests = key
    · simp [same, List.reverse_cons, List.append_assoc]
    · have diff : compare (p.bucket b.contests) key ≠ .eq := fun h => same (Std.LawfulEqCmp.eq_of_compare h)
      simp [same, diff]

private theorem in_output {code : Digest} {group : Token} {ids : List Token} {p : Plan}
    {eligible : List (Ballot α)} {u : Unit α} (hu : u ∈ output code group ids p eligible) :
    u.ballots = eligible.filter (fun b =>
      p.bucket b.contests == (if u.merged then none else some u.contests)) := by
  unfold output at hu
  rcases List.mem_append.mp hu with natural | merged
  · obtain ⟨⟨_, cs⟩, _, rfl⟩ := List.mem_map.mp natural
    change _ = eligible.filter (fun b => p.bucket b.contests == some cs)
    simpa only [Std.TreeMap.getD_emptyc, List.reverse_nil, List.nil_append] using
      bucket_filter p (some cs) eligible {}
  · split at merged
    · cases merged
    · obtain rfl := List.mem_singleton.mp merged
      change _ = eligible.filter (fun b => p.bucket b.contests == none)
      simpa only [Std.TreeMap.getD_emptyc, List.reverse_nil, List.nil_append] using
        bucket_filter p none eligible {}

/-- An accepted unit contains exactly the stable filter of the normalized counted stream
    selected by the derived plan. This holds when the short-unit rule combines several
    interleaved source buckets as well as when a natural unit remains separate. -/
theorem derive_bucket {code : Digest} {group : Token} {ids : List Token} {minimum : Nat}
    {counted : List (Ballot α)} {units : List (Unit α)} (ok : derive code group ids minimum counted = .ok units)
    {u : Unit α} (hu : u ∈ units) :
    ∃ eligible, participating ids counted = .ok eligible ∧
      u.ballots = eligible.filter (fun b => (plan code group minimum eligible).bucket b.contests ==
        (if u.merged then none else some u.contests)) := by
  obtain ⟨eligible, kept, done⟩ := Checked.bind_ok.mp ok
  cases done
  exact ⟨eligible, kept, in_output hu⟩

/-- The concrete ballot references in every output are a subsequence of the original
    counted log. No equality test or uniqueness assumption about references is required. -/
theorem derive_refs_sublist {code : Digest} {group : Token} {ids : List Token} {minimum : Nat}
    {counted : List (Ballot α)} {units : List (Unit α)}
    (ok : derive code group ids minimum counted = .ok units) {u : Unit α} (hu : u ∈ units) :
    (u.ballots.map Ballot.ref).Sublist (counted.map Ballot.ref) := by
  obtain ⟨eligible, kept, assigned⟩ := derive_bucket ok hu
  rw [assigned]
  apply List.Sublist.trans (List.Sublist.map Ballot.ref (List.filter_sublist ..))
  rw [participating_refs kept]
  exact List.Sublist.map Ballot.ref (List.filter_sublist ..)

private theorem counted_shape {cs : List Token} {xs : List (Ballot α)} {m : Counts}
    (seen : cs ∈ m ∨ ∃ b ∈ xs, b.contests = cs) : cs ∈ xs.foldl count m := by
  induction xs generalizing m with
  | nil => rcases seen with h | ⟨_, h, _⟩; exact h; cases h
  | cons b bs ih =>
    apply ih
    rcases seen with h | ⟨v, hv, h⟩
    · exact .inl (Std.TreeMap.mem_insert.mpr (.inr h))
    · rcases List.mem_cons.mp hv with rfl | hv
      · subst cs; exact .inl Std.TreeMap.mem_insert_self
      · exact .inr ⟨v,hv,h⟩

private theorem natural_shapes (code : Digest) (group : Token) (m : Counts) :
    (naturalUnits code group m).map NaturalUnit.contests = m.keys := by
  simp [naturalUnits, List.map_map, Function.comp_def]

private def unitKey (u : Unit α) : Option (List Token) :=
  if u.merged then none else some u.contests

private def keys (p : Plan) : List (Option (List Token)) :=
  (p.ordinary.map fun pair => some pair.2) ++ (if p.mergedSources.isEmpty then [] else [none])

private theorem output_keys (code : Digest) (group : Token) (ids : List Token) (p : Plan)
    (xs : List (Ballot α)) : (output code group ids p xs).map unitKey = keys p := by
  cases h : p.mergedSources.isEmpty <;> simp [h, output, keys, unitKey, List.map_map, Function.comp_def]

private theorem scheduled_keys (natural : List NaturalUnit) (merged : Std.TreeSet (List Token)) :
    keys (schedule natural merged) =
      (((natural.map NaturalUnit.contests).filter fun cs => !merged.contains cs).map some) ++
        (if merged.isEmpty then [] else [none]) := by
  cases empty : merged.isEmpty <;> simp [keys, schedule, List.filter_map, List.map_map, Function.comp_def, empty]

private theorem key_nodup {cs : List (List Token)} (d : cs.Nodup) (empty : Bool) :
    (cs.map some ++ (if empty then [] else [none])).Nodup := by
  induction cs with
  | nil => cases empty <;> simp
  | cons k tail ih =>
    obtain ⟨absent, unique⟩ := List.nodup_cons.mp d
    apply List.nodup_cons.mpr
    refine ⟨?_, ih unique⟩
    cases empty <;> simp [absent]

private theorem plan_keys (code : Digest) (group : Token) (minimum : Nat) (xs : List (Ballot α)) :
    let p := plan code group minimum xs
    (keys p).Nodup ∧ ∀ b ∈ xs, p.bucket b.contests ∈ keys p := by
  let m : Counts := xs.foldl count {}
  let natural := naturalUnits code group m
  let merged := Std.TreeSet.ofList ((joinedUnits natural minimum).map (·.contests))
  change (keys (schedule natural merged)).Nodup ∧
    ∀ b ∈ xs, (schedule natural merged).bucket b.contests ∈ keys (schedule natural merged)
  rw [scheduled_keys, natural_shapes]
  refine ⟨key_nodup (List.filter_sublist.nodup m.nodup_keys) _, ?_⟩
  intro b hb
  have used : b.contests ∈ m.keys :=
    Std.TreeMap.mem_keys.mpr (counted_shape (.inr ⟨b,hb,rfl⟩))
  cases h : merged.contains b.contests with
  | false => simpa [Plan.bucket, schedule, h] using used
  | true =>
    have nonempty : merged.isEmpty = false := by
      cases he : merged.isEmpty
      · rfl
      · have missing := (Std.TreeSet.isEmpty_iff_forall_contains.mp he) b.contests
        simp [h] at missing
    simp [Plan.bucket, schedule, nonempty, h]

/-- Grouping a list under distinct covering keys preserves each element's count. -/
private theorem partition_perm {α κ : Type} [BEq κ] [LawfulBEq κ] (key : α → κ)
    (ks : List κ) (xs : List α) (unique : ks.Nodup) (covers : ∀ a ∈ xs, key a ∈ ks) :
    (ks.flatMap (fun k => xs.filter (fun a => key a == k))).Perm xs := by
  classical
  apply List.perm_iff_count.mpr
  intro a
  have multiplicity (s : List κ) :
      (s.flatMap (fun k => xs.filter (fun x => key x == k))).count a =
        xs.count a * s.count (key a) := by
    induction s with
    | nil => simp
    | cons k s ih =>
      rw [List.flatMap_cons, List.count_append, ih, List.count_cons]
      by_cases same : key a = k
      · subst k
        rw [List.count_filter (by simp)]
        simp [Nat.mul_add, Nat.add_comm]
      · have absent : a ∉ xs.filter (fun x => key x == k) := by simp [same]
        simp [Ne.symm same, List.count_eq_zero_of_not_mem absent]
  rw [multiplicity]
  by_cases ha : a ∈ xs
  · rw [unique.count_of_mem (covers a ha), Nat.mul_one]
  · simp [List.count_eq_zero_of_not_mem ha]

private theorem output_perm (code : Digest) (group : Token) (ids : List Token) (minimum : Nat)
    (xs : List (Ballot α)) :
    ((output code group ids (plan code group minimum xs) xs).flatMap Unit.ballots).Perm xs := by
  let p := plan code group minimum xs
  let units := output code group ids p xs
  let choose := fun k => xs.filter fun b => p.bucket b.contests == k
  have h : units.map Unit.ballots = units.map (fun u => choose (unitKey u)) :=
    List.map_congr_left (fun _ hu => in_output hu)
  have grouped : units.flatMap Unit.ballots = (keys p).flatMap choose := by
    rw [← output_keys code group ids p xs, List.flatMap_map]
    exact congrArg List.flatten h
  obtain ⟨unique, covers⟩ := plan_keys code group minimum xs
  exact grouped ▸ partition_perm (fun b => p.bucket b.contests) (keys p) xs unique covers

/-- Flattening the derived units preserves the full normalized ballots, including
    their original references and each ballot's own participating contest list. -/
theorem derive_ballots_perm {code : Digest} {group : Token} {ids : List Token} {minimum : Nat}
    {counted eligible : List (Ballot α)} {units : List (Unit α)}
    (ok : derive code group ids minimum counted = .ok units)
    (kept : participating ids counted = .ok eligible) : (units.flatMap Unit.ballots).Perm eligible := by
  obtain ⟨actual, seen, done⟩ := Checked.bind_ok.mp ok
  rw [kept] at seen
  cases seen
  cases done
  exact output_perm code group ids minimum _

/-- Across all final units, each participating source occurrence appears exactly once.
    Equal references retain their multiplicities even when short units combine. -/
theorem derive_refs_perm {code : Digest} {group : Token} {ids : List Token} {minimum : Nat}
    {counted : List (Ballot α)} {units : List (Unit α)}
    (ok : derive code group ids minimum counted = .ok units) :
    ((units.flatMap Unit.ballots).map Ballot.ref).Perm
      ((counted.filter fun b => !b.contests.isEmpty).map Ballot.ref) := by
  obtain ⟨eligible, kept, done⟩ := Checked.bind_ok.mp ok
  cases done
  rw [← participating_refs kept]
  exact (output_perm code group ids minimum eligible).map Ballot.ref

private theorem values_get {m : Std.TreeMap Nat Token} {id : Token} :
    id ∈ m.values ↔ ∃ k : Nat, m[k]? = some id := by
  have h : m.values = m.toList.map Prod.snd := by
    simp only [Std.TreeMap.values, Std.DTreeMap.values, Std.DTreeMap.Internal.Impl.values_eq_map_snd,
      Std.TreeMap.toList, Std.DTreeMap.Const.toList, Std.DTreeMap.Internal.Impl.Const.toList_eq_toListModel_map,
      List.map_map, Function.comp_def]
  rw [h, List.mem_map]
  constructor
  · rintro ⟨⟨k,v⟩, hv, rfl⟩
    exact ⟨k,Std.TreeMap.mem_toList_iff_getElem?_eq_some.mp hv⟩
  · rintro ⟨k,hk⟩
    exact ⟨(k,id),Std.TreeMap.mem_toList_iff_getElem?_eq_some.mpr hk,rfl⟩

private theorem insert_values {m : Std.TreeMap Nat Token} {k : Nat} {id target : Token}
    (fresh : m.contains k = false) :
    target ∈ (m.insert k id).values ↔ target = id ∨ target ∈ m.values := by
  rw [values_get,values_get]
  constructor
  · rintro ⟨j,hj⟩
    rw [Std.TreeMap.getElem?_insert] at hj
    split at hj
    · exact Or.inl (Option.some.inj hj).symm
    · exact Or.inr ⟨j,hj⟩
  · rintro (rfl | ⟨j,hj⟩)
    · exact ⟨k,by simp⟩
    · refine ⟨j,?_⟩
      rw [Std.TreeMap.getElem?_insert]
      split
      next same =>
        have e : k = j := Std.LawfulEqCmp.eq_of_compare same
        subst j
        rw [Std.TreeMap.getElem?_eq_none_of_contains_eq_false fresh] at hj
        contradiction
      · exact hj

private theorem canonical_mem {ranks : Positions} {ids actual : List Token}
    (ok : canonical ranks ids = .ok actual) (target : Token) : target ∈ actual ↔ target ∈ ids := by
  unfold canonical at ok
  obtain ⟨out, checked, done⟩ := Checked.bind_ok.mp ok
  cases done
  refine Checked.forIn_ok (inv := fun rest (m : Std.TreeMap Nat Token) =>
      (target ∈ m.values ∨ target ∈ rest) ↔ target ∈ ids)
    (post := fun m => target ∈ m.values ↔ target ∈ ids) ?_ ?_ _ _ _ ?_ checked
  · intro id rest m result inv step
    split at step
    next index _ =>
      obtain ⟨_,guard,done⟩ := Checked.bind_ok.mp step
      cases done
      have fresh : m.contains index = false := by simpa using Checked.require_ok.mp guard
      change (target ∈ (m.insert index id).values ∨ target ∈ rest) ↔ target ∈ ids
      rw [insert_values fresh]
      simpa only [List.mem_cons, or_assoc, or_left_comm, or_comm] using inv
    · cases step
  · intro m inv
    simpa using inv
  · change (target ∈ [] ∨ target ∈ ids) ↔ target ∈ ids
    simp

private theorem normalized_source {ranks : Positions} {xs ys : List (Ballot α)}
    (ok : xs.mapM (normalize ranks) = .ok ys) {b : Ballot α} (mem : b ∈ ys) :
    ∃ a ∈ xs, a.ref = b.ref ∧ ∀ t, t ∈ b.contests ↔ t ∈ a.contests := by
  induction xs generalizing ys with
  | nil => cases ok; cases mem
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨y,head,rest⟩ := Checked.bind_ok.mp ok
    obtain ⟨tail,later,done⟩ := Checked.bind_ok.mp rest
    cases done
    rcases List.mem_cons.mp mem with rfl | inTail
    · obtain ⟨cs,sorted,formed⟩ := Checked.bind_ok.mp head
      cases formed
      exact ⟨x, by simp, rfl, canonical_mem sorted⟩
    · obtain ⟨a,ha,ref,cs⟩ := ih later inTail
      exact ⟨a, List.mem_cons_of_mem _ ha, ref, cs⟩

/-- Reordering a participating ballot's contests preserves its original reference
and the membership of every contest in that ballot. -/
theorem participating_source {ids : List Token} {xs ys : List (Ballot α)}
    (ok : participating ids xs = .ok ys) {b : Ballot α} (mem : b ∈ ys) :
    ∃ a ∈ xs, a.ref = b.ref ∧ ∀ t, t ∈ b.contests ↔ t ∈ a.contests := by
  obtain ⟨_,_,checked⟩ := Checked.bind_ok.mp ok
  obtain ⟨a,ha,ref,cs⟩ := normalized_source checked mem
  exact ⟨a,(List.mem_filter.mp ha).1,ref,cs⟩

private theorem counted_source {cs : List Token} {xs : List (Ballot α)} {m : Counts}
    (seen : cs ∈ xs.foldl count m) : cs ∈ m ∨ ∃ b ∈ xs, b.contests = cs := by
  induction xs generalizing m with
  | nil => exact .inl seen
  | cons b bs ih =>
    rcases ih seen with here | ⟨v, hv, eq⟩
    · rcases Std.TreeMap.mem_insert.mp here with same | previous
      · exact .inr ⟨b, by simp, Std.LawfulEqCmp.eq_of_compare same⟩
      · exact .inl previous
    · exact .inr ⟨v, List.mem_cons_of_mem _ hv, eq⟩

/-- A merged unit carries the complete group layout. Each ordinary layout
    comes from a participating ballot and is shared by all ballots in its bin. -/
theorem derive_shape {code : Digest} {group : Token} {ids : List Token} {minimum : Nat}
    {counted eligible : List (Ballot α)} {units : List (Unit α)}
    (ok : derive code group ids minimum counted = .ok units) {u : Unit α}
    (hu : u ∈ units) (kept : participating ids counted = .ok eligible) :
    u.contests = ids ∨ ((∃ b ∈ eligible, b.contests = u.contests) ∧
      ∀ b ∈ u.ballots, b.contests = u.contests) := by
  obtain ⟨actual, seen, done⟩ := Checked.bind_ok.mp ok
  rw [kept] at seen
  cases seen
  cases done
  have assigned := in_output hu
  unfold output at hu
  rcases List.mem_append.mp hu with natural | merged
  · obtain ⟨⟨uid,cs⟩, scheduled, rfl⟩ := List.mem_map.mp natural
    right
    change (∃ b ∈ eligible, b.contests = cs) ∧ _
    constructor
    · obtain ⟨unit, source, pair⟩ := List.mem_map.mp scheduled
      have inShapes : cs ∈ (naturalUnits code group (eligible.foldl count {})).map NaturalUnit.contests :=
        List.mem_map.mpr ⟨unit, (List.mem_filter.mp source).1, congrArg Prod.snd pair⟩
      rw [natural_shapes] at inShapes
      exact (counted_source (Std.TreeMap.mem_keys.mp inShapes)).resolve_left Std.TreeMap.not_mem_emptyc
    · intro b hb
      rw [assigned] at hb
      have eq := eq_of_beq (List.mem_filter.mp hb).2
      change ((plan code group minimum eligible).bucket b.contests) = some cs at eq
      unfold Plan.bucket at eq
      split at eq
      · contradiction
      · exact Option.some.inj eq
  · split at merged
    · cases merged
    · obtain rfl := List.mem_singleton.mp merged
      exact .inl rfl

end SafeVote.Format2.MixUnits

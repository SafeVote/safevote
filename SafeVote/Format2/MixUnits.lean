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
private def mergePlan (units : List NaturalUnit) (minimum : Nat) :
    List NaturalUnit × List NaturalUnit :=
  match units with
  | _ :: _ :: _ =>
    let (short, full) := units.partition fun u => u.ballots < minimum
    if short.isEmpty then (full, [])
    else if (short.map (·.ballots)).sum < minimum then
      match full with
      | [] => ([], short)
      | first :: tail =>
        let donor := tail.foldl smaller first
        (full.filter (fun u => u.contests != donor.contests), donor :: short)
    else (full, short)
  | _ => (units, [])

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

/-- Group sizes come from the participating ballots. Every distinct nonempty
    contest list contributes one natural unit before the short-unit rule applies. -/
def plan (code : Digest) (group : Token) (minimum : Nat) (eligible : List (Ballot α)) : Plan :=
  let counts := eligible.foldl (init := ({} : Std.TreeMap (List Token) Nat)) fun counts b =>
    counts.insert b.contests (counts.getD b.contests 0 + 1)
  let natural := counts.toList.map fun (ids, size) =>
    NaturalUnit.mk ids size (digest code group ids false)
  let (unchanged, combined) := mergePlan natural minimum
  ⟨unchanged.map (fun u => (u.id, u.contests)), Std.TreeSet.ofList (combined.map (·.contests))⟩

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

end SafeVote.Format2.MixUnits

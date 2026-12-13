import SafeVote.Format2.ShuffleTranscript
import SafeVote.Format2.ShuffleMembership
import Init.Data.Range.Lemmas

/-! Native generator derivation. Only the independent hashes run concurrently;
the ordered collector applies every subgroup failure and duplicate check in
the same order as the serial verifier. -/
namespace SafeVote.Format2.ShuffleParallel
open Profile ShuffleTranscript

/-- Materialize the task list before joining. Each task returns all of its
per-index outcomes, so a later hash error cannot mask an earlier duplicate. -/
@[noinline] private def launch (f : α → β) (parts : List (List α)) : List (Task (List β)) :=
  parts.map fun xs => Task.spawn fun _ => xs.map f

/-- Maximum submitted task count, independent of election size or caller settings. -/
theorem taskCount_bound (f : α → β) (xs : List α) (workers : Nat) :
    (launch f (ShuffleMembership.partitions workers xs)).length ≤ ShuffleMembership.maxWorkers := by
  simpa [launch] using ShuffleMembership.partitions_bound workers xs

private def parallelMap (workers : Nat) (f : α → β) (xs : List α) : List β :=
  ((launch f (ShuffleMembership.partitions workers xs)).map (·.get)).flatten

private theorem parallelMap_exact (workers : Nat) (f : α → β) (xs : List α) :
    parallelMap workers f xs = xs.map f := by
  have chunks (parts : List (List α)) :
      ((launch f parts).map (·.get)).flatten = parts.flatten.map f := by
    induction parts with
    | nil => rfl
    | cons x xs ih =>
      change x.map f ++ ((launch f xs).map (·.get)).flatten = (x ++ xs.flatten).map f
      rw [ih,List.map_append]
  rw [parallelMap, chunks, ShuffleMembership.partitions_flatten]

private def collect (results : List (Check Nat)) : Check (List Bytes) := do
  let mut seen : Std.TreeSet Bytes := {}
  let mut out := #[]
  for result in results do
    let h ← result
    let b := point h
    let (duplicate, newer) := seen.containsThenInsert b
    require (h != g && !duplicate) "proof.shuffle"
    seen := newer
    out := out.push b
  return out.toList

/-- Zero and one request the serial verifier. Parallel work is bounded by
eight tasks and the actual number of generators, including index zero. -/
def generatorsWithin (workers limit : Nat) (c : Context) (n : Nat) : Check (List Bytes) :=
  if System.Platform.target.startsWith "wasm" || workers ≤ 1 || n == 0 then
    ShuffleTranscript.generatorsWithin limit c n
  else do
    require (n ≤ limit) "limits.exceeded"
    collect (parallelMap workers (generatorAt c) (List.range (n+1)))

/-- Equality as a full Check result, including the first refusal and the exact
generator bytes at each position, independently of how tasks were scheduled. -/
theorem generatorsWithin_exact (workers limit : Nat) (c : Context) (n : Nat) :
    generatorsWithin workers limit c n = ShuffleTranscript.generatorsWithin limit c n := by
  unfold generatorsWithin
  split
  · rfl
  · simp only [parallelMap_exact, ShuffleTranscript.generatorsWithin, collect,
      List.forIn_map, Std.Legacy.Range.forIn_eq_forIn_range', List.range_eq_range']
    congr 3 <;> simp [Std.Legacy.Range.size]

end SafeVote.Format2.ShuffleParallel

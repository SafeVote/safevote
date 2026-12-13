import SafeVote.Format2.ShuffleProof

/-! Public subgroup membership for the native large integer shuffle.
Each task checks a contiguous slice. The number of slices has a fixed cap. -/
namespace SafeVote.Format2.ShuffleMembership
open Profile

def pointOK (b : Bytes) : Bool := b.size == 512 && PublicProof.publicMember (num b)

def rowOK (r : List (Bytes × Bytes)) : Bool :=
  r.all fun (a,b) => pointOK a && pointOK b

def maxWorkers : Nat := 8

/-- At most one final slice after the requested splits. Taking both sides
of each split from the same list preserves every item in order. -/
private def slices (width : Nat) (splits : Nat) (xs : List α) : List (List α) :=
  match xs with
  | [] => []
  | x :: rest =>
    match splits with
    | 0 => [x :: rest]
    | more + 1 =>
      let (first, later) := (x :: rest).splitAt width
      first :: slices width more later

private theorem slices_flatten (width splits : Nat) (xs : List α) :
    (slices width splits xs).flatten = xs := by
  induction splits generalizing xs with
  | zero => cases xs <;> simp [slices]
  | succ n ih => cases xs <;> simp [slices, ih]

private theorem slices_limit (width splits : Nat) (xs : List α) :
    (slices width splits xs).length ≤ splits + 1 := by
  induction splits generalizing xs with
  | zero => cases xs <;> simp [slices]
  | succ n ih =>
    cases xs with
    | nil => simp [slices]
    | cons x xs =>
      simp only [slices, List.splitAt_eq, List.length_cons]
      exact Nat.succ_le_succ (ih _)

/-- Contiguous slices shared by the ordered generator and membership checks.
A caller requesting zero workers uses a single slice for nonempty input. -/
def partitions (workers : Nat) (xs : List α) :=
  let n := max 1 (min workers maxWorkers)
  slices ((xs.length + n - 1) / n) (n - 1) xs

theorem partitions_flatten (workers : Nat) (xs : List α) :
    (partitions workers xs).flatten = xs := slices_flatten ..

theorem partitions_bound (workers : Nat) (xs : List α) :
    (partitions workers xs).length ≤ maxWorkers := by
  unfold partitions
  apply Nat.le_trans (slices_limit _ _ _)
  dsimp [maxWorkers]
  omega

private def spawnChecks (p : α → Bool) (parts : List (List α)) :=
  parts.map fun part => Task.spawn fun _ => part.all p

/-- The exact list of tasks launched by the native branch, for any requested worker count. -/
theorem taskCount_bound (p : α → Bool) (xs : List α) (workers : Nat) :
    (spawnChecks p (partitions workers xs)).length ≤ maxWorkers := by
  simpa [spawnChecks] using partitions_bound workers xs

-- Check the task result first, even when an earlier slice already failed.
private def joinChecks (tasks : List (Task Bool)) (initial : Bool) :=
  tasks.foldl (fun acc t => t.get && acc) initial

private theorem join_spawn (p : α → Bool) (parts : List (List α)) (initial : Bool) :
    joinChecks (spawnChecks p parts) initial = (parts.flatten.all p && initial) := by
  induction parts generalizing initial with
  | nil => simp [joinChecks, spawnChecks]
  | cons a as ih =>
    change joinChecks (spawnChecks p as) ((Task.spawn (fun _ => a.all p)).get && initial) = _
    rw [ih]
    simp [Task.spawn, Bool.and_left_comm, Bool.and_assoc]

private def checkAll (p : α → Bool) (xs : List α) (workers : Nat) : Bool :=
  if System.Platform.target.startsWith "wasm" || workers ≤ 1 || (xs.drop 15).isEmpty then
    xs.all p
  else
    let jobs := spawnChecks p (partitions workers xs)
    joinChecks jobs true

private theorem checkAll_exact (p : α → Bool) (xs : List α) (workers : Nat) :
    checkAll p xs workers = xs.all p := by
  unfold checkAll
  split
  · rfl
  · simp only [join_spawn, Bool.and_true, partitions_flatten]

def matrix (rows : List (List (Bytes × Bytes))) (workers : Nat := maxWorkers) :=
  checkAll rowOK rows workers

theorem matrix_exact (rows : List (List (Bytes × Bytes))) (workers : Nat := maxWorkers) :
    matrix rows workers = rows.all rowOK := checkAll_exact ..

def vector (points : List Bytes) (workers : Nat := maxWorkers) :=
  checkAll pointOK points workers

theorem vector_exact (points : List Bytes) (workers : Nat := maxWorkers) :
    vector points workers = points.all pointOK := checkAll_exact ..

def checked (workers n w : Nat) (positive : 0 < n ∧ 0 < w) (b : ShuffleProof.Body) :
    Check {b : ShuffleProof.Body // ShuffleProof.Valid n w b} := do
  if counts : b.permutation.length = n ∧ b.chain.length = n ∧ b.columns.length = w ∧
      b.links.length = n ∧ b.permuted.length = n then
    let scalars := [[b.challenge,b.sum,b.product,b.weighted], b.columns, b.links, b.permuted]
    if sc : scalars.all (fun xs => xs.all (fun x => x.size == 32 && num x < q)) then
      if pts : [b.permutation,b.chain].all (fun xs => vector xs workers) then
        return ⟨b, ⟨positive, counts, by
          intro xs mem x hx
          have test : vector xs workers = true := List.all_eq_true.mp pts xs mem
          rw [vector_exact xs workers] at test
          simpa [pointOK, PublicProof.publicMember] using List.all_eq_true.mp test x hx,
          by
            intro xs mem x hx
            simpa using List.all_eq_true.mp (List.all_eq_true.mp sc xs mem) x hx⟩⟩
  throw "proof.shuffle"

theorem checked_val {workers n w pos input output} (ok : checked workers n w pos input = .ok output) :
    output.val = input := by
  unfold checked at ok
  dsimp only at ok
  split at ok
  · split at ok
    · split at ok
      · cases ok; rfl
      · cases ok
    · cases ok
  · cases ok

end SafeVote.Format2.ShuffleMembership

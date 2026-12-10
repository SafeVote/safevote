import SafeVote.Cbor

/-! # Positional changes between decoded definitions

Compare the two canonical value trees without hashing or re-encoding.
Definitions are decoded under the format reader's depth and node limits.
Array positions are significant, so inserting at the front can change
every subsequent slot. No attempt is made to align rows by identifier. -/

namespace SafeVote.Format2.DefinitionDiff
open Cbor

private abbrev Paths := List (List Nat)

/-- An added or removed slot is one change, regardless of its subtree. -/
private def extras (path : List Nat) : List Value → Nat → Paths → Paths
  | [], _, acc => acc
  | _ :: rest, i, acc => extras path rest (i + 1) ((i :: path).reverse :: acc)

mutual
  private def visit (before after : Value) (path : List Nat) (acc : Paths) : Paths :=
    match before, after with
    | .array xs, .array ys => slots xs ys path 0 acc
    | .uint a, .uint b => if a = b then acc else path.reverse :: acc
    | .bytes a, .bytes b => if a = b then acc else path.reverse :: acc
    | .text a, .text b => if a = b then acc else path.reverse :: acc
    | _, _ => path.reverse :: acc
  termination_by structural before

  private def slots (xs ys : List Value) (path : List Nat) (i : Nat) (acc : Paths) : Paths :=
    match xs, ys with
    | [], more => extras path more i acc
    | more, [] => extras path more i acc
    | a :: left, b :: right =>
      slots left right path (i + 1) (visit a b (i :: path) acc)
  termination_by structural xs
end

/-- Root-first, zero-based paths in order. A root replacement is `[[]]`.
    Siblings are scanned once, in tail position. The only path copies are
    the paths that actually occur in the output. -/
def changed (before after : Value) : List (List Nat) :=
  (visit before after [] []).reverse

private theorem extras_empty (path : List Nat) (xs : List Value) (i : Nat) (acc : Paths) :
    extras path xs i acc = [] ↔ xs = [] ∧ acc = [] := by
  induction xs generalizing i acc with
  | nil => simp [extras]
  | cons _ _ ih => simp [extras, ih]

mutual
  private theorem visit_empty (before after : Value) (path : List Nat) (acc : Paths) :
      visit before after path acc = [] ↔ before = after ∧ acc = [] := by
    cases before <;> cases after <;> simp [visit, slots_empty]
    all_goals split <;> simp_all
  termination_by structural before

  private theorem slots_empty (xs ys : List Value) (path : List Nat) (i : Nat) (acc : Paths) :
      slots xs ys path i acc = [] ↔ xs = ys ∧ acc = [] := by
    cases xs with
    | nil => rw [slots, extras_empty, eq_comm (a := ys)]
    | cons a left =>
      cases ys with
      | nil => simp [slots, extras_empty]
      | cons b right =>
        rw [slots, slots_empty, visit_empty, List.cons.injEq]
        exact and_left_comm.trans and_assoc.symm
  termination_by structural xs
end

/-- Empty output characterizes equality for all values, including values
    that would be rejected by the definition reader. -/
theorem changed_eq_nil_iff (before after : Value) :
    changed before after = [] ↔ before = after := by
  simp [changed, visit_empty]

mutual
  private theorem visit_swap (before after : Value) (path : List Nat) (acc : Paths) :
      visit before after path acc = visit after before path acc := by
    cases before <;> cases after <;> simp only [visit]
    all_goals first | exact slots_swap _ _ _ _ _ | simp only [eq_comm]
  termination_by structural before

  private theorem slots_swap (xs ys : List Value) (path : List Nat) (i : Nat) (acc : Paths) :
      slots xs ys path i acc = slots ys xs path i acc := by
    cases xs with
    | nil => cases ys <;> rfl
    | cons a left =>
      cases ys with
      | nil => rfl
      | cons b right =>
        rw [slots, slots, slots_swap left right, visit_swap a b]
  termination_by structural xs
end

/-- Direction changes which value is new, never the paths to inspect. -/
theorem changed_symm (before after : Value) : changed before after = changed after before := by
  unfold changed
  rw [visit_swap before after]

end SafeVote.Format2.DefinitionDiff

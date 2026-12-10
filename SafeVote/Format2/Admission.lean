import SafeVote.Format2.RollHistory

/-! # Public-handle revision and replacement rules (§8.3–4)

Events are the ordered projection for one handle. A credential change never
resets the revision. Rejection and cure decisions affect counting later and
cannot free a slot at intake. -/

namespace SafeVote.Format2.Admission
open Profile

inductive Policy where
  | lastCounts
  | reissue
  | single
  deriving DecidableEq

inductive Event where
  | ballot (revision : UInt64)
  | replace (effect : Roll.Effect)

structure State where
  ballots : Nat
  occupied : Bool
  deriving DecidableEq

def initial : State := ⟨0, false⟩

def allowed (p : Policy) (s : State) : Bool :=
  match p with
  | .lastCounts => true
  | .reissue => !s.occupied
  | .single => s.ballots == 0

def step (p : Policy) (s : State) : Event → Check State
  | .ballot rev =>
    if rev.toNat ≠ s.ballots + 1 then .error "ballot.revision"
    else if allowed p s then .ok ⟨rev.toNat, true⟩
    else .error "ballot.replacement"
  | .replace .keepEarlier => .ok s
  | .replace .voidEarlier =>
    if p = .single then .error "amend.effect" else .ok ⟨s.ballots, false⟩

def run (p : Policy) (s : State) : List Event → Check State
  | [] => .ok s
  | e :: es => match step p s e with
    | .error code => .error code
    | .ok t => run p t es

def revisions : List Event → List Nat
  | [] => []
  | .ballot n :: es => n.toNat :: revisions es
  | .replace _ :: es => revisions es

/-- Every accepted trace has exactly the gap-free sequence of revisions,
    including ballots voided by later key replacements. -/
theorem sequence {p : Policy} {s t : State} {es : List Event} (h : run p s es = .ok t) :
    revisions es = List.range' (s.ballots + 1) (revisions es).length ∧
    t.ballots = s.ballots + (revisions es).length := by
  induction es generalizing s with
  | nil =>
    simp only [run, Except.ok.injEq] at h
    subst t
    simp [revisions]
  | cons e es ih =>
    rw [run] at h
    split at h
    · cases h
    rename_i next ok
    obtain ⟨seq, count⟩ := ih h
    cases e with
    | ballot n =>
      simp only [step] at ok
      split at ok
      · cases ok
      rename_i eq
      split at ok
      · cases ok
        have rev := Decidable.not_not.mp eq
        simp only [revisions, List.length_cons, List.range'_succ]
        simp only [rev] at seq count
        exact ⟨by rw [rev, ← seq], by omega⟩
      · cases ok
    | replace effect =>
      have same : next.ballots = s.ballots := by
        cases effect <;> simp only [step] at ok
        · cases ok; rfl
        · split at ok <;> cases ok; rfl
      rw [same] at seq count
      exact ⟨seq, count⟩

theorem reissue_requires_void {n : UInt64} {s : State} (busy : s.occupied = true)
    (rev : n.toNat = s.ballots + 1) :
    step .reissue s (.ballot n) = .error "ballot.replacement" ∧
    run .reissue s [.replace .keepEarlier, .ballot n] = .error "ballot.replacement" ∧
    run .reissue s [.replace .voidEarlier, .ballot n] = .ok ⟨n.toNat, true⟩ := by
  simp [run, step, allowed, busy, rev]

end SafeVote.Format2.Admission

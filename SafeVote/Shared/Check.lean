import SafeVote.Profile.Interpolation

/-! A research checker for guardian-shared binary contests. These are typed
    statements after authentication. The counted IDs and shape come from the
    witnessed close. The publisher supplies coefficients, never the roster.
    No signing, transport, serialization or secret handling is defined here. -/

namespace SafeVote.Shared
open SafeVote.Profile.Interpolation

structure Contest where
  ballots : List Nat
  marks : List Nat
  slack : List Nat
  limit : Nat
  k : Nat
  guardians : List Nat

def Contest.columns (p : Contest) := p.marks ++ p.slack

/-- A constant and the coefficients of successively higher powers. -/
structure Poly (q : Nat) where
  c : Fin q
  tail : List (Fin q)

variable {q : Nat} [NeZero q]

def Poly.eval (a : Poly q) (i : Nat) : Fin q :=
  value (a.c :: a.tail) (Fin.ofNat q i)

/-- The four fields of an authenticated guardian response, indexed by
    counted ballot b and column j, or by j alone for the aggregate. -/
structure Reply (q : Nat) where
  masked : Nat → Nat → Fin q
  bit : Nat → Nat → Fin q
  budget : Nat → Fin q
  sum : Nat → Fin q

structure Publication (q : Nat) where
  reply : Nat → Reply q
  masked : Nat → Nat → Poly q
  bit : Nat → Nat → Poly q
  budget : Nat → Poly q
  sum : Nat → Poly q

def Shape (q : Nat) (p : Contest) : Prop :=
  2 ≤ p.k ∧ 2*p.k-1 ≤ p.guardians.length ∧ p.guardians.Nodup ∧
  (∀ i ∈ p.guardians, 0 < i ∧ i < q) ∧ p.ballots.Nodup ∧ p.columns.Nodup ∧
  p.marks ≠ [] ∧ p.slack.length = p.limit ∧ p.limit < q ∧
  p.columns.length < q ∧ p.ballots.length < q

def Matches (p : Contest) (a : Poly q) (degreeBound : Nat) (observed : Nat → Fin q) : Prop :=
  a.tail.length < degreeBound ∧ ∀ i ∈ p.guardians, a.eval i = observed i

/-- Check every coordinate separately. A cancellation between two invalid
    marks cannot satisfy two separate zero-constant tests. -/
def Accepted (p : Contest) (r : Publication q) : Prop :=
  Shape q p ∧
  (∀ b ∈ p.ballots,
    (∀ j ∈ p.columns,
      Matches p (r.masked b j) p.k (fun i => (r.reply i).masked b j) ∧
      (r.bit b j).c = 0 ∧
      Matches p (r.bit b j) (2*p.k-1) (fun i => (r.reply i).bit b j)) ∧
    (r.budget b).c = Fin.ofNat q p.limit ∧
    Matches p (r.budget b) p.k (fun i => (r.reply i).budget b)) ∧
  ∀ j ∈ p.marks, Matches p (r.sum j) p.k (fun i => (r.reply i).sum j)

instance (p : Contest) (r : Publication q) : Decidable (Accepted p r) := by
  unfold Accepted Shape Matches
  infer_instance

def check (p : Contest) (r : Publication q) : Bool := decide (Accepted p r)

end SafeVote.Shared

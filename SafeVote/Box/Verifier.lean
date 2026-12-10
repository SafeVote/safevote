import SafeVote.Box.Comb

/-! A selection verifier lives for one checked ballot. Its type fixes the
    public election key. No state survives a new call to checkContests. -/
namespace SafeVote.Box.PublicProof
open SafeVote.Profile

structure Verifier (key : Nat) where
  verify : Bytes → Ballot → Bool
  agrees : ∀ pin b, verify pin b = bitOK pin key b

def verifier (key : Nat) : Verifier key :=
  ⟨fun pin b => bitOK pin key b, fun _ _ => rfl⟩

/-- Construct the table outside the per-selection closure. -/
@[noinline] def portable (key : Nat) : Verifier key :=
  let table := Comb.keyTable key
  ⟨fun pin b => Comb.checkWith pin key table b, fun pin b => Comb.checkWith_eq pin key table b⟩

theorem portable_eq (key : Nat) : portable key = verifier key := by
  cases e : portable key with
  | mk f agrees =>
    have h : f = fun pin b => bitOK pin key b := funext fun pin => funext (agrees pin)
    subst f
    rfl

def selectedVerifier := if System.Platform.target == "wasm32-wasip1" then portable else verifier

@[csimp] theorem verifier_eq_selected : verifier = selectedVerifier := by
  unfold selectedVerifier
  split
  · exact (funext portable_eq).symm
  · rfl

end SafeVote.Box.PublicProof

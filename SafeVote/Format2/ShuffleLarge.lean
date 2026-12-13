import SafeVote.Format2.ShuffleHash
import SafeVote.Format2.ShuffleParallel

/-! Integer shuffle equations for the separate, chunk-committed proof reader.
The caller authenticates the stage context, input and output attachments.
The ordinary row verifier retains its own signed wire format and limits. -/
namespace SafeVote.Format2.ShuffleLarge
open Profile ShuffleTranscript

open ShuffleMembership (pointOK)
private def checkBody (n w : Nat) (b : ShuffleProof.Body) :
    Check (PLift (ShuffleProof.Valid n w b)) := do
  if pos : 0 < n ∧ 0 < w then
    match h : ShuffleMembership.checked 8 n w pos b with
    | .ok result => return ⟨ShuffleMembership.checked_val h ▸ result.property⟩
    | .error reason => throw reason
  throw "proof.shuffle"

private def dimensions (prior next : Rows) : Check (Nat × Nat) := do
  let first :: _ := prior | throw "proof.shuffle"
  let n := prior.length
  let w := first.length
  require (n ≤ 50000 && w ≤ 256 && n*w ≤ 250000) "limits.exceeded"
  require (w > 0 && next.length == n && prior.all (fun r => r.length == w) &&
    next.all (fun r => r.length == w)) "proof.shuffle"
  return (n,w)

/-- Setup can be measured or reused for another check of the very same
statement context. Only the exact, recomputed sequence inhabits this type. -/
abbrev Bases (c : Context) (n : Nat) :=
  {gs : List Bytes // generatorsWithin 50000 c n = .ok gs}

def derive (workers : Nat) (c : Context) (n : Nat) : Check (Bases c n) :=
  match h : ShuffleParallel.generatorsWithin workers 50000 c n with
  | .error reason => .error reason
  | .ok gs => .ok ⟨gs, by rw [ShuffleParallel.generatorsWithin_exact] at h; exact h⟩

/-- An external generator list is only a claim. A successful comparison
leaves the recomputed list as the sole input to challenge reconstruction. -/
def compareBases {c n} (derived : Bases c n) (claimed : List Bytes) : Check Unit :=
  require (derived.val == claimed) "proof.shuffle"

theorem compareBases_ok {c n} (derived : Bases c n) {claimed : List Bytes}
    (ok : compareBases derived claimed = .ok ()) :
    generatorsWithin 50000 c n = .ok claimed := by
  have h := beq_iff_eq.mp (Checked.require_ok.mp ok)
  exact h ▸ derived.property

private def resolve (workers : Nat) (c : Context) (n : Nat) :
    Option (Bases c n) → Check (Bases c n)
  | some checked => .ok checked
  | none => derive workers c n

private def equations (c : Context) (prior next : Rows) (b : ShuffleProof.Body) (n : Nat)
    (workers : Nat) (prepared : Option (Bases c n)) : Check Unit := do
  require (c.mixer > 0 && pointOK c.key && num c.key != 1) "proof.shuffle"
  require (ShuffleMembership.matrix prior workers && ShuffleMembership.matrix next workers) "proof.shuffle"
  let ⟨gs,_⟩ ← resolve workers c n prepared
  let batch := ShuffleHash.batchFor c gs prior next b
  let t ← ShuffleCommitments.reconstruct prior next c.key gs b batch
  require (num b.challenge == ShuffleHash.challengeFor c gs prior next b t) "proof.shuffle"

/-- A reader that checked point membership, canonical widths, response
bounds and all five vector counts can pass its evidence directly. -/
def verifyChecked (c : Context) (prior next : Rows) (body : ShuffleProof.Body) (n w : Nat)
    (_valid : ShuffleProof.Valid n w body) (workers : Nat := 8)
    (prepared : Option (Bases c n) := none) : Check Unit := do
  let dims ← dimensions prior next
  require (dims == (n,w)) "proof.shuffle"
  equations c prior next body n workers prepared

/-- Verify an unpacked body without assuming the checks of any file reader. -/
def verify (c : Context) (prior next : Rows) (body : ShuffleProof.Body) : Check Unit := do
  let (n,w) ← dimensions prior next
  let _ ← checkBody n w body
  equations c prior next body n 8 none

/-- Every accepted buffered or file-checked proof satisfies the original
Fiat–Shamir equation over precisely these context bytes and both ordered matrices. -/
def Accepted (c : Context) (prior next : Rows) (b : ShuffleProof.Body) (n w : Nat) : Prop :=
  ShuffleProof.Valid n w b ∧ dimensions prior next = .ok (n,w) ∧
  ∃ gs t, generatorsWithin 50000 c n = .ok gs ∧
    ShuffleCommitments.reconstruct prior next c.key gs b (ShuffleTranscript.batchFor
      (statement c gs prior next) b) = .ok t ∧
    num b.challenge = ShuffleTranscript.challengeFor (statement c gs prior next) b t

private theorem equations_ok {c prior next b n workers prepared} (ok : equations c prior next b n workers prepared = .ok ()) :
    ∃ gs t, generatorsWithin 50000 c n = .ok gs ∧
      ShuffleCommitments.reconstruct prior next c.key gs b
        (ShuffleTranscript.batchFor (statement c gs prior next) b) = .ok t ∧
      num b.challenge = ShuffleTranscript.challengeFor (statement c gs prior next) b t := by
  unfold equations at ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨gs,derived⟩,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨t,reconstructed,ok⟩ := Checked.bind_ok.mp ok
  rw [ShuffleHash.batchFor_exact] at reconstructed
  have same := Checked.require_ok.mp ok
  rw [ShuffleHash.challengeFor_exact, beq_iff_eq] at same
  exact ⟨gs,t,derived,reconstructed,same⟩

theorem verify_exact {c prior next b} (ok : verify c prior next b = .ok ()) :
    ∃ n w, Accepted c prior next b n w := by
  unfold verify at ok
  obtain ⟨⟨n,w⟩,dims,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨valid,_,ok⟩ := Checked.bind_ok.mp ok
  exact ⟨n,w,valid.down,dims,equations_ok ok⟩

theorem verifyChecked_exact {c prior next b n w workers prepared} (valid : ShuffleProof.Valid n w b)
    (ok : verifyChecked c prior next b n w valid workers prepared = .ok ()) : Accepted c prior next b n w := by
  unfold verifyChecked at ok
  obtain ⟨dims,sized,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,eq,ok⟩ := Checked.bind_ok.mp ok
  have same := Checked.require_ok.mp eq
  rw [beq_iff_eq] at same
  exact ⟨valid,same ▸ sized,equations_ok ok⟩

end SafeVote.Format2.ShuffleLarge

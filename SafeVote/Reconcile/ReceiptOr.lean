import SafeVote.Reconcile.ReceiptMask

/-! Witness indistinguishability for a two-branch OR proof with two scalar
responses per branch. Both provers hash the commitments in public branch order.
When the scalar set is finite and all five coins are sampled uniformly and
independently, the bijection preserves the probability of every transcript. -/
namespace SafeVote.Reconcile.ReceiptPrivacy.Or

/-- A witness provides the response to a challenge and its inverse on the
entire scalar-pair space. Each equation in a branch uses the same challenge. -/
structure Witness {S M : Type} (reconstruct : S → (S × S) → M) where
  first : S × S → M
  respond : S → (S × S) → S × S
  restore : S → (S × S) → S × S
  restore_respond : ∀ c w, restore c (respond c w) = w
  respond_restore : ∀ c z, respond c (restore c z) = z
  correct : ∀ c w, reconstruct c (respond c w) = first w

structure Coins (S : Type) where
  blinders : S × S
  challenge : S
  simulated : S × S

abbrev Transcript (S : Type) := (S × (S × S)) × (S × (S × S))

variable {S M : Type} {pubL pubR : S → (S × S) → M}

def proveLeft (remaining : S → S → S) (hash : M → M → S)
    (left : Witness pubL) (pubR : S → (S × S) → M) (coins : Coins S) : Transcript S :=
  let h := hash (left.first coins.blinders) (pubR coins.challenge coins.simulated)
  let c := remaining h coins.challenge
  ((c, left.respond c coins.blinders), (coins.challenge, coins.simulated))

def proveRight (remaining : S → S → S) (hash : M → M → S)
    (pubL : S → (S × S) → M) (right : Witness pubR) (coins : Coins S) : Transcript S :=
  let h := hash (pubL coins.challenge coins.simulated) (right.first coins.blinders)
  let c := remaining h coins.challenge
  ((coins.challenge, coins.simulated), (c, right.respond c coins.blinders))

/-- Public verification recomputes both commitments from the published
challenges and responses. The hash also binds any external context in its closure. -/
def Accepted (remaining : S → S → S) (hash : M → M → S) (pubL pubR : S → (S × S) → M)
    (p : Transcript S) : Prop :=
  remaining (hash (pubL p.1.1 p.1.2) (pubR p.2.1 p.2.2)) p.2.1 = p.1.1

theorem proveLeft_verified (remaining : S → S → S) (hash : M → M → S)
    (left : Witness pubL) (pubR : S → (S × S) → M) (coins : Coins S) :
    Accepted remaining hash pubL pubR (proveLeft remaining hash left pubR coins) := by
  simp only [Accepted, proveLeft, left.correct]

theorem proveRight_verified (remaining : S → S → S) (hash : M → M → S)
    (pubL : S → (S × S) → M) (right : Witness pubR)
    (complement : ∀ h c, remaining h (remaining h c) = c) (coins : Coins S) :
    Accepted remaining hash pubL pubR (proveRight remaining hash pubL right coins) := by
  simp only [Accepted, proveRight, right.correct, complement]

private theorem first_restore {reconstruct : S → (S × S) → M} (w : Witness reconstruct)
    (c : S) (z : S × S) : w.first (w.restore c z) = reconstruct c z := by
  rw [← w.correct c, w.respond_restore]

variable (remaining : S → S → S) (hash : M → M → S) (left : Witness pubL) (right : Witness pubR)

/-- Use the real branch's published responses as the other prover's simulated
response, and recover the other branch's blinders from its simulated response. -/
def forward (coins : Coins S) : Coins S :=
  let p := proveLeft remaining hash left pubR coins
  ⟨right.restore p.2.1 p.2.2, p.1.1, p.1.2⟩

def backward (coins : Coins S) : Coins S :=
  let p := proveRight remaining hash pubL right coins
  ⟨left.restore p.1.1 p.1.2, p.2.1, p.2.2⟩

variable (complement : ∀ h c, remaining h (remaining h c) = c)
include complement

theorem transcript_forward (coins : Coins S) :
    proveRight remaining hash pubL right (forward remaining hash left right coins) =
      proveLeft remaining hash left pubR coins := by
  simp only [proveRight, forward, proveLeft, first_restore, left.correct, complement,
    right.respond_restore]

theorem transcript_backward (coins : Coins S) :
    proveLeft remaining hash left pubR (backward remaining hash left right coins) =
      proveRight remaining hash pubL right coins := by
  simp only [proveLeft, backward, proveRight, first_restore, right.correct, complement,
    left.respond_restore]

theorem backward_forward (coins : Coins S) :
    backward remaining hash left right (forward remaining hash left right coins) = coins := by
  unfold backward
  rw [transcript_forward remaining hash left right complement]
  simp only [proveLeft, left.restore_respond]

theorem forward_backward (coins : Coins S) :
    forward remaining hash left right (backward remaining hash left right coins) = coins := by
  unfold forward
  rw [transcript_backward remaining hash left right complement]
  simp only [proveRight, right.restore_respond]

/-- A bijection on the entire prover coin space, including zero. -/
def coinCorrespondence (complement : ∀ h c, remaining h (remaining h c) = c) : Coupling (Coins S) where
  forward := forward remaining hash left right
  backward := backward remaining hash left right
  left := backward_forward remaining hash left right complement
  right := forward_backward remaining hash left right complement

theorem same_transcript (coins : Coins S) :
    proveRight remaining hash pubL right
        ((coinCorrespondence remaining hash left right complement).forward coins) =
      proveLeft remaining hash left pubR coins :=
  transcript_forward remaining hash left right complement coins

end SafeVote.Reconcile.ReceiptPrivacy.Or

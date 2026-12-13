import SafeVote.Profile.Group
import SafeVote.Reconcile.ReceiptOr

/-! Concrete two-branch Schnorr proof for the bounded receipt experiment.
Each branch has two ordinary discrete logarithms to the integer-suite generator.
The two coordinates share a challenge and have independent responses. -/
namespace SafeVote.Reconcile.ReceiptPrivacy.Schnorr
open Profile

abbrev Scalar := Fin q
abbrev Pair := Nat × Nat
abbrev Secrets := Scalar × Scalar
abbrev Coins := Or.Coins Scalar
abbrev Proof := Or.Transcript Scalar

local instance : NeZero q := ⟨Nat.ne_of_gt q_pos⟩

def publicValues (x : Secrets) : Pair := (power g x.1.val, power g x.2.val)

def reconstruct (s : Pair) (c : Scalar) (z : Secrets) : Pair :=
  (mul (power g z.1.val) (power s.1 c.val), mul (power g z.2.val) (power s.2 c.val))

def respond (x : Secrets) (c : Scalar) (w : Secrets) : Secrets :=
  (w.1 - x.1*c, w.2 - x.2*c)

def restore (x : Secrets) (c : Scalar) (z : Secrets) : Secrets :=
  (z.1 + x.1*c, z.2 + x.2*c)

theorem restore_respond (x : Secrets) (c : Scalar) (w : Secrets) :
    restore x c (respond x c w) = w := by
  apply Prod.ext <;> simp only [restore, respond] <;> grind

theorem respond_restore (x : Secrets) (c : Scalar) (z : Secrets) :
    respond x c (restore x c z) = z := by
  apply Prod.ext <;> simp only [restore, respond] <;> grind

private theorem coordinate (w x c : Scalar) :
    mul (power g (w - x*c).val) (power (power g x.val) c.val) = power g w.val := by
  rw [power_power, power_add]
  apply power_congr g_order
  have same : w - x*c + x*c = w := by grind
  have e := congrArg Fin.val same
  simpa only [Fin.val_add, Fin.val_mul, Nat.add_mod_mod, Nat.mod_eq_of_lt w.isLt] using e

theorem reconstruct_respond (x : Secrets) (c : Scalar) (w : Secrets) :
    reconstruct (publicValues x) c (respond x c w) = publicValues w := by
  exact Prod.ext (coordinate w.1 x.1 c) (coordinate w.2 x.2 c)

private def encode (p : Pair) : Bytes := point p.1 ++ point p.2

/-- In branch order, hash the two statements followed by their commitments.
The caller checks the length before invoking the 32-bit context framing. -/
def challenge (ctx : Bytes) (left right l r : Pair) : Scalar :=
  let data := join ["SafeVote/PRIV-01/v1/or".toUTF8, word ctx.size, ctx,
    encode left, encode right, encode l, encode r]
  ⟨num (sha data) % q, Nat.mod_lt _ q_pos⟩

def remaining (total simulated : Scalar) : Scalar := total - simulated

theorem remaining_involutive (h c : Scalar) : remaining h (remaining h c) = c := by
  unfold remaining
  grind

private def allowed (ctx : Bytes) (left right : Pair) : Bool :=
  ctx.size < 2^32 && member left.1 && member left.2 && member right.1 && member right.2

def witness (x : Secrets) : Or.Witness (reconstruct (publicValues x)) where
  first := publicValues
  respond := respond x
  restore := restore x
  restore_respond := restore_respond x
  respond_restore := respond_restore x
  correct := reconstruct_respond x

def proveLeft (ctx : Bytes) (left right : Pair) (x : Secrets) (coins : Coins) : Check Proof :=
  if !allowed ctx left right then .error "receipt.statement"
  else if left != publicValues x then .error "receipt.witness"
  else .ok <| Or.proveLeft remaining (challenge ctx left right) (witness x) (reconstruct right) coins

def proveRight (ctx : Bytes) (left right : Pair) (x : Secrets) (coins : Coins) : Check Proof :=
  if !allowed ctx left right then .error "receipt.statement"
  else if right != publicValues x then .error "receipt.witness"
  else .ok <| Or.proveRight remaining (challenge ctx left right) (reconstruct left) (witness x) coins

def verify (ctx : Bytes) (left right : Pair) (proof : Proof) : Bool :=
  allowed ctx left right &&
    (remaining (challenge ctx left right
      (reconstruct left proof.1.1 proof.1.2) (reconstruct right proof.2.1 proof.2.2)) proof.2.1 == proof.1.1)

theorem proveLeft_ok {ctx left right x coins proof}
    (ok : proveLeft ctx left right x coins = .ok proof) : verify ctx left right proof = true := by
  by_cases allowedInputs : allowed ctx left right = true
  · by_cases known : left = publicValues x
    · subst left
      simp [proveLeft, allowedInputs] at ok
      subst proof
      simp only [verify, allowedInputs, Bool.true_and, beq_iff_eq]
      exact Or.proveLeft_verified remaining _ (witness x) _ coins
    · simp [proveLeft, allowedInputs, known] at ok
  · simp [proveLeft, allowedInputs] at ok

theorem proveRight_ok {ctx left right x coins proof}
    (ok : proveRight ctx left right x coins = .ok proof) : verify ctx left right proof = true := by
  by_cases allowedInputs : allowed ctx left right = true
  · by_cases known : right = publicValues x
    · subst right
      simp [proveRight, allowedInputs] at ok
      subst proof
      simp only [verify, allowedInputs, Bool.true_and, beq_iff_eq]
      exact Or.proveRight_verified remaining _ _ (witness x) remaining_involutive coins
    · simp [proveRight, allowedInputs, known] at ok
  · simp [proveRight, allowedInputs] at ok

/-- A permutation of all five-scalar coin tuples for two opened statements. -/
def coinChange (ctx : Bytes) (x y : Secrets) : Coupling Coins :=
  Or.coinCorrespondence remaining (challenge ctx (publicValues x) (publicValues y))
    (witness x) (witness y) remaining_involutive

/-- With corresponding coins the checked concrete prover using either witness
returns exactly the same transcript, for every coin value including zero. -/
theorem witness_indistinguishable (ctx : Bytes) (x y : Secrets) (k : Coins) :
    proveRight ctx (publicValues x) (publicValues y) y ((coinChange ctx x y).forward k) =
      proveLeft ctx (publicValues x) (publicValues y) x k := by
  simp only [proveRight, proveLeft, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  rw [show Or.proveRight remaining _ _ _ ((coinChange ctx x y).forward k) = _ from
    Or.same_transcript remaining (challenge ctx (publicValues x) (publicValues y))
      (witness x) (witness y) remaining_involutive k]

end SafeVote.Reconcile.ReceiptPrivacy.Schnorr

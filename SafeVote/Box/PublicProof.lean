import SafeVote.Box.Joint

/-! # Select the public response check without changing the proof statement -/

namespace SafeVote.Box.PublicProof
open SafeVote.Profile

/-- The portable browser runtime uses binary modular exponentiation. Keep
    the native library's own power implementation on other targets. -/
def selected := if System.Platform.target == "wasm32-wasip1" then joint else product

@[csimp] theorem product_eq_selected : product = selected := by
  unfold selected
  split
  · exact product_eq_joint
  · rfl

/-- The two reconstructed commitments in a public proof. -/
def commitments (left right publicLeft publicRight : Nat) (s : Response) : Bytes :=
  point (product left publicLeft s) ++ point (product right publicRight s)

theorem commitments_eq : commitments = Profile.commitments := rfl

/-- Only public coefficients, ciphertexts and decryption factors use this
    selector. Keep the original zero and range guards ahead of the power. -/
def publicMember := Profile.member

def chainMember (a : Nat) := 0 < a && a < p && subgroupPower a == 1

theorem chainMember_eq : chainMember = Profile.member := by
  funext a
  rw [chainMember, subgroupPower_eq]
  rfl

def selectedMember :=
  if System.Platform.target == "wasm32-wasip1" then chainMember else Profile.member

@[csimp] theorem publicMember_eq_selected : publicMember = selectedMember := by
  unfold selectedMember
  split
  · exact chainMember_eq.symm
  · rfl

def valid (ct : Cipher) := ct.a != 1 && publicMember ct.a && publicMember ct.b

def bitOK := bitOKUsing valid rfl commitments commitments_eq

theorem bitOK_eq : bitOK = Profile.bitOK := rfl

end SafeVote.Box.PublicProof

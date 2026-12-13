import SafeVote.Format2.ReadyBase

/-! A second generator for the receipt-commitment research profile. Its
public derivation hashes to the integer subgroup using the shuffle suite's
cofactor map. Security of binding assumes that finding its discrete log
relative to the standard generator is computationally infeasible. -/
namespace SafeVote.Reconcile.ReceiptPrivacy
open Profile

/-- SHA-256 of the UTF-8 label and its terminating zero byte. -/
def seed : Format2.Digest :=
  let label := "SafeVote/PRIV-01/v1/h".toUTF8.push 0
  ⟨sha label, Log.sha_size _⟩

/-- Reproduce the pinned 512-byte integer group element. Counter zero succeeds. -/
def derive : Check Nat := do
  let h ← Format2.ReadyBase.hashToGroup seed
  require (h != g) "suite.element"
  return h

/-- The published result of `derive`. SHA-256 of its 512-byte big-endian
encoding is cfe1ea0576e4f05fde6d71a296c79ed45fc8edcd36eaa0e43db6e21084c97303. -/
def base : Nat := 0xb26bd8cdd1878066f766462b5d33c1e0dcb22d25b5b3508b151c6ebd5b07401d9c09092b4324d2af4a5a1554e3634f197dbef28422986402cb8c09f082e089d0feb2c49442170869782847dc0b95feb7d4a9eb7e75d684c63168d8603a7e81632d066ea64e1e0c7be40558196a593424ea1beb386e5b7537e54e951f8824928d094fcefe101c3288b08db51eff6c63a9f3282f12b589c2295d44ca1e28f20d446ee86c0afceb4da86c34651a920dcb9b8d296c7ce5b52d993c8ad249eaca127d52b19c738ef933930202060530be4918b9913fe8dd2e52c159295b865997a343097a813e45c1ed63132937d40021de69e4ab84385ab2c3500cb67f414b5b3ca6481d3c23cfc03fa7ce43a6cd7325764f8c8775507aad6e96392292fac86790d892628a03776a7619b444f1bc73feb40b922cebd0f36a17483ffa69ef0439280d62ec48a9c01e1aeb153e05948b483acaa44cb57b763c8df97556cd175d12fe5f90c0b0fd88de1a020a94996871fb72fc7caaa2079b0ebcbb08b640b924c31edf7224d2e0779d39380306122f4f2782114426eb401536a295328f449efa5bc83d80fbd2b5f877f8f2346091a9413921690bc14cbb75180b5889d90d89cf4de688f46b553b3b3936d573b3e953eaaf73b2e21afb63d651850ca5028d603d5d84aca4e55f46c955a6daa8fc9db566fada923928b2be8c65f424a785f40b43ea1f99

/-- Check the public point itself in the kernel against the fixed group parameters. -/
theorem base_valid : member base = true ∧ base ≠ 1 ∧ base ≠ g := by
  rw [member_iff, q_value]
  unfold power p g ElectionGuard.standardGroup
  dsimp only
  change (0 < base ∧ base < num (limbBytes _) ∧
    Nat.powMod base (2^256 - 189) (num (limbBytes _)) = 1) ∧
    base ≠ 1 ∧ base ≠ num (limbBytes _)
  rw [num_limbBytes, num_limbBytes]
  decide +kernel

end SafeVote.Reconcile.ReceiptPrivacy

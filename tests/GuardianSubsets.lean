import SafeVote.Format2.CeremonyKeys
import SafeVote.Format2.SumShares

/-! Public synthetic 3-of-4 and 3-of-5 ceremonies. Rows [i+2,i,i+4] sum to
    18 + 10x + 26x² or 25 + 15x + 35x². Node BigInt, tests/reference/cbor.ts
    and SHA-256 gave the challenges for witnesses base + 2i + j and aggregate
    (nonce, total) pairs (23,2) and (17,1). No private input is used. -/
open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.SumShares

private def digest (byte : UInt8) : Digest :=
  ⟨⟨Array.replicate 32 byte⟩, by simp [ByteArray.size]⟩

private def share (i : UInt64) (x c₀ c₁ : Nat) (base : Nat := 100) : Share :=
  let factor := fun (nonce j c : Nat) =>
    let w := base + 2*i.toNat + j
    (point (power g (nonce*x)), scalar c, scalar ((w + q - c*x % q) % q))
  (i, [factor 23 0 c₀, factor 17 1 c₁])

private def one := share 1 54
  0xe79a178adea2ff0decef70765f91f7c62448106a97d58b1c258944fd362028cb
  0x37299fe729616f687ae823aa1103a69d563a19dde978c0c17a0a5b04ff5c231a
private def two := share 2 142
  0x10352b62daa0b0edb098d630ba4a08120e32944d8019356bbe2532fd168b3a75
  0x46e0c74bf377bb56d06f3c39779c7dc7e4e858a0b908d62dc4aa0f28cdd1841f
private def three := share 3 282
  0x6dcb40fdfa59364c0c62361a8bc7b8ecd07682878ee5f79dd61c3c4acad8f666
  0xfebf541bada911488728f3c222a21e1bb43091605ecb24fdf72546d42f0d6d4d
private def four := share 4 474
  0x3eba2eafd89eb91c3b5262ac8d0b22de6259b505676033989fdd6acef9a5bd4d
  0xb8acd1f8c1b434925fce320f2d2421bbde9fa935560a0923df32b1a5111b6b4f

private def fiveShares : List Share := [
  share 1 75
    0x66be5a6c1978bae9a1e3a63765b9b87883ab060003068cd5da49cbe2c04c0274
    0xa40198720ca5387e8f5d7be70362460ee55f23a35327adc8fc7103b53bbd123 200,
  share 2 195
    0xb7d570b56f0e353efcb89af2aaac52fa2614d35f14e11a9f2c9807689d528473
    0x92aa0a7f75f14786bb0e85bc2cd6ea7839a2232666a087e1e3c5f984c34c15d3 200,
  share 3 385
    0xff00a7f23c34a8c4655047f263707769bff3553a00f67fd0c0197bdb98a9b931
    0xec99397dc4f54c39137bcc19c5e3fc767c4cf5a240773a68db756eeb70ee20dc 200,
  share 4 645
    0xc836d510a8c4a5023e5fac642daf5869e69cb2d6cf04808d2ad21f4665e0732d
    0xb72af8a572308ae968a06ac530d6a85fd4330a2b50bffd1c9861beb44cd46b7 200,
  share 5 975
    0x969de0bfbb2d1bc7f8fc34412d5ace5f84565d63d365fc4dbbff4bfbe12b121d
    0xcb099b98d8448e27b9feda8349aa653930bd20b26f5acb7c60e450dd37309f6 200]

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error why => throw (IO.userError why)

private def refused {α} (r : Check α) (wanted : String) : IO Unit := do
  match r with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error why => unless why == wanted do throw (IO.userError s!"expected {wanted}, got {why}")

private def threeOfFive : IO Unit := do
  let matrix := [1,2,3,4,5].map fun i => [i+2,i,i+4].map fun x => point (power g x)
  let keys := (← unwrap (CeremonyKeys.derive 5 3 15 matrix)).keys
  unless keys.joint == power g 25 && keys.shares == [75,195,385,645,975].map (power g) do
    throw (IO.userError "wrong five-guardian keys")
  let shape : ContestShape := ⟨.of "city",2,1,1,false,0⟩
  let columns : List Cipher := [⟨power g 23, power g (25*23 + 2)⟩,
    ⟨power g 17, power g (25*17 + 1)⟩]
  let read := recover (digest 3) (digest 4) shape 0 keys 3 3 columns
  let check := verify (digest 3) (digest 4) shape 0 keys 3 3 columns [2,1]
  let [a,b,c,d,e] := fiveShares | throw (IO.userError "missing test guardian")
  for (x,y,z) in [(a,b,c),(a,b,d),(a,b,e),(a,c,d),(a,c,e),(a,d,e),
                   (b,c,d),(b,c,e),(b,d,e),(c,d,e)] do
    let quorum := [x,y,z]
    let recovered ← unwrap (read quorum)
    unless recovered.totals == [2,1] do
      throw (IO.userError s!"wrong totals for {indices quorum}")
    let _ ← unwrap (check quorum)
    for bad in [[x,z],[y,x,z],[x,y,y]] do
      refused (read bad) "tally.quorum"
      refused (check bad) "tally.quorum"
  -- Preserve the ordered labels but exchange two guardians' actual factors.
  let swapped := [(a.1,e.2),c,(e.1,a.2)]
  refused (read swapped) "proof.share"
  refused (check swapped) "proof.share"

def main : IO Unit := do
  let matrix := [1,2,3,4].map fun i => [i+2,i,i+4].map fun x => point (power g x)
  let keys := (← unwrap (CeremonyKeys.derive 4 3 12 matrix)).keys
  unless keys.joint == power g 18 && keys.shares == [54,142,282,474].map (power g) do
    throw (IO.userError "wrong joint or guardian key")
  let shape : ContestShape := ⟨.of "city",2,1,1,false,0⟩
  let columns : List Cipher := [⟨power g 23, power g (18*23 + 2)⟩,
    ⟨power g 17, power g (18*17 + 1)⟩]
  let read := recover (digest 1) (digest 2) shape 0 keys 3 3 columns
  let check := verify (digest 1) (digest 2) shape 0 keys 3 3 columns [2,1]
  for (a,b,c) in [(one,two,three),(one,two,four),(one,three,four),(two,three,four)] do
    let quorum := [a,b,c]
    let result ← unwrap (read quorum)
    unless result.totals == [2,1] do throw (IO.userError "wrong quorum totals")
    let _ ← unwrap (check quorum)
    -- Interpolation follows the indices in any order. The authenticated
    -- tally row separately requires strictly increasing guardian indices.
    for order in [quorum,[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]] do
      unless int4096.columnsOK 3 (int4096.weights (indices order)) columns (factors order) [2,1] do
        throw (IO.userError s!"wrong recombination for {indices order}")
      if indices order != indices quorum then
        refused (read order) "tally.quorum"
        refused (check order) "tally.quorum"
  for bad in [[one,two],[one,one,three],[one,two,two],[one,two,three,four],
      [(0,one.2),two,three],[one,two,(5,four.2)]] do
    refused (read bad) "tally.quorum"
    refused (check bad) "tally.quorum"
  for wrong in [[one,two,(3,four.2)],[(1,one.2.reverse),two,three]] do
    refused (read wrong) "proof.share"
    refused (check wrong) "proof.share"
  threeOfFive
  IO.println "All four 3-of-4 and ten 3-of-5 quorums recovered and verified the same totals."

import SafeVote.Box.PublicProof

/-! Fixed public inputs. Compare the joint verifier to the two independent
    powers used before the compiler substitution, including all 16 digit pairs. -/

open SafeVote.Profile
open SafeVote.Box

private def expect (label : String) (ok : Bool) : IO Unit := do
  unless ok do throw (IO.userError s!"public proof check failed: {label}")

private def comparePair (a b v c : Nat) : IO Unit := do
  let independent := mul (power a v) (power b c)
  expect "joint exponentiation" (PublicProof.joint a b ⟨c, v⟩ == independent)

-- Exercise the portable path explicitly, including on a native test host.
private def jointCommitments (left right publicLeft publicRight : Nat) (s : Response) : Bytes :=
  point (PublicProof.joint left publicLeft s) ++ point (PublicProof.joint right publicRight s)

private theorem jointCommitments_eq : jointCommitments = commitments := by
  funext a b c d s
  rw [jointCommitments, ← PublicProof.product_eq_joint]
  rfl

def main : IO Unit := do
  let key := power g 7
  for a in [0, 1, 2, g, key, p - 1, p, p + 1, 2^8192 + 17] do
    expect "fixed subgroup power" (PublicProof.subgroupPower a == power a q)
    expect "membership" (PublicProof.chainMember a == member a)
  for a in [0, p - 1, p, p + 1] do
    expect "outside subgroup" (!PublicProof.chainMember a)
  for a in [1, g, key] do
    expect "in subgroup" (PublicProof.chainMember a)
  for v in [0:4] do
    for c in [0:4] do
      comparePair g key v c
      comparePair g key (4 * (2^249 + 3) + v) (4 * (2^117 + 2) + c)
  for v in [0, 1, q - 1] do
    for c in [0, 1, q - 1] do
      comparePair g key v c
      comparePair 0 (p + 1) v c
  -- Products at the modulus, near the 8192-bit boundary, and beyond
  -- the reciprocal estimate's intended range must all agree with %.
  comparePair p (p - 1) 1 1
  comparePair (p - 1) (p - 2) 3 2
  comparePair (2^4096 - 1) (2^4096 + 1) 2 3
  comparePair (2^12288 + 17) (2^8192 + 23) 3 3
  let pin := "test/public-proof".toUTF8
  for yes in [false, true] do
    let .ok b := prepare pin key yes 17 23 ⟨q - 1, q - 2⟩
      | throw (IO.userError "fixture preparation failed")
    let verifyAt := bitOKWith jointCommitments jointCommitments_eq
    let verify := verifyAt pin key
    expect "selected backend" (PublicProof.bitOK pin key b)
    expect "honest proof" (verify b)
    expect "wrong context" (!verifyAt (pin.push 0) key b)
    expect "wrong key" (!verifyAt pin (power g 8) b)
    expect "changed response" (!verify {b with zero := {b.zero with v := (b.zero.v + 1) % q}})
    expect "unreduced challenge" (!verify {b with one := {b.one with c := b.one.c + q}})
    expect "invalid ciphertext" (!verify {b with ct := {b.ct with a := 1}})
    expect "changed ciphertext" (!verify {b with ct := encryption key 19 yes})
  IO.println "Public proof reconstruction matches independent powers and rejects altered evidence"

import SafeVote.Box.Verifier

/-! Fixed public inputs. Compare the joint verifier to the two independent
    powers used before the compiler substitution, including all 16 digit pairs. -/

open SafeVote.Profile
open SafeVote.Box

private def expect (label : String) (ok : Bool) : IO Unit := do
  unless ok do throw (IO.userError s!"public proof check failed: {label}")

private def comparePair (a b v c : Nat) : IO Unit := do
  let independent := mul (power a v) (power b c)
  let left := PublicProof.Comb.prepare a (PublicProof.quarters a) rfl
  let right := PublicProof.Comb.prepare b (PublicProof.quarters b) rfl
  expect "quarter scan" (PublicProof.Comb.evaluate left right ⟨c,v⟩ == independent)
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
    let (result, qs) := PublicProof.splitPower a
    let shifts := PublicProof.shifts a
    expect "public key shifts" (shifts.a == qs.a && shifts.b == qs.b &&
      shifts.c == qs.c && shifts.d == qs.d)
    expect "subgroup with quarter shifts" (result == power a q && qs.a == a % p &&
      qs.b == power a (2^64) && qs.c == power a (2^128) && qs.d == power a (2^192))
    expect "fixed subgroup power" (PublicProof.subgroupPower a == power a q)
    expect "membership" (PublicProof.chainMember a == member a)
  for a in [0, p - 1, p, p + 1] do
    expect "outside subgroup" (!PublicProof.chainMember a)
  for a in [1, g, key] do
    expect "in subgroup" (PublicProof.chainMember a)
  -- Select every subset of the four 64-bit quarters at both ends.
  for i in [0:16] do
    let n := i%2 + i/2%2 * 2^64 + i/4%2 * 2^128 + i/8%2 * 2^192
    comparePair g key n (n * 2^63)
  comparePair g key (2^256) 3
  comparePair g key 5 (2^256+1)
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
  let portable := PublicProof.portable key
  let other := PublicProof.portable (power g 8)
  for yes in [false, true] do
    let .ok b := prepare pin key yes 17 23 ⟨q - 1, q - 2⟩
      | throw (IO.userError "fixture preparation failed")
    let verifyAt := bitOKWith jointCommitments jointCommitments_eq
    let verify := verifyAt pin key
    expect "shared table accepts both choices" (portable.verify pin b)
    expect "shared table remains pinned" (!other.verify pin b)
    expect "shared table rejects stale context" (!portable.verify (pin.push 0) b)
    expect "shared table rejects wrong response" (!portable.verify pin
      {b with zero := {b.zero with v := (b.zero.v + 1) % q}})
    let comb := PublicProof.Comb.check pin key
    expect "quarter proof" (comb b)
    expect "quarter wrong context" (!PublicProof.Comb.check (pin.push 0) key b)
    expect "quarter wrong key" (!PublicProof.Comb.check pin (power g 8) b)
    expect "quarter invalid response" (!comb {b with zero := {b.zero with v := q}})
    expect "quarter altered ciphertext" (!comb {b with ct := encryption key 19 yes})
    for a in [0, 1, p - 1, p, p + 1] do
      expect "quarter invalid element" (!comb {b with ct := {b.ct with a}})
    expect "selected backend" (PublicProof.bitOK pin key b)
    expect "honest proof" (verify b)
    expect "wrong context" (!verifyAt (pin.push 0) key b)
    expect "wrong key" (!verifyAt pin (power g 8) b)
    expect "changed response" (!verify {b with zero := {b.zero with v := (b.zero.v + 1) % q}})
    expect "unreduced challenge" (!verify {b with one := {b.one with c := b.one.c + q}})
    expect "invalid ciphertext" (!verify {b with ct := {b.ct with a := 1}})
    expect "changed ciphertext" (!verify {b with ct := encryption key 19 yes})
  IO.println "Public proof reconstruction matches independent powers and rejects altered evidence"

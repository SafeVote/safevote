import SafeVote.Profile.Int4096
import SafeVote.Profile.Suite.ExactContest

/-! Executable tests of the suite checks with the 4096-bit group. All keys,
nonces and proof coins are fixed public test values. These are algebra tests,
independent of the record format and of any guardian authentication. -/

open SafeVote.Profile

private def key := power g 7
private def context := "test/contest".toUTF8

private def expect (label : String) (ok : Bool) : IO Unit := do
  unless ok do throw (IO.userError s!"suite check failed: {label}")

private def prove (ctx : Bytes) (limit nonce marks : Nat) : IO (List Response) := do
  -- Near-q challenges exercise reduction of the simulated sum.
  let sims := (List.range limit).map fun i => (⟨q - i - 1, 11 + i⟩ : Response)
  match int4096.limitProve ctx key limit nonce marks ((nonce + 13) % q) sims with
  | .ok proof => return proof
  | .error code => throw (IO.userError s!"limit prover refused a valid fixture: {code}")

private def limits : IO Unit := do
  for marks in [0, 1, 2] do
    let ct := int4096.lifted key 17 marks
    let rs ← prove context 2 17 marks
    let accepts := int4096.limitOK context key ct 2
    expect s!"honest branch {marks}" (accepts rs)
    expect "changed context" (!int4096.limitOK "other".toUTF8 key ct 2 rs)
    expect "changed key" (!int4096.limitOK context (power g 8) ct 2 rs)
    expect "missing branch" (!accepts rs.tail)
    expect "extra branch" (!accepts (⟨0, 0⟩ :: rs))
    let r :: rest := rs | throw (IO.userError "empty proof")
    expect "changed response" (!accepts ({r with v := (r.v + 1) % q} :: rest))
    -- Adding q preserves the commitment and challenge sum. Only the scalar
    -- range check distinguishes these encodings.
    expect "unreduced challenge" (!accepts ({r with c := r.c + q} :: rest))
    expect "unreduced response" (!accepts ({r with v := r.v + q} :: rest))
  let zero ← prove context 0 19 0
  expect "limit zero" (int4096.limitOK context key (int4096.lifted key 19 0) 0 zero)
  let .error "invalid-randomness" := int4096.limitProve context key 1 19 2 7 [⟨3, 4⟩]
    | throw (IO.userError "limit prover accepted or misclassified an overvote")

private def option (name : String) (nonce mark : Nat) : IO (Selection Nat) := do
  return ⟨name.toUTF8, int4096.lifted key nonce mark, ← prove name.toUTF8 1 nonce mark⟩

private def contests : IO Unit := do
  let a ← option "a" 2 1
  let b ← option "b" 3 0
  let c ← option "c" 5 1
  let rs ← prove context 2 10 2
  let accepts := int4096.contestOK key context 2
  expect "two of three" (accepts [a, b, c] rs)
  expect "substituted option proof" (!accepts [a, {b with proof := c.proof}, c] rs)
  expect "substituted aggregate proof" (!accepts [a, b, c] (← prove context 2 10 1))
  let marked ← option "b" 3 1
  expect "three valid bits above the limit" (!accepts [a, marked, c] rs)
  -- Both proofs are valid, but an individual ciphertext with a = 1 is forbidden.
  let identity ← option "identity" 0 0
  let total ← prove context 2 0 0
  expect "identity proof" (int4096.limitOK identity.context key identity.ct 1 identity.proof)
  expect "identity option" (!accepts [identity] total)
  -- Two valid options can have cancelling nonces. The same restriction
  -- must not be applied to their computed product.
  let opposite ← option "opposite" (q - 2) 0
  expect "aggregate with first component one"
    (accepts [a, opposite] (← prove context 2 0 1))

-- This context is for the synthetic exact-mark rule only. Even the
-- negative fixtures have valid option proofs and know the aggregate nonce.
private def exactMarks : IO Unit := do
  let challenge := int4096.defaultRangeChallenge "test/exact-marks".toUTF8
  let makeProof := fun (options : List (Selection Nat)) (required : Nat) => do
    let original := int4096.product (options.map (·.ct))
    let .ok proof := int4096.limitProveWith (fun k _ _ => challenge k original required)
      key 0 10 0 37 [] | throw (IO.userError "zero proof fixture failed")
    pure proof
  let a ← option "a" 2 1
  let b ← option "b" 3 0
  let c ← option "c" 5 1
  let accepts := int4096.exactContestOK key challenge
  let correct ← makeProof [a, b, c] 2
  expect "exactly two" (accepts 2 [a, b, c] correct)
  expect "too few options for exact count" (!accepts 4 [a, b, c] correct)
  expect "nonmember key for exact rule" (!int4096.exactContestOK 0 challenge 2 [a, b, c] correct)
  expect "changed exact count" (!accepts 1 [a, b, c] correct)
  let skipA ← option "a" 2 0
  let skipC ← option "c" 5 0
  let markedB ← option "b" 3 1
  for (actual, options) in [(0, [skipA, b, skipC]), (1, [a, b, skipC]), (3, [a, markedB, c])] do
    expect s!"exactly two refuses {actual}" (!accepts 2 options (← makeProof options 2))
    expect s!"honest exact {actual}" (accepts actual options (← makeProof options actual))
    if actual < 2 then
      expect s!"ordinary limit permits {actual}" (int4096.contestOK key context 2 options
        (← prove context 2 10 actual))
  expect "exact rule checks every bit" (!accepts 2 [a, {b with proof := c.proof}, c] correct)
  expect "exact rule checks aggregate proof length" (!accepts 2 [a, b, c] (correct ++ correct))

private def shares : IO Unit := do
  -- f(x) = 7 + 3x + 2x². Evaluate it independently of shareKey and use two
  -- different three-of-five quorums to open two columns at the turnout bounds.
  let cts := [int4096.lifted key 13 0, int4096.lifted key 23 3]
  let factors := fun secret => cts.map fun ct => power ct.a secret
  let x := factors 12
  let y := factors 34
  let z := factors 72
  let ws := int4096.weights [1, 3, 5]
  expect "interpolation at zero" (ws.map (fun w => 8 * w % q) == [15, q - 10, 3])
  let accepts := int4096.columnsOK 3 ws cts
  expect "three share sets" (accepts [x, y, z] [0, 3])
  expect "alternate quorum"
    (int4096.columnsOK 3 (int4096.weights [2, 3, 4]) cts [factors 21, y, factors 51] [0, 3])
  expect "missing guardian" (!accepts [x, y] [0, 3])
  expect "extra guardian" (!accepts [x, y, z, z] [0, 3])
  expect "wrong guardian order" (!accepts [z, y, x] [0, 3])
  expect "short share set" (!accepts [x, y.take 1, z] [0, 3])
  expect "trailing share" (!accepts [x, y, z ++ [1]] [0, 3])
  expect "changed last factor" (!accepts [x, y, z.take 1 ++ [1]] [0, 3])
  expect "missing total" (!accepts [x, y, z] [0])
  expect "trailing total" (!accepts [x, y, z] [0, 3, 0])
  expect "changed last total" (!accepts [x, y, z] [0, 2])
  expect "above turnout" (!int4096.columnsOK 2 ws cts [x, y, z] [0, 3])

def main : IO Unit := do
  limits
  contests
  exactMarks
  shares
  IO.println "Suite limit, contest and threshold checks passed"

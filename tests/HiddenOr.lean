import SafeVote.Reconcile.HiddenProver

/-! Public deterministic fixtures for the research-only disjunction proof. -/
open SafeVote.Profile
open SafeVote.Reconcile.Hidden

private def check (name : String) (ok : Bool) : IO Unit :=
  unless ok do throw (IO.userError name)

private def transcript : IO Unit := do
  -- Independent Python hashlib SHA-256 over the NUL-terminated domain and
  -- these fields: u32(3), "abc", u32(2), u32(1), points 2,3,4, u32(1),
  -- points 5,6,7, u32(2), u32(1), points 8,9, u32(1), points 10,11.
  -- Integers are big endian; each point occupies 512 bytes.
  let value := challenge "abc".toUTF8 [[⟨2,⟨3,4⟩⟩], [⟨5,⟨6,7⟩⟩]]
      [[point 8 ++ point 9], [point 10 ++ point 11]]
  check "transcript digest" (value ==
    30927215360886424401675877134676132118555066434982381326665261569516138799884)

private def equation (key r : Nat) : Equation := ⟨key, ⟨power g r, power key r⟩⟩

private def prover : IO Unit := do
  let key := power g 7
  let equations := [[equation key 5], [equation key 2, equation key 3]]
  let context := "paired witness".toUTF8
  let coins := [10,11,12,13,20,21,22,23]
  let proof ← IO.ofExcept (proveOr context equations 1 [2,3] coins)
  check "honest proof" (verifyOr context equations proof)
  let [simulated,chosen] := proof | throw (IO.userError "wrong number of branches")
  check "simulated branch slots" (simulated.challenge == 10 && simulated.values == [11])
  -- Both real responses subtract the very same challenge times their own secret.
  let response := fun (w c r : Nat) => (w + q - (c * r) % q) % q
  let c := chosen.challenge
  check "one common challenge" (chosen.values == [response 21 c 2, response 22 c 3])
  let separate : Branch := ⟨c, [response 21 c 2, response 22 ((c+1)%q) 3]⟩
  check "different challenge for second equation" (!verifyOr context equations [simulated,separate])
  check "context substitution" (!verifyOr (context.push 0) equations proof)
  check "ordered public statements" (!verifyOr context [equations[0]!, equations[1]!.reverse] proof)
  for (name,secrets,draws,reason) in [
      ("wrong second witness", [2,4], coins, "hidden.witness"),
      ("short witness list", [2], coins, "hidden.witness"),
      ("zero real blinder", [2,3], [10,11,12,13,20,0,22,23], "hidden.coins"),
      ("repeated real blinders", [2,3], [10,11,12,13,20,21,21,23], "hidden.coins"),
      ("real blinder in simulated response", [2,3], [10,21,12,13,20,21,22,23], "hidden.coins")] do
    match proveOr context equations 1 secrets draws with
    | .error why => check name (why == reason)
    | .ok _ => throw (IO.userError name)

private def bounds : IO Unit := do
  -- The quotient of identical ciphertexts has both public components equal to one.
  let e : Equation := ⟨g,⟨1,1⟩⟩
  let context := "identity quotient".toUTF8
  let c := challenge context [[e,e]] [[point 1 ++ point 1, point 1 ++ point 1]]
  let good : Branch := ⟨c,[0,0]⟩
  check "identity quotient and canonical zero responses" (verifyOr context [[e,e]] [good])
  for (name,alternatives,proof) in [
      ("no alternatives", [], []), ("empty conjunction", [[]], [⟨0,[]⟩]),
      ("missing branch", [[e,e]], []), ("extra branch", [[e,e]], [good,good]),
      ("missing response", [[e,e]], [⟨c,[0]⟩]), ("extra response", [[e,e]], [⟨c,[0,0,0]⟩]),
      ("noncanonical challenge", [[e,e]], [⟨c+q,[0,0]⟩]),
      ("noncanonical response", [[e,e]], [⟨c,[0,q]⟩]),
      ("identity key", [[{e with key := 1},e]], [good]),
      ("nonmember alpha", [[{e with pair := ⟨0,1⟩},e]], [good]),
      ("nonmember beta", [[{e with pair := ⟨1,p⟩},e]], [good]),
      ("four equations", [List.replicate 4 e], [⟨0,[0,0,0,0]⟩]),
      ("twenty-five alternatives", List.replicate 25 [e], List.replicate 25 ⟨0,[0]⟩)] do
    check name (!verifyOr context alternatives proof)

def main : IO Unit := do
  transcript
  prover
  bounds
  IO.println "Hidden OR transcript, shared branch challenge, witness, randomness and bounds passed."

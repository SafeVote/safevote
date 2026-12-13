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
  let eqs := [[⟨2,⟨3,4⟩⟩], [⟨5,⟨6,7⟩⟩]]
  let pairs := [[point 8 ++ point 9], [point 10 ++ point 11]]
  check "transcript digest" (challenge "abc".toUTF8 eqs pairs ==
    30927215360886424401675877134676132118555066434982381326665261569516138799884)
  -- Same bytes with only the domain replaced by sv2/reconcile-hidden-wide-or/v1.
  check "wide transcript digest" (challengeFor .wide "abc".toUTF8 eqs pairs ==
    107413934265656254696492717367048820967444694586116304122781204936151457805968)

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

private def wide : IO Unit := do
  let context := "signed sources and aggregate".toUTF8
  let key := power g 7
  let e := equation key 2
  let narrow ← IO.ofExcept (proveOr context [[e]] 0 [2] [1,2,3,4])
  let coins := (List.range 13).map (·+1)
  let one ← IO.ofExcept (proveWide context [[e]] 0 [2] coins)
  check "wide singleton" (verifyWide context [[e]] one)
  check "selection proof used in wide domain" (!verifyWide context [[e]] narrow)
  check "wide proof used in selection domain" (!verifyOr context [[e]] one)

  -- A single slate exercises all twelve conjunction widths, at the full
  -- twenty-four-alternative bound. The final alternative uses its last slot.
  let sizes := (List.range 24).map (fun i => i % 12 + 1)
  let slates := sizes.map (fun n => List.replicate n e)
  let secrets := List.replicate 12 2
  let draws := (List.range (24 * 13)).map (·+1)
  let proof ← IO.ofExcept (proveWide context slates 23 secrets draws)
  check "wide branch count and all response widths" (proof.map (·.values.length) == sizes)
  check "wide slate and last witness" (verifyWide context slates proof)
  let some last := proof.getLast? | throw (IO.userError "missing last wide branch")
  let response := fun w => (w + q - (2 * last.challenge) % q) % q
  check "every selected value shares its challenge"
    (last.values == ((List.range 12).map (fun i => response (23 * 13 + i + 2))))
  let lastVal := last.values.getLast!
  let replaced := fun v => proof.dropLast ++ [{last with values := last.values.dropLast ++ [v]}]
  check "twelfth response changed" (!verifyWide context slates (replaced ((lastVal+1)%q)))
  check "noncanonical twelfth scalar" (!verifyWide context slates (replaced (lastVal+q)))
  check "wide context substitution" (!verifyWide (context.push 0) slates proof)
  for (name,eqs,branches) in [
      ("no wide alternatives", [], []),
      ("zero equations", [[]], [⟨0,[]⟩]),
      ("omitted wide response", [[e]], [⟨0,[]⟩]),
      ("extra wide response", [[e]], [⟨0,[0,0]⟩]),
      ("omitted wide branch", [[e]], []),
      ("25 wide alternatives", List.replicate 25 [e], List.replicate 25 ⟨0,[0]⟩),
      ("13 wide equations", [List.replicate 13 e], [⟨0,List.replicate 13 0⟩])] do
    check name (!verifyWide context eqs branches)
  let full := [List.replicate 12 e]
  for (name,witness,rands,reason) in [
      ("four narrow-profile coins", secrets, [1,2,3,4], "hidden.coins"),
      ("short wide block", secrets, coins.dropLast, "hidden.coins"),
      ("long wide block", secrets, coins ++ [14], "hidden.coins"),
      ("wrong twelfth secret", secrets.dropLast ++ [3], coins, "hidden.witness"),
      ("zero twelfth blinder", secrets, coins.dropLast ++ [0], "hidden.coins"),
      ("repeated twelfth blinder", secrets, coins.dropLast ++ [2], "hidden.coins")] do
    match proveWide context full 0 witness rands with
    | .error why => check name (why == reason)
    | .ok _ => throw (IO.userError name)

def main : IO Unit := do
  transcript
  prover
  bounds
  wide
  IO.println "Selection and wide OR transcripts, domain separation, witnesses, randomness and bounds passed."

import SafeVote.Format2.BallotContext

/-! Synthetic §3.2 vectors. Constants were calculated with Python hashlib
and pow from the p, q and g in examples/eg-context.json. The reference used
literal CBOR headers (0x81 around the suite, 0x84 at keys, 0x83 around the
shares, 0x82 for pairs, 0x5820 and 0x590200 for fixed byte strings). -/

open SafeVote.Profile SafeVote.Format2 SafeVote.Format2.ElectionContext

private def sample (offset : Nat) : Digest :=
  ⟨⟨(Array.range 32).map fun i => (offset + i).toUInt8⟩, by simp [ByteArray.size]⟩

private def expect (label : String) (actual : Digest) (expected : String) : IO Unit := do
  unless Hash.Sha256.Hex.encode actual.val == expected do
    throw (IO.userError s!"wrong context at {label}")

private def refuse (count : UInt64) (joint : Bytes) (shares : List Bytes) (code : String) :
    IO Unit := do
  match Keys.read count joint shares with
  | .ok _ => throw (IO.userError s!"expected {code}")
  | .error reason => unless reason == code do throw (IO.userError s!"expected {code}, got {reason}")

private def office : ContestShape := ⟨.of "mayor", 2, 1, 1, false, 0⟩
private def style : BallotStyle := ⟨.of "west", [office], by decide⟩

private def checkBallot (d r c a b code : Digest) (keys rev changed : Keys) : IO Unit := do
  -- The very same ordered prefix and key bytes feed sealing and verification.
  let history : BallotContext.History := ⟨d, r, c, keys, [a, b], by change 2 < 2^64; decide⟩
  let request : BallotContext.Request := ⟨history, 1, style, sample 160, sample 192, 1⟩
  let s := request.snapshot
  let cap : ContestRandomness.Budget := ⟨2, 17⟩
  unless s.election == code && s.key == keys.joint && s.binding.amendment == state code [a, b] &&
      s.state == 2 do throw (IO.userError "wrong snapshot")
  let .ok draft := DraftBallot.prepare s cap ⟨zeros 32, by decide⟩ [[1,0]]
    | throw (IO.userError "refused context-bound draft")
  for other in [{history with amendments := [b,a], fits := by change 2 < 2^64; decide}, {history with keys := rev},
      {history with keys := changed}, {history with definitionDigest := c}] do
    let alt := {request with history := other}
    let .error "proof.selection" := DraftBallot.checkParts alt.snapshot cap
        draft.val.header draft.val.parts | throw (IO.userError "accepted substituted context")
  IO.println "Draft election, amendment and ballot context checks passed"

def main : IO Unit := do
  let d := sample 0
  let r := sample 32
  let c := sample 64
  let a := sample 96
  let b := sample 128
  -- Public fixture polynomial 7 + 3x, evaluated at 1, 2 and 3.
  let joint := point (power g 7)
  let ys := [10, 13, 16].map (power g)
  let shares := ys.map point
  let .ok keys := Keys.read 3 joint shares | throw (IO.userError "valid keys refused")
  unless keys.joint == power g 7 && keys.shares == ys && keys.count == 3 do
    throw (IO.userError "changed key values or order")
  expect "suite" suite "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13"
  let hd := definition d
  expect "definition" hd "56dd080b1d726ad4445df037be39aef28262b596e86b4871864619fc5b870cfc"
  expect "roll" (roll hd r) "6d3cd7b7ce6339dcc851ca13074dd38006898cc80d688baa9db74ba2237ac9dc"
  let code := election d r c keys
  expect "keys" code "9f059d6a523ed1330fe1b35dec5c48a77948e41668a73bcfe0726a9ad971b2bc"
  unless state code [] == code do throw (IO.userError "nonempty initial state")
  expect "state 1" (state code [a])
    "c3525a836965f8f81be6db4fab64fb9760ab5bc11b08cc259fb20e56c1294786"
  expect "state 2" (state code [a, b])
    "7d0e5981b0d1e2223c44be38681ca2b9071c430985b63009d597cf5584b4dd29"
  let .ok rev := Keys.read 3 joint shares.reverse | throw (IO.userError "reordered keys refused")
  expect "reordered keys" (election d r c rev)
    "b046beea62424682d3b360ed24ed97a0c01c176a104699a8e23db7da6a0ed181"
  let .ok changed := Keys.read 3 (point g) shares | throw (IO.userError "new joint key refused")
  unless election d r c changed != code && state code [a, b] != state code [b, a] &&
      [election r r c keys, election d d c keys, election d r d keys].all (· != code) do
    throw (IO.userError "ignored context input")

  refuse 1 joint [point g] "definition.invalid"
  refuse 2 joint shares "ceremony.incomplete"
  refuse 3 joint shares.tail "ceremony.incomplete"
  refuse 3 (point 1) shares "ceremony.incomplete"
  -- p - 1 is an in-range non-member because q is odd. Also reject values
  -- encoding members with leading zero padding or truncated to 511 bytes.
  for invalid in [point 0, point p, point (p - 1), zeros 1 ++ joint, (point 1).extract 1 512] do
    refuse 3 invalid shares "suite.element"
    refuse 3 joint (shares.tail ++ [invalid]) "suite.element"
  let .ok _ := Keys.read 2 joint [point 1, point g]
    | throw (IO.userError "identity share is a group member")
  checkBallot d r c a b code keys rev changed

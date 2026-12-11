import SafeVote.Format2.ContestRandomness
import SafeVote.Profile.Int4096

/-! Synthetic inputs only. Compare each draw with the individual tested
    §3.5 calls, enumerating the simulated branches independently. -/
open SafeVote SafeVote.Format2 SafeVote.Format2.Nonce SafeVote.Format2.ContestRandomness

private def shape : ContestShape := ⟨.of "city", 3, 2, 3, false, 0⟩
private def budget : Budget := ⟨3, 33⟩

private def expect (ok : Bool) : IO Unit := do
  unless ok do throw (IO.userError "contest randomness mismatch")

private def responses (s : Suite) (ctx : Context) (bound mark : Nat)
    (c v : UInt64 → Use) : List Profile.Response :=
  ((List.range (bound + 1)).filter (· != mark)).map fun t =>
    ⟨(derive s ctx (c t.toUInt64)).val, (derive s ctx (v t.toUInt64)).val⟩

private def sample (s : Suite) (ctx : Context) (marks : List Nat) : IO (Contest s shape) := do
  let some plan := prepare s ctx shape budget marks | throw (IO.userError "valid marks refused")
  expect (plan.columns.map (·.mark) == marks)
  for (col, index) in plan.columns.zipIdx do
    let j := index.toUInt64
    expect (col.nonce.val == (derive s ctx (.enc j)).val)
    expect (col.witness.val == (derive s ctx (.selU j)).val)
    expect (decide (col.sims = responses s ctx 2 col.mark (.selC j) (.selV j)))
  let some limit := plan.limit | throw (IO.userError "missing limit")
  expect (limit.mark == marks.sum)
  expect (limit.nonce.val == (plan.columns.map (·.nonce.val)).sum % s.order)
  expect (limit.witness.val == (derive s ctx .limU).val)
  expect (decide (limit.sims = responses s ctx 3 marks.sum .limC .limV))
  return plan

private def cancellation (s : Suite) : IO Unit := do
  have big : 1 < s.order := by
    cases s with
    | int4096 => rw [Suite.order, Profile.q_value]; decide
    | p384 => decide
  let one := Scalar.ofNat s 1 big
  let inverse := Scalar.ofNat s (s.order - 1) (by omega)
  expect (aggregate? s []).isNone
  expect (aggregate? s [one, inverse]).isNone
  -- A zero intermediate sum is allowed. Exercise repeated carries as well.
  expect ((aggregate? s [one, inverse, one]).map Scalar.val == some 1)
  expect ((aggregate? s (List.replicate 257 inverse)).map Scalar.val == some (s.order - 257))
  expect (aggregate? s (List.replicate 257 inverse ++ List.replicate 257 one)).isNone

-- Smoke-test the actual existing algebraic prover. Its old challenge format
-- is deliberately not used by the draft randomness module.
private def exercise {bound : Nat} (d : Draw .int4096 bound) : IO Unit := do
  let group := Profile.int4096
  let key := Profile.power Profile.g 7
  let ctx := "synthetic prover".toUTF8
  let .ok proof := group.limitProve ctx key bound d.nonce.val d.mark d.witness.val d.sims
    | throw (IO.userError "prover refused draws")
  expect (group.limitOK ctx key (group.lifted key d.nonce.val d.mark) bound proof)

def main : IO Unit := do
  let some ctx := Context.ofBytes? (Profile.zeros 32) ⟨Array.replicate 32 1⟩ "city"
    | throw (IO.userError "context")
  expect (cost shape == 33)
  for s in [Suite.int4096, .p384] do
    cancellation s
    for marks in [[0, 1, 2], [0, 0, 0], [1, 0, 1]] do
      let _ ← sample s ctx marks
    -- L = c × B. No aggregate proof or blinder is needed.
    let approval := {shape with votesAllowed := 6}
    let ranked := {shape with ranked := true, votesAllowed := 1}
    for sh in [approval, ranked] do
      expect (cost sh == 24)
      let some plan := prepare s ctx sh ⟨3, 24⟩ [2, 2, 2]
        | throw (IO.userError "unexpected sum constraint")
      expect plan.limit.isNone
      expect (prepare s ctx sh ⟨3, 23⟩ [2, 2, 2]).isNone
    for marks in [[1, 0], [0, 0, 0, 0], [3, 0, 0], [2, 1, 1]] do
      expect (prepare s ctx shape budget marks).isNone
    for cap in [Budget.mk 2 33, ⟨3, 32⟩] do
      expect (prepare s ctx shape cap [0, 1, 2]).isNone
    let max := (2^64 - 1 : Nat).toUInt64
    for sh in [{shape with id := .of "other"}, {shape with bound := 0},
        {shape with votesAllowed := 0}, {shape with textCiphertexts := 1},
        {shape with ranked := true}, {ranked with bound := 4}, {shape with bound := 2^64},
        {shape with votesAllowed := 2^64}, {shape with bound := 10^8}] do
      expect (prepare s ctx sh ⟨max, max⟩ [0, 0, 0]).isNone
    expect (prepare s ctx {shape with columns := 0} budget []).isNone
  let plan ← sample .int4096 ctx [0, 1, 2]
  for draw in plan.columns do exercise draw
  if let some limit := plan.limit then exercise limit
  IO.println "Draft selection and limit randomness passed"

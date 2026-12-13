import SafeVote.Reconcile.HiddenSchedule

/-! Independent answers for the two-voter, three-row private reconciliation example. -/
open SafeVote.Profile SafeVote.Reconcile.Hidden

private def orders (a b c : Nat) : List (List Nat) :=
  [[a,b,c], [a,c,b], [b,a,c], [b,c,a], [c,a,b], [c,b,a]]

/-- Slot 0/1 is A's older/newer grant, and 2/3 is B's. Each choice of the
    three issued grants names exactly one older, superseded slot. Within either
    pair the older serial is 4294967295 and the newer serial is 1. -/
private def cases : List (List (List Nat) × Nat) :=
  [(orders 0 1 2, 0), (orders 0 1 3, 0), (orders 0 2 3, 2), (orders 1 2 3, 2)]

private def pair (alpha beta : Nat) : Cipher := ⟨power g alpha, power g beta⟩

/-- With key g^3 these encrypt [1,0], [0,1], [1,0]. Each row/column has
    a different nonce, including the two rows with identical marks. -/
private def ballots : List (List Cipher) :=
  [[pair 2 7, pair 5 15], [pair 11 33, pair 17 52], [pair 23 70, pair 31 93]]

/-- Precomputed sums of exponents for the three possible pairs of rows. -/
private def totals : List (List Cipher) :=
  [[pair 34 103, pair 48 145], [pair 25 77, pair 36 108], [pair 13 40, pair 22 67]]

private def ok {α} (x : Except String α) : IO α :=
  match x with
  | .ok value => pure value
  | .error why => throw (IO.userError why)

private def refused {α} (x : Except String α) (expected : String) : IO Unit :=
  match x with
  | .ok _ => throw (IO.userError s!"expected {expected}, accepted")
  | .error why => unless why == expected do throw (IO.userError s!"expected {expected}, got {why}")

private def invalid (slots : List Nat) : IO Unit := do
  refused (selectedRows slots) "invalid-schedule"
  refused (candidate slots ballots) "invalid-schedule"

def main : IO Unit := do
  let expected := cases.flatMap Prod.fst
  unless expected.length == 24 && expected.eraseDups.length == 24 &&
      schedules == expected.mergeSort do throw (IO.userError "wrong OR branch enumeration")
  unless totals.eraseDups.length == 3 do throw (IO.userError "ambiguous expected aggregates")
  let mut winners : List (List Nat) := []
  for (perms, losingSlot) in cases do
    for slots in perms do
      let lost := slots.idxOf losingSlot
      let kept := (List.range 3).erase lost
      let actual ← ok (selectedRows slots)
      unless actual == kept do throw (IO.userError s!"{slots}: selected {actual}, expected {kept}")
      unless (← ok (candidate slots ballots)) == totals[lost]! do
        throw (IO.userError s!"{slots}: incorrect encrypted columns")
      winners := actual :: winners
  for position in [:3] do
    unless (winners.filter (·.contains position)).length == 16 &&
        (winners.filter fun keep => !keep.contains position).length == 8 do
      throw (IO.userError s!"unexpected selection frequency at public position {position}")

  -- Every other in-range triple repeats a grant. Also check missing slots,
  -- surplus slots and an out-of-range grant at each possible position.
  let mut duplicateCount := 0
  for a in [:4] do
    for b in [:4] do
      for c in [:4] do
        if a == b || b == c || a == c then
          invalid [a,b,c]
          duplicateCount := duplicateCount + 1
  unless duplicateCount == 40 do throw (IO.userError "missing duplicate-grant case")
  for slots in [[], [0], [0,1], [0,1,2,3], [4,1,2], [0,4,2], [0,1,4], [0,1,2^32]] do
    invalid slots

  let slots := [0,1,2]
  for i in [:3] do
    refused (candidate slots (ballots.eraseIdx i)) "invalid-vector"
    refused (candidate slots (ballots.set i [])) "invalid-vector"
    refused (candidate slots (ballots.set i (ballots[i]!.take 1))) "invalid-vector"
    refused (candidate slots (ballots.set i (ballots[i]! ++ [pair 1 1]))) "invalid-vector"
  refused (candidate slots (ballots ++ [ballots[0]!])) "invalid-vector"
  IO.println "All 24 hidden schedules select the expected rows and encrypted totals. Each position counted 16 times and was superseded 8 times."

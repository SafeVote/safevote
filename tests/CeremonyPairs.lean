import SafeVote.Format2.CeremonyPairs

/-! Check every roster size through the definition reader's 64-guardian limit. -/
open SafeVote.Format2.CeremonyPairs

-- Invert a zero-based position independently of the pair generator. Each
-- sender occupies n - 1 consecutive positions, skipping its own address.
private def expected (n position : Nat) : Nat × Nat :=
  let sender := position / (n - 1) + 1
  let slot := position % (n - 1) + 1
  (sender, if slot < sender then slot else slot + 1)

def main : IO Unit := do
  unless pairs 0 == [] && pairs 1 == [] && pairs 2 == [(1,2),(2,1)] &&
      pairs 3 == [(1,2),(1,3),(2,1),(2,3),(3,1),(3,2)] do
    throw (IO.userError "wrong small ceremony order")
  for n in [:65] do
    let actual := pairs n
    let count := n * (n - 1)
    unless actual.length == count do throw (IO.userError s!"wrong share count for {n} guardians")
    let projected := actual.map fun (i,j) => (i.toUInt64, j.toUInt64)
    for pair in actual, (sender, recipient) in projected, k in [:count] do
      let want := expected n k
      unless pair == want && sender != recipient && (sender.toNat, recipient.toNat) == want do
        throw (IO.userError s!"wrong directed share at position {k} for {n} guardians")
  IO.println "Ceremony pairs matched every sender and recipient through 64 guardians."

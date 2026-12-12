import SafeVote.Shared.Check

/-! Three ballots over F₁₇: one vote for each option and one abstention.
    The abstention spends its unused vote on unary slack. The masks and slopes
    below are deterministic public test data. -/

open SafeVote.Shared
open SafeVote.Profile.Interpolation (total)

private abbrev F := Fin 17
private abbrev Marks := Nat → Nat → F
private def field := Fin.ofNat 17

private def contest : Contest := ⟨[41, 52, 73], [0, 1], [2], 1, 2, [2, 5, 9]⟩

private def mark (b j : Nat) : F :=
  if j = (if b = 41 then 0 else if b = 52 then 1 else 2) then 1 else 0

private def slope (b j : Nat) : F := field (3 + b + j)
private def mask (b j : Nat) : Poly 17 := ⟨field (b+j+1), [field (b+2*j+1)]⟩
private def bitMask (b j : Nat) : Poly 17 := ⟨0, [field (b+3*j+1), field (b+4*j+2)]⟩
private def budgetMask (b : Nat) : Poly 17 := ⟨0, [field (b+5)]⟩

-- Guardians work from their local shares. The publisher independently forms the
-- coefficients below from the known fixture, including the quadratic bit residual.
private def publication (p : Contest) (marks : Marks) : Publication 17 :=
  let share := fun b j i => marks b j + slope b j * field i
  { reply := fun i => {
      masked := fun b j => share b j i + (mask b j).eval i
      bit := fun b j => share b j i * (share b j i - 1) + (bitMask b j).eval i
      budget := fun b => total (fun j => share b j i) p.columns + (budgetMask b).eval i
      sum := fun j => total (fun b => share b j i) p.ballots }
    masked := fun b j => ⟨marks b j + (mask b j).c, [slope b j + (mask b j).tail[0]!]⟩
    bit := fun b j =>
      let a := marks b j
      let h := slope b j
      ⟨a * (a-1), [((2 : F) * a - (1 : F)) * h + (bitMask b j).tail[0]!, h*h + (bitMask b j).tail[1]!]⟩
    budget := fun b => ⟨total (marks b) p.columns, [total (slope b) p.columns + (budgetMask b).tail[0]!]⟩
    sum := fun j => ⟨total (fun b => marks b j) p.ballots, [total (fun b => slope b j) p.ballots]⟩ }

private def expect (label : String) (p : Contest) (r : Publication 17) (answer : Bool) : IO Unit := do
  unless check p r == answer do throw (IO.userError label)

def main : IO Unit := do
  let p := contest
  let good := publication p mark
  expect "three honest nonconsecutive guardians" p good true
  unless (good.sum 0).c == 1 && (good.sum 1).c == 1 do throw (IO.userError "fixture count")

  let changed := {good with sum := fun j =>
    if j = 0 then {good.sum j with c := 2} else good.sum j}
  expect "incorrect published tally" p changed false

  -- The two out-of-range values still add to 1, so the budget check alone accepts them.
  let nonbit := publication p fun b j =>
    if b = 41 then (if j = 0 then 2 else if j = 2 then 16 else 0) else mark b j
  expect "coherent quadratic with nonzero constant" p nonbit false
  let forged := {nonbit with bit := fun b j => {nonbit.bit b j with c := 0}}
  expect "forcing the quadratic constant to zero breaks the honest evaluations" p forged false

  let overvote := publication p fun b j => if b = 41 && j = 1 then 1 else mark b j
  expect "two valid marks exceed one vote" p overvote false
  let forgedLimit := {overvote with budget := fun b => {overvote.budget b with c := 1}}
  expect "false budget disagrees with honest evaluations" p forgedLimit false

  let falseReport := fun (i : Nat) =>
    {good.reply i with masked := fun b j =>
      (good.reply i).masked b j + (if i = 12 && b = 41 && j = 1 then 1 else 0)}
  let extra := {p with guardians := p.guardians ++ [12]}
  expect "fourth matching report" extra good true
  expect "unlisted report" p {good with reply := falseReport} true
  expect "one inconsistent report among four" extra {good with reply := falseReport} false
  let extraCoefficient := {good with bit := fun b j =>
    {good.bit b j with tail := (good.bit b j).tail ++ [0]}}
  expect "oversized degree despite identical evaluations" p extraCoefficient false

  for (label, invalid) in [
      ("insufficient quorum", {p with guardians := [2,5]}),
      ("duplicate guardian", {p with guardians := [2,5,5]}),
      ("guardian outside field", {p with guardians := [2,5,17]}),
      ("duplicate counted ballot", {p with ballots := [41,41,73]}),
      ("slack repeats mark", {p with slack := [0]}),
      ("too many counted ballots for field", {p with ballots := List.range 17}),
      ("too many columns for field", {p with marks := List.range 16, slack := [16]})] do
    expect label invalid (publication invalid mark) false
  IO.println "Shared contest accepted the honest tally and refused inconsistent reports, ballots and dimensions."

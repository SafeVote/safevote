import SafeVote.Box.Stream
import Init.Data.Nat.Sqrt.Basic

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

/-- Baby steps are shared across all columns. Only the operator searches
    for a discrete log. A verifier checks a submitted answer directly. -/
private def solve (turnout : Nat) (values : List Nat) : Check (List Nat) := do
  let m := Nat.sqrt turnout + 1
  let mut table : Std.HashMap Nat Nat := {}
  let mut base := 1
  for i in [:m] do
    table := table.insert base i
    base := mul base g
  let step := power g (q - m)
  values.mapM fun value => do
    let mut t := value
    for j in [:m] do
      if let some low := table[t]? then
        let n := j * m + low
        if n ≤ turnout then return n
      t := mul t step
    throw "count-out-of-range"

private def aggregateColumn : Json → Check Cipher
  | .arr #[a,b] => do
    let x ← groupPoint a
    let y ← groupPoint b
    require (PublicProof.publicMember x && PublicProof.publicMember y) "invalid-aggregate"
    return ⟨x,y⟩
  | _ => .error "invalid-aggregate"

/-- Never trust the search result. Reuse the recount's equations and the
    contest accounting check before emitting candidate totals. -/
def checkedCounts (turnout u v : Nat) (widths : List Nat) (cts : List Cipher)
    (xs ys ns : List Nat) : Check (List Nat) := do
  require (columnsOK turnout u v cts xs ys ns) "wrong-total"
  require (sumsOK turnout widths ns) "contest-total-mismatch"
  return ns

theorem checkedCounts_sound {turnout u v widths cts xs ys ns result}
    (h : checkedCounts turnout u v widths cts xs ys ns = .ok result) :
    columnsOK turnout u v cts xs ys result = true ∧
    result.sum = widths.length * turnout := by
  unfold checkedCounts at h
  cases hc : columnsOK turnout u v cts xs ys ns <;>
    cases hs : sumsOK turnout widths ns <;>
    simp [hc, hs, require, bind, Except.bind, pure, Except.pure] at h
  subst result
  exact ⟨hc, total_accounting hs⟩

/-- Public operator input. Only a later replay of the complete signed record
    establishes that this was the actual aggregate and close. -/
def tabulateRequest (bytes : Bytes) : Check Json := do
  let .arr #[.str "safevote-1", .str "box-tabulate", trust, close, size, columns,
      .arr #[first,second]] ← parse bytes | throw "invalid-wire"
  let e ← fromTrust trust
  let turnout ← uint size
  require (turnout ≤ e.eligible) "invalid-turnout"
  let close ← hex32 close
  let cts ← items columns e.widths.sum aggregateColumn
  require (cts.length == e.widths.sum) "wrong-total-size"
  let (i,xs) ← decryptionFor e close cts first
  let (j,ys) ← decryptionFor e close cts second
  require (i != j) "duplicate-guardian"
  let u := weight i j
  let v := weight j i
  let values := List.zipWith (fun ct (x,y) => mul (mul ct.b (power x (q-u))) (power y (q-v)))
    cts (xs.zip ys)
  let ns ← checkedCounts turnout u v e.widths cts xs ys (← solve turnout values)
  return Json.mkObj [("check", toJson "box-tabulate"), ("electionPin", hex e.pin),
    ("totals", toJson (ns.map toString))]

end SafeVote.Box

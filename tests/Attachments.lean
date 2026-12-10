import SafeVote.Format2.Attachments

/-! Opaque byte strings isolate position handling from the downstream CBOR,
    signature and row-type checks. -/

open SafeVote.Profile SafeVote.Format2 SafeVote.Format2.Attachments

private def a : Bytes := ⟨#[0, 255]⟩
private def b : Bytes := ⟨#[1, 2, 3]⟩

private def accept (entries : List Bytes) (changes : List Change)
    (expected : List (Option (Bytes × Bytes))) : IO Unit := do
  let .ok rows := attach entries changes | throw (IO.userError "valid attachments refused")
  unless rows.map RollPrefix.Row.raw == entries && rows.map RollPrefix.Row.replacement == expected &&
      extract rows == changes do throw (IO.userError "wrong attachment position or payload")

private def refuse (entries : List Bytes) (changes : List Change) : IO Unit := do
  match attach entries changes with
  | .error "encoding.shape" => pure ()
  | .error code => throw (IO.userError s!"unexpected attachment refusal {code}")
  | .ok _ => throw (IO.userError "invalid attachments accepted")

def main : IO Unit := do
  accept [] [] []
  accept [a] [] [none]
  accept [a] [(0, .empty, .empty)] [some (.empty, .empty)]
  let entries := [a, b, a, b, a]
  accept entries [(0, a, b), (1, b, a), (4, .empty, b)]
    [some (a, b), some (b, a), none, none, some (.empty, b)]
  accept entries [(2, a, a)] [none, none, some (a, a), none, none]
  refuse [] [(0, a, b)]
  refuse entries [(5, a, b)]
  refuse entries [(0, a, b), (2^128, b, a)]
  refuse entries [(0, a, b), (0, a, b)]
  refuse entries [(4, a, b), (4, b, a)]
  refuse entries [(1, a, b), (3, b, a), (2, a, a)]
  refuse entries [(4, a, b), (0, a, b)]
  -- Long sparse and dense runs exercise both tail-recursive scan paths.
  let n := 32768
  let log := List.replicate n a
  accept log [(n - 1, a, b)] (List.replicate (n - 1) none ++ [some (a, b)])
  accept log ((List.range n).map fun i => (i, b, a)) (List.replicate n (some (b, a)))
  IO.println "Indexed replacement attachments and malformed boundaries passed"

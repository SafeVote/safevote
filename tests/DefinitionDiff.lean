import SafeVote.Format2.DefinitionDiff

open SafeVote.Cbor SafeVote.Format2.DefinitionDiff

private def check (a b : Value) (expected : List (List Nat)) : IO Unit := do
  unless changed a b == expected && changed b a == expected do
    throw (IO.userError s!"wrong definition change paths, expected {expected}")

def main : IO Unit := do
  let digest := Value.bytes ⟨#[0, 1, 0, 2]⟩
  let before := Value.array [.text "sv2", .text "suite", .text "test",
    .array [.uint 1, .array []], .array [.text "west", .array [.uint 2, .text "same"]]]
  let after := Value.array [.text "sv2", .text "suite", .text "test",
    .array [.uint 2, .array [digest]], .array [.text "east", .array [.uint 3, .text "same"]]]
  check before before []
  check before after [[3,0], [3,1,0], [4,0], [4,1,0]]
  check (.uint 0) (.text "0") [[]]
  check digest (.bytes ⟨#[0, 1, 0, 3]⟩) [[]]
  check (.array [.uint 0]) (.array [.array [.uint 0]]) [[0]]
  check (.array []) (.array [.array [.uint 1, .uint 2], .array [], .text ""]) [[0], [1], [2]]
  check (.array [.text "a", .text "b"]) (.array [.text "x", .text "a", .text "b"]) [[0], [1], [2]]
  let nest := fun (v : Value) => (List.range 16).foldl (fun a _ => Value.array [a]) v
  check (nest (.uint 0)) (nest (.uint 1)) [List.replicate 16 0]
  -- A long common prefix must not consume stack proportional to its width.
  let wide := List.replicate 65536 (Value.uint 0)
  check (.array (wide ++ [.uint 1])) (.array (wide ++ [.uint 2, .uint 3])) [[65536], [65537]]
  IO.println "Definition changes matched exact zero-based paths in both directions."

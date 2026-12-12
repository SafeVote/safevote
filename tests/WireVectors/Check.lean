/-! Test-only observations. Each call checks the real verdict before emitting
    an event. The registry checker pairs refusals with positive controls. -/
namespace WireVectors

def accept {α : Type} (name : String) (result : Except String α) : IO α := do
  match result with
  | .error code => throw (IO.userError s!"{name}: expected acceptance, got {code}")
  | .ok value =>
    IO.println s!"wire\t{name}\tok"
    return value

def refuse {α : Type} (name expected : String) (result : Except String α) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"{name}: expected {expected}, accepted")
  | .error actual =>
    unless actual == expected do
      throw (IO.userError s!"{name}: expected {expected}, got {actual}")
    IO.println s!"wire\t{name}\t{actual}"

end WireVectors

import SafeVote.Format2.FetchBudget

open SafeVote.Profile SafeVote.Format2.FetchBudget

private def packet (fields : List Nat) : Bytes := join (fields.map (fixed 8))

private def expect (fields : List Nat) (report : String) : IO Unit := do
  let actual ← IO.ofExcept (check (packet fields))
  unless actual == report do throw (IO.userError s!"{fields}: expected {report}, got {actual}")

private def invalid (bytes : Bytes) : IO Unit := do
  match check bytes with
  | .error "invalid-wire" => pure ()
  | .error e => throw (IO.userError s!"unexpected refusal {e}")
  | .ok report => throw (IO.userError s!"accepted invalid packet: {report}")

def main : IO Unit := do
  -- Start and last admissible second. An allowance of one is exhausted
  -- immediately after the only successful request.
  expect [100,3,1,100,0,100] "{\"high\":100,\"status\":\"served\",\"used\":1}"
  expect [100,3,1,100,1,102] "{\"high\":102,\"status\":\"exhausted\",\"used\":1}"
  expect [100,3,2,100,1,102] "{\"high\":102,\"status\":\"served\",\"used\":2}"
  expect [100,3,2,102,1,103] "{\"high\":103,\"status\":\"expired\",\"used\":1}"
  -- A spent allowance remains expired at the deadline. A subsequent clock
  -- rollback has priority over both expiry and exhaustion.
  expect [100,3,1,102,1,103] "{\"high\":103,\"status\":\"expired\",\"used\":1}"
  expect [100,3,1,105,1,104] "{\"high\":105,\"status\":\"rollback\",\"used\":1}"
  expect [100,3,1,103,0,102] "{\"high\":103,\"status\":\"rollback\",\"used\":0}"
  expect [0,1,1,0,0,0] "{\"high\":0,\"status\":\"served\",\"used\":1}"
  let largest := 9007199254740991
  expect [largest,86400,64,largest,63,largest]
    "{\"high\":9007199254740991,\"status\":\"served\",\"used\":64}"
  let bytes := packet [100,3,1,100,0,100]
  invalid (bytes.extract 0 47)
  invalid (bytes.push 0)
  for fields in [[100,0,1,100,0,100], [100,86401,1,100,0,100], [100,3,0,100,0,100],
                 [100,3,65,100,0,100], [100,3,1,99,0,100], [100,3,1,100,2,100],
                 [largest+1,3,1,largest+1,0,100], [100,3,1,largest+1,0,100],
                 [100,3,1,100,0,largest+1], [100,3,1,100,0,2^64-1]] do
    invalid (packet fields)
  let p : Policy := ⟨100,3,2⟩
  let mut s := initial p
  for (now, expected, high, used) in
      [(100,Status.served,100,1), (99,.rollback,100,1), (102,.served,102,2),
       (102,.exhausted,102,2), (103,.expired,103,2), (101,.rollback,103,2)] do
    let d := evaluate p s now
    unless d == ⟨expected, high, used⟩ do throw (IO.userError s!"unexpected transition {repr d}")
    s := d.state
  IO.println "Verified tracker fetch boundaries, refusal precedence, retained state and wire limits."

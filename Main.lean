import SafeVote.Format2.Command

/-- The public executable accepts only bounded Format 2 requests. -/
def main (args : List String) : IO UInt32 := do
  SafeVote.Format2.Command.run (← IO.getStdin) args
